// @ts-check
/**
 * TTS Event dispatcher. Calls Lua event functions in global and object scripts.
 */

import { lua, lauxlib, to_luastring } from "../fengari-slim.js";
import { pushVector } from "./vector.js";
import { pushColor } from "./color.js";

/**
 * @typedef {import("./object.js").TTSObject} TTSObject
 */

export class EventDispatcher {
  /**
   * @param {any} L - Lua state
   * @param {() => Map<string, any>} getObjectEnvs - Returns map of guid -> lua env proxy
   */
  constructor(L, getObjectEnvs) {
    this.L = L;
    this.getObjectEnvs = getObjectEnvs;
  }

  /**
   * Call a global event function.
   * @param {string} eventName
   * @param {((L: any) => void)[]} argPushers - Functions that push arguments onto the Lua stack
   * @returns {any} Return value from Lua (if any), or undefined
   */
  callGlobal(eventName, argPushers = []) {
    const L = this.L;
    lua.lua_getglobal(L, to_luastring(eventName));
    if (lua.lua_type(L, -1) !== lua.LUA_TFUNCTION) {
      lua.lua_pop(L, 1);
      return undefined;
    }
    for (const pusher of argPushers) {
      pusher(L);
    }
    const status = lua.lua_pcall(L, argPushers.length, 1, 0);
    if (status !== lua.LUA_OK) {
      const err = lua.lua_tojsstring(L, -1);
      console.error(`[TTS] Error in global ${eventName}:`, err);
      lua.lua_pop(L, 1);
      return undefined;
    }
    const result = this._readResult(L);
    lua.lua_pop(L, 1);
    return result;
  }

  /**
   * Call an event function on a specific object's script environment.
   * @param {string} guid
   * @param {string} eventName
   * @param {((L: any) => void)[]} argPushers
   * @returns {any}
   */
  callObject(guid, eventName, argPushers = []) {
    const L = this.L;
    const envs = this.getObjectEnvs();
    const envProxy = envs.get(guid);
    if (!envProxy) return undefined;

    // Push the environment table
    envProxy(L);
    lua.lua_getfield(L, -1, to_luastring(eventName));
    if (lua.lua_type(L, -1) !== lua.LUA_TFUNCTION) {
      lua.lua_pop(L, 2); // pop function and env
      return undefined;
    }
    // Remove the env table from under the function
    lua.lua_remove(L, -2);

    for (const pusher of argPushers) {
      pusher(L);
    }
    const status = lua.lua_pcall(L, argPushers.length, 1, 0);
    if (status !== lua.LUA_OK) {
      const err = lua.lua_tojsstring(L, -1);
      console.error(`[TTS] Error in ${guid}.${eventName}:`, err);
      lua.lua_pop(L, 1);
      return undefined;
    }
    const result = this._readResult(L);
    lua.lua_pop(L, 1);
    return result;
  }

  /**
   * Call an event on global AND all object scripts.
   * @param {string} eventName
   * @param {((L: any) => void)[]} argPushers
   */
  callAll(eventName, argPushers = []) {
    this.callGlobal(eventName, argPushers);
    const envs = this.getObjectEnvs();
    for (const guid of envs.keys()) {
      this.callObject(guid, eventName, argPushers);
    }
  }

  /**
   * Fire onLoad event on global and all objects.
   * @param {Map<string, string>} scriptStates - guid -> script_state string
   * @param {string} globalScriptState
   */
  fireOnLoad(scriptStates, globalScriptState) {
    // Global onLoad
    this.callGlobal("onLoad", [
      (L) => lua.lua_pushliteral(L, globalScriptState || "")
    ]);

    // Object onLoad
    const envs = this.getObjectEnvs();
    for (const guid of envs.keys()) {
      const state = scriptStates.get(guid) || "";
      this.callObject(guid, "onLoad", [
        (L) => lua.lua_pushliteral(L, state)
      ]);
    }
  }

  /**
   * Fire onSave on global and all objects, collecting returned strings.
   * @returns {{ globalState: string, objectStates: Map<string, string> }}
   */
  fireOnSave() {
    const globalResult = this.callGlobal("onSave", []);
    const globalState = typeof globalResult === "string" ? globalResult : "";

    const objectStates = new Map();
    const envs = this.getObjectEnvs();
    for (const guid of envs.keys()) {
      const result = this.callObject(guid, "onSave", []);
      objectStates.set(guid, typeof result === "string" ? result : "");
    }

    return { globalState, objectStates };
  }

  /**
   * @param {any} L
   * @returns {any}
   */
  _readResult(L) {
    const t = lua.lua_type(L, -1);
    if (t === lua.LUA_TNIL) return undefined;
    if (t === lua.LUA_TBOOLEAN) return lua.lua_toboolean(L, -1);
    if (t === lua.LUA_TNUMBER) return lua.lua_tonumber(L, -1);
    if (t === lua.LUA_TSTRING) return lua.lua_tojsstring(L, -1);
    return undefined;
  }
}

// Helper functions for creating common argument pushers

/** @param {string} str */
export function pushString(str) {
  return (/** @type {any} */ L) => lua.lua_pushliteral(L, str);
}

/** @param {number} n */
export function pushNumber(n) {
  return (/** @type {any} */ L) => lua.lua_pushnumber(L, n);
}

/** @param {boolean} b */
export function pushBoolean(b) {
  return (/** @type {any} */ L) => lua.lua_pushboolean(L, b);
}

/**
 * Push an object proxy onto the Lua stack.
 * @param {any} objectProxy - Lua proxy for a TTS object
 */
export function pushObjectProxy(objectProxy) {
  return (/** @type {any} */ L) => objectProxy(L);
}

/**
 * Push a vector value.
 * @param {{x: number, y: number, z: number}} v
 */
export function pushVec(v) {
  return (/** @type {any} */ L) => pushVector(L, v.x, v.y, v.z);
}
