// @ts-check
/**
 * TTS Lua Runtime - Initializes fengari Lua state, registers all TTS API bindings,
 * manages script compilation and execution.
 */

import { lua, lauxlib, to_luastring, to_jsstring, openSafeLibs } from "./fengari-slim.js";

import { registerVectorType, pushVector } from "./api/vector.js";
import { registerColorType } from "./api/color.js";
import { registerJSONModule } from "./api/json-module.js";
import { registerObjectType, pushTTSObject } from "./api/object.js";
import { registerGlobalFunctions } from "./api/globals.js";
import { registerPlayerAPI } from "./api/player.js";
import { registerWaitModule, WaitManager } from "./api/wait.js";
import { EventDispatcher } from "./api/events.js";
import { registerTurnsModule, TurnsManager } from "./api/turns.js";

/**
 * @typedef {import("./api/object.js").TTSObject} TTSObject
 * @typedef {import("./api/player.js").TTSPlayer} TTSPlayer
 */

export class LuaRuntime {
  /**
   * @param {object} gameState
   * @param {(guid: string) => TTSObject|undefined} gameState.getObject
   * @param {() => TTSObject[]} gameState.getAllObjects
   * @param {(obj: TTSObject) => void} gameState.addObject
   * @param {(guid: string) => void} gameState.removeObject
   * @param {(event: string, args: any[]) => void} gameState.fireEvent
   * @param {(msg: string, color?: string) => void} gameState.broadcast
   * @param {(msg: string, playerColor: string, tint?: string) => void} gameState.broadcastToColor
   * @param {() => string[]} gameState.getSeatedPlayers
   * @param {() => Map<string, TTSPlayer>} gameState.getPlayers
   * @param {(msg: string, playerColor: string) => void} gameState.sendToPlayer
   */
  constructor(gameState) {
    this.gameState = gameState;

    // Create Lua state with only safe libraries (no io, os, debug, loadlib)
    this.L = lauxlib.luaL_newstate();
    openSafeLibs(this.L);

    // Remove dangerous globals that might have leaked
    for (const name of ["loadfile", "dofile"]) {
      lua.lua_pushnil(this.L);
      lua.lua_setglobal(this.L, to_luastring(name));
    }

    // Managers
    this.waitManager = new WaitManager();
    this.turnsManager = new TurnsManager();

    /** @type {Map<string, any>} - guid -> Lua environment proxy */
    this.objectEnvs = new Map();

    // Event dispatcher
    this.events = new EventDispatcher(this.L, () => this.objectEnvs);

    // Register all API modules
    this._registerAPI();
  }

  _registerAPI() {
    const L = this.L;

    // Types
    registerVectorType(L);
    registerColorType(L);
    registerJSONModule(L);

    // Object metatable
    registerObjectType(L, this.gameState);

    // Global functions
    registerGlobalFunctions(L, this.gameState);

    // Player API
    registerPlayerAPI(L, () => this.gameState.getPlayers(), this.gameState.sendToPlayer);

    // Wait module
    registerWaitModule(L, this.waitManager);

    // Turns module
    registerTurnsModule(L, this.turnsManager);

    // Physics module (basic)
    this._registerPhysics();

    // Register Global table (for cross-script communication)
    lua.lua_newtable(L);
    // Global.call, Global.getVar, Global.setVar, Global.getTable, Global.setTable
    const globalMethods = {
      call: (L) => {
        const funcName = to_jsstring(lua.lua_tostring(L, 2));
        lua.lua_getglobal(L, to_luastring(funcName));
        if (lua.lua_type(L, -1) !== lua.LUA_TFUNCTION) {
          lua.lua_pop(L, 1);
          lua.lua_pushnil(L);
          return 1;
        }
        const nargs = lua.lua_gettop(L) - 2;
        for (let i = 3; i <= nargs + 2; i++) lua.lua_pushvalue(L, i);
        lua.lua_pcall(L, nargs, 1, 0);
        return 1;
      },
      getVar: (L) => {
        const name = to_jsstring(lua.lua_tostring(L, 2));
        lua.lua_getglobal(L, to_luastring(name));
        return 1;
      },
      setVar: (L) => {
        const name = to_jsstring(lua.lua_tostring(L, 2));
        lua.lua_pushvalue(L, 3);
        lua.lua_setglobal(L, to_luastring(name));
        return 0;
      },
      getTable: (L) => {
        const name = to_jsstring(lua.lua_tostring(L, 2));
        lua.lua_getglobal(L, to_luastring(name));
        return 1;
      },
      setTable: (L) => {
        const name = to_jsstring(lua.lua_tostring(L, 2));
        lua.lua_pushvalue(L, 3);
        lua.lua_setglobal(L, to_luastring(name));
        return 0;
      },
    };
    for (const [name, fn] of Object.entries(globalMethods)) {
      lua.lua_pushjsfunction(L, fn);
      lua.lua_setfield(L, -2, to_luastring(name));
    }
    lua.lua_setglobal(L, to_luastring("Global"));
  }

  _registerPhysics() {
    const L = this.L;
    lua.lua_newtable(L);

    // Physics.cast (stub - returns empty)
    lua.lua_pushjsfunction(L, function(L) {
      lua.lua_newtable(L);
      return 1;
    });
    lua.lua_setfield(L, -2, to_luastring("cast"));

    // Physics.getGravity
    lua.lua_pushjsfunction(L, function(L) {
      pushVector(L, 0, -9.81, 0);
      return 1;
    });
    lua.lua_setfield(L, -2, to_luastring("getGravity"));

    // Physics.setGravity (stub)
    lua.lua_pushjsfunction(L, function(L) { return 0; });
    lua.lua_setfield(L, -2, to_luastring("setGravity"));

    // Physics.play_area
    lua.lua_pushnumber(L, 0.5);
    lua.lua_setfield(L, -2, to_luastring("play_area"));

    lua.lua_setglobal(L, to_luastring("Physics"));
  }

  /**
   * Load and compile the global Lua script.
   * @param {string} code
   */
  loadGlobalScript(code) {
    if (!code || code.trim() === "") return;
    const L = this.L;
    const status = lauxlib.luaL_dostring(L, to_luastring(code));
    if (status !== lua.LUA_OK) {
      const err = lua.lua_tojsstring(L, -1);
      console.error("[TTS] Error loading global script:", err);
      lua.lua_pop(L, 1);
    }
  }

  /**
   * Load and compile an object's Lua script in its own environment.
   * @param {TTSObject} obj
   */
  loadObjectScript(obj) {
    if (!obj.script_code || obj.script_code.trim() === "") return;
    const L = this.L;

    // Create environment table for this object
    lua.lua_newtable(L); // env table

    // Set __index to _G so it inherits globals
    lua.lua_newtable(L); // metatable
    lua.lua_getglobal(L, to_luastring("_G"));
    lua.lua_setfield(L, -2, to_luastring("__index"));
    lua.lua_setmetatable(L, -2);

    // Set 'self' in the environment to this object's proxy
    pushTTSObject(L, obj);
    lua.lua_setfield(L, -2, to_luastring("self"));

    // Save environment proxy
    obj.luaEnvProxy = lua.lua_toproxy(L, -1);
    this.objectEnvs.set(obj.guid, obj.luaEnvProxy);

    // Compile the script
    const status = lauxlib.luaL_loadstring(L, to_luastring(obj.script_code));
    if (status !== lua.LUA_OK) {
      const err = lua.lua_tojsstring(L, -1);
      console.error(`[TTS] Error compiling script for ${obj.guid}:`, err);
      lua.lua_pop(L, 2); // pop error + env
      return;
    }

    // Set the environment (upvalue) for the compiled chunk
    lua.lua_pushvalue(L, -2); // push env
    lua.lua_setupvalue(L, -2, 1); // set _ENV (first upvalue)

    // Execute the compiled chunk to define functions in the environment
    const execStatus = lua.lua_pcall(L, 0, 0, 0);
    if (execStatus !== lua.LUA_OK) {
      const err = lua.lua_tojsstring(L, -1);
      console.error(`[TTS] Error executing script for ${obj.guid}:`, err);
      lua.lua_pop(L, 1);
    }

    lua.lua_pop(L, 1); // pop env
  }

  /**
   * Remove an object's script environment.
   * @param {string} guid
   */
  removeObjectScript(guid) {
    this.objectEnvs.delete(guid);
  }

  /**
   * Update - called once per frame.
   * @param {number} dt - delta time in seconds
   */
  update(dt) {
    // Process Wait timers
    this.waitManager.update(this.L, dt);

    // Call global onUpdate
    this.events.callGlobal("onUpdate", []);

    // Call each object's onUpdate
    for (const guid of this.objectEnvs.keys()) {
      this.events.callObject(guid, "onUpdate", []);
    }
  }

  /**
   * Fire onLoad events.
   * @param {string} globalScriptState
   * @param {Map<string, string>} objectScriptStates
   */
  fireOnLoad(globalScriptState, objectScriptStates) {
    this.events.fireOnLoad(objectScriptStates, globalScriptState);
  }

  /**
   * Fire onSave events and collect results.
   */
  fireOnSave() {
    return this.events.fireOnSave();
  }

  /**
   * Fire a named event on global and relevant object scripts.
   * @param {string} eventName
   * @param {((L: any) => void)[]} [argPushers]
   */
  fireEvent(eventName, argPushers) {
    return this.events.callGlobal(eventName, argPushers);
  }

  /**
   * Fire a named event on a specific object.
   * @param {string} guid
   * @param {string} eventName
   * @param {((L: any) => void)[]} [argPushers]
   */
  fireObjectEvent(guid, eventName, argPushers) {
    return this.events.callObject(guid, eventName, argPushers);
  }

  destroy() {
    lua.lua_close(this.L);
  }
}
