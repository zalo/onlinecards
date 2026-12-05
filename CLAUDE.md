# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Multiplayer card game table built on [PartyServer](https://github.com/cloudflare/partykit/tree/main/packages/partyserver) (Cloudflare Workers + Durable Objects, deployed with Wrangler; migrated from the defunct hosted PartyKit platform). Players connect via WebSocket to shared rooms and can drag, flip, deal, and sort cards on a virtual table. Optimized for mobile touch input.

The old PartyKit deployment (https://onlinecards.zalo.partykit.dev) no longer resolves.

## Commands

- `npm run dev` — `wrangler dev` for the card table (`wrangler.jsonc`) on http://localhost:8805
- `npm run deploy` — `wrangler deploy` the card table to Cloudflare Workers
- `npm run dev:tts` — `wrangler dev --config wrangler.tts.jsonc` for the TTS app (`src/tts/`) on http://localhost:8815 (page: `/tts.html`)
- `npm run deploy:tts` — `wrangler deploy --config wrangler.tts.jsonc`
- `npm run build:client` / `npm run build:client:tts` — esbuild the browser client to `public/dist/client.{js,css}`. Wrangler runs these automatically (`build.command` in each config) before dev/deploy and on changes under `src/`. Both apps write the same output files, so run only one dev server at a time.

Workers notes: each room is a `Main` Durable Object (`extends Server` from `partyserver`, `hibernate: false`). The binding must stay named `Main` because clients connect to `/parties/main/<room>` (`/party/<room>` is also routed). PhysX is an Emscripten module and must be created through `asWebEnvironment` (`src/web-env.js`), since workerd exposes `process.versions.node`. `onMessage` is `(connection, message)` in partyserver (PartyKit had the arguments the other way round).

No test runner or linter is configured.

## Architecture

Client-server model over WebSockets. Three source files carry all logic:

- **`src/server.js`** — `Main` class (partyserver `Server`) plus the Worker `fetch` entry point. Owns authoritative game state (deck, players, card positions/visibility). Broadcasts at 30Hz with a hybrid update strategy: full state every 30 frames, partial (dirty-flagged) updates otherwise. Handles all message types from clients.
- **`src/client.js`** — `CardGame` class. Renders cards/cursors/UI as DOM elements on a fixed 380×500 viewport. Manages pointer input (drag, double-tap flip, selection box). Interpolates positions with exponential decay smoothing. Sends cursor/card/selection messages to server.
- **`src/lap.js`** — Jonker-Volgenant Linear Assignment Problem solver. Used to optimally sort cards in a player's hand, minimizing total movement distance.

## Networking Protocol

Messages from client to server: `cursor`, `selection`, `endSelection`, `deselect`, `cardFlip`, `card`, `cardAll`, `name`, `chat`, `reset`, `sortSuit`, `sortRank`.

Server broadcasts: `fullupdate` (complete state) and `partialupdate` (only entities with `needsUpdate` flag set).

Room isolation via `?room=<id>` query parameter (defaults to "global").

## Key Concepts

- **Card visibility**: Cards dragged below y=350 become private to that player (`visibleOnlyTo` field). Above that threshold, cards are visible to all.
- **Partial updates**: Each player and card has a `needsUpdate` boolean. Only dirty entities are included in partial broadcasts. Full updates reset all flags.
- **Type checking**: JavaScript with JSDoc annotations and `@ts-check`. TypeScript strict mode is enabled in `tsconfig.json` with `checkJs: true` — no `.ts` files, but type errors are caught.
- **Card images**: SVG files in `public/cards/`, named by suit and value (e.g., `HEART-10.svg`, `CLUB-1.svg` for ace).

## Planned Work (from README)

- Refactor monolithic client/server files
- Discord Activity integration
- Card rotation and physics-based movement
- Auto-publish via GitHub Actions
- Additional games (Palace, One-Night Ultimate Werewolf)
