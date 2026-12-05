// @ts-check
/**
 * TTS Save File Loader - Parses Tabletop Simulator JSON save files
 * and creates game objects from them.
 */

import { createTTSObject, generateGUID } from "./api/object.js";

/**
 * @typedef {import("./api/object.js").TTSObject} TTSObject
 */

/**
 * @typedef {Object} TTSSaveFile
 * @property {string} [SaveName]
 * @property {string} [GameMode]
 * @property {string} [Date]
 * @property {string} [Table]
 * @property {string} [Sky]
 * @property {string} [Note]
 * @property {string} [Rules]
 * @property {string} [LuaScript]
 * @property {string} [LuaScriptState]
 * @property {any[]} [ObjectStates]
 * @property {any} [TabStates]
 * @property {any} [Hands]
 * @property {any} [Turns]
 * @property {any} [CustomUIAssets]
 */

/**
 * Parse a TTS save file JSON and create game objects.
 * @param {string|object} saveData - JSON string or parsed object
 * @returns {{ objects: TTSObject[], globalScript: string, globalScriptState: string, objectScriptStates: Map<string, string>, metadata: object }}
 */
export function loadSaveFile(saveData) {
  /** @type {TTSSaveFile} */
  const save = typeof saveData === "string" ? JSON.parse(saveData) : saveData;

  const objects = [];
  const objectScriptStates = new Map();

  if (save.ObjectStates) {
    for (const objData of save.ObjectStates) {
      const loaded = loadObjectState(objData);
      objects.push(...loaded);
      // Collect script states
      for (const obj of loaded) {
        if (obj.script_state) {
          objectScriptStates.set(obj.guid, obj.script_state);
        }
      }
    }
  }

  return {
    objects,
    globalScript: save.LuaScript || "",
    globalScriptState: save.LuaScriptState || "",
    objectScriptStates,
    metadata: {
      saveName: save.SaveName || "",
      gameMode: save.GameMode || "",
      date: save.Date || "",
      table: save.Table || "",
      sky: save.Sky || "",
      note: save.Note || "",
      rules: save.Rules || "",
    },
  };
}

/**
 * Recursively load an ObjectState and its contained objects.
 * @param {any} data - TTS ObjectState data
 * @returns {TTSObject[]} - Array of objects (main + any that need to be top-level)
 */
function loadObjectState(data) {
  const transform = data.Transform || {};
  const type = mapObjectType(data.Name);

  // Process contained objects (for Decks, Bags, etc.)
  const containedObjects = [];
  if (data.ContainedObjects && Array.isArray(data.ContainedObjects)) {
    for (const contained of data.ContainedObjects) {
      const containedObj = createTTSObject({
        guid: contained.GUID || generateGUID(),
        type: mapObjectType(contained.Name),
        name: contained.Nickname || "",
        description: contained.Description || "",
        gm_notes: contained.GMNotes || "",
        position: { x: 0, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0 },
        scale: { x: 1, y: 1, z: 1 },
        locked: contained.Locked || false,
        memo: contained.Memo || "",
        script_code: contained.LuaScript || "",
        script_state: contained.LuaScriptState || "",
        tags: contained.Tags || [],
        cardId: contained.CardID ?? null,
        customDeck: contained.CustomDeck || data.CustomDeck || null,
        value: contained.Nickname || "",
        color_tint: parseColorDiffuse(contained.ColorDiffuse),
      });
      containedObjects.push(containedObj);
    }
  }

  // Handle DeckIDs for deck ordering
  if (type === "Deck" && data.DeckIDs && Array.isArray(data.DeckIDs)) {
    // DeckIDs gives the order of cards in the deck
    // Each DeckID is cardId (e.g., 100 = deck 1, card 0; 213 = deck 2, card 13)
    // Reorder contained objects to match DeckIDs
    if (containedObjects.length > 0) {
      const byCardId = new Map();
      for (const obj of containedObjects) {
        if (obj.cardId !== null) byCardId.set(obj.cardId, obj);
      }
      const reordered = [];
      for (const deckId of data.DeckIDs) {
        const card = byCardId.get(deckId);
        if (card) {
          reordered.push(card);
          byCardId.delete(deckId); // Handle duplicates
        }
      }
      // Add any remaining cards not in DeckIDs
      for (const card of byCardId.values()) reordered.push(card);
      containedObjects.length = 0;
      containedObjects.push(...reordered);
    }
  }

  const obj = createTTSObject({
    guid: data.GUID || generateGUID(),
    type,
    name: data.Nickname || "",
    description: data.Description || "",
    gm_notes: data.GMNotes || "",
    position: {
      x: transform.posX || 0,
      y: transform.posY || 0,
      z: transform.posZ || 0,
    },
    rotation: {
      x: transform.rotX || 0,
      y: transform.rotY || 0,
      z: transform.rotZ || 0,
    },
    scale: {
      x: transform.scaleX || 1,
      y: transform.scaleY || 1,
      z: transform.scaleZ || 1,
    },
    locked: data.Locked || false,
    interactable: data.Interactable !== false,
    use_gravity: data.Rigidbody?.UseGravity !== false,
    use_hands: data.HideWhenFaceDown !== false,
    memo: data.Memo || "",
    script_code: data.LuaScript || "",
    script_state: data.LuaScriptState || "",
    tags: data.Tags || [],
    customDeck: data.CustomDeck || null,
    customImage: data.CustomImage || null,
    customMesh: data.CustomMesh || null,
    cardId: data.CardID ?? null,
    containedObjects,
    color_tint: parseColorDiffuse(data.ColorDiffuse),
    mass: data.Rigidbody?.Mass || 1,
    drag: data.Rigidbody?.Drag || 0.5,
    angular_drag: data.Rigidbody?.AngularDrag || 0.5,
    tooltip: data.Tooltip !== false,
    hide_when_face_down: data.HideWhenFaceDown !== false,
    sticky: data.Sticky || false,
    auto_raise: data.AutoRaise !== false,
    drag_selectable: data.DragSelectable !== false,
  });

  // Detect face down from rotation
  if (Math.abs(obj.rotation.z) > 90 || Math.abs(obj.rotation.x) > 90) {
    obj.is_face_down = true;
  }

  return [obj];
}

/**
 * Map TTS object type name to our internal type.
 * @param {string} name
 * @returns {string}
 */
function mapObjectType(name) {
  if (!name) return "Custom_Model";

  // Direct type mappings
  const typeMap = {
    "Card": "Card",
    "CardCustom": "Card",
    "Deck": "Deck",
    "DeckCustom": "Deck",
    "Bag": "Bag",
    "Infinite_Bag": "Infinite_Bag",
    "Die_4": "Die_4",
    "Die_6": "Die_6",
    "Die_6_Rounded": "Die_6_Rounded",
    "Die_8": "Die_8",
    "Die_10": "Die_10",
    "Die_12": "Die_12",
    "Die_20": "Die_20",
    "Chip_10": "Chip_10",
    "Chip_50": "Chip_50",
    "Chip_100": "Chip_100",
    "Chip_500": "Chip_500",
    "Chip_1000": "Chip_1000",
    "Custom_Model": "Custom_Model",
    "Custom_Tile": "Custom_Tile",
    "Custom_Token": "Custom_Token",
    "Custom_Board": "Custom_Board",
    "Figurine_Custom": "Figurine_Custom",
    "Custom_Assetbundle": "Custom_Assetbundle",
    "BlockSquare": "BlockSquare",
    "BlockRectangle": "BlockRectangle",
    "BlockTriangle": "BlockTriangle",
    "Notecard": "Notecard",
    "Calculator": "Calculator",
    "Counter": "Counter",
    "Digital_Clock": "Digital_Clock",
    "Tablet": "Tablet",
    "HandTrigger": "HandTrigger",
    "ScriptingTrigger": "ScriptingTrigger",
    "FogOfWar": "FogOfWar",
    "LayoutZone": "LayoutZone",
    "RandomizeTrigger": "RandomizeTrigger",
  };

  return typeMap[name] || name;
}

/**
 * Parse TTS ColorDiffuse format.
 * @param {any} colorData
 * @returns {{r: number, g: number, b: number, a: number}}
 */
function parseColorDiffuse(colorData) {
  if (!colorData) return { r: 1, g: 1, b: 1, a: 1 };
  return {
    r: colorData.r ?? 1,
    g: colorData.g ?? 1,
    b: colorData.b ?? 1,
    a: colorData.a ?? 1,
  };
}

/**
 * Get custom deck info from a card's cardId and the deck definitions.
 * @param {number} cardId - e.g., 213 means deck index 2, card index 13
 * @param {Record<string, any>} customDecks - deck definitions keyed by deck index
 * @returns {{ deckIndex: number, cardIndex: number, deckDef: any } | null}
 */
export function resolveCardId(cardId, customDecks) {
  if (cardId === null || cardId === undefined || !customDecks) return null;
  const deckIndex = Math.floor(cardId / 100);
  const cardIndex = cardId % 100;
  const deckDef = customDecks[String(deckIndex)];
  if (!deckDef) return null;
  return { deckIndex, cardIndex, deckDef };
}
