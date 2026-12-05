# 🃏 [onlinecards](https://onlinecards.zalo.partykit.dev)

A multiplayer card game playing interface designed for phones using Partykit, inspired by Tabletop Simulator.

![Card Game](./public/CardGame.gif)

### TODO:
    - Refactor code (currently all in client.js + server.js)
    - Add Discord Activity Integration
    - Polish up the UI for different screen formfactors
    - Add card rotation and more physically based movement (throwing?)
    - Auto-publish via Github Action?
    - Add More Games? (Palace?  One-Night Ultimate Werewolf?)

### Development Instructions:
This is a [PartyServer](https://github.com/cloudflare/partykit/tree/main/packages/partyserver) project running on [Cloudflare Workers](https://developers.cloudflare.com/workers/) (Durable Objects), developed and deployed with [Wrangler](https://developers.cloudflare.com/workers/wrangler/). It was migrated from the (now defunct) hosted PartyKit platform.

[`server.js`](./src/server.js) is the server-side code (one Durable Object per room), which is responsible for handling WebSocket events and HTTP requests. [`client.js`](./src/client.js) is the client-side code, which connects to the server and listens for events. Wrangler bundles the client into `public/dist/client.js` with esbuild before every dev/deploy run (see `build` in [`wrangler.jsonc`](./wrangler.jsonc)).

You can start developing by running `npm install` and then `npm run dev` and opening [http://localhost:8805](http://localhost:8805) in your browser. When you're ready, you can deploy your application to Cloudflare with `npm run deploy` (needs `npx wrangler login` once).

The repo also contains a second app, a Tabletop Simulator runtime ([`src/tts/`](./src/tts), config in [`wrangler.tts.jsonc`](./wrangler.tts.jsonc)): `npm run dev:tts` serves it on [http://localhost:8815/tts.html](http://localhost:8815/tts.html) and `npm run deploy:tts` deploys it. Both apps build their client to the same `public/dist/client.js`, so run only one dev server at a time.

Clients connect to `/parties/main/<room>` on the same host that serves the page (`/party/<room>` also works).
