// @ts-check
/**
 * TTS Turns module
 */

import { lua, to_luastring } from "../fengari-slim.js";
import { luaToJS, jsToLua } from "./json-module.js";

/**
 * @typedef {Object} TurnsState
 * @property {boolean} enable
 * @property {number} type - 1=auto, 2=custom
 * @property {string[]} order - color strings
 * @property {boolean} reverse_order
 * @property {boolean} skip_empty_hands
 * @property {boolean} disable_interactations
 * @property {boolean} pass_turns
 * @property {string} turn_color
 * @property {number} _currentIndex
 */

export class TurnsManager {
  constructor() {
    /** @type {TurnsState} */
    this.state = {
      enable: false,
      type: 1,
      order: [],
      reverse_order: false,
      skip_empty_hands: false,
      disable_interactations: false,
      pass_turns: true,
      turn_color: "",
      _currentIndex: 0,
    };
    /** @type {((color: string) => void) | null} */
    this.onTurnChange = null;
  }

  endTurn() {
    if (!this.state.enable || this.state.order.length === 0) return;
    const dir = this.state.reverse_order ? -1 : 1;
    this.state._currentIndex = (this.state._currentIndex + dir + this.state.order.length) % this.state.order.length;
    const prev = this.state.turn_color;
    this.state.turn_color = this.state.order[this.state._currentIndex];
    if (this.onTurnChange) this.onTurnChange(this.state.turn_color);
  }

  getPreviousTurnColor() {
    if (this.state.order.length === 0) return "";
    const dir = this.state.reverse_order ? -1 : 1;
    const prevIdx = (this.state._currentIndex - dir + this.state.order.length) % this.state.order.length;
    return this.state.order[prevIdx];
  }

  getNextTurnColor() {
    if (this.state.order.length === 0) return "";
    const dir = this.state.reverse_order ? -1 : 1;
    const nextIdx = (this.state._currentIndex + dir + this.state.order.length) % this.state.order.length;
    return this.state.order[nextIdx];
  }
}

/**
 * @param {any} L
 * @param {TurnsManager} turnsManager
 */
export function registerTurnsModule(L, turnsManager) {
  lua.lua_newtable(L); // Turns table proxy

  // Use metatable for property-style access
  lua.lua_newtable(L); // metatable

  // __index
  lua.lua_pushjsfunction(L, function(L) {
    const key = lua.lua_tojsstring(L, 2);
    const s = turnsManager.state;
    switch (key) {
      case "enable": lua.lua_pushboolean(L, s.enable); return 1;
      case "type": lua.lua_pushinteger(L, s.type); return 1;
      case "order": jsToLua(L, s.order); return 1;
      case "reverse_order": lua.lua_pushboolean(L, s.reverse_order); return 1;
      case "skip_empty_hands": lua.lua_pushboolean(L, s.skip_empty_hands); return 1;
      case "disable_interactations": lua.lua_pushboolean(L, s.disable_interactations); return 1;
      case "pass_turns": lua.lua_pushboolean(L, s.pass_turns); return 1;
      case "turn_color": lua.lua_pushliteral(L, s.turn_color); return 1;
      case "getTurnOrder":
        lua.lua_pushjsfunction(L, function(L) { jsToLua(L, s.order); return 1; });
        return 1;
      case "getPreviousTurnColor":
        lua.lua_pushjsfunction(L, function(L) {
          lua.lua_pushliteral(L, turnsManager.getPreviousTurnColor());
          return 1;
        });
        return 1;
      case "getNextTurnColor":
        lua.lua_pushjsfunction(L, function(L) {
          lua.lua_pushliteral(L, turnsManager.getNextTurnColor());
          return 1;
        });
        return 1;
      case "endTurn":
        lua.lua_pushjsfunction(L, function(L) {
          turnsManager.endTurn();
          return 0;
        });
        return 1;
    }
    lua.lua_pushnil(L);
    return 1;
  });
  lua.lua_setfield(L, -2, to_luastring("__index"));

  // __newindex
  lua.lua_pushjsfunction(L, function(L) {
    const key = lua.lua_tojsstring(L, 2);
    const s = turnsManager.state;
    switch (key) {
      case "enable": s.enable = lua.lua_toboolean(L, 3); break;
      case "type": s.type = lua.lua_tointeger(L, 3); break;
      case "order": {
        const arr = luaToJS(L, 3);
        s.order = Array.isArray(arr) ? arr : [];
        break;
      }
      case "reverse_order": s.reverse_order = lua.lua_toboolean(L, 3); break;
      case "skip_empty_hands": s.skip_empty_hands = lua.lua_toboolean(L, 3); break;
      case "disable_interactations": s.disable_interactations = lua.lua_toboolean(L, 3); break;
      case "pass_turns": s.pass_turns = lua.lua_toboolean(L, 3); break;
      case "turn_color": s.turn_color = lua.lua_tojsstring(L, 3); break;
    }
    return 0;
  });
  lua.lua_setfield(L, -2, to_luastring("__newindex"));

  lua.lua_setmetatable(L, -2);
  lua.lua_setglobal(L, to_luastring("Turns"));
}
