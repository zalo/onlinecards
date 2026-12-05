// @ts-check
/**
 * Network protocol encoding for TTS state broadcasts.
 * Uses msgpack for compact binary encoding.
 */

import { encode } from "@msgpack/msgpack";

/**
 * @typedef {import("./api/object.js").TTSObject} TTSObject
 * @typedef {import("./api/player.js").TTSPlayer} TTSPlayer
 */

/**
 * Encode a full state update.
 * @param {TTSObject[]} objects
 * @param {Map<string, TTSPlayer>} players
 * @param {string[]} messages - Chat/broadcast messages
 * @returns {Uint8Array}
 */
export function encodeFullUpdate(objects, players, messages = []) {
  const objMap = {};
  for (const obj of objects) {
    objMap[obj.guid] = encodeObject(obj);
    obj.needsUpdate = false;
  }

  const playerMap = {};
  for (const [color, player] of players) {
    playerMap[color] = encodePlayer(player);
  }

  return encode({
    t: 1, // full update
    o: objMap,
    p: playerMap,
    m: messages,
  });
}

/**
 * Encode a partial state update (only dirty objects).
 * @param {TTSObject[]} objects
 * @param {Map<string, TTSPlayer>} players
 * @param {string[]} messages
 * @returns {Uint8Array | null} - null if nothing to send
 */
export function encodePartialUpdate(objects, players, messages = []) {
  const objMap = {};
  let hasUpdates = false;

  for (const obj of objects) {
    if (obj.needsUpdate) {
      objMap[obj.guid] = encodeObject(obj);
      obj.needsUpdate = false;
      hasUpdates = true;
    }
  }

  const playerMap = {};
  for (const [color, player] of players) {
    playerMap[color] = encodePlayer(player);
  }

  if (!hasUpdates && messages.length === 0) return null;

  return encode({
    t: 2, // partial update
    o: objMap,
    p: playerMap,
    m: messages,
  });
}

/**
 * Encode a single object for network transmission.
 * Compact array format to minimize message size.
 * @param {TTSObject} obj
 * @returns {any[]}
 */
function encodeObject(obj) {
  return [
    obj.type,                    // 0
    obj.name,                    // 1
    obj.position.x,              // 2
    obj.position.y,              // 3
    obj.position.z,              // 4
    obj.rotation.x,              // 5
    obj.rotation.y,              // 6
    obj.rotation.z,              // 7
    obj.scale.x,                 // 8
    obj.scale.y,                 // 9
    obj.scale.z,                 // 10
    obj.locked ? 1 : 0,         // 11
    obj.is_face_down ? 1 : 0,   // 12
    obj.held_by_color || "",     // 13
    obj.color_tint.r,            // 14
    obj.color_tint.g,            // 15
    obj.color_tint.b,            // 16
    obj.color_tint.a,            // 17
    obj.cardId ?? -1,            // 18
    obj.containedObjects.length, // 19 (contained count)
    obj.customDeck,              // 20
    obj.customMesh,              // 21
    obj.description,             // 22
    obj.value,                   // 23
    obj.customImage,             // 24
  ];
}

/**
 * @param {TTSPlayer} player
 * @returns {any[]}
 */
function encodePlayer(player) {
  return [
    player.steam_name,               // 0
    player.color,                    // 1
    player.pointer_position.x,       // 2
    player.pointer_position.y,       // 3
    player.pointer_position.z,       // 4
    player.seated ? 1 : 0,          // 5
    player.pointer_rotation,         // 6
  ];
}

/**
 * Decode an object from the compact array format (client-side use).
 * @param {string} guid
 * @param {any[]} arr
 * @returns {object}
 */
export function decodeObject(guid, arr) {
  return {
    guid,
    type: arr[0],
    name: arr[1],
    position: { x: arr[2], y: arr[3], z: arr[4] },
    rotation: { x: arr[5], y: arr[6], z: arr[7] },
    scale: { x: arr[8], y: arr[9], z: arr[10] },
    locked: arr[11] === 1,
    is_face_down: arr[12] === 1,
    held_by_color: arr[13] || null,
    color_tint: { r: arr[14], g: arr[15], b: arr[16], a: arr[17] },
    cardId: arr[18] === -1 ? null : arr[18],
    containedCount: arr[19],
    customDeck: arr[20],
    customMesh: arr[21],
    description: arr[22],
    value: arr[23],
    customImage: arr[24],
  };
}

/**
 * Decode a player from the compact array format (client-side use).
 * @param {string} color
 * @param {any[]} arr
 * @returns {object}
 */
export function decodePlayer(color, arr) {
  return {
    steam_name: arr[0],
    color: arr[1],
    pointer_position: { x: arr[2], y: arr[3], z: arr[4] },
    seated: arr[5] === 1,
    pointer_rotation: arr[6],
  };
}
