// @ts-check
/**
 * TTS Player API: Player["White"], Player.getPlayers(), etc.
 */

import { lua, lauxlib, to_luastring } from "../fengari-slim.js";
import { pushVector } from "./vector.js";
import { pushColor, NAMED_COLORS } from "./color.js";
import { pushTTSObject } from "./object.js";

/**
 * @typedef {Object} TTSPlayer
 * @property {string} color
 * @property {string} steam_name
 * @property {string} steam_id
 * @property {boolean} admin
 * @property {boolean} host
 * @property {boolean} promoted
 * @property {boolean} seated
 * @property {boolean} blindfolded
 * @property {number} lift_height
 * @property {string} team
 * @property {{x:number,y:number,z:number}} pointer_position
 * @property {number} pointer_rotation
 * @property {string} connectionId - PartyKit connection ID
 */

const PLAYER_MT = to_luastring("TTS_Player");

const ALL_COLORS = [
  "White", "Brown", "Red", "Orange", "Yellow", "Green",
  "Teal", "Blue", "Purple", "Pink", "Grey", "Black"
];

/**
 * @param {any} L
 * @param {TTSPlayer} player
 */
export function pushTTSPlayer(L, player) {
  const udata = lua.lua_newuserdata(L, player);
  lauxlib.luaL_setmetatable(L, PLAYER_MT);
}

/**
 * @param {any} L
 * @param {() => Map<string, TTSPlayer>} getPlayers - Returns color -> player map
 * @param {(msg: string, playerColor: string) => void} sendToPlayer
 */
export function registerPlayerAPI(L, getPlayers, sendToPlayer) {
  // Create Player metatable
  lauxlib.luaL_newmetatable(L, PLAYER_MT);

  // __index for player instances
  lua.lua_pushjsfunction(L, function(L) {
    const player = /** @type {TTSPlayer} */ (lua.lua_touserdata(L, 1));
    const key = lua.lua_tojsstring(L, 2);

    // Properties
    switch (key) {
      case "color": lua.lua_pushliteral(L, player.color); return 1;
      case "steam_name": lua.lua_pushliteral(L, player.steam_name); return 1;
      case "steam_id": lua.lua_pushliteral(L, player.steam_id); return 1;
      case "admin": lua.lua_pushboolean(L, player.admin); return 1;
      case "host": lua.lua_pushboolean(L, player.host); return 1;
      case "promoted": lua.lua_pushboolean(L, player.promoted); return 1;
      case "seated": lua.lua_pushboolean(L, player.seated); return 1;
      case "blindfolded": lua.lua_pushboolean(L, player.blindfolded); return 1;
      case "lift_height": lua.lua_pushnumber(L, player.lift_height); return 1;
      case "team": lua.lua_pushliteral(L, player.team); return 1;
    }

    // Methods
    lauxlib.luaL_getmetatable(L, PLAYER_MT);
    lua.lua_getfield(L, -1, to_luastring("__methods"));
    lua.lua_getfield(L, -1, to_luastring(key));
    return 1;
  });
  lua.lua_setfield(L, -2, to_luastring("__index"));

  // __newindex for writable properties
  lua.lua_pushjsfunction(L, function(L) {
    const player = /** @type {TTSPlayer} */ (lua.lua_touserdata(L, 1));
    const key = lua.lua_tojsstring(L, 2);
    switch (key) {
      case "blindfolded": player.blindfolded = lua.lua_toboolean(L, 3); break;
      case "lift_height": player.lift_height = lua.lua_tonumber(L, 3); break;
      case "promoted": player.promoted = lua.lua_toboolean(L, 3); break;
      case "team": player.team = lua.lua_tojsstring(L, 3); break;
    }
    return 0;
  });
  lua.lua_setfield(L, -2, to_luastring("__newindex"));

  // __tostring
  lua.lua_pushjsfunction(L, function(L) {
    const player = /** @type {TTSPlayer} */ (lua.lua_touserdata(L, 1));
    lua.lua_pushliteral(L, `Player[${player.color}] ${player.steam_name}`);
    return 1;
  });
  lua.lua_setfield(L, -2, to_luastring("__tostring"));

  // Methods
  lua.lua_newtable(L);
  const methods = {
    broadcast(L) {
      const player = /** @type {TTSPlayer} */ (lua.lua_touserdata(L, 1));
      const msg = lua.lua_tojsstring(L, 2);
      sendToPlayer(msg, player.color);
      return 0;
    },
    print(L) {
      const player = /** @type {TTSPlayer} */ (lua.lua_touserdata(L, 1));
      const msg = lua.lua_tojsstring(L, 2);
      sendToPlayer(msg, player.color);
      return 0;
    },
    getPointerPosition(L) {
      const player = /** @type {TTSPlayer} */ (lua.lua_touserdata(L, 1));
      pushVector(L, player.pointer_position.x, player.pointer_position.y, player.pointer_position.z);
      return 1;
    },
    getPointerRotation(L) {
      const player = /** @type {TTSPlayer} */ (lua.lua_touserdata(L, 1));
      lua.lua_pushnumber(L, player.pointer_rotation);
      return 1;
    },
    changeColor(L) {
      const player = /** @type {TTSPlayer} */ (lua.lua_touserdata(L, 1));
      const newColor = lua.lua_tojsstring(L, 2);
      player.color = newColor;
      return 0;
    },
    getHandCount(L) {
      lua.lua_pushinteger(L, 1); // Default 1 hand zone
      return 1;
    },
    getHandObjects(L) {
      // Stub - would need hand zone tracking
      lua.lua_newtable(L);
      return 1;
    },
    getHandTransform(L) {
      lua.lua_newtable(L);
      pushVector(L, 0, 0, 0);
      lua.lua_setfield(L, -2, to_luastring("position"));
      pushVector(L, 0, 0, 0);
      lua.lua_setfield(L, -2, to_luastring("rotation"));
      pushVector(L, 1, 1, 1);
      lua.lua_setfield(L, -2, to_luastring("scale"));
      return 1;
    },
    getHoldingObjects(L) { lua.lua_newtable(L); return 1; },
    getHoverObject(L) { lua.lua_pushnil(L); return 1; },
    getSelectedObjects(L) { lua.lua_newtable(L); return 1; },
    clearSelectedObjects(L) { return 0; },
    kick(L) { return 0; },
    promote(L) {
      const player = /** @type {TTSPlayer} */ (lua.lua_touserdata(L, 1));
      player.promoted = true;
      return 0;
    },
    mute(L) { return 0; },
    pingTable(L) { return 0; },
    lookAt(L) { return 0; },
    attachCameraToObject(L) { return 0; },
    setCameraMode(L) { return 0; },
    copy(L) { lua.lua_newtable(L); return 1; },
    paste(L) { return 0; },
    // Dialog stubs
    showConfirmDialog(L) { return 0; },
    showInfoDialog(L) { return 0; },
    showInputDialog(L) { return 0; },
    showColorDialog(L) { return 0; },
    showMemoDialog(L) { return 0; },
    showOptionsDialog(L) { return 0; },
    setUITheme(L) { return 0; },
    setHandTransform(L) { return 0; },
  };
  for (const [name, fn] of Object.entries(methods)) {
    lua.lua_pushjsfunction(L, fn);
    lua.lua_setfield(L, -2, to_luastring(name));
  }
  lua.lua_setfield(L, -2, to_luastring("__methods"));

  lua.lua_pop(L, 1); // pop metatable

  // Create the Player table with __index metamethod for Player["White"] access
  lua.lua_newtable(L); // Player table

  // Static methods
  // Player.getPlayers()
  lua.lua_pushjsfunction(L, function(L) {
    const players = getPlayers();
    lua.lua_newtable(L);
    let i = 1;
    for (const [color, player] of players) {
      if (player.seated) {
        pushTTSPlayer(L, player);
        lua.lua_rawseti(L, -2, i++);
      }
    }
    return 1;
  });
  lua.lua_setfield(L, -2, to_luastring("getPlayers"));

  // Player.getSpectators()
  lua.lua_pushjsfunction(L, function(L) {
    const players = getPlayers();
    lua.lua_newtable(L);
    let i = 1;
    for (const [color, player] of players) {
      if (color === "Grey" || !player.seated) {
        pushTTSPlayer(L, player);
        lua.lua_rawseti(L, -2, i++);
      }
    }
    return 1;
  });
  lua.lua_setfield(L, -2, to_luastring("getSpectators"));

  // Player.getAvailableColors()
  lua.lua_pushjsfunction(L, function(L) {
    lua.lua_newtable(L);
    for (let i = 0; i < ALL_COLORS.length; i++) {
      lua.lua_pushliteral(L, ALL_COLORS[i]);
      lua.lua_rawseti(L, -2, i + 1);
    }
    return 1;
  });
  lua.lua_setfield(L, -2, to_luastring("getAvailableColors"));

  // Player.getColors()
  lua.lua_pushjsfunction(L, function(L) {
    lua.lua_newtable(L);
    for (let i = 0; i < ALL_COLORS.length; i++) {
      lua.lua_pushliteral(L, ALL_COLORS[i]);
      lua.lua_rawseti(L, -2, i + 1);
    }
    return 1;
  });
  lua.lua_setfield(L, -2, to_luastring("getColors"));

  // Player.Action enum
  lua.lua_newtable(L);
  const actions = ["Copy","Cut","Delete","FlipIncrementalLeft","FlipIncrementalRight",
    "FlipOver","Group","Paste","PickUp","Randomize","RotateIncrementalLeft",
    "RotateIncrementalRight","RotateOver","Select","Under"];
  for (let i = 0; i < actions.length; i++) {
    lua.lua_pushinteger(L, i + 1);
    lua.lua_setfield(L, -2, to_luastring(actions[i]));
  }
  lua.lua_setfield(L, -2, to_luastring("Action"));

  // Set metatable on Player for Player["White"] access
  lua.lua_newtable(L); // metatable
  lua.lua_pushjsfunction(L, function(L) {
    // __index: Player["White"] -> find player by color
    const key = lua.lua_tojsstring(L, 2);
    const players = getPlayers();
    const player = players.get(key);
    if (player) {
      pushTTSPlayer(L, player);
    } else {
      // Return a "not seated" player stub
      pushTTSPlayer(L, {
        color: key, steam_name: "", steam_id: "",
        admin: false, host: false, promoted: false,
        seated: false, blindfolded: false, lift_height: 0.5,
        team: "", pointer_position: {x:0,y:0,z:0}, pointer_rotation: 0,
        connectionId: "",
      });
    }
    return 1;
  });
  lua.lua_setfield(L, -2, to_luastring("__index"));
  lua.lua_setmetatable(L, -2);

  lua.lua_setglobal(L, to_luastring("Player"));
}

export { ALL_COLORS };
