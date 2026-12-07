import 'dotenv/config';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import express from 'express';
import rateLimit from 'express-rate-limit';
import {
  ButtonStyleTypes,
  InteractionResponseFlags,
  InteractionResponseType,
  InteractionType,
  MessageComponentTypes,
  verifyKeyMiddleware,
} from 'discord-interactions';
import { getRandomEmoji, DiscordRequest } from './utils.js';
import { getShuffledOptions, getResult } from './game.js';
import { getHistory, saveTurn } from './storage.js';

// Create an express app
const app = express();
// Get port, or default to 3000
const PORT = process.env.PORT || 3000;
const WEB_ORIGIN = process.env.WEB_ORIGIN ? new URL(process.env.WEB_ORIGIN).origin : null;
const OLLAMA_BASE_URL = (process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434').replace(/\/+$/, '');
const OLLAMA_MODEL = process.env.OLLAMA_MODEL || 'llama3.2:1b';
const CHAT_SESSION_SECRET = process.env.CHAT_SESSION_SECRET || randomBytes(32).toString('hex');

app.set('trust proxy', 'loopback');
async function askOllama(messages) {
  const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: 'particle-ai/particle-1:free',
      messages,
      max_tokens: 256,
    }),
    signal: AbortSignal.timeout(60000),
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`OpenRouter returned HTTP ${response.status}: ${errorText}`);
  }

  const result = await response.json();
  const content = result.choices?.[0]?.message?.content;

  if (typeof content !== 'string' || !content.trim()) {
    throw new Error('OpenRouter returned an empty response');
  }

  return content.trim();
}
const chatLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many chat requests. Please try again later.' },
});

function getWebsiteSession(req, res) {
  const cookie = req.get('cookie')?.split(';').map((part) => part.trim()).find((part) => part.startsWith('chat_session='));
  const value = cookie?.slice('chat_session='.length);
  if (value) {
    const separator = value.lastIndexOf('.');
    if (separator > 0) {
      const sessionId = value.slice(0, separator);
      const signature = value.slice(separator + 1);
      const expected = createHmac('sha256', CHAT_SESSION_SECRET).update(sessionId).digest('hex');
      const actualBuffer = Buffer.from(signature);
      const expectedBuffer = Buffer.from(expected);
      if (actualBuffer.length === expectedBuffer.length && timingSafeEqual(actualBuffer, expectedBuffer)) return sessionId;
    }
  }
  const sessionId = randomBytes(24).toString('hex');
  const signature = createHmac('sha256', CHAT_SESSION_SECRET).update(sessionId).digest('hex');
  res.append('Set-Cookie', `chat_session=${sessionId}.${signature}; HttpOnly; Secure; SameSite=None; Path=/; Max-Age=2592000`);
  return sessionId;
}

function verifyWebsiteOrigin(req, res, next) {
  const origin = req.get('origin');
  if (!WEB_ORIGIN) {
    return res.status(503).json({ error: 'Website chat is not configured.' });
  }
  if (origin !== WEB_ORIGIN) {
    return res.status(403).json({ error: 'This origin is not allowed.' });
  }

  res.set('Access-Control-Allow-Origin', WEB_ORIGIN);
  res.set('Vary', 'Origin');
  res.set('Access-Control-Allow-Credentials', 'true');
  if (req.method === 'OPTIONS') {
    res.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.set('Access-Control-Allow-Headers', 'Content-Type');
    return res.sendStatus(204);
  }
  next();
}

app.get('/health', async (_req, res) => {
  let ollama = false;
  try {
    const response = await fetch(`${OLLAMA_BASE_URL}/api/tags`, {
      signal: AbortSignal.timeout(3000),
    });
    ollama = response.ok;
  } catch {
    ollama = false;
  }

  res.status(ollama ? 200 : 503).json({
    ok: ollama,
    service: 'discord-assistant',
    ollama,
    model: OLLAMA_MODEL,
  });
});
app.options('/api/chat', verifyWebsiteOrigin);
app.post(
  '/api/chat',
  verifyWebsiteOrigin,
  chatLimiter,
  express.json({ limit: '48kb' }),
  async (req, res) => {
    const { agentId = 'website-default', prompt } = req.body || {};
    if (
      typeof agentId !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(agentId) ||
      typeof prompt !== 'string' || !prompt.trim() || prompt.trim().length > 2000
    ) {
      return res.status(400).json({ error: 'Send a valid agentId and prompt.' });
    }

    try {
      const identity = getWebsiteSession(req, res);
      const question = prompt.trim();
      const history = await getHistory(agentId, identity);
      const reply = await askOllama([...history, { role: 'user', content: question }]);
      await saveTurn(agentId, identity, question, reply);
      return res.json({
        reply: reply.length > 1900 ? `${reply.slice(0, 1900)}\n\n[Response truncated]` : reply,
      });
    } catch (error) {
      console.error('Website chat request failed:', error);
      return res.status(502).json({ error: 'The assistant could not generate a reply. Please try again.' });
    }
  },
);

async function editOriginalResponse(applicationId, token, content) {
  const response = await fetch(
    `https://discord.com/api/v10/webhooks/${applicationId}/${token}/messages/@original`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content }),
    },
  );

  if (!response.ok) {
    throw new Error(`Discord returned HTTP ${response.status} while updating the response`);
  }
}

/**
 * Interactions endpoint URL where Discord will send HTTP requests
 * Parse request body and verifies incoming requests using discord-interactions package
 */
app.post('/interactions', verifyKeyMiddleware(process.env.PUBLIC_KEY), async function (req, res) {
  // Interaction id, type and data
  const { id, type, data } = req.body;

  /**
   * Handle verification requests
   */
  if (type === InteractionType.PING) {
    return res.send({ type: InteractionResponseType.PONG });
  }

  /**
   * Handle slash command requests
   * See https://discord.com/developers/docs/interactions/application-commands#slash-commands
   */
  if (type === InteractionType.APPLICATION_COMMAND) {
    const { name } = data;

    if (name === 'ask') {
      if (!process.env.DISCORD_GUILD_ID || req.body.guild_id !== process.env.DISCORD_GUILD_ID) {
        return res.send({
          type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
          data: { content: 'Free-form assistant chat is only available in the configured server.', flags: InteractionResponseFlags.EPHEMERAL },
        });
      }

      const prompt = data.options?.find((option) => option.name === 'prompt')?.value;
      if (typeof prompt !== 'string' || !prompt.trim()) {
        return res.status(400).json({ error: 'missing prompt' });
      }

      res.send({ type: InteractionResponseType.DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE });

      let answer;
      const agentId = data.options?.find((option) => option.name === 'agent')?.value || process.env.DISCORD_AGENT_ID || 'discord-default';
      const userId = req.body.member?.user?.id || req.body.user?.id;
      try {
        if (!userId) throw new Error('Discord interaction is missing its user identity');
        const history = await getHistory(agentId, userId);
        answer = await askOllama([...history, { role: 'user', content: prompt.trim() }]);
        await saveTurn(agentId, userId, prompt.trim(), answer);
      } catch (error) {
        console.error('Ollama request failed:', error);
        try {
          await editOriginalResponse(
            req.body.application_id,
            req.body.token,
            'I could not reach the local model. Check that Ollama is running and the configured model is installed.',
          );
        } catch (responseError) {
          console.error('Could not send the Ollama error response:', responseError);
        }
        return;
      }

      const content = answer.length > 1900
        ? `${answer.slice(0, 1900)}\n\n[Response truncated]`
        : answer;

      try {
        await editOriginalResponse(req.body.application_id, req.body.token, content);
      } catch (error) {
        console.error('Could not send the Ollama response to Discord:', error);
      }
      return;
    }

    // "test" command
    if (name === 'test') {
      // Send a message into the channel where command was triggered from
      return res.send({
        type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
        data: {
          flags: InteractionResponseFlags.IS_COMPONENTS_V2,
          components: [
            {
              type: MessageComponentTypes.TEXT_DISPLAY,
              // Fetches a random emoji to send from a helper function
              content: `hello world ${getRandomEmoji()}`
            }
          ]
        },
      });
    }

    console.error(`unknown command: ${name}`);
    return res.status(400).json({ error: 'unknown command' });
  }

  console.error('unknown interaction type', type);
  return res.status(400).json({ error: 'unknown interaction type' });
});

app.use((error, _req, res, next) => {
  if (res.headersSent) return next(error);
  if (error instanceof SyntaxError && 'body' in error) {
    return res.status(400).json({ error: 'Invalid JSON request body.' });
  }
  if (error.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Request body is too large.' });
  }
  console.error('Unhandled request error:', error);
  return res.status(500).json({ error: 'Internal server error.' });
});

app.listen(PORT, '0.0.0.0', () => {

console.log('Listening on 0.0.0.0:', PORT);
});
