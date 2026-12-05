// @ts-check
/**
 * TTS PartyServer (Cloudflare Workers Durable Object) - Hosts a Lua scripting runtime that executes
 * Tabletop Simulator game saves with full API compatibility.
 */

import { Server, getServerByName, routePartykitRequest } from "partyserver";
import { LuaRuntime } from "./lua-runtime.js";
import { loadSaveFile } from "./save-loader.js";
import { createTTSObject, generateGUID, pushTTSObject } from "./api/object.js";
import { encodeFullUpdate, encodePartialUpdate } from "./protocol.js";
import { lua, to_luastring } from "./fengari-slim.js";
import { pushTTSPlayer } from "./api/player.js";
import { loadWorkshopMod, parseWorkshopId, extractAssetUrls } from "./workshop.js";
import { PhysicsWorld } from "./physics.js";

/**
 * @typedef {import("./api/object.js").TTSObject} TTSObject
 * @typedef {import("./api/player.js").TTSPlayer} TTSPlayer
 */

// Player color assignment order
const PLAYER_COLORS = [
  "White", "Red", "Orange", "Yellow", "Green",
  "Teal", "Blue", "Purple", "Pink", "Brown"
];

export class Main extends Server {
  // Lua runtime, physics and the game loop live in memory, so never hibernate.
  static options = { hibernate: false };

  /** @param {DurableObjectState} ctx @param {any} env */
  constructor(ctx, env) {
    super(ctx, env);

    /** @type {Map<string, TTSObject>} */
    this.objects = new Map();

    /** @type {Map<string, TTSPlayer>} */
    this.players = new Map();

    /** @type {LuaRuntime | null} */
    this.lua = null;

    /** @type {PhysicsWorld} */
    this.physics = new PhysicsWorld();

    /** @type {string[]} */
    this.pendingMessages = [];

    /** @type {number} */
    this.frameCount = 0;

    /** @type {any} */
    this.updateInterval = null;

    /** @type {boolean} */
    this.gameLoaded = false;

    /** @type {number} */
    this.nextColorIndex = 0;

    /** @type {object} */
    this.saveMetadata = {};
  }

  /**
   * Initialize the Lua runtime with game state callbacks.
   */
  _initLua() {
    const self = this;
    this.lua = new LuaRuntime({
      getObject: (guid) => self.objects.get(guid),
      getAllObjects: () => [...self.objects.values()],
      addObject: (obj) => {
        self.objects.set(obj.guid, obj);
        obj.needsUpdate = true;
      },
      removeObject: (guid) => {
        const obj = self.objects.get(guid);
        if (obj) {
          self.lua?.removeObjectScript(guid);
          self.objects.delete(guid);
          // Fire destroy event
          self.lua?.events.callGlobal("onObjectDestroy", [
            (L) => pushTTSObject(L, obj)
          ]);
        }
      },
      fireEvent: (event, args) => {
        // Fire on global script
        const argPushers = args.map(arg => {
          if (typeof arg === "string") return (L) => lua.lua_pushliteral(L, arg);
          if (typeof arg === "number") return (L) => lua.lua_pushnumber(L, arg);
          if (typeof arg === "boolean") return (L) => lua.lua_pushboolean(L, arg);
          if (arg && arg.guid) return (L) => pushTTSObject(L, arg);
          return (L) => lua.lua_pushnil(L);
        });
        self.lua?.events.callGlobal(event, argPushers);
      },
      broadcast: (msg, tint) => {
        self.pendingMessages.push(msg);
      },
      broadcastToColor: (msg, color, tint) => {
        // Find the player with this color and send directly
        for (const [id, player] of self.players) {
          if (player.color === color) {
            self.pendingMessages.push(`[${color}] ${msg}`);
            break;
          }
        }
      },
      getSeatedPlayers: () => {
        return [...self.players.values()].filter(p => p.seated).map(p => p.color);
      },
      getPlayers: () => self.players,
      sendToPlayer: (msg, playerColor) => {
        self.pendingMessages.push(`[${playerColor}] ${msg}`);
      },
    });
  }

  /**
   * Load a TTS save file and initialize the game.
   * @param {string|object} saveData
   */
  _loadGame(saveData) {
    const result = loadSaveFile(saveData);
    this.saveMetadata = result.metadata;

    // Clear existing state
    this.objects.clear();
    this.lua?.objectEnvs.clear();
    // Remove all physics bodies
    for (const guid of this.physics.bodies.keys()) {
      this.physics.removeBody(guid);
    }

    // Add all objects and create physics bodies
    for (const obj of result.objects) {
      this.objects.set(obj.guid, obj);
      // Create physics bodies for non-zone objects
      if (!obj.type.includes("Trigger") && !obj.type.includes("Zone") &&
          obj.type !== "HandTrigger" && obj.type !== "FogOfWar" &&
          this.physics.initialized) {
        this.physics.createBody(obj);
      }
    }

    // Load global script
    if (result.globalScript) {
      this.lua?.loadGlobalScript(result.globalScript);
    }

    // Load object scripts
    for (const obj of result.objects) {
      if (obj.script_code) {
        this.lua?.loadObjectScript(obj);
      }
      // Also load scripts for contained objects
      for (const contained of obj.containedObjects) {
        if (contained.script_code) {
          this.lua?.loadObjectScript(contained);
        }
      }
    }

    // Fire onLoad events
    this.lua?.fireOnLoad(result.globalScriptState, result.objectScriptStates);

    this.gameLoaded = true;
    console.log(`[TTS] Game loaded: ${result.metadata.saveName || "Untitled"} with ${result.objects.length} objects`);
  }

  /**
   * Load a mod from the Steam Workshop by URL or ID.
   * @param {string} input - Workshop URL or ID
   * @param {any} connection - The requesting connection (for status messages)
   */
  async _loadFromWorkshop(input, connection) {
    const sendStatus = (msg) => {
      connection.send(JSON.stringify({ type: "workshopStatus", message: msg }));
      this.pendingMessages.push(msg);
    };

    try {
      sendStatus(`Loading Workshop mod: ${input}...`);

      const result = await loadWorkshopMod(input);
      if (!result) {
        sendStatus("Failed to load Workshop mod. Check the URL/ID and try again.");
        return;
      }

      sendStatus(`Downloaded: "${result.details.title}"`);

      // Debug: log the save structure
      const objStates = result.saveData.ObjectStates || [];
      for (const os of objStates) {
        console.log(`[Workshop] Object: Name=${os.Name} Nickname=${os.Nickname} GUID=${os.GUID} CustomDeck=${!!os.CustomDeck} CustomImage=${!!os.CustomImage} Contained=${os.ContainedObjects?.length || 0}`);
      }

      // Extract and log asset info
      const assets = extractAssetUrls(result.saveData);
      if (assets.total > 0) {
        sendStatus(`Assets: ${assets.images.length} images, ${assets.meshes.length} meshes, ${assets.assetBundles.length} bundles`);
      }

      // Load the game
      this._loadGame(result.saveData);

      sendStatus(`Loaded "${result.details.title}" with ${this.objects.size} objects`);

      // Broadcast full state to all players
      const fullState = encodeFullUpdate([...this.objects.values()], this.players);
      this.broadcast(fullState);

      // Send asset manifest to all clients for preloading
      this.broadcast(JSON.stringify({
        type: "workshopLoaded",
        title: result.details.title,
        previewUrl: result.details.previewUrl,
        assets,
      }));
    } catch (e) {
      console.error("[TTS] Workshop load error:", e);
      sendStatus(`Workshop error: ${e.message || "Unknown error"}`);
    }
  }

  /**
   * Create a default game with a standard 52-card deck.
   */
  _loadDefaultGame() {
    const suits = ["Spades", "Hearts", "Diamonds", "Clubs"];
    const faceNames = { 11: "-JACK", 12: "-QUEEN", 13: "-KING" };
    const containedCards = [];

    for (let suitIdx = 0; suitIdx < suits.length; suitIdx++) {
      for (let value = 1; value <= 13; value++) {
        const suitName = suits[suitIdx].toUpperCase().slice(0, -1); // SPADE, HEART, etc.
        const suffix = faceNames[value] || "";
        containedCards.push(createTTSObject({
          guid: generateGUID(),
          type: "Card",
          name: `${getValueName(value)} of ${suits[suitIdx]}`,
          cardId: suitIdx * 100 + value,
          customDeck: {
            [String(suitIdx)]: {
              FaceURL: `/cards/${suitName}-${value}${suffix}.svg`,
              BackURL: `/cards/BACK.jpg`,
              NumWidth: 1,
              NumHeight: 1,
              BackIsHidden: true,
            }
          },
        }));
      }
    }

    const deck = createTTSObject({
      guid: generateGUID(),
      type: "Deck",
      name: "Standard Deck",
      position: { x: 0, y: 1, z: 0 },
      containedObjects: containedCards,
    });

    this.objects.set(deck.guid, deck);
    if (this.physics.initialized) {
      this.physics.createBody(deck);
    }
    this.gameLoaded = true;
    console.log("[TTS] Default 52-card deck loaded");
  }

  /**
   * Start the 60Hz game loop.
   */
  _startGameLoop() {
    if (this.updateInterval) return;
    const targetDt = 1 / 60;
    let lastTime = Date.now();

    this.updateInterval = setInterval(() => {
      const now = Date.now();
      const dt = (now - lastTime) / 1000;
      lastTime = now;

      try {
        // Step physics simulation
        if (this.physics.initialized) {
          this.physics.step();
          this.physics.syncToObjects(this.objects);
        }

        // Update Lua runtime
        if (this.lua) {
          this.lua.update(Math.min(dt, 0.05));
        }

        // Process smooth movement (for objects without physics bodies)
        for (const obj of this.objects.values()) {
          if (obj.smooth_move_target) {
            const t = obj.smooth_move_target;
            const speed = 8; // units per second
            const dx = t.x - obj.position.x, dy = t.y - obj.position.y, dz = t.z - obj.position.z;
            const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
            if (dist < 0.01) {
              obj.position = { ...t };
              obj.smooth_move_target = null;
            } else {
              const step = Math.min(speed * dt, dist);
              const s = step / dist;
              obj.position.x += dx * s;
              obj.position.y += dy * s;
              obj.position.z += dz * s;
            }
            obj.needsUpdate = true;
          }
          if (obj.smooth_rotate_target) {
            const t = obj.smooth_rotate_target;
            const speed = 360; // degrees per second
            const dx = t.x - obj.rotation.x, dy = t.y - obj.rotation.y, dz = t.z - obj.rotation.z;
            const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
            if (dist < 0.5) {
              obj.rotation = { ...t };
              obj.smooth_rotate_target = null;
            } else {
              const step = Math.min(speed * dt, dist);
              const s = step / dist;
              obj.rotation.x += dx * s;
              obj.rotation.y += dy * s;
              obj.rotation.z += dz * s;
            }
            obj.needsUpdate = true;
          }
        }

        // Broadcast state
        this.frameCount++;
        const objects = [...this.objects.values()];
        const messages = this.pendingMessages.splice(0);

        let data;
        if (this.frameCount % 30 === 0) {
          data = encodeFullUpdate(objects, this.players, messages);
        } else {
          data = encodePartialUpdate(objects, this.players, messages);
        }

        if (data) {
          this.broadcast(data);
        }
      } catch (e) {
        console.error("[TTS] Game loop error:", e);
      }
    }, targetDt * 1000);
  }

  _stopGameLoop() {
    if (this.updateInterval) {
      clearInterval(this.updateInterval);
      this.updateInterval = null;
    }
  }

  /**
   * Assign a player color to a new connection.
   * @returns {string}
   */
  _assignPlayerColor() {
    const usedColors = new Set([...this.players.values()].map(p => p.color));
    for (const color of PLAYER_COLORS) {
      if (!usedColors.has(color)) return color;
    }
    return "Grey"; // spectator
  }

  // === PartyServer lifecycle ===

  /**
   * HTTP request handler — proxies external asset URLs to avoid CORS issues.
   * Usage: GET /parties/main/<room>?asset=<encoded-url>
   */
  async onRequest(req) {
    console.log(`[Proxy] onRequest called: ${req.method} ${req.url}`);
    const url = new URL(req.url);
    const assetUrl = url.searchParams.get("asset");

    if (!assetUrl) {
      return new Response("Missing ?asset= parameter", { status: 400 });
    }

    // Only proxy safe domains (Steam Cloud, imgur, etc.)
    const allowed = [
      "steamusercontent.com", "cdn.steamusercontent.com",
      "imgur.com", "i.imgur.com",
      "steamcommunity.com", "sharecg.com",
      "dl.dropboxusercontent.com", "raw.githubusercontent.com",
    ];
    let hostname;
    try {
      hostname = new URL(assetUrl).hostname;
    } catch {
      return new Response("Invalid URL", { status: 400 });
    }
    // Match exact domain or any subdomain (e.g. cloud-3.steamusercontent.com)
    const domainAllowed = allowed.some(d => hostname === d || hostname.endsWith("." + d));
    if (!domainAllowed) {
      console.log(`[Proxy] Blocked domain: ${hostname}`);
      return new Response("Domain not allowed: " + hostname, { status: 403 });
    }

    try {
      // Rewrite old cloud-N.steamusercontent.com to cdn.steamusercontent.com (has valid TLS)
      // Then upgrade http -> https where possible
      let fetchUrl = assetUrl
        .replace(/cloud-\d+\.steamusercontent\.com/, "cdn.steamusercontent.com")
        .replace(/^http:\/\//, "https://");
      console.log(`[Proxy] Fetching: ${fetchUrl}`);
      const resp = await fetch(fetchUrl);
      console.log(`[Proxy] Upstream: ${resp.status} ${resp.headers.get("content-type")}`);
      if (!resp.ok) {
        return new Response("Upstream error: " + resp.status, { status: resp.status });
      }
      const body = await resp.arrayBuffer();
      const contentType = resp.headers.get("content-type") || "application/octet-stream";
      return new Response(body, {
        headers: {
          "Content-Type": contentType,
          "Access-Control-Allow-Origin": "*",
          "Cache-Control": "public, max-age=86400",
        },
      });
    } catch (e) {
      console.error(`[Proxy] Error: ${e.message}`);
      return new Response("Proxy error: " + e.message, { status: 502 });
    }
  }

  async onConnect(connection, ctx) {
    const color = this._assignPlayerColor();

    /** @type {TTSPlayer} */
    const player = {
      color,
      steam_name: `Player`,
      steam_id: connection.id,
      admin: this.players.size === 0, // first player is host
      host: this.players.size === 0,
      promoted: false,
      seated: color !== "Grey",
      blindfolded: false,
      lift_height: 0.5,
      team: "",
      pointer_position: { x: 0, y: 0, z: 0 },
      pointer_rotation: 0,
      connectionId: connection.id,
    };

    this.players.set(color, player);

    // Initialize physics if not yet done (async)
    if (!this.physics.initialized) {
      await this.physics.init();
    }

    // Initialize Lua if not yet done
    if (!this.lua) {
      this._initLua();
    }

    // Load default game if nothing loaded yet
    if (!this.gameLoaded) {
      this._loadDefaultGame();
    }

    // Start game loop if not running
    this._startGameLoop();

    // Send initial state to this player
    const fullState = encodeFullUpdate([...this.objects.values()], this.players);
    connection.send(fullState);

    // Also send their assigned color
    connection.send(JSON.stringify({ type: "init", color, id: connection.id }));

    // Fire Lua event
    if (this.lua) {
      this.lua.fireEvent("onPlayerConnect", [
        (L) => {
          // Push the player object
          pushTTSPlayer(L, player);
        }
      ]);
    }

    console.log(`[TTS] Player connected: ${color} (${connection.id})`);
  }

  onClose(connection) {
    // Find player by connection ID
    let disconnectedColor = null;
    for (const [color, player] of this.players) {
      if (player.connectionId === connection.id) {
        disconnectedColor = color;
        break;
      }
    }

    if (disconnectedColor) {
      const player = this.players.get(disconnectedColor);
      this.players.delete(disconnectedColor);

      // Release physics grabs and held objects
      this.physics.release(disconnectedColor);
      for (const obj of this.objects.values()) {
        if (obj.held_by_color === disconnectedColor) {
          obj.held_by_color = null;
          obj.needsUpdate = true;
        }
      }

      // Fire Lua event
      if (this.lua && player) {
        this.lua.fireEvent("onPlayerDisconnect", [
          (L) => pushTTSPlayer(L, player),
        ]);
      }

      console.log(`[TTS] Player disconnected: ${disconnectedColor}`);
    }

    // Stop game loop if no players
    if (this.players.size === 0) {
      this._stopGameLoop();
    }
  }

  onMessage(connection, message) {
    try {
      const data = JSON.parse(/** @type {string} */ (message));
      this._handleMessage(data, connection);
    } catch (e) {
      console.error("[TTS] Message parse error:", e);
    }
  }

  /**
   * @param {any} data
   * @param {any} connection
   */
  _handleMessage(data, connection) {
    // Find player color for this connection
    let playerColor = null;
    for (const [color, player] of this.players) {
      if (player.connectionId === connection.id) {
        playerColor = color;
        break;
      }
    }
    if (!playerColor) return;

    const player = this.players.get(playerColor);
    if (!player) return;

    switch (data.type) {
      case "cursor": {
        player.pointer_position = data.position || { x: 0, y: 0, z: 0 };
        player.pointer_rotation = data.rotation || 0;
        break;
      }

      case "grab": {
        const obj = this.objects.get(data.guid);
        if (obj && !obj.locked && obj.interactable && !obj.held_by_color) {
          obj.held_by_color = playerColor;
          obj.needsUpdate = true;
          // Attach physics grab joint
          this.physics.grab(playerColor, data.guid, player.pointer_position);
          // Fire Lua events
          this.lua?.fireEvent("onObjectPickUp", [
            (L) => lua.lua_pushliteral(L, playerColor),
            (L) => pushTTSObject(L, obj),
          ]);
          this.lua?.fireObjectEvent(obj.guid, "onPickUp", [
            (L) => lua.lua_pushliteral(L, playerColor),
          ]);
        }
        break;
      }

      case "release": {
        // Release physics grab
        const releasedGuids = this.physics.release(playerColor);
        for (const obj of this.objects.values()) {
          if (obj.held_by_color === playerColor) {
            obj.held_by_color = null;
            obj.needsUpdate = true;
            // Fire Lua events
            this.lua?.fireEvent("onObjectDrop", [
              (L) => lua.lua_pushliteral(L, playerColor),
              (L) => pushTTSObject(L, obj),
            ]);
            this.lua?.fireObjectEvent(obj.guid, "onDrop", [
              (L) => lua.lua_pushliteral(L, playerColor),
            ]);
          }
        }
        break;
      }

      case "move": {
        // Move physics grab anchor (D6 joint follows via spring drive)
        if (data.position) {
          this.physics.move(playerColor, data.position);
        }
        break;
      }

      case "flip": {
        const obj = this.objects.get(data.guid);
        if (obj && obj.interactable) {
          obj.is_face_down = !obj.is_face_down;
          obj.rotation.z = obj.is_face_down ? 180 : 0;
          obj.needsUpdate = true;
          // Fire events
          this.lua?.fireEvent("onObjectRotate", [
            (L) => pushTTSObject(L, obj),
            (L) => lua.lua_pushnumber(L, 0), // spin
            (L) => lua.lua_pushnumber(L, obj.is_face_down ? 1 : 0), // flip
            (L) => lua.lua_pushliteral(L, playerColor),
            (L) => lua.lua_pushnumber(L, 0), // old_spin
            (L) => lua.lua_pushnumber(L, obj.is_face_down ? 0 : 1), // old_flip
          ]);
        }
        break;
      }

      case "shuffle": {
        const obj = this.objects.get(data.guid);
        if (obj && (obj.type === "Deck" || obj.type === "Bag")) {
          for (let i = obj.containedObjects.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [obj.containedObjects[i], obj.containedObjects[j]] =
              [obj.containedObjects[j], obj.containedObjects[i]];
          }
          obj.needsUpdate = true;
          this.lua?.fireEvent("onObjectRandomize", [
            (L) => pushTTSObject(L, obj),
            (L) => lua.lua_pushliteral(L, playerColor),
          ]);
        }
        break;
      }

      case "deal": {
        const obj = this.objects.get(data.guid);
        if (obj && obj.type === "Deck" && obj.containedObjects.length > 0) {
          const count = data.count || 1;
          for (let i = 0; i < count && obj.containedObjects.length > 0; i++) {
            const cardData = obj.containedObjects.pop();
            if (cardData) {
              // Ensure dealt objects from decks are Cards, inherit deck's CustomDeck and scale
              const card = createTTSObject({
                ...cardData,
                type: "Card",
                customDeck: cardData.customDeck || obj.customDeck || null,
                scale: { ...obj.scale },
                position: {
                  x: obj.position.x + 2 + i * 1.5 * obj.scale.x,
                  y: obj.position.y,
                  z: obj.position.z + 2 * obj.scale.z,
                },
                rotation: { x: 0, y: 0, z: 0 },
                is_face_down: false,
              });
              this.objects.set(card.guid, card);
              // Create physics body and fling the card
              if (this.physics.initialized) {
                this.physics.createBody(card);
                this.physics.setVelocity(card.guid, {
                  x: 3 + Math.random() * 2,
                  y: 1.5,
                  z: 2 + Math.random(),
                });
              }
            }
          }
          // Check if deck should collapse to single card
          if (obj.containedObjects.length === 1) {
            const lastCard = obj.containedObjects[0];
            const remainder = createTTSObject({
              ...lastCard,
              type: "Card",
              customDeck: lastCard.customDeck || obj.customDeck || null,
              scale: { ...obj.scale },
              position: { ...obj.position },
              rotation: { ...obj.rotation },
            });
            this.objects.set(remainder.guid, remainder);
            this.objects.delete(obj.guid);
          } else {
            obj.needsUpdate = true;
          }
        }
        break;
      }

      case "chat": {
        const msg = data.message || "";
        // Fire Lua event (can be suppressed)
        const result = this.lua?.fireEvent("onChat", [
          (L) => lua.lua_pushliteral(L, msg),
          (L) => pushTTSPlayer(L, player),
        ]);
        if (result !== false) {
          this.pendingMessages.push(`${player.steam_name}: ${msg}`);
        }
        break;
      }

      case "name": {
        player.steam_name = data.name || "Player";
        break;
      }

      case "loadSave": {
        if (data.data) {
          this._loadGame(data.data);
          // Broadcast full state to all
          const fullState = encodeFullUpdate([...this.objects.values()], this.players);
          this.broadcast(fullState);
        }
        break;
      }

      case "loadWorkshop": {
        const input = data.url || data.id || "";
        this._loadFromWorkshop(input, connection);
        break;
      }

      case "reset": {
        // Reload current game
        if (this.gameLoaded) {
          // Collect all cards back into decks, reset positions
          this.pendingMessages.push("Game reset");
        }
        break;
      }
    }
  }
}

/**
 * @param {number} value
 */
function getValueName(value) {
  const names = {
    1: "Ace", 2: "Two", 3: "Three", 4: "Four", 5: "Five",
    6: "Six", 7: "Seven", 8: "Eight", 9: "Nine", 10: "Ten",
    11: "Jack", 12: "Queen", 13: "King"
  };
  return names[value] || String(value);
}

export default {
  /**
   * Static assets in `public/` are served before the Worker runs. Everything
   * else lands here: `/parties/main/<room>` (what PartySocket connects to) and
   * the PartyKit-style alias `/party/<room>` both route to the room's
   * Durable Object.
   * @param {Request} request @param {any} env
   */
  async fetch(request, env) {
    const url = new URL(request.url);
    const match = url.pathname.match(/^\/party\/([^/]+)\/?$/);
    if (match) {
      const stub = await getServerByName(env.Main, decodeURIComponent(match[1]));
      return stub.fetch(request);
    }
    return (await routePartykitRequest(request, env)) || new Response("Not found", { status: 404 });
  },
};
