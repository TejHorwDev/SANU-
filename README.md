# SANU (`INDRA BOT`)

Modular Discord bot foundation built with **Node.js**, **TypeScript**, and **discord.js v14**.

## How the Bot Works

1. **Configuration (`src/config/env.ts`)**: Loads `.env` and validates credentials (`DISCORD_TOKEN`, `DISCORD_CLIENT_ID`, optional `DISCORD_GUILD_ID`) with Zod before startup.
2. **Client & Intents (`src/client.ts`)**: Creates the `BotClient` with typed command and cooldown registries (`src/types/bot.ts`).
3. **Commands (`src/commands/`)**: Modular slash commands exported via `src/commands/index.ts` and validated/registered by `src/loaders/commandLoader.ts`.
4. **Events (`src/events/`)**: Typed Discord gateway handlers (`clientReady`, `interactionCreate`) bound via `src/loaders/eventLoader.ts`.
5. **Services (`src/services/`)**: Business logic layer kept separate from Discord transport handlers so features can scale cleanly.

## Setup

1. Open [Discord Developer Portal](https://discord.com/developers/applications) and select **SANU**.
2. Copy your **Application ID** (`General Information`) and **Bot Token** (`Bot` tab).
3. Invite the bot to your test server (`OAuth2 -> URL Generator`, scopes: `bot` + `applications.commands`).
4. Fill in `.env`:
   - `DISCORD_TOKEN`
   - `DISCORD_CLIENT_ID`
   - `DISCORD_GUILD_ID` (optional, recommended during dev for instant slash command updates)
5. Register slash commands and start the bot:

```bash
npm run deploy
npm run dev
```

## Available Scripts

- `npm run dev` — Run with live reload (`tsx watch`)
- `npm run deploy` — Register slash commands (guild-scoped if `DISCORD_GUILD_ID` is set, else global)
- `npm run deploy:global` — Register slash commands globally
- `npm run typecheck` — Run TypeScript type checking (`tsc --noEmit`)
- `npm run build` — Compile TypeScript to `dist/`
- `npm start` — Run compiled build (`node dist/index.js`)
- `npm test` — Run unit tests (`vitest run`)
