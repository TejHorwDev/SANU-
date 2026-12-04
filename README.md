# SANU (`INDRA BOT`)

Modular Discord bot built with **Node.js**, **TypeScript**, **discord.js v14 (Components V2)**, and **PostgreSQL (Supabase / Neon)**.

## Current Phase Implemented: Phase 1
- **PostgreSQL + Drizzle ORM (`src/db/`):** Idempotent schema for guild config, managed panels, shop products, guides, tickets, client orders, reviews, and music settings.
- **Server Sync (`/setup`):**
  - `/setup auto-detect` — Matches your existing Discord channels (`ADMIN-COMMANDS`, `WELCOME`, `RULES`, `WEBSITES-LINKS`, `ANNOUNCEMENT`, `PAYMENT-PROOF`, `CLIENT-REVIEW`, `SHOP SECTION`, `STUFFS`, `TICKET`, `CLIENT-CHAT`, `CLIENT SUPPORT`, `PUBLIC VOICE`) and roles (`@</> MEMBERS`, `@Client`, `@Staff`).
  - `/setup channel` — Map any channel slot manually.
  - `/setup role` — Set Member, Client, or Staff roles.
  - `/setup view` — View all current mappings and DB connection status.
  - `/setup preview-card` — Preview a live Components V2 card layout.
- **Components V2 Engine (`src/utils/cardBuilder.ts`, `src/services/panelService.ts`):** Builds stacked containers, accent bars, media galleries, sections, dividers, and action rows, plus edits existing panel messages in place.
- **Render Health Server (`src/server/health.ts`):** Exposes `GET /health` when enabled or in production.

## Setup

1. Open [Discord Developer Portal](https://discord.com/developers/applications) and select **SANU**.
2. Fill in `.env`:
   - `DISCORD_TOKEN`
   - `DISCORD_CLIENT_ID`
   - `DISCORD_GUILD_ID` (optional, recommended for instant dev slash-command sync)
   - `DATABASE_URL` (Supabase Session Pooler or Neon Postgres URL)
3. Deploy commands and start:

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
- `npm test` — Run unit & PostgreSQL integration tests (`vitest run`)
