# Getting Started app for Discord

This project contains a basic rock-paper-scissors-style Discord app written in JavaScript, built for the [getting started guide](https://discord.com/developers/docs/getting-started).

![Demo of app](https://github.com/discord/discord-example-app/raw/main/assets/getting-started-demo.gif?raw=true)

## Project structure
Below is a basic overview of the project structure:

```
├── examples    -> short, feature-specific sample apps
│   ├── app.js  -> finished app.js code
│   ├── button.js
│   ├── command.js
│   ├── modal.js
│   ├── selectMenu.js
├── .env.sample -> sample .env file
├── app.js      -> main entrypoint for app
├── commands.js -> slash command payloads + helpers
├── game.js     -> logic specific to RPS
├── utils.js    -> utility functions and enums
├── package.json
├── README.md
└── .gitignore
```

## Running app locally

Before you start, you'll need to install [NodeJS](https://nodejs.org/en/download/) and [create a Discord app](https://discord.com/developers/applications) with the proper permissions:
- `applications.commands`
- `bot` (with Send Messages enabled)


Configuring the app is covered in detail in the [getting started guide](https://discord.com/developers/docs/getting-started).

### Setup project

First clone the project:
```
git clone https://github.com/discord/discord-example-app.git
```

Then navigate to its directory and install dependencies:
```
cd discord-example-app
npm install
```
### Get app credentials

Fetch the credentials from your app's settings and add them to a `.env` file (see `.env.sample` for an example). You'll need your app ID (`APP_ID`), bot token (`DISCORD_TOKEN`), and public key (`PUBLIC_KEY`).

Fetching credentials is covered in detail in the [getting started guide](https://discord.com/developers/docs/getting-started).

> 🔑 Environment variables can be added to the `.env` file in Glitch or when developing locally, and in the Secrets tab in Replit (the lock icon on the left).

### Install slash commands

The commands for the example app are set up in `commands.js`. All of the commands in the `ALL_COMMANDS` array at the bottom of `commands.js` will be installed when you run the `register` command configured in `package.json`:

```
npm run register
```

### Run the app

After your credentials are added, go ahead and run the app:

```
node app.js
```

> ⚙️ A package [like `nodemon`](https://github.com/remy/nodemon), which watches for local changes and restarts your app, may be helpful while locally developing.

If you aren't following the [getting started guide](https://discord.com/developers/docs/getting-started), you can move the contents of `examples/app.js` (the finished `app.js` file) to the top-level `app.js`.

### Set up interactivity

The project needs a public endpoint where Discord can send requests. To develop and test locally, you can use something like [`ngrok`](https://ngrok.com/) to tunnel HTTP traffic.

Install ngrok if you haven't already, then start listening on port `3000`:

```
ngrok http 3000
```

You should see your connection open:

```
Tunnel Status                 online
Version                       2.0/2.0
Web Interface                 http://127.0.0.1:4040
Forwarding                    https://1234-someurl.ngrok.io -> localhost:3000

Connections                  ttl     opn     rt1     rt5     p50     p90
                              0       0       0.00    0.00    0.00    0.00
```

Copy the forwarding address that starts with `https`, in this case `https://1234-someurl.ngrok.io`, then go to your [app's settings](https://discord.com/developers/applications).

On the **General Information** tab, there will be an **Interactions Endpoint URL**. Paste your ngrok address there, and append `/interactions` to it (`https://1234-someurl.ngrok.io/interactions` in the example).

Click **Save Changes**, and your app should be ready to run 🚀

## Ask the local Ollama model

This app includes an `/ask` slash command that sends the prompt to Ollama and posts the model's reply in Discord. By default it uses `llama3.2:1b` at `http://127.0.0.1:11434`, a smaller model intended to respond faster on local hardware. Smaller models may give less capable answers than larger models. Set `APP_ID`, `DISCORD_TOKEN`, and `PUBLIC_KEY` in `.env`, then run `npm run register` to install the slash commands and `npm start` to serve interactions. Keep Ollama, this app, and your configured HTTPS tunnel running; set the Discord Interactions Endpoint URL to your tunnel URL ending in `/interactions`.

The same Ollama-backed endpoint also serves the website chat at `/api/chat`. Set `WEB_ORIGIN` to the exact HTTPS origin of the website. The chat endpoint allows up to 10 requests per IP per 15 minutes and limits prompt size. Keep Ollama bound to localhost; do not expose port `11434` publicly.

## Deploy the bot and model on an Oracle Cloud VM

The website can remain on Render while this app and Ollama run on the VM. Use a DNS name such as `assistant.example.com` pointed at the VM's public IP and configure Caddy or another reverse proxy to terminate HTTPS and proxy requests to the Node app. The Discord Interactions Endpoint URL must remain publicly reachable at `https://assistant.example.com/interactions`; OpenVPN is for private administration and must not be required for Discord or website visitors to reach HTTPS.

For this deployment, the public bot hostname is `bot.mashburnitai.com`, the VM IPv4 address is `38.46.226.73`, and the website origin is `https://mashburn-itsupport-consulting.onrender.com`.

1. Install a supported Node.js version, Ollama, and Caddy on the VM. Pull the model configured in `OLLAMA_MODEL`.
2. Clone the repository, enter `discord-example-app`, and run `npm ci`.
3. Copy `.env.sample` to `.env`. Set `APP_ID`, `DISCORD_TOKEN`, and `PUBLIC_KEY` from the Discord Developer Portal, and set `WEB_ORIGIN` to the website's exact origin (for example, `https://your-site.onrender.com`). Keep `.env` private and never commit it.
4. Configure Caddy to proxy `assistant.example.com` to the Node app's local port. Allow inbound TCP ports 80 and 443 in the Oracle network rules; keep the Node and Ollama ports closed to the public internet.
5. Start the app under a service manager so it restarts after reboots. Run `npm run register` once to register the slash commands.
6. Set the Discord Developer Portal's Interactions Endpoint URL to `https://assistant.example.com/interactions`. Set the site's Render `CHAT_API_URL` environment variable to `https://assistant.example.com`, then redeploy the site.
7. Test `/health`, the `/ask` Discord command, and the website chat. The VM's `/health` endpoint confirms the Node service is reachable; it does not check Ollama.

You can change `OLLAMA_BASE_URL` or `OLLAMA_MODEL` in `.env` if your Ollama server or model uses a different value. Since this deployment runs Ollama and the bot on the same VM, the default `http://127.0.0.1:11434` is suitable.

## Other resources
- Read **[the documentation](https://discord.com/developers/docs/intro)** for in-depth information about API features.
- Browse the `examples/` folder in this project for smaller, feature-specific code examples
- Join the **[Discord Developers server](https://discord.gg/discord-developers)** to ask questions about the API, attend events hosted by the Discord API team, and interact with other devs.
- Check out **[community resources](https://discord.com/developers/docs/topics/community-resources#community-resources)** for language-specific tools maintained by community members.
