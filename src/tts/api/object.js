// @ts-check
/**
 * TTS Object type - Lua metatable that wraps JS game objects.
 * Provides all Object member variables and methods from the TTS API.
 */

import { lua, lauxlib, to_luastring } from "../fengari-slim.js";
import { pushVector, toVector } from "./vector.js";
import { pushColor, toColor } from "./color.js";
import { jsToLua, luaToJS } from "./json-module.js";

const OBJECT_MT = to_luastring("TTS_Object");

/**
 * @typedef {Object} TTSObject
 * @property {string} guid
 * @property {string} type - Card, Deck, Bag, Die_6, Custom_Model, etc.
 * @property {string} name
 * @property {string} description
 * @property {string} gm_notes
 * @property {{x:number,y:number,z:number}} position
 * @property {{x:number,y:number,z:number}} rotation - euler degrees
 * @property {{x:number,y:number,z:number}} scale
 * @property {boolean} locked
 * @property {boolean} interactable
 * @property {boolean} use_gravity
 * @property {boolean} use_hands
 * @property {boolean} is_face_down
 * @property {boolean} resting
 * @property {boolean} spawning
 * @property {string|null} held_by_color
 * @property {string} memo
 * @property {string} script_code
 * @property {string} script_state
 * @property {number} value
 * @property {boolean} tooltip
 * @property {boolean} hide_when_face_down
 * @property {boolean} drag_selectable
 * @property {boolean} sticky
 * @property {boolean} auto_raise
 * @property {number} mass
 * @property {number} drag
 * @property {number} angular_drag
 * @property {number} bounciness
 * @property {number} dynamic_friction
 * @property {number} static_friction
 * @property {{r:number,g:number,b:number,a:number}} color_tint
 * @property {TTSObject[]} containedObjects
 * @property {number|null} cardId
 * @property {any} customDeck
 * @property {any} customImage
 * @property {any} customMesh
 * @property {{x:number,y:number,z:number}} velocity
 * @property {{x:number,y:number,z:number}} angular_velocity
 * @property {{x:number,y:number,z:number}|null} smooth_move_target
 * @property {{x:number,y:number,z:number}|null} smooth_rotate_target
 * @property {boolean} needsUpdate
 * @property {any} luaProxy - Lua proxy reference
 * @property {any} luaEnvProxy - Lua environment proxy
 * @property {string[]} tags
 * @property {TTSObject|null} remainder
 * @property {any} [physBody] - Physics body reference
 * @property {Function} [_onDestroy] - Cleanup callback
 */

/**
 * All readable member variables and their types.
 * @type {Record<string, "string"|"number"|"boolean"|"vector"|"color"|"object"|"nil">}
 */
const READABLE_PROPS = {
  guid: "string", type: "string", name: "string",
  held_by_color: "string", is_face_down: "boolean",
  resting: "boolean", spawning: "boolean",
  locked: "boolean", interactable: "boolean",
  use_gravity: "boolean", use_hands: "boolean",
  tooltip: "boolean", hide_when_face_down: "boolean",
  drag_selectable: "boolean", sticky: "boolean", auto_raise: "boolean",
  memo: "string", script_code: "string", script_state: "string",
  mass: "number", drag: "number", angular_drag: "number",
  bounciness: "number", dynamic_friction: "number", static_friction: "number",
  value: "number", description: "string", gm_notes: "string",
};

/** Properties that can be written */
const WRITABLE_PROPS = new Set([
  "locked", "interactable", "use_gravity", "use_hands",
  "tooltip", "hide_when_face_down", "drag_selectable", "sticky", "auto_raise",
  "memo", "script_code", "script_state",
  "mass", "drag", "angular_drag", "bounciness", "dynamic_friction", "static_friction",
  "value", "name", "description", "gm_notes",
]);

/**
 * @param {any} L
 * @param {TTSObject} obj
 */
export function pushTTSObject(L, obj) {
  if (obj.luaProxy) {
    obj.luaProxy(L);
    return;
  }
  const udata = lua.lua_newuserdata(L, obj);
  lauxlib.luaL_setmetatable(L, OBJECT_MT);
  obj.luaProxy = lua.lua_toproxy(L, -1);
}

/**
 * @param {any} L
 * @param {number} idx
 * @returns {TTSObject|null}
 */
export function checkTTSObject(L, idx) {
  return lauxlib.luaL_testudata(L, idx, OBJECT_MT);
}

/**
 * @param {any} L
 * @param {number} idx
 * @returns {TTSObject}
 */
export function toTTSObject(L, idx) {
  const obj = checkTTSObject(L, idx);
  if (!obj) lauxlib.luaL_error(L, to_luastring("expected TTS Object"));
  return /** @type {TTSObject} */ (obj);
}

/**
 * Create a default TTSObject.
 * @param {Partial<TTSObject> & {guid: string, type: string}} init
 * @returns {TTSObject}
 */
export function createTTSObject(init) {
  return {
    guid: init.guid,
    type: init.type,
    name: init.name || "",
    description: init.description || "",
    gm_notes: init.gm_notes || "",
    position: init.position || { x: 0, y: 0, z: 0 },
    rotation: init.rotation || { x: 0, y: 0, z: 0 },
    scale: init.scale || { x: 1, y: 1, z: 1 },
    locked: init.locked || false,
    interactable: init.interactable !== false,
    use_gravity: init.use_gravity !== false,
    use_hands: init.use_hands !== false,
    is_face_down: init.is_face_down || false,
    resting: false,
    spawning: init.spawning || false,
    held_by_color: init.held_by_color || null,
    memo: init.memo || "",
    script_code: init.script_code || "",
    script_state: init.script_state || "",
    value: init.value || 0,
    tooltip: init.tooltip !== false,
    hide_when_face_down: init.hide_when_face_down !== false,
    drag_selectable: init.drag_selectable !== false,
    sticky: init.sticky || false,
    auto_raise: init.auto_raise !== false,
    mass: init.mass || 1,
    drag: init.drag || 0.5,
    angular_drag: init.angular_drag || 0.5,
    bounciness: init.bounciness || 0.3,
    dynamic_friction: init.dynamic_friction || 0.4,
    static_friction: init.static_friction || 0.4,
    color_tint: init.color_tint || { r: 1, g: 1, b: 1, a: 1 },
    containedObjects: init.containedObjects || [],
    cardId: init.cardId ?? null,
    customDeck: init.customDeck || null,
    customImage: init.customImage || null,
    customMesh: init.customMesh || null,
    velocity: init.velocity || { x: 0, y: 0, z: 0 },
    angular_velocity: init.angular_velocity || { x: 0, y: 0, z: 0 },
    smooth_move_target: null,
    smooth_rotate_target: null,
    needsUpdate: true,
    luaProxy: null,
    luaEnvProxy: null,
    tags: init.tags || [],
    remainder: null,
    physBody: init.physBody || null,
  };
}

/** Generate a random 6-char hex GUID */
export function generateGUID() {
  return Math.random().toString(16).substring(2, 8);
}

/**
 * Register the TTS Object metatable. Requires a GameState reference for methods
 * that access global state (getObjectFromGUID, etc.).
 *
 * @param {any} L
 * @param {object} gameState - Reference to the game state manager
 * @param {(guid: string) => TTSObject|undefined} gameState.getObject
 * @param {() => TTSObject[]} gameState.getAllObjects
 * @param {(obj: TTSObject) => void} gameState.addObject
 * @param {(guid: string) => void} gameState.removeObject
 * @param {(event: string, args: any[]) => void} gameState.fireEvent
 */
export function registerObjectType(L, gameState) {
  lauxlib.luaL_newmetatable(L, OBJECT_MT);

  // __index: property access and method lookup
  lua.lua_pushjsfunction(L, function(L) {
    const obj = /** @type {TTSObject} */ (lua.lua_touserdata(L, 1));
    const key = lua.lua_tojsstring(L, 2);

    // Direct properties
    if (key in READABLE_PROPS) {
      const propType = READABLE_PROPS[key];
      const val = /** @type {any} */ (obj)[key];
      if (val === null || val === undefined) { lua.lua_pushnil(L); return 1; }
      switch (propType) {
        case "string": lua.lua_pushliteral(L, String(val)); break;
        case "number": lua.lua_pushnumber(L, Number(val)); break;
        case "boolean": lua.lua_pushboolean(L, Boolean(val)); break;
        default: lua.lua_pushnil(L); break;
      }
      return 1;
    }

    // Computed properties
    if (key === "tag") { lua.lua_pushliteral(L, obj.type); return 1; } // deprecated alias

    // Method lookup
    lauxlib.luaL_getmetatable(L, OBJECT_MT);
    lua.lua_getfield(L, -1, to_luastring("__methods"));
    lua.lua_getfield(L, -1, to_luastring(key));
    return 1;
  });
  lua.lua_setfield(L, -2, to_luastring("__index"));

  // __newindex: property write
  lua.lua_pushjsfunction(L, function(L) {
    const obj = /** @type {TTSObject} */ (lua.lua_touserdata(L, 1));
    const key = lua.lua_tojsstring(L, 2);
    if (!WRITABLE_PROPS.has(key)) {
      return lauxlib.luaL_error(L, to_luastring(`cannot set property '${key}' on Object`));
    }
    const propType = READABLE_PROPS[key];
    switch (propType) {
      case "string": /** @type {any} */ (obj)[key] = lua.lua_tojsstring(L, 3); break;
      case "number": /** @type {any} */ (obj)[key] = lua.lua_tonumber(L, 3); break;
      case "boolean": /** @type {any} */ (obj)[key] = lua.lua_toboolean(L, 3); break;
    }
    obj.needsUpdate = true;
    return 0;
  });
  lua.lua_setfield(L, -2, to_luastring("__newindex"));

  // __tostring
  lua.lua_pushjsfunction(L, function(L) {
    const obj = /** @type {TTSObject} */ (lua.lua_touserdata(L, 1));
    lua.lua_pushliteral(L, `${obj.type} (${obj.guid}) ${obj.name}`);
    return 1;
  });
  lua.lua_setfield(L, -2, to_luastring("__tostring"));

  // __eq
  lua.lua_pushjsfunction(L, function(L) {
    const a = checkTTSObject(L, 1);
    const b = checkTTSObject(L, 2);
    lua.lua_pushboolean(L, a && b && a.guid === b.guid);
    return 1;
  });
  lua.lua_setfield(L, -2, to_luastring("__eq"));

  // Methods table
  lua.lua_newtable(L);

  const methods = {
    // === Transform ===
    getPosition(L) {
      const obj = toTTSObject(L, 1);
      pushVector(L, obj.position.x, obj.position.y, obj.position.z);
      return 1;
    },
    setPosition(L) {
      const obj = toTTSObject(L, 1);
      const v = toVector(L, 2);
      obj.position.x = v.x; obj.position.y = v.y; obj.position.z = v.z;
      obj.smooth_move_target = null;
      obj.needsUpdate = true;
      return 0;
    },
    setPositionSmooth(L) {
      const obj = toTTSObject(L, 1);
      const v = toVector(L, 2);
      obj.smooth_move_target = { x: v.x, y: v.y, z: v.z };
      obj.needsUpdate = true;
      return 0;
    },
    getPositionSmooth(L) {
      const obj = toTTSObject(L, 1);
      if (obj.smooth_move_target) {
        pushVector(L, obj.smooth_move_target.x, obj.smooth_move_target.y, obj.smooth_move_target.z);
      } else {
        lua.lua_pushnil(L);
      }
      return 1;
    },
    getRotation(L) {
      const obj = toTTSObject(L, 1);
      pushVector(L, obj.rotation.x, obj.rotation.y, obj.rotation.z);
      return 1;
    },
    setRotation(L) {
      const obj = toTTSObject(L, 1);
      const v = toVector(L, 2);
      obj.rotation.x = v.x; obj.rotation.y = v.y; obj.rotation.z = v.z;
      obj.smooth_rotate_target = null;
      obj.needsUpdate = true;
      return 0;
    },
    setRotationSmooth(L) {
      const obj = toTTSObject(L, 1);
      const v = toVector(L, 2);
      obj.smooth_rotate_target = { x: v.x, y: v.y, z: v.z };
      obj.needsUpdate = true;
      return 0;
    },
    getRotationSmooth(L) {
      const obj = toTTSObject(L, 1);
      if (obj.smooth_rotate_target) {
        pushVector(L, obj.smooth_rotate_target.x, obj.smooth_rotate_target.y, obj.smooth_rotate_target.z);
      } else {
        lua.lua_pushnil(L);
      }
      return 1;
    },
    getScale(L) {
      const obj = toTTSObject(L, 1);
      pushVector(L, obj.scale.x, obj.scale.y, obj.scale.z);
      return 1;
    },
    setScale(L) {
      const obj = toTTSObject(L, 1);
      const v = toVector(L, 2);
      obj.scale.x = v.x; obj.scale.y = v.y; obj.scale.z = v.z;
      obj.needsUpdate = true;
      return 0;
    },
    translate(L) {
      const obj = toTTSObject(L, 1);
      const v = toVector(L, 2);
      obj.position.x += v.x; obj.position.y += v.y; obj.position.z += v.z;
      obj.needsUpdate = true;
      return 0;
    },
    rotate(L) {
      const obj = toTTSObject(L, 1);
      const v = toVector(L, 2);
      obj.rotation.x += v.x; obj.rotation.y += v.y; obj.rotation.z += v.z;
      obj.needsUpdate = true;
      return 0;
    },
    isSmoothMoving(L) {
      const obj = toTTSObject(L, 1);
      lua.lua_pushboolean(L, obj.smooth_move_target !== null || obj.smooth_rotate_target !== null);
      return 1;
    },
    getTransformForward(L) {
      const obj = toTTSObject(L, 1);
      const rad = obj.rotation.y * Math.PI / 180;
      pushVector(L, Math.sin(rad), 0, Math.cos(rad));
      return 1;
    },
    getTransformRight(L) {
      const obj = toTTSObject(L, 1);
      const rad = obj.rotation.y * Math.PI / 180;
      pushVector(L, Math.cos(rad), 0, -Math.sin(rad));
      return 1;
    },
    getTransformUp(L) {
      pushVector(L, 0, 1, 0);
      return 1;
    },

    // === Velocity ===
    getVelocity(L) {
      const obj = toTTSObject(L, 1);
      pushVector(L, obj.velocity.x, obj.velocity.y, obj.velocity.z);
      return 1;
    },
    setVelocity(L) {
      const obj = toTTSObject(L, 1);
      const v = toVector(L, 2);
      obj.velocity.x = v.x; obj.velocity.y = v.y; obj.velocity.z = v.z;
      obj.needsUpdate = true;
      return 0;
    },
    getAngularVelocity(L) {
      const obj = toTTSObject(L, 1);
      pushVector(L, obj.angular_velocity.x, obj.angular_velocity.y, obj.angular_velocity.z);
      return 1;
    },
    setAngularVelocity(L) {
      const obj = toTTSObject(L, 1);
      const v = toVector(L, 2);
      obj.angular_velocity.x = v.x; obj.angular_velocity.y = v.y; obj.angular_velocity.z = v.z;
      obj.needsUpdate = true;
      return 0;
    },
    addForce(L) {
      const obj = toTTSObject(L, 1);
      const v = toVector(L, 2);
      // Simplified: just add to velocity (type 3 = impulse by default)
      obj.velocity.x += v.x / obj.mass;
      obj.velocity.y += v.y / obj.mass;
      obj.velocity.z += v.z / obj.mass;
      obj.needsUpdate = true;
      return 0;
    },
    addTorque(L) {
      const obj = toTTSObject(L, 1);
      const v = toVector(L, 2);
      obj.angular_velocity.x += v.x;
      obj.angular_velocity.y += v.y;
      obj.angular_velocity.z += v.z;
      obj.needsUpdate = true;
      return 0;
    },

    // === Naming ===
    getName(L) {
      const obj = toTTSObject(L, 1);
      lua.lua_pushliteral(L, obj.name);
      return 1;
    },
    setName(L) {
      const obj = toTTSObject(L, 1);
      obj.name = lua.lua_tojsstring(L, 2);
      obj.needsUpdate = true;
      return 0;
    },
    getDescription(L) {
      const obj = toTTSObject(L, 1);
      lua.lua_pushliteral(L, obj.description);
      return 1;
    },
    setDescription(L) {
      const obj = toTTSObject(L, 1);
      obj.description = lua.lua_tojsstring(L, 2);
      obj.needsUpdate = true;
      return 0;
    },
    getGMNotes(L) {
      const obj = toTTSObject(L, 1);
      lua.lua_pushliteral(L, obj.gm_notes);
      return 1;
    },
    setGMNotes(L) {
      const obj = toTTSObject(L, 1);
      obj.gm_notes = lua.lua_tojsstring(L, 2);
      return 0;
    },
    getGUID(L) {
      const obj = toTTSObject(L, 1);
      lua.lua_pushliteral(L, obj.guid);
      return 1;
    },
    getLock(L) {
      const obj = toTTSObject(L, 1);
      lua.lua_pushboolean(L, obj.locked);
      return 1;
    },
    setLock(L) {
      const obj = toTTSObject(L, 1);
      obj.locked = lua.lua_toboolean(L, 2);
      obj.needsUpdate = true;
      return 0;
    },
    getValue(L) {
      const obj = toTTSObject(L, 1);
      lua.lua_pushnumber(L, obj.value);
      return 1;
    },
    setValue(L) {
      const obj = toTTSObject(L, 1);
      obj.value = lua.lua_tonumber(L, 2);
      obj.needsUpdate = true;
      return 0;
    },
    getColorTint(L) {
      const obj = toTTSObject(L, 1);
      pushColor(L, obj.color_tint.r, obj.color_tint.g, obj.color_tint.b, obj.color_tint.a);
      return 1;
    },
    setColorTint(L) {
      const obj = toTTSObject(L, 1);
      const c = toColor(L, 2);
      obj.color_tint = { r: c.r, g: c.g, b: c.b, a: c.a };
      obj.needsUpdate = true;
      return 0;
    },

    // === Tags ===
    getTags(L) {
      const obj = toTTSObject(L, 1);
      lua.lua_newtable(L);
      for (let i = 0; i < obj.tags.length; i++) {
        lua.lua_pushliteral(L, obj.tags[i]);
        lua.lua_rawseti(L, -2, i + 1);
      }
      return 1;
    },
    setTags(L) {
      const obj = toTTSObject(L, 1);
      obj.tags = [];
      lua.lua_pushnil(L);
      while (lua.lua_next(L, 2) !== 0) {
        obj.tags.push(lua.lua_tojsstring(L, -1));
        lua.lua_pop(L, 1);
      }
      return 0;
    },
    addTag(L) {
      const obj = toTTSObject(L, 1);
      const tag = lua.lua_tojsstring(L, 2);
      if (!obj.tags.includes(tag)) obj.tags.push(tag);
      return 0;
    },
    hasTag(L) {
      const obj = toTTSObject(L, 1);
      const tag = lua.lua_tojsstring(L, 2);
      lua.lua_pushboolean(L, obj.tags.includes(tag));
      return 1;
    },
    removeTag(L) {
      const obj = toTTSObject(L, 1);
      const tag = lua.lua_tojsstring(L, 2);
      obj.tags = obj.tags.filter(t => t !== tag);
      return 0;
    },
    hasAnyTag(L) {
      const obj = toTTSObject(L, 1);
      lua.lua_pushboolean(L, obj.tags.length > 0);
      return 1;
    },

    // === Lifecycle ===
    flip(L) {
      const obj = toTTSObject(L, 1);
      obj.is_face_down = !obj.is_face_down;
      // Flip rotation 180 on Z
      obj.rotation.z = obj.is_face_down ? 180 : 0;
      obj.needsUpdate = true;
      return 0;
    },
    clone(L) {
      const obj = toTTSObject(L, 1);
      const newObj = createTTSObject({
        ...obj,
        guid: generateGUID(),
        luaProxy: null,
        luaEnvProxy: null,
        physBody: null,
        needsUpdate: true,
        containedObjects: obj.containedObjects.map(c => ({...c})),
      });
      // Check for position override in params
      if (lua.lua_gettop(L) >= 2 && lua.lua_type(L, 2) === lua.LUA_TTABLE) {
        lua.lua_getfield(L, 2, to_luastring("position"));
        if (lua.lua_type(L, -1) !== lua.LUA_TNIL) {
          const v = toVector(L, -1);
          newObj.position = { x: v.x, y: v.y, z: v.z };
        }
        lua.lua_pop(L, 1);
      }
      gameState.addObject(newObj);
      pushTTSObject(L, newObj);
      return 1;
    },
    destruct(L) {
      const obj = toTTSObject(L, 1);
      gameState.removeObject(obj.guid);
      return 0;
    },
    isDestroyed(L) {
      const obj = toTTSObject(L, 1);
      lua.lua_pushboolean(L, !gameState.getObject(obj.guid));
      return 1;
    },
    drop(L) {
      const obj = toTTSObject(L, 1);
      obj.held_by_color = null;
      obj.needsUpdate = true;
      return 0;
    },
    randomize(L) {
      const obj = toTTSObject(L, 1);
      if (obj.type === "Deck" || obj.type === "Bag") {
        // Shuffle
        for (let i = obj.containedObjects.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [obj.containedObjects[i], obj.containedObjects[j]] =
            [obj.containedObjects[j], obj.containedObjects[i]];
        }
      }
      obj.needsUpdate = true;
      return 0;
    },

    // === Container operations ===
    getQuantity(L) {
      const obj = toTTSObject(L, 1);
      if (obj.type === "Deck" || obj.type === "Bag" || obj.type === "Infinite_Bag") {
        lua.lua_pushinteger(L, obj.containedObjects.length);
      } else {
        lua.lua_pushinteger(L, -1);
      }
      return 1;
    },
    getObjects(L) {
      const obj = toTTSObject(L, 1);
      lua.lua_newtable(L);
      if (obj.containedObjects) {
        for (let i = 0; i < obj.containedObjects.length; i++) {
          const contained = obj.containedObjects[i];
          lua.lua_newtable(L);
          lua.lua_pushliteral(L, contained.guid);
          lua.lua_setfield(L, -2, to_luastring("guid"));
          lua.lua_pushliteral(L, contained.name || "");
          lua.lua_setfield(L, -2, to_luastring("name"));
          lua.lua_pushliteral(L, contained.description || "");
          lua.lua_setfield(L, -2, to_luastring("description"));
          lua.lua_pushliteral(L, contained.gm_notes || "");
          lua.lua_setfield(L, -2, to_luastring("gm_notes"));
          lua.lua_pushinteger(L, i);
          lua.lua_setfield(L, -2, to_luastring("index"));
          lua.lua_pushliteral(L, contained.script_code || "");
          lua.lua_setfield(L, -2, to_luastring("lua_script"));
          lua.lua_pushliteral(L, contained.script_state || "");
          lua.lua_setfield(L, -2, to_luastring("lua_script_state"));
          lua.lua_pushliteral(L, contained.memo || "");
          lua.lua_setfield(L, -2, to_luastring("memo"));
          lua.lua_rawseti(L, -2, i + 1);
        }
      }
      return 1;
    },
    shuffle(L) {
      const obj = toTTSObject(L, 1);
      if (obj.containedObjects) {
        for (let i = obj.containedObjects.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [obj.containedObjects[i], obj.containedObjects[j]] =
            [obj.containedObjects[j], obj.containedObjects[i]];
        }
      }
      obj.needsUpdate = true;
      return 0;
    },
    putObject(L) {
      const container = toTTSObject(L, 1);
      const obj = toTTSObject(L, 2);

      // If both are cards and container is not a deck, form a new deck
      if (container.type === "Card" && obj.type === "Card") {
        // Convert container to deck
        container.type = "Deck";
        container.containedObjects = [
          createTTSObject({ guid: container.guid, type: "Card", name: container.name,
            cardId: container.cardId, customDeck: container.customDeck }),
          createTTSObject({ guid: obj.guid, type: "Card", name: obj.name,
            cardId: obj.cardId, customDeck: obj.customDeck })
        ];
        container.guid = generateGUID(); // deck gets new GUID
        gameState.removeObject(obj.guid);
        pushTTSObject(L, container);
        return 1;
      }

      // Add to existing container
      if (container.type === "Deck" || container.type === "Bag" || container.type === "Infinite_Bag") {
        container.containedObjects.push(obj);
        gameState.removeObject(obj.guid);
        container.needsUpdate = true;
        gameState.fireEvent("onObjectEnterContainer", [container, obj]);
      }
      pushTTSObject(L, container);
      return 1;
    },
    takeObject(L) {
      const container = toTTSObject(L, 1);
      if (!container.containedObjects || container.containedObjects.length === 0) {
        lua.lua_pushnil(L);
        return 1;
      }

      // Parse parameters table
      let position = { x: container.position.x + 2, y: container.position.y, z: container.position.z };
      let rotation = { ...container.rotation };
      let guid = null;
      let index = null;
      let top = true;
      let smooth = true;
      let flip = false;
      let callbackProxy = null;

      if (lua.lua_gettop(L) >= 2 && lua.lua_type(L, 2) === lua.LUA_TTABLE) {
        lua.lua_getfield(L, 2, to_luastring("position"));
        if (lua.lua_type(L, -1) !== lua.LUA_TNIL) {
          const v = toVector(L, -1);
          position = { x: v.x, y: v.y, z: v.z };
        }
        lua.lua_pop(L, 1);

        lua.lua_getfield(L, 2, to_luastring("rotation"));
        if (lua.lua_type(L, -1) !== lua.LUA_TNIL) {
          const v = toVector(L, -1);
          rotation = { x: v.x, y: v.y, z: v.z };
        }
        lua.lua_pop(L, 1);

        lua.lua_getfield(L, 2, to_luastring("guid"));
        if (lua.lua_type(L, -1) === lua.LUA_TSTRING) guid = lua.lua_tojsstring(L, -1);
        lua.lua_pop(L, 1);

        lua.lua_getfield(L, 2, to_luastring("index"));
        if (lua.lua_type(L, -1) === lua.LUA_TNUMBER) index = lua.lua_tointeger(L, -1);
        lua.lua_pop(L, 1);

        lua.lua_getfield(L, 2, to_luastring("top"));
        if (lua.lua_type(L, -1) === lua.LUA_TBOOLEAN) top = lua.lua_toboolean(L, -1);
        lua.lua_pop(L, 1);

        lua.lua_getfield(L, 2, to_luastring("smooth"));
        if (lua.lua_type(L, -1) === lua.LUA_TBOOLEAN) smooth = lua.lua_toboolean(L, -1);
        lua.lua_pop(L, 1);

        lua.lua_getfield(L, 2, to_luastring("flip"));
        if (lua.lua_type(L, -1) === lua.LUA_TBOOLEAN) flip = lua.lua_toboolean(L, -1);
        lua.lua_pop(L, 1);

        lua.lua_getfield(L, 2, to_luastring("callback_function"));
        if (lua.lua_type(L, -1) === lua.LUA_TFUNCTION) callbackProxy = lua.lua_toproxy(L, -1);
        lua.lua_pop(L, 1);
      }

      // Find the object to take
      let takenIdx = -1;
      if (guid) {
        takenIdx = container.containedObjects.findIndex(o => o.guid === guid);
      } else if (index !== null) {
        takenIdx = index;
      } else {
        takenIdx = top ? container.containedObjects.length - 1 : 0;
      }

      if (takenIdx < 0 || takenIdx >= container.containedObjects.length) {
        lua.lua_pushnil(L);
        return 1;
      }

      const takenData = container.containedObjects.splice(takenIdx, 1)[0];
      const takenObj = createTTSObject({
        ...takenData,
        position,
        rotation: flip ? { ...rotation, z: 180 } : rotation,
        spawning: false,
      });

      if (smooth) {
        takenObj.smooth_move_target = position;
        takenObj.position = { ...container.position };
      }

      gameState.addObject(takenObj);
      container.needsUpdate = true;

      // Handle deck destruction (deck with 1 card left becomes a card)
      if (container.type === "Deck" && container.containedObjects.length === 1) {
        const lastCard = container.containedObjects[0];
        const remainder = createTTSObject({
          ...lastCard,
          position: { ...container.position },
          rotation: { ...container.rotation },
        });
        gameState.addObject(remainder);
        container.remainder = remainder;
        gameState.removeObject(container.guid);
      }

      gameState.fireEvent("onObjectLeaveContainer", [container, takenObj]);

      // Fire callback
      if (callbackProxy) {
        callbackProxy(L);
        pushTTSObject(L, takenObj);
        lua.lua_pcall(L, 1, 0, 0);
      }

      pushTTSObject(L, takenObj);
      return 1;
    },
    deal(L) {
      const obj = toTTSObject(L, 1);
      const count = lua.lua_tointeger(L, 2);
      // Simplified: just log. Full implementation needs hand zones.
      console.log(`[TTS] ${obj.guid}.deal(${count})`);
      return 0;
    },
    cut(L) {
      const obj = toTTSObject(L, 1);
      const count = lua.lua_gettop(L) >= 2 ? lua.lua_tointeger(L, 2) : Math.floor(obj.containedObjects.length / 2);
      // Split into two decks
      const lower = obj.containedObjects.splice(0, count);
      const upperObj = createTTSObject({
        guid: generateGUID(), type: "Deck", name: "Deck",
        position: { x: obj.position.x + 1, y: obj.position.y, z: obj.position.z },
        containedObjects: lower,
      });
      gameState.addObject(upperObj);
      obj.needsUpdate = true;
      lua.lua_newtable(L);
      pushTTSObject(L, obj); lua.lua_rawseti(L, -2, 1);
      pushTTSObject(L, upperObj); lua.lua_rawseti(L, -2, 2);
      return 1;
    },
    spread(L) {
      // Simplified: spread cards out
      const obj = toTTSObject(L, 1);
      const dist = lua.lua_gettop(L) >= 2 ? lua.lua_tonumber(L, 2) : 1;
      console.log(`[TTS] ${obj.guid}.spread(${dist})`);
      return 0;
    },

    // === Cross-script communication ===
    call(L) {
      const obj = toTTSObject(L, 1);
      const funcName = lua.lua_tojsstring(L, 2);
      // Get params if provided
      const nargs = lua.lua_gettop(L);
      // Call function in object's environment
      if (obj.luaEnvProxy) {
        obj.luaEnvProxy(L);
        lua.lua_getfield(L, -1, to_luastring(funcName));
        if (lua.lua_type(L, -1) === lua.LUA_TFUNCTION) {
          // Push arguments
          let argCount = 0;
          if (nargs >= 3) {
            for (let i = 3; i <= nargs; i++) {
              lua.lua_pushvalue(L, i);
              argCount++;
            }
          }
          lua.lua_pcall(L, argCount, 1, 0);
          lua.lua_remove(L, -2); // remove env table
          return 1;
        }
        lua.lua_pop(L, 2); // pop nil function and env
      }
      lua.lua_pushnil(L);
      return 1;
    },
    getVar(L) {
      const obj = toTTSObject(L, 1);
      const name = lua.lua_tojsstring(L, 2);
      if (obj.luaEnvProxy) {
        obj.luaEnvProxy(L);
        lua.lua_getfield(L, -1, to_luastring(name));
        lua.lua_remove(L, -2);
        return 1;
      }
      lua.lua_pushnil(L);
      return 1;
    },
    setVar(L) {
      const obj = toTTSObject(L, 1);
      const name = lua.lua_tojsstring(L, 2);
      if (obj.luaEnvProxy) {
        obj.luaEnvProxy(L);
        lua.lua_pushvalue(L, 3);
        lua.lua_setfield(L, -2, to_luastring(name));
        lua.lua_pop(L, 1);
      }
      return 0;
    },
    getTable(L) {
      const obj = toTTSObject(L, 1);
      const name = lua.lua_tojsstring(L, 2);
      if (obj.luaEnvProxy) {
        obj.luaEnvProxy(L);
        lua.lua_getfield(L, -1, to_luastring(name));
        lua.lua_remove(L, -2);
        return 1;
      }
      lua.lua_pushnil(L);
      return 1;
    },
    setTable(L) {
      const obj = toTTSObject(L, 1);
      const name = lua.lua_tojsstring(L, 2);
      if (obj.luaEnvProxy) {
        obj.luaEnvProxy(L);
        lua.lua_pushvalue(L, 3);
        lua.lua_setfield(L, -2, to_luastring(name));
        lua.lua_pop(L, 1);
      }
      return 0;
    },
    getLuaScript(L) {
      const obj = toTTSObject(L, 1);
      lua.lua_pushliteral(L, obj.script_code);
      return 1;
    },
    setLuaScript(L) {
      const obj = toTTSObject(L, 1);
      obj.script_code = lua.lua_tojsstring(L, 2);
      return 0;
    },

    // === Highlight ===
    highlightOn(L) {
      const obj = toTTSObject(L, 1);
      // Visual only - store for client rendering
      obj.needsUpdate = true;
      return 0;
    },
    highlightOff(L) {
      const obj = toTTSObject(L, 1);
      obj.needsUpdate = true;
      return 0;
    },

    // === getData / getJSON ===
    getData(L) {
      const obj = toTTSObject(L, 1);
      jsToLua(L, objectToSaveData(obj));
      return 1;
    },
    getJSON(L) {
      const obj = toTTSObject(L, 1);
      const indented = lua.lua_gettop(L) >= 2 ? lua.lua_toboolean(L, 2) : true;
      const data = objectToSaveData(obj);
      lua.lua_pushliteral(L, indented ? JSON.stringify(data, null, 2) : JSON.stringify(data));
      return 1;
    },

    // === Collision registration (stubs) ===
    registerCollisions(L) { return 0; },
    unregisterCollisions(L) { return 0; },

    // === Context menu (stubs) ===
    addContextMenuItem(L) { return 0; },
    clearContextMenu(L) { return 0; },

    // === Snap points (stubs) ===
    getSnapPoints(L) { lua.lua_newtable(L); return 1; },
    setSnapPoints(L) { return 0; },

    // === Decals (stubs) ===
    getDecals(L) { lua.lua_newtable(L); return 1; },
    setDecals(L) { return 0; },

    // === Hiding (stubs) ===
    setHiddenFrom(L) { return 0; },
    setInvisibleTo(L) { return 0; },
    attachHider(L) { return 0; },
    attachInvisibleHider(L) { return 0; },

    // === Buttons/Inputs (stubs) ===
    createButton(L) { return 0; },
    editButton(L) { return 0; },
    removeButton(L) { return 0; },
    clearButtons(L) { return 0; },
    getButtons(L) { lua.lua_newtable(L); return 1; },
    createInput(L) { return 0; },
    editInput(L) { return 0; },
    removeInput(L) { return 0; },
    clearInputs(L) { return 0; },
    getInputs(L) { lua.lua_newtable(L); return 1; },

    // === Bounds ===
    getBounds(L) {
      const obj = toTTSObject(L, 1);
      lua.lua_newtable(L);
      pushVector(L, obj.position.x, obj.position.y, obj.position.z);
      lua.lua_setfield(L, -2, to_luastring("center"));
      pushVector(L, obj.scale.x, obj.scale.y, obj.scale.z);
      lua.lua_setfield(L, -2, to_luastring("size"));
      pushVector(L, 0, 0, 0);
      lua.lua_setfield(L, -2, to_luastring("offset"));
      return 1;
    },
    getBoundsNormalized(L) { return methods.getBounds(L); },

    // === States (stub) ===
    getStateId(L) { lua.lua_pushinteger(L, -1); return 1; },
    getStates(L) { lua.lua_newtable(L); return 1; },

    // === Zones ===
    getZones(L) { lua.lua_newtable(L); return 1; },

    // === Custom object ===
    getCustomObject(L) {
      const obj = toTTSObject(L, 1);
      if (obj.customDeck) jsToLua(L, obj.customDeck);
      else if (obj.customMesh) jsToLua(L, obj.customMesh);
      else lua.lua_newtable(L);
      return 1;
    },
    setCustomObject(L) {
      const obj = toTTSObject(L, 1);
      const data = luaToJS(L, 2);
      if (obj.type.startsWith("Custom") || obj.type === "Card" || obj.type === "Deck") {
        obj.customDeck = data;
      }
      return 0;
    },
    reload(L) {
      const obj = toTTSObject(L, 1);
      pushTTSObject(L, obj);
      return 1;
    },

    // === Joint (stub) ===
    getJoints(L) { lua.lua_newtable(L); return 1; },

    // === Selection ===
    addToPlayerSelection(L) { return 0; },
    removeFromPlayerSelection(L) { return 0; },
    getSelectingPlayers(L) { lua.lua_newtable(L); return 1; },
  };

  for (const [name, fn] of Object.entries(methods)) {
    lua.lua_pushjsfunction(L, fn);
    lua.lua_setfield(L, -2, to_luastring(name));
  }
  lua.lua_setfield(L, -2, to_luastring("__methods"));

  lua.lua_pop(L, 1); // pop metatable
}

/**
 * Convert a TTSObject to TTS save format data.
 * @param {TTSObject} obj
 * @returns {object}
 */
export function objectToSaveData(obj) {
  return {
    Name: obj.type,
    GUID: obj.guid,
    Nickname: obj.name,
    Description: obj.description,
    GMNotes: obj.gm_notes,
    Transform: {
      posX: obj.position.x, posY: obj.position.y, posZ: obj.position.z,
      rotX: obj.rotation.x, rotY: obj.rotation.y, rotZ: obj.rotation.z,
      scaleX: obj.scale.x, scaleY: obj.scale.y, scaleZ: obj.scale.z,
    },
    Locked: obj.locked,
    Memo: obj.memo,
    LuaScript: obj.script_code,
    LuaScriptState: obj.script_state,
    Tags: obj.tags,
    ColorDiffuse: obj.color_tint,
    ContainedObjects: obj.containedObjects?.map(objectToSaveData) || [],
    CardID: obj.cardId,
    CustomDeck: obj.customDeck,
  };
}
