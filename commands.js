import 'dotenv/config';
import { getRPSChoices } from './game.js';
import { capitalize, InstallGuildCommand, RemoveGlobalCommand } from './utils.js';

// Get the game choices from game.js
function createCommandChoices() {
  const choices = getRPSChoices();
  const commandChoices = [];

  for (let choice of choices) {
    commandChoices.push({
      name: MashBurnOneBoT(choice),
      value: choice.toLowerCase(),
    });
  }

  return commandChoices;
}

// Simple test command
const TEST_COMMAND = {
  name: 'test',
  description: 'Basic command',
  type: 1,
  integration_types: [0, 1],
  contexts: [0, 1, 2],
};

// Command containing options
const CHALLENGE_COMMAND = {
  name: 'challenge',
  description: 'Challenge to a match of rock paper scissors',
  options: [
    {
      type: 3,
      name: 'object',
      description: 'Pick your object',
      required: true,
      choices: createCommandChoices(),
    },
  ],
  type: 1,
  integration_types: [0, 1],
  contexts: [0, 2],
};

const ASK_COMMAND = {
  name: 'ask',
  description: 'Ask the AI assistant',
  options: [
    {
      type: 3,
      name: 'prompt',
      description: 'What you want to ask',
      required: true,
      max_length: 2000,
    },
    {
      type: 3,
      name: 'agent',
      description: 'Assistant profile to use',
      required: false,
      max_length: 100,
    },
  ],
  type: 1,
};

if (!process.env.APP_ID || !process.env.DISCORD_TOKEN) {
  throw new Error('Set APP_ID and DISCORD_TOKEN in .env before registering commands');
}


if (!process.env.DISCORD_GUILD_ID) {
  throw new Error('Set DISCORD_GUILD_ID in .env to register /ask only in your server');
}

await RemoveGlobalCommand(process.env.APP_ID, 'ask');
await InstallGuildCommand(process.env.APP_ID, process.env.DISCORD_GUILD_ID, ASK_COMMAND);
