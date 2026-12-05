/* eslint-env browser */
// @ts-check

import * as THREE from "three";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js";
import PartySocket from "partysocket";
import { decode } from "@msgpack/msgpack";
import { decodeObject, decodePlayer } from "./protocol.js";
import "./client-styles.css";

// ── Card dimensions (matching TTS proportions) ──
const CARD_W = 1.0, CARD_H = 0.02, CARD_D = 1.4;

// ── TTS Client ──

class TTSClient {
  constructor() {
    const params = new URLSearchParams(window.location.search);
    this.room = params.get("room") || "global";
    this.saveUrl = params.get("save") || null;
    this.workshopId = params.get("workshop") || null;

    /** @type {string|null} */
    this.myColor = null;
    this.myId = null;

    /** @type {Record<string, any>} */
    this.objects = {};
    /** @type {Record<string, any>} */
    this.players = {};
    /** @type {string[]} */
    this.chatLog = [];

    /** @type {Record<string, THREE.Mesh>} */
    this.meshes = {};
    /** @type {Record<string, THREE.Mesh>} */
    this.cursorMeshes = {};

    /** @type {string|null} */
    this.heldGuid = null;
    /** @type {{x:number,y:number,z:number}|null} */
    this.pointerWorldPos = null;
    this.lastTapTime = 0;

    this._setupScene();
    this._setupUI();
    this._connect();
    this._bindInput();
    this._animate();
  }

  // ── Scene ──

  _setupScene() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x070d09);

    this.camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.1, 100);
    this.camera.position.set(0, 12, 5);
    this.camera.lookAt(0, 0, 0);

    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    document.body.appendChild(this.renderer.domElement);

    // Lighting
    const main = new THREE.DirectionalLight(0xfff5e0, 3.0);
    main.position.set(1, 10, 2);
    main.castShadow = true;
    main.shadow.mapSize.set(2048, 2048);
    main.shadow.camera.near = 0.5;
    main.shadow.camera.far = 30;
    main.shadow.camera.left = -8; main.shadow.camera.right = 8;
    main.shadow.camera.top = 8; main.shadow.camera.bottom = -8;
    this.scene.add(main);

    const fill = new THREE.DirectionalLight(0xc8a84e, 1.2);
    fill.position.set(-3, 8, -1);
    this.scene.add(fill);

    const hemi = new THREE.HemisphereLight(0xfff8e8, 0x1a3a20, 1.5);
    this.scene.add(hemi);

    // Table surface
    const tableGeo = new THREE.BoxGeometry(8, 0.2, 6);
    const tableMat = new THREE.MeshStandardMaterial({ color: 0x1a6b35, roughness: 0.92, metalness: 0.05 });
    this.tableMesh = new THREE.Mesh(tableGeo, tableMat);
    this.tableMesh.position.set(0, -0.1, 0);
    this.tableMesh.receiveShadow = true;
    this.scene.add(this.tableMesh);

    // Raycaster for pointer
    this.raycaster = new THREE.Raycaster();
    this.pointerNDC = new THREE.Vector2();
    this.tablePlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

    // Texture loader and cache
    this.textureLoader = new THREE.TextureLoader();
    /** @type {Map<string, THREE.Texture>} */
    this.textureCache = new Map();

    // OBJ loader for custom models
    this.objLoader = new OBJLoader();
    /** @type {Map<string, THREE.Group>} */
    this.objCache = new Map();
    /** @type {Set<string>} */
    this.objLoading = new Set();

    this._onResize();
    window.addEventListener("resize", () => this._onResize());
  }

  _onResize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  // ── UI ──

  _setupUI() {
    // Chat log
    this.chatEl = document.createElement("div");
    this.chatEl.className = "tts-chat";
    document.body.appendChild(this.chatEl);

    // Control buttons
    const btnContainer = document.createElement("div");
    btnContainer.className = "tts-controls";

    const makeBtn = (label, handler) => {
      const btn = document.createElement("button");
      btn.className = "tts-btn";
      btn.textContent = label;
      btn.addEventListener("click", handler);
      btnContainer.appendChild(btn);
      return btn;
    };

    makeBtn("Load File", () => this._showLoadDialog());
    makeBtn("Workshop", () => this._showWorkshopDialog());
    makeBtn("Deal", () => this._dealFromDeck());
    makeBtn("Shuffle", () => this._shuffleDeck());
    makeBtn("Reset", () => this.conn.send(JSON.stringify({ type: "reset" })));

    document.body.appendChild(btnContainer);

    // Workshop URL input (hidden by default)
    this.workshopPanel = document.createElement("div");
    this.workshopPanel.className = "tts-workshop-panel";
    this.workshopPanel.style.display = "none";
    this.workshopPanel.innerHTML = `
      <div class="tts-workshop-title">Load Steam Workshop Mod</div>
      <input class="tts-workshop-input" placeholder="Workshop URL or ID (e.g. 2851498258)" />
      <div class="tts-workshop-btns">
        <button class="tts-btn tts-workshop-load">Load</button>
        <button class="tts-btn tts-workshop-cancel">Cancel</button>
      </div>
      <div class="tts-workshop-status"></div>
    `;
    document.body.appendChild(this.workshopPanel);

    const workshopInput = /** @type {HTMLInputElement} */ (this.workshopPanel.querySelector(".tts-workshop-input"));
    this.workshopPanel.querySelector(".tts-workshop-load")?.addEventListener("click", () => {
      const val = workshopInput.value.trim();
      if (val) this._loadWorkshop(val);
    });
    workshopInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        const val = workshopInput.value.trim();
        if (val) this._loadWorkshop(val);
      }
    });
    this.workshopPanel.querySelector(".tts-workshop-cancel")?.addEventListener("click", () => {
      this.workshopPanel.style.display = "none";
    });

    // Player list
    this.playerListEl = document.createElement("div");
    this.playerListEl.className = "tts-players";
    document.body.appendChild(this.playerListEl);

    // Name input
    this.nameInput = document.createElement("input");
    this.nameInput.className = "tts-name";
    this.nameInput.placeholder = "Your name";
    this.nameInput.value = "Player";
    this.nameInput.addEventListener("change", () => {
      this.conn.send(JSON.stringify({ type: "name", name: this.nameInput.value }));
    });
    document.body.appendChild(this.nameInput);

    // Chat input
    this.chatInput = document.createElement("input");
    this.chatInput.className = "tts-chat-input";
    this.chatInput.placeholder = "Chat...";
    this.chatInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && this.chatInput.value.trim()) {
        this.conn.send(JSON.stringify({ type: "chat", message: this.chatInput.value }));
        this.chatInput.value = "";
      }
    });
    document.body.appendChild(this.chatInput);

    // File input for save loading
    this.fileInput = document.createElement("input");
    this.fileInput.type = "file";
    this.fileInput.accept = ".json";
    this.fileInput.style.display = "none";
    this.fileInput.addEventListener("change", (e) => {
      const file = /** @type {HTMLInputElement} */ (e.target).files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (ev) => {
        try {
          const data = JSON.parse(/** @type {string} */ (ev.target?.result));
          this.conn.send(JSON.stringify({ type: "loadSave", data }));
        } catch (err) {
          console.error("Failed to parse save file:", err);
        }
      };
      reader.readAsText(file);
    });
    document.body.appendChild(this.fileInput);
  }

  _showLoadDialog() {
    this.fileInput.click();
  }

  _showWorkshopDialog() {
    this.workshopPanel.style.display = this.workshopPanel.style.display === "none" ? "block" : "none";
    if (this.workshopPanel.style.display === "block") {
      /** @type {HTMLInputElement} */ (this.workshopPanel.querySelector(".tts-workshop-input"))?.focus();
    }
  }

  /** @param {string} input - Workshop URL or ID */
  _loadWorkshop(input) {
    const statusEl = this.workshopPanel.querySelector(".tts-workshop-status");
    if (statusEl) statusEl.textContent = "Loading...";
    this.conn.send(JSON.stringify({ type: "loadWorkshop", url: input }));
  }

  _dealFromDeck() {
    // Find first deck object
    for (const [guid, obj] of Object.entries(this.objects)) {
      if (obj.type === "Deck" && obj.containedCount > 0) {
        this.conn.send(JSON.stringify({ type: "deal", guid, count: 1 }));
        return;
      }
    }
  }

  _shuffleDeck() {
    for (const [guid, obj] of Object.entries(this.objects)) {
      if (obj.type === "Deck") {
        this.conn.send(JSON.stringify({ type: "shuffle", guid }));
        return;
      }
    }
  }

  // ── Connection ──

  _connect() {
    // The Worker serves both this page and the WebSocket endpoint, so connect
    // back to whatever host the page was loaded from (works over LAN/proxies).
    // Also force wss:// when the page is served over HTTPS.
    const isSecure = window.location.protocol === "https:";
    this.conn = new PartySocket({
      host: window.location.host,
      room: this.room,
      protocol: isSecure ? "wss" : "ws",
    });
    this.conn.binaryType = "arraybuffer";
    this.conn.addEventListener("message", (e) => this._onMessage(e));
  }

  _onMessage(event) {
    if (typeof event.data === "string") {
      // JSON control message
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === "init") {
          this.myColor = msg.color;
          this.myId = msg.id;
          document.title = `TTS - ${msg.color}`;
          // Auto-load workshop mod from URL parameter
          if (this.workshopId) {
            this._loadWorkshop(this.workshopId);
            this.workshopId = null; // Only load once
          }
        } else if (msg.type === "workshopStatus") {
          // Update workshop panel status
          const statusEl = this.workshopPanel?.querySelector(".tts-workshop-status");
          if (statusEl) statusEl.textContent = msg.message || "";
        } else if (msg.type === "workshopLoaded") {
          // Workshop mod loaded successfully
          document.title = `TTS - ${msg.title || "Game"}`;
          if (this.workshopPanel) this.workshopPanel.style.display = "none";
        }
      } catch (e) {}
      return;
    }

    // Binary msgpack state update
    const data = decode(new Uint8Array(event.data));
    const isFullUpdate = data.t === 1;

    // Update objects
    if (data.o) {
      if (isFullUpdate) {
        // Mark all existing as stale
        const receivedGuids = new Set(Object.keys(data.o));
        for (const guid of Object.keys(this.objects)) {
          if (!receivedGuids.has(guid)) {
            this._removeObjectMesh(guid);
            delete this.objects[guid];
          }
        }
      }
      for (const [guid, arr] of Object.entries(data.o)) {
        const obj = decodeObject(guid, /** @type {any[]} */ (arr));
        const prev = this.objects[guid];
        if (prev) {
          // Interpolation targets
          obj._targetPos = { ...obj.position };
          obj._targetRot = { ...obj.rotation };
          obj._currentPos = prev._currentPos || { ...prev.position };
          obj._currentRot = prev._currentRot || { ...prev.rotation };
        } else {
          obj._targetPos = { ...obj.position };
          obj._targetRot = { ...obj.rotation };
          obj._currentPos = { ...obj.position };
          obj._currentRot = { ...obj.rotation };
        }
        this.objects[guid] = obj;
        this._ensureMesh(guid, obj);
      }
    }

    // Update players
    if (data.p) {
      for (const [color, arr] of Object.entries(data.p)) {
        this.players[color] = decodePlayer(color, /** @type {any[]} */ (arr));
      }
      this._updatePlayerList();
    }

    // Chat messages
    if (data.m && data.m.length > 0) {
      for (const msg of data.m) {
        this.chatLog.push(msg);
        if (this.chatLog.length > 50) this.chatLog.shift();
      }
      this._updateChat();
    }
  }

  // ── Mesh Management ──

  /**
   * Proxy external URLs through our server to avoid CORS issues.
   * Local URLs (starting with /) are returned as-is.
   * @param {string} url
   * @returns {string}
   */
  _proxyUrl(url) {
    if (!url || url.startsWith("/")) return url;
    if (url.startsWith("http")) {
      // Route through our server's asset proxy
      return `/parties/main/${this.room}?asset=${encodeURIComponent(url)}`;
    }
    return url;
  }

  /**
   * @param {string} url
   * @returns {THREE.Texture}
   */
  _getTexture(url) {
    if (this.textureCache.has(url)) return /** @type {THREE.Texture} */ (this.textureCache.get(url));
    const proxied = this._proxyUrl(url);
    const tex = this.textureLoader.load(proxied);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.textureCache.set(url, tex);
    return tex;
  }

  /**
   * @param {string} guid
   * @param {any} obj
   */
  _ensureMesh(guid, obj) {
    if (this.meshes[guid]) {
      this._updateMeshFromObj(guid, obj);
      return;
    }

    let mesh;
    switch (obj.type) {
      case "Card":
        mesh = this._createCardMesh(obj);
        break;
      case "Deck":
        mesh = this._createDeckMesh(obj);
        break;
      case "Die_6":
      case "Die_6_Rounded":
        mesh = this._createDieMesh(obj, 6);
        break;
      case "Die_4":
        mesh = this._createDieMesh(obj, 4);
        break;
      case "Die_8":
        mesh = this._createDieMesh(obj, 8);
        break;
      case "Die_10":
        mesh = this._createDieMesh(obj, 10);
        break;
      case "Die_12":
        mesh = this._createDieMesh(obj, 12);
        break;
      case "Die_20":
        mesh = this._createDieMesh(obj, 20);
        break;
      case "Custom_Tile":
      case "Custom_Token":
      case "Figurine_Custom":
        mesh = this._createCustomImageMesh(obj);
        break;
      case "Custom_Board":
        mesh = this._createCustomBoardMesh(obj);
        break;
      case "Custom_Model":
        mesh = this._createCustomModelPlaceholder(obj, guid);
        break;
      default:
        mesh = this._createGenericMesh(obj);
        break;
    }

    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.guid = guid;
    this.meshes[guid] = mesh;
    this.scene.add(mesh);
  }

  _createCardMesh(obj) {
    const geo = new THREE.BoxGeometry(CARD_W, CARD_H, CARD_D);

    // Try to resolve card face texture from customDeck
    let faceTex = null;
    if (obj.customDeck && obj.cardId !== null) {
      const deckIndex = Math.floor(obj.cardId / 100);
      const cardIndex = obj.cardId % 100;
      const deckDef = obj.customDeck[String(deckIndex)];
      if (deckDef && deckDef.FaceURL) {
        faceTex = this._getTexture(deckDef.FaceURL);
        // If it's a card sheet, we'd need to set UV offset - for now use full texture
        if (deckDef.NumWidth > 1 || deckDef.NumHeight > 1) {
          // Calculate UV offset for card in sheet
          faceTex = faceTex.clone();
          const col = cardIndex % deckDef.NumWidth;
          const row = Math.floor(cardIndex / deckDef.NumWidth);
          faceTex.repeat.set(1 / deckDef.NumWidth, 1 / deckDef.NumHeight);
          faceTex.offset.set(col / deckDef.NumWidth, 1 - (row + 1) / deckDef.NumHeight);
        }
      }
    }

    // Resolve custom back texture
    let backTex = null;
    if (obj.customDeck && obj.cardId !== null) {
      const deckIndex = Math.floor(obj.cardId / 100);
      const deckDef = obj.customDeck[String(deckIndex)];
      if (deckDef && deckDef.BackURL) {
        backTex = this._getTexture(deckDef.BackURL);
      }
    }

    // Resolve our local SVG cards if no custom deck
    if (!faceTex && obj.name) {
      const url = this._resolveLocalCardUrl(obj.name);
      if (url) faceTex = this._getTexture(url);
    }

    if (!backTex) backTex = this._getTexture("/cards/BACK.jpg");
    const edgeMat = new THREE.MeshStandardMaterial({ color: 0xf5f0e0, roughness: 0.6 });
    const faceMat = faceTex
      ? new THREE.MeshStandardMaterial({ map: faceTex, roughness: 0.5 })
      : new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5 });
    const backMat = new THREE.MeshStandardMaterial({ map: backTex, roughness: 0.5 });

    // Box face order: +X, -X, +Y (top/face), -Y (bottom/back), +Z, -Z
    const mesh = new THREE.Mesh(geo, [edgeMat, edgeMat, faceMat, backMat, edgeMat, edgeMat]);
    return mesh;
  }

  _createDeckMesh(obj) {
    const height = Math.max(0.1, (obj.containedCount || 1) * 0.005);
    const geo = new THREE.BoxGeometry(CARD_W, height, CARD_D);
    // Use custom back texture if available
    let backTex = null;
    if (obj.customDeck) {
      const firstKey = Object.keys(obj.customDeck)[0];
      const deckDef = obj.customDeck[firstKey];
      if (deckDef?.BackURL) backTex = this._getTexture(deckDef.BackURL);
    }
    if (!backTex) backTex = this._getTexture("/cards/BACK.jpg");
    const edgeMat = new THREE.MeshStandardMaterial({ color: 0xf5f0e0, roughness: 0.6 });
    const topMat = new THREE.MeshStandardMaterial({ map: backTex, roughness: 0.5 });
    const mesh = new THREE.Mesh(geo, [edgeMat, edgeMat, topMat, topMat, edgeMat, edgeMat]);
    return mesh;
  }

  /**
   * @param {any} obj
   * @param {number} sides
   */
  _createDieMesh(obj, sides) {
    let geo;
    switch (sides) {
      case 4: geo = new THREE.TetrahedronGeometry(0.4); break;
      case 6: geo = new THREE.BoxGeometry(0.5, 0.5, 0.5); break;
      case 8: geo = new THREE.OctahedronGeometry(0.4); break;
      case 10: case 12: geo = new THREE.DodecahedronGeometry(0.4); break;
      case 20: geo = new THREE.IcosahedronGeometry(0.4); break;
      default: geo = new THREE.BoxGeometry(0.5, 0.5, 0.5); break;
    }
    const mat = new THREE.MeshStandardMaterial({
      color: 0xeeeeee, roughness: 0.3, metalness: 0.1
    });
    return new THREE.Mesh(geo, mat);
  }

  _createGenericMesh(obj) {
    const geo = new THREE.BoxGeometry(
      obj.scale?.x || 1,
      obj.scale?.y || 0.2,
      obj.scale?.z || 1
    );
    const color = obj.color_tint
      ? new THREE.Color(obj.color_tint.r, obj.color_tint.g, obj.color_tint.b)
      : new THREE.Color(0x888888);
    const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.7 });
    return new THREE.Mesh(geo, mat);
  }

  _createCustomImageMesh(obj) {
    // Custom tokens/tiles with image URLs
    const ci = obj.customImage;
    const geo = new THREE.CylinderGeometry(0.5, 0.5, 0.05, 32);
    let mat;
    if (ci?.ImageURL) {
      const tex = this._getTexture(ci.ImageURL);
      mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5 });
    } else {
      const color = obj.color_tint
        ? new THREE.Color(obj.color_tint.r, obj.color_tint.g, obj.color_tint.b)
        : new THREE.Color(0xcccccc);
      mat = new THREE.MeshStandardMaterial({ color, roughness: 0.5 });
    }
    return new THREE.Mesh(geo, mat);
  }

  _createCustomBoardMesh(obj) {
    const ci = obj.customImage || obj.customBoard;
    const geo = new THREE.BoxGeometry(
      obj.scale?.x || 4,
      0.1,
      obj.scale?.z || 4
    );
    let mat;
    if (ci?.ImageURL || ci?.Image) {
      const tex = this._getTexture(ci.ImageURL || ci.Image);
      mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.8 });
    } else {
      mat = new THREE.MeshStandardMaterial({ color: 0x8b7355, roughness: 0.8 });
    }
    return new THREE.Mesh(geo, mat);
  }

  /**
   * Create a placeholder mesh for a custom model, then async-load the OBJ.
   * @param {any} obj
   * @param {string} guid
   */
  _createCustomModelPlaceholder(obj, guid) {
    const cm = obj.customMesh;
    // Start with a small sphere placeholder
    const geo = new THREE.SphereGeometry(0.3, 16, 16);
    const color = obj.color_tint
      ? new THREE.Color(obj.color_tint.r, obj.color_tint.g, obj.color_tint.b)
      : new THREE.Color(0xcccccc);
    const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.5 });
    const placeholder = new THREE.Mesh(geo, mat);

    if (cm?.MeshURL) {
      this._loadOBJModel(cm.MeshURL, cm.DiffuseURL, color, guid);
    }

    return placeholder;
  }

  /**
   * Async-load an OBJ model and replace the placeholder mesh.
   * @param {string} meshUrl
   * @param {string|null} diffuseUrl
   * @param {THREE.Color} fallbackColor
   * @param {string} guid
   */
  _loadOBJModel(meshUrl, diffuseUrl, fallbackColor, guid) {
    if (this.objLoading.has(meshUrl + guid)) return;
    this.objLoading.add(meshUrl + guid);

    // Check cache first
    const cached = this.objCache.get(meshUrl);
    if (cached) {
      this._replaceWithOBJ(guid, cached.clone(), diffuseUrl, fallbackColor);
      return;
    }

    this.objLoader.load(
      this._proxyUrl(meshUrl),
      (group) => {
        this.objCache.set(meshUrl, group);
        this._replaceWithOBJ(guid, group.clone(), diffuseUrl, fallbackColor);
      },
      undefined,
      (err) => {
        console.warn(`[TTS] Failed to load OBJ ${meshUrl}:`, err);
      }
    );
  }

  /**
   * Replace a placeholder mesh with a loaded OBJ model.
   * @param {string} guid
   * @param {THREE.Group} group
   * @param {string|null} diffuseUrl
   * @param {THREE.Color} fallbackColor
   */
  _replaceWithOBJ(guid, group, diffuseUrl, fallbackColor) {
    const old = this.meshes[guid];
    if (!old) return;

    // Apply material
    let mat;
    if (diffuseUrl) {
      const tex = this._getTexture(diffuseUrl);
      mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5, metalness: 0.1 });
    } else {
      mat = new THREE.MeshStandardMaterial({ color: fallbackColor, roughness: 0.5 });
    }

    group.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.material = mat;
        child.castShadow = true;
        child.receiveShadow = true;
      }
    });

    // Copy transform from placeholder
    group.position.copy(old.position);
    group.rotation.copy(old.rotation);
    group.scale.copy(old.scale);
    group.userData.guid = guid;

    // Swap in scene
    this.scene.remove(old);
    if (old.geometry) old.geometry.dispose();
    this.scene.add(group);
    this.meshes[guid] = /** @type {any} */ (group);
  }

  /** Try to map a card name like "Ace of Spades" to our SVG path */
  _resolveLocalCardUrl(name) {
    const match = name.match(/^(\w+) of (\w+)$/i);
    if (!match) return null;
    const valueNames = {
      Ace: 1, Two: 2, Three: 3, Four: 4, Five: 5, Six: 6, Seven: 7,
      Eight: 8, Nine: 9, Ten: 10, Jack: 11, Queen: 12, King: 13,
    };
    const faceNames = { 11: "-JACK", 12: "-QUEEN", 13: "-KING" };
    const value = valueNames[match[1]];
    const suit = match[2].toUpperCase();
    // Our SVGs use singular suit (HEART not HEARTS)
    const suitName = suit.endsWith("S") ? suit.slice(0, -1) : suit;
    if (value && suitName) {
      const suffix = faceNames[value] || "";
      return `/cards/${suitName}-${value}${suffix}.svg`;
    }
    return null;
  }

  /**
   * @param {string} guid
   * @param {any} obj
   */
  _updateMeshFromObj(guid, obj) {
    const mesh = this.meshes[guid];
    if (!mesh) return;

    // Update deck height if it's a deck
    if (obj.type === "Deck" && mesh.geometry) {
      const height = Math.max(0.1, (obj.containedCount || 1) * 0.005);
      mesh.geometry.dispose();
      mesh.geometry = new THREE.BoxGeometry(CARD_W, height, CARD_D);
    }
  }

  /** @param {string} guid */
  _removeObjectMesh(guid) {
    const mesh = this.meshes[guid];
    if (mesh) {
      this.scene.remove(mesh);
      if (mesh.geometry) mesh.geometry.dispose();
      delete this.meshes[guid];
    }
  }

  // ── Input ──

  _bindInput() {
    const canvas = this.renderer.domElement;
    canvas.addEventListener("pointerdown", (e) => this._onPointerDown(e));
    canvas.addEventListener("pointermove", (e) => this._onPointerMove(e));
    canvas.addEventListener("pointerup", (e) => this._onPointerUp(e));
  }

  /**
   * @param {PointerEvent} e
   * @returns {{x:number,y:number,z:number} | null}
   */
  _pointerToWorld(e) {
    this.pointerNDC.x = (e.clientX / window.innerWidth) * 2 - 1;
    this.pointerNDC.y = -(e.clientY / window.innerHeight) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNDC, this.camera);
    const target = new THREE.Vector3();
    const hit = this.raycaster.ray.intersectPlane(this.tablePlane, target);
    if (hit) return { x: target.x, y: 0, z: target.z };
    return null;
  }

  /** @param {PointerEvent} e */
  _onPointerDown(e) {
    const pos = this._pointerToWorld(e);
    if (!pos) return;
    this.pointerWorldPos = pos;

    // Double-tap detection for flip
    const now = Date.now();
    const isDoubleTap = now - this.lastTapTime < 350;
    this.lastTapTime = now;

    // Find clicked object via raycasting against meshes
    this.pointerNDC.x = (e.clientX / window.innerWidth) * 2 - 1;
    this.pointerNDC.y = -(e.clientY / window.innerHeight) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNDC, this.camera);

    const meshList = Object.values(this.meshes);
    const intersects = this.raycaster.intersectObjects(meshList, true);

    if (intersects.length > 0) {
      // Walk up the parent chain to find the object with a guid
      // (OBJ models are Groups whose children don't have guid set)
      let hit = intersects[0].object;
      while (hit && !hit.userData.guid && hit.parent) hit = hit.parent;
      const guid = hit?.userData?.guid;
      if (guid) {
        if (isDoubleTap) {
          this.conn.send(JSON.stringify({ type: "flip", guid }));
        } else {
          this.heldGuid = guid;
          this.conn.send(JSON.stringify({ type: "grab", guid }));
        }
      }
    }

    // Send cursor
    this.conn.send(JSON.stringify({ type: "cursor", position: pos, rotation: 0 }));
  }

  /** @param {PointerEvent} e */
  _onPointerMove(e) {
    const pos = this._pointerToWorld(e);
    if (!pos) return;
    this.pointerWorldPos = pos;

    // Move held object
    if (this.heldGuid) {
      this.conn.send(JSON.stringify({ type: "move", position: pos }));
    }

    // Cursor update (throttled)
    this.conn.send(JSON.stringify({ type: "cursor", position: pos, rotation: 0 }));
  }

  /** @param {PointerEvent} e */
  _onPointerUp(e) {
    if (this.heldGuid) {
      const pos = this._pointerToWorld(e);
      this.conn.send(JSON.stringify({ type: "release", position: pos }));
      this.heldGuid = null;
    }
  }

  // ── UI Updates ──

  _updatePlayerList() {
    const items = [];
    for (const [color, p] of Object.entries(this.players)) {
      const isSelf = color === this.myColor;
      const rgb = playerColorToCSS(color);
      items.push(`<div class="tts-player" style="color:${rgb}">${isSelf ? "► " : ""}${p.steam_name} (${color})</div>`);
    }
    this.playerListEl.innerHTML = items.join("");
  }

  _updateChat() {
    this.chatEl.innerHTML = this.chatLog.slice(-10).map(m =>
      `<div class="tts-chat-msg">${escapeHtml(m)}</div>`
    ).join("");
    this.chatEl.scrollTop = this.chatEl.scrollHeight;
  }

  // ── Animation Loop ──

  _animate() {
    requestAnimationFrame(() => this._animate());

    // Interpolate objects
    for (const [guid, obj] of Object.entries(this.objects)) {
      const mesh = this.meshes[guid];
      if (!mesh) continue;

      // Lerp position
      const alpha = 0.2;
      obj._currentPos.x += (obj._targetPos.x - obj._currentPos.x) * alpha;
      obj._currentPos.y += (obj._targetPos.y - obj._currentPos.y) * alpha;
      obj._currentPos.z += (obj._targetPos.z - obj._currentPos.z) * alpha;

      mesh.position.set(obj._currentPos.x, obj._currentPos.y, obj._currentPos.z);

      // Lerp rotation (euler degrees -> radians)
      obj._currentRot.x += (obj._targetRot.x - obj._currentRot.x) * alpha;
      obj._currentRot.y += (obj._targetRot.y - obj._currentRot.y) * alpha;
      obj._currentRot.z += (obj._targetRot.z - obj._currentRot.z) * alpha;

      mesh.rotation.set(
        obj._currentRot.x * Math.PI / 180,
        obj._currentRot.y * Math.PI / 180,
        obj._currentRot.z * Math.PI / 180
      );

      // Scale
      if (obj.scale) {
        mesh.scale.set(obj.scale.x, obj.scale.y, obj.scale.z);
      }

      // Face-down override for cards without physics (smooth-move only objects)
      if (obj.type === "Card" && obj.is_face_down && obj._targetRot.z === 0) {
        mesh.rotation.z = Math.PI;
      }
    }

    // Render cursor pointers for remote players
    for (const [color, p] of Object.entries(this.players)) {
      if (color === this.myColor) continue;
      if (!this.cursorMeshes[color]) {
        const geo = new THREE.ConeGeometry(0.12, 0.35, 8);
        const rgb = playerColorToCSS(color);
        const mat = new THREE.MeshStandardMaterial({ color: new THREE.Color(rgb) });
        const cursor = new THREE.Mesh(geo, mat);
        cursor.rotation.x = Math.PI; // Point down
        this.scene.add(cursor);
        this.cursorMeshes[color] = cursor;
      }
      const cursor = this.cursorMeshes[color];
      cursor.position.set(p.pointer_position.x, 0.5, p.pointer_position.z);
    }

    // Remove cursors for disconnected players
    for (const color of Object.keys(this.cursorMeshes)) {
      if (!this.players[color]) {
        this.scene.remove(this.cursorMeshes[color]);
        delete this.cursorMeshes[color];
      }
    }

    this.renderer.render(this.scene, this.camera);
  }
}

// ── Helpers ──

const COLOR_MAP = {
  White: "#ffffff", Red: "#da1a18", Orange: "#f46420",
  Yellow: "#e7e52c", Green: "#31b32b", Teal: "#21b19a",
  Blue: "#1e87ff", Purple: "#a020f0", Pink: "#f570ce",
  Brown: "#714c17", Grey: "#808080", Black: "#404040",
};

function playerColorToCSS(color) {
  return COLOR_MAP[color] || "#ffffff";
}

function escapeHtml(str) {
  return str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// ── Boot ──
new TTSClient();
