import 'dotenv/config';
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

// Create an express app
const app = express();
// Get port, or default to 3000
const PORT = process.env.PORT || 3000;
const WEB_ORIGIN = process.env.WEB_ORIGIN ? new URL(process.env.WEB_ORIGIN).origin : null;
const OLLAMA_BASE_URL = (process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434').replace(/\/+$/, '');
const OLLAMA_MODEL = process.env.OLLAMA_MODEL || 'llama3.2:1b';

app.set('trust proxy', 'loopback');

async function askOllama(messages) {
  const response = await fetch(`${OLLAMA_BASE_URL}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: OLLAMA_MODEL,
      messages,
      stream: false,
      options: { num_predict: 256 },
    }),
    signal: AbortSignal.timeout(600000),
  });

  if (!response.ok) {
    throw new Error(`Ollama returned HTTP ${response.status}`);
  }

  const result = await response.json();
  if (typeof result.message?.content !== 'string' || !result.message.content.trim()) {
    throw new Error('Ollama returned an empty response');
  }

  return result.message.content.trim();
}

const chatLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many chat requests. Please try again later.' },
});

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
    const input = req.body?.messages;
    if (
      !Array.isArray(input) ||
      input.length < 1 ||
      input.length > 10 ||
      !input.every((message) =>
        message &&
        ['user', 'assistant'].includes(message.role) &&
        typeof message.content === 'string' &&
        message.content.trim().length > 0 &&
        message.content.trim().length <= 2000
      ) ||
      input[input.length - 1]?.role !== 'user' ||
      input.reduce((total, message) => total + message.content.trim().length, 0) > 10000
    ) {
      return res.status(400).json({ error: 'Send up to 10 valid messages, ending with your question.' });
    }

    const messages = input.map(({ role, content }) => ({ role, content: content.trim() }));
    try {
      const reply = await askOllama(messages);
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
      const prompt = data.options?.find((option) => option.name === 'prompt')?.value;
      if (typeof prompt !== 'string' || !prompt.trim()) {
        return res.status(400).json({ error: 'missing prompt' });
      }

      res.send({ type: InteractionResponseType.DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE });

      let answer;
      try {
        answer = await askOllama([{ role: 'user', content: prompt.trim() }]);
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

app.listen(PORT, '127.0.0.1', () => {
  console.log('Listening on 127.0.0.1:', PORT);
});
