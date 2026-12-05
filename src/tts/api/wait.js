// @ts-check
/**
 * TTS Wait module: Wait.time(), Wait.frames(), Wait.condition(), Wait.stop(), Wait.stopAll()
 */

import { lua, lauxlib, to_luastring } from "../fengari-slim.js";

/**
 * @typedef {Object} WaitEntry
 * @property {number} id
 * @property {"time"|"frames"|"condition"} type
 * @property {any} funcProxy - Lua function proxy
 * @property {number} [remaining] - seconds remaining (time) or frames remaining (frames)
 * @property {number} [interval] - repeat interval in seconds (time only)
 * @property {number} [repetitions] - times left to fire (-1 = infinite)
 * @property {any} [conditionProxy] - Lua condition function proxy (condition only)
 * @property {number} [timeout] - timeout seconds (condition only)
 * @property {number} [timeoutRemaining] - remaining timeout (condition only)
 * @property {any} [timeoutFuncProxy] - timeout callback proxy (condition only)
 */

export class WaitManager {
  constructor() {
    /** @type {Map<number, WaitEntry>} */
    this.entries = new Map();
    this.nextId = 1;
  }

  /**
   * @param {any} funcProxy
   * @param {number} seconds
   * @param {number} repetitions - -1 for infinite
   * @returns {number} id
   */
  addTime(funcProxy, seconds, repetitions = 1) {
    const id = this.nextId++;
    this.entries.set(id, {
      id, type: "time", funcProxy,
      remaining: seconds, interval: seconds,
      repetitions
    });
    return id;
  }

  /**
   * @param {any} funcProxy
   * @param {number} frames
   * @returns {number} id
   */
  addFrames(funcProxy, frames = 1) {
    const id = this.nextId++;
    this.entries.set(id, {
      id, type: "frames", funcProxy,
      remaining: frames
    });
    return id;
  }

  /**
   * @param {any} funcProxy
   * @param {any} conditionProxy
   * @param {number} [timeout]
   * @param {any} [timeoutFuncProxy]
   * @returns {number} id
   */
  addCondition(funcProxy, conditionProxy, timeout, timeoutFuncProxy) {
    const id = this.nextId++;
    this.entries.set(id, {
      id, type: "condition", funcProxy, conditionProxy,
      timeout, timeoutRemaining: timeout, timeoutFuncProxy
    });
    return id;
  }

  /** @param {number} id */
  stop(id) {
    this.entries.delete(id);
  }

  stopAll() {
    this.entries.clear();
  }

  /**
   * Process wait entries for one frame.
   * @param {any} L - Lua state
   * @param {number} dt - delta time in seconds
   * @returns {void}
   */
  update(L, dt) {
    const toRemove = [];

    for (const [id, entry] of this.entries) {
      if (entry.type === "time") {
        entry.remaining = (entry.remaining || 0) - dt;
        if (entry.remaining <= 0) {
          // Fire callback
          this._callLuaFunc(L, entry.funcProxy);
          if (entry.repetitions === -1) {
            // Infinite repeat
            entry.remaining = (entry.interval || 0) + entry.remaining;
          } else if (entry.repetitions !== undefined && entry.repetitions > 1) {
            entry.repetitions--;
            entry.remaining = (entry.interval || 0) + entry.remaining;
          } else {
            toRemove.push(id);
          }
        }
      } else if (entry.type === "frames") {
        entry.remaining = (entry.remaining || 0) - 1;
        if (entry.remaining <= 0) {
          this._callLuaFunc(L, entry.funcProxy);
          toRemove.push(id);
        }
      } else if (entry.type === "condition") {
        // Check condition
        const met = this._callLuaCondition(L, entry.conditionProxy);
        if (met) {
          this._callLuaFunc(L, entry.funcProxy);
          toRemove.push(id);
        } else if (entry.timeout !== undefined) {
          entry.timeoutRemaining = (entry.timeoutRemaining || 0) - dt;
          if (entry.timeoutRemaining <= 0) {
            if (entry.timeoutFuncProxy) {
              this._callLuaFunc(L, entry.timeoutFuncProxy);
            }
            toRemove.push(id);
          }
        }
      }
    }

    for (const id of toRemove) {
      this.entries.delete(id);
    }
  }

  /**
   * @param {any} L
   * @param {any} proxy
   */
  _callLuaFunc(L, proxy) {
    try {
      proxy(L);
      lua.lua_pcall(L, 0, 0, 0);
    } catch (e) {
      console.error("[Wait] Error calling Lua function:", e);
      // Clean up stack if needed
      lua.lua_settop(L, 0);
    }
  }

  /**
   * @param {any} L
   * @param {any} proxy
   * @returns {boolean}
   */
  _callLuaCondition(L, proxy) {
    try {
      proxy(L);
      lua.lua_pcall(L, 0, 1, 0);
      const result = lua.lua_toboolean(L, -1);
      lua.lua_pop(L, 1);
      return result;
    } catch (e) {
      console.error("[Wait] Error calling Lua condition:", e);
      lua.lua_settop(L, 0);
      return false;
    }
  }
}

/**
 * @param {any} L
 * @param {WaitManager} waitManager
 */
export function registerWaitModule(L, waitManager) {
  lua.lua_newtable(L); // Wait table

  // Wait.time(func, seconds, [repetitions])
  lua.lua_pushjsfunction(L, function(L) {
    const func = lua.lua_toproxy(L, 1);
    const seconds = lua.lua_tonumber(L, 2);
    const repetitions = lua.lua_gettop(L) >= 3 ? lua.lua_tointeger(L, 3) : 1;
    const id = waitManager.addTime(func, seconds, repetitions);
    lua.lua_pushinteger(L, id);
    return 1;
  });
  lua.lua_setfield(L, -2, to_luastring("time"));

  // Wait.frames(func, [numberFrames])
  lua.lua_pushjsfunction(L, function(L) {
    const func = lua.lua_toproxy(L, 1);
    const frames = lua.lua_gettop(L) >= 2 ? lua.lua_tointeger(L, 2) : 1;
    const id = waitManager.addFrames(func, frames);
    lua.lua_pushinteger(L, id);
    return 1;
  });
  lua.lua_setfield(L, -2, to_luastring("frames"));

  // Wait.condition(func, conditionFunc, [timeout], [timeoutFunc])
  lua.lua_pushjsfunction(L, function(L) {
    const func = lua.lua_toproxy(L, 1);
    const condFunc = lua.lua_toproxy(L, 2);
    const timeout = lua.lua_gettop(L) >= 3 ? lua.lua_tonumber(L, 3) : undefined;
    const timeoutFunc = lua.lua_gettop(L) >= 4 ? lua.lua_toproxy(L, 4) : undefined;
    const id = waitManager.addCondition(func, condFunc, timeout, timeoutFunc);
    lua.lua_pushinteger(L, id);
    return 1;
  });
  lua.lua_setfield(L, -2, to_luastring("condition"));

  // Wait.stop(id)
  lua.lua_pushjsfunction(L, function(L) {
    const id = lua.lua_tointeger(L, 1);
    waitManager.stop(id);
    return 0;
  });
  lua.lua_setfield(L, -2, to_luastring("stop"));

  // Wait.stopAll()
  lua.lua_pushjsfunction(L, function(L) {
    waitManager.stopAll();
    return 0;
  });
  lua.lua_setfield(L, -2, to_luastring("stopAll"));

  lua.lua_setglobal(L, to_luastring("Wait"));
}
