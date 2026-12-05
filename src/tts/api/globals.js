// @ts-check
/**
 * TTS Global functions: getObjects, getObjectFromGUID, spawnObject, destroyObject,
 * broadcastToAll, printToAll, log, etc.
 */

import { lua, lauxlib, to_luastring } from "../fengari-slim.js";
import { pushVector, toVector } from "./vector.js";
import { pushColor, toColor, NAMED_COLORS } from "./color.js";
import { pushTTSObject, createTTSObject, generateGUID, toTTSObject } from "./object.js";
import { jsToLua, luaToJS } from "./json-module.js";

/**
 * @typedef {import("./object.js").TTSObject} TTSObject
 */

/**
 * @param {any} L
 * @param {object} gameState
 * @param {(guid: string) => TTSObject|undefined} gameState.getObject
 * @param {() => TTSObject[]} gameState.getAllObjects
 * @param {(obj: TTSObject) => void} gameState.addObject
 * @param {(guid: string) => void} gameState.removeObject
 * @param {(event: string, args: any[]) => void} gameState.fireEvent
 * @param {(msg: string, color?: string) => void} gameState.broadcast
 * @param {(msg: string, playerColor: string, tint?: string) => void} gameState.broadcastToColor
 * @param {() => string[]} gameState.getSeatedPlayers
 */
export function registerGlobalFunctions(L, gameState) {

  // getObjects() -> table of all Objects
  lua.lua_pushjsfunction(L, function(L) {
    const objects = gameState.getAllObjects();
    lua.lua_newtable(L);
    for (let i = 0; i < objects.length; i++) {
      pushTTSObject(L, objects[i]);
      lua.lua_rawseti(L, -2, i + 1);
    }
    return 1;
  });
  lua.lua_setglobal(L, to_luastring("getObjects"));
  // Deprecated alias
  lua.lua_getglobal(L, to_luastring("getObjects"));
  lua.lua_setglobal(L, to_luastring("getAllObjects"));

  // getObjectFromGUID(guid) -> Object or nil
  lua.lua_pushjsfunction(L, function(L) {
    const guid = lua.lua_tojsstring(L, 1);
    const obj = gameState.getObject(guid);
    if (obj) pushTTSObject(L, obj);
    else lua.lua_pushnil(L);
    return 1;
  });
  lua.lua_setglobal(L, to_luastring("getObjectFromGUID"));

  // getObjectsWithTag(tag) -> table
  lua.lua_pushjsfunction(L, function(L) {
    const tag = lua.lua_tojsstring(L, 1);
    const objects = gameState.getAllObjects().filter(o => o.tags.includes(tag));
    lua.lua_newtable(L);
    for (let i = 0; i < objects.length; i++) {
      pushTTSObject(L, objects[i]);
      lua.lua_rawseti(L, -2, i + 1);
    }
    return 1;
  });
  lua.lua_setglobal(L, to_luastring("getObjectsWithTag"));

  // getObjectsWithAnyTags(tags) -> table
  lua.lua_pushjsfunction(L, function(L) {
    const tagsTable = luaToJS(L, 1);
    const tags = Array.isArray(tagsTable) ? tagsTable : [];
    const objects = gameState.getAllObjects().filter(o => o.tags.some(t => tags.includes(t)));
    lua.lua_newtable(L);
    for (let i = 0; i < objects.length; i++) {
      pushTTSObject(L, objects[i]);
      lua.lua_rawseti(L, -2, i + 1);
    }
    return 1;
  });
  lua.lua_setglobal(L, to_luastring("getObjectsWithAnyTags"));

  // getObjectsWithAllTags(tags) -> table
  lua.lua_pushjsfunction(L, function(L) {
    const tagsTable = luaToJS(L, 1);
    const tags = Array.isArray(tagsTable) ? tagsTable : [];
    const objects = gameState.getAllObjects().filter(o => tags.every(t => o.tags.includes(t)));
    lua.lua_newtable(L);
    for (let i = 0; i < objects.length; i++) {
      pushTTSObject(L, objects[i]);
      lua.lua_rawseti(L, -2, i + 1);
    }
    return 1;
  });
  lua.lua_setglobal(L, to_luastring("getObjectsWithAllTags"));

  // destroyObject(obj)
  lua.lua_pushjsfunction(L, function(L) {
    const obj = toTTSObject(L, 1);
    gameState.removeObject(obj.guid);
    return 0;
  });
  lua.lua_setglobal(L, to_luastring("destroyObject"));

  // spawnObject({type, position, rotation, scale, sound, snap_to_grid, callback_function})
  lua.lua_pushjsfunction(L, function(L) {
    let type = "BlockSquare";
    let position = { x: 0, y: 1, z: 0 };
    let rotation = { x: 0, y: 0, z: 0 };
    let scale = { x: 1, y: 1, z: 1 };
    let callbackProxy = null;

    if (lua.lua_type(L, 1) === lua.LUA_TTABLE) {
      lua.lua_getfield(L, 1, to_luastring("type"));
      if (lua.lua_type(L, -1) === lua.LUA_TSTRING) type = lua.lua_tojsstring(L, -1);
      lua.lua_pop(L, 1);

      lua.lua_getfield(L, 1, to_luastring("position"));
      if (lua.lua_type(L, -1) !== lua.LUA_TNIL) position = toVector(L, -1);
      lua.lua_pop(L, 1);

      lua.lua_getfield(L, 1, to_luastring("rotation"));
      if (lua.lua_type(L, -1) !== lua.LUA_TNIL) rotation = toVector(L, -1);
      lua.lua_pop(L, 1);

      lua.lua_getfield(L, 1, to_luastring("scale"));
      if (lua.lua_type(L, -1) !== lua.LUA_TNIL) scale = toVector(L, -1);
      lua.lua_pop(L, 1);

      lua.lua_getfield(L, 1, to_luastring("callback_function"));
      if (lua.lua_type(L, -1) === lua.LUA_TFUNCTION) callbackProxy = lua.lua_toproxy(L, -1);
      lua.lua_pop(L, 1);
    }

    const obj = createTTSObject({
      guid: generateGUID(),
      type,
      position: { ...position },
      rotation: { ...rotation },
      scale: { ...scale },
    });
    gameState.addObject(obj);
    gameState.fireEvent("onObjectSpawn", [obj]);

    if (callbackProxy) {
      callbackProxy(L);
      pushTTSObject(L, obj);
      lua.lua_pcall(L, 1, 0, 0);
    }

    pushTTSObject(L, obj);
    return 1;
  });
  lua.lua_setglobal(L, to_luastring("spawnObject"));

  // spawnObjectJSON({json, position, rotation, scale, callback_function})
  lua.lua_pushjsfunction(L, function(L) {
    let jsonStr = "{}";
    let position = null;
    let rotation = null;
    let scale = null;
    let callbackProxy = null;

    if (lua.lua_type(L, 1) === lua.LUA_TTABLE) {
      lua.lua_getfield(L, 1, to_luastring("json"));
      if (lua.lua_type(L, -1) === lua.LUA_TSTRING) jsonStr = lua.lua_tojsstring(L, -1);
      lua.lua_pop(L, 1);

      lua.lua_getfield(L, 1, to_luastring("position"));
      if (lua.lua_type(L, -1) !== lua.LUA_TNIL) position = toVector(L, -1);
      lua.lua_pop(L, 1);

      lua.lua_getfield(L, 1, to_luastring("rotation"));
      if (lua.lua_type(L, -1) !== lua.LUA_TNIL) rotation = toVector(L, -1);
      lua.lua_pop(L, 1);

      lua.lua_getfield(L, 1, to_luastring("scale"));
      if (lua.lua_type(L, -1) !== lua.LUA_TNIL) scale = toVector(L, -1);
      lua.lua_pop(L, 1);

      lua.lua_getfield(L, 1, to_luastring("callback_function"));
      if (lua.lua_type(L, -1) === lua.LUA_TFUNCTION) callbackProxy = lua.lua_toproxy(L, -1);
      lua.lua_pop(L, 1);
    }

    try {
      const data = JSON.parse(jsonStr);
      // Import via save-loader pattern
      const obj = createTTSObject({
        guid: data.GUID || generateGUID(),
        type: data.Name || "Custom_Model",
        name: data.Nickname || "",
        description: data.Description || "",
        position: position || (data.Transform ? {
          x: data.Transform.posX || 0,
          y: data.Transform.posY || 0,
          z: data.Transform.posZ || 0
        } : { x: 0, y: 1, z: 0 }),
        rotation: rotation || (data.Transform ? {
          x: data.Transform.rotX || 0,
          y: data.Transform.rotY || 0,
          z: data.Transform.rotZ || 0
        } : { x: 0, y: 0, z: 0 }),
        scale: scale || (data.Transform ? {
          x: data.Transform.scaleX || 1,
          y: data.Transform.scaleY || 1,
          z: data.Transform.scaleZ || 1
        } : { x: 1, y: 1, z: 1 }),
        script_code: data.LuaScript || "",
        script_state: data.LuaScriptState || "",
        locked: data.Locked || false,
        memo: data.Memo || "",
        tags: data.Tags || [],
        customDeck: data.CustomDeck || null,
        customMesh: data.CustomMesh || null,
        cardId: data.CardID || null,
      });
      gameState.addObject(obj);
      gameState.fireEvent("onObjectSpawn", [obj]);

      if (callbackProxy) {
        callbackProxy(L);
        pushTTSObject(L, obj);
        lua.lua_pcall(L, 1, 0, 0);
      }

      pushTTSObject(L, obj);
    } catch (e) {
      console.error("[TTS] spawnObjectJSON error:", e);
      lua.lua_pushnil(L);
    }
    return 1;
  });
  lua.lua_setglobal(L, to_luastring("spawnObjectJSON"));

  // spawnObjectData({data, position, rotation, scale, callback_function})
  lua.lua_pushjsfunction(L, function(L) {
    // Similar to spawnObjectJSON but takes a Lua table instead of JSON string
    let data = {};
    let position = null;
    let rotation = null;
    let callbackProxy = null;

    if (lua.lua_type(L, 1) === lua.LUA_TTABLE) {
      lua.lua_getfield(L, 1, to_luastring("data"));
      if (lua.lua_type(L, -1) === lua.LUA_TTABLE) data = luaToJS(L, -1);
      lua.lua_pop(L, 1);

      lua.lua_getfield(L, 1, to_luastring("position"));
      if (lua.lua_type(L, -1) !== lua.LUA_TNIL) position = toVector(L, -1);
      lua.lua_pop(L, 1);

      lua.lua_getfield(L, 1, to_luastring("rotation"));
      if (lua.lua_type(L, -1) !== lua.LUA_TNIL) rotation = toVector(L, -1);
      lua.lua_pop(L, 1);

      lua.lua_getfield(L, 1, to_luastring("callback_function"));
      if (lua.lua_type(L, -1) === lua.LUA_TFUNCTION) callbackProxy = lua.lua_toproxy(L, -1);
      lua.lua_pop(L, 1);
    }

    const obj = createTTSObject({
      guid: data.GUID || generateGUID(),
      type: data.Name || "Custom_Model",
      name: data.Nickname || "",
      position: position || { x: data.Transform?.posX || 0, y: data.Transform?.posY || 0, z: data.Transform?.posZ || 0 },
      rotation: rotation || { x: data.Transform?.rotX || 0, y: data.Transform?.rotY || 0, z: data.Transform?.rotZ || 0 },
      script_code: data.LuaScript || "",
      script_state: data.LuaScriptState || "",
    });
    gameState.addObject(obj);

    if (callbackProxy) {
      callbackProxy(L);
      pushTTSObject(L, obj);
      lua.lua_pcall(L, 1, 0, 0);
    }

    pushTTSObject(L, obj);
    return 1;
  });
  lua.lua_setglobal(L, to_luastring("spawnObjectData"));

  // group(objects) -> table of formed decks/stacks
  lua.lua_pushjsfunction(L, function(L) {
    // Simplified: combine all cards into a deck
    const objects = [];
    lua.lua_pushnil(L);
    while (lua.lua_next(L, 1) !== 0) {
      const obj = toTTSObject(L, -1);
      objects.push(obj);
      lua.lua_pop(L, 1);
    }
    // If all cards, form a deck
    const cards = objects.filter(o => o.type === "Card");
    if (cards.length >= 2) {
      const deck = createTTSObject({
        guid: generateGUID(),
        type: "Deck",
        name: "Deck",
        position: { ...cards[0].position },
        containedObjects: cards.map(c => ({...c, luaProxy: null, luaEnvProxy: null, physBody: null})),
      });
      for (const c of cards) gameState.removeObject(c.guid);
      gameState.addObject(deck);
      lua.lua_newtable(L);
      pushTTSObject(L, deck);
      lua.lua_rawseti(L, -2, 1);
      return 1;
    }
    lua.lua_newtable(L);
    return 1;
  });
  lua.lua_setglobal(L, to_luastring("group"));

  // getSeatedPlayers() -> table of color strings
  lua.lua_pushjsfunction(L, function(L) {
    const seated = gameState.getSeatedPlayers();
    lua.lua_newtable(L);
    for (let i = 0; i < seated.length; i++) {
      lua.lua_pushliteral(L, seated[i]);
      lua.lua_rawseti(L, -2, i + 1);
    }
    return 1;
  });
  lua.lua_setglobal(L, to_luastring("getSeatedPlayers"));

  // === Messaging ===

  // broadcastToAll(message, [tint])
  lua.lua_pushjsfunction(L, function(L) {
    const msg = lua.lua_tojsstring(L, 1);
    const tint = lua.lua_gettop(L) >= 2 ? lua.lua_tojsstring(L, 2) : undefined;
    gameState.broadcast(msg, tint);
    return 0;
  });
  lua.lua_setglobal(L, to_luastring("broadcastToAll"));

  // broadcastToColor(message, player_color, [tint])
  lua.lua_pushjsfunction(L, function(L) {
    const msg = lua.lua_tojsstring(L, 1);
    const color = lua.lua_tojsstring(L, 2);
    const tint = lua.lua_gettop(L) >= 3 ? lua.lua_tojsstring(L, 3) : undefined;
    gameState.broadcastToColor(msg, color, tint);
    return 0;
  });
  lua.lua_setglobal(L, to_luastring("broadcastToColor"));

  // printToAll(message, [tint])
  lua.lua_pushjsfunction(L, function(L) {
    const msg = lua.lua_tojsstring(L, 1);
    gameState.broadcast(msg);
    return 0;
  });
  lua.lua_setglobal(L, to_luastring("printToAll"));

  // printToColor(message, player_color, [tint])
  lua.lua_pushjsfunction(L, function(L) {
    const msg = lua.lua_tojsstring(L, 1);
    const color = lua.lua_tojsstring(L, 2);
    gameState.broadcastToColor(msg, color);
    return 0;
  });
  lua.lua_setglobal(L, to_luastring("printToColor"));

  // print() - debug, host only
  lua.lua_pushjsfunction(L, function(L) {
    const nargs = lua.lua_gettop(L);
    const parts = [];
    for (let i = 1; i <= nargs; i++) {
      if (lua.lua_type(L, i) === lua.LUA_TSTRING) parts.push(lua.lua_tojsstring(L, i));
      else if (lua.lua_type(L, i) === lua.LUA_TNUMBER) parts.push(String(lua.lua_tonumber(L, i)));
      else if (lua.lua_type(L, i) === lua.LUA_TBOOLEAN) parts.push(String(lua.lua_toboolean(L, i)));
      else if (lua.lua_type(L, i) === lua.LUA_TNIL) parts.push("nil");
      else {
        // Try tostring
        lauxlib.luaL_tolstring(L, i);
        parts.push(lua.lua_tojsstring(L, -1));
        lua.lua_pop(L, 1);
      }
    }
    console.log("[TTS Lua]", parts.join("\t"));
    return 0;
  });
  lua.lua_setglobal(L, to_luastring("print"));

  // log(value, [label], [tags])
  lua.lua_pushjsfunction(L, function(L) {
    const nargs = lua.lua_gettop(L);
    let value = "";
    if (lua.lua_type(L, 1) === lua.LUA_TSTRING) value = lua.lua_tojsstring(L, 1);
    else if (lua.lua_type(L, 1) === lua.LUA_TTABLE) value = JSON.stringify(luaToJS(L, 1));
    else if (lua.lua_type(L, 1) === lua.LUA_TNUMBER) value = String(lua.lua_tonumber(L, 1));
    else if (lua.lua_type(L, 1) === lua.LUA_TBOOLEAN) value = String(lua.lua_toboolean(L, 1));
    else value = "nil";
    const label = nargs >= 2 ? lua.lua_tojsstring(L, 2) : "";
    console.log(`[TTS log] ${label ? label + ": " : ""}${value}`);
    return 0;
  });
  lua.lua_setglobal(L, to_luastring("log"));

  // logString - same as log
  lua.lua_getglobal(L, to_luastring("log"));
  lua.lua_setglobal(L, to_luastring("logString"));

  // logStyle (stub)
  lua.lua_pushjsfunction(L, function(L) { return 0; });
  lua.lua_setglobal(L, to_luastring("logStyle"));

  // === Misc globals ===

  // stringColorToRGB(color_name) -> Color table
  lua.lua_pushjsfunction(L, function(L) {
    const name = lua.lua_tojsstring(L, 1);
    const c = NAMED_COLORS[name];
    if (c) {
      pushColor(L, c[0], c[1], c[2], c[3]);
    } else {
      pushColor(L, 0, 0, 0, 1);
    }
    return 1;
  });
  lua.lua_setglobal(L, to_luastring("stringColorToRGB"));

  // flipTable() - Easter egg, stub
  lua.lua_pushjsfunction(L, function(L) {
    console.log("[TTS] (╯°□°)╯︵ ┻━┻");
    return 0;
  });
  lua.lua_setglobal(L, to_luastring("flipTable"));

  // setLookingForPlayers(lfp) - stub
  lua.lua_pushjsfunction(L, function(L) { return 0; });
  lua.lua_setglobal(L, to_luastring("setLookingForPlayers"));

  // startLuaCoroutine(function_owner, function_name) - basic stub
  lua.lua_pushjsfunction(L, function(L) {
    console.log("[TTS] startLuaCoroutine - not fully implemented");
    return 0;
  });
  lua.lua_setglobal(L, to_luastring("startLuaCoroutine"));

  // === Context Menu / Hotkeys ===
  lua.lua_pushjsfunction(L, function(L) { return 0; });
  lua.lua_setglobal(L, to_luastring("addContextMenuItem"));

  lua.lua_pushjsfunction(L, function(L) { return 0; });
  lua.lua_setglobal(L, to_luastring("clearContextMenu"));

  lua.lua_pushjsfunction(L, function(L) { return 0; });
  lua.lua_setglobal(L, to_luastring("addHotkey"));

  lua.lua_pushjsfunction(L, function(L) { return 0; });
  lua.lua_setglobal(L, to_luastring("clearHotkeys"));

  // === Notes ===
  let globalNotes = "";
  lua.lua_pushjsfunction(L, function(L) {
    lua.lua_pushliteral(L, globalNotes);
    return 1;
  });
  lua.lua_setglobal(L, to_luastring("getNotes"));

  lua.lua_pushjsfunction(L, function(L) {
    globalNotes = lua.lua_tojsstring(L, 1);
    return 0;
  });
  lua.lua_setglobal(L, to_luastring("setNotes"));

  // Notebook stubs
  /** @type {Array<{index: number, title: string, body: string, color: string}>} */
  const notebooks = [];
  lua.lua_pushjsfunction(L, function(L) {
    const tab = luaToJS(L, 1);
    const index = notebooks.length;
    notebooks.push({ index, title: tab?.title || "", body: tab?.body || "", color: tab?.color || "Grey" });
    lua.lua_pushinteger(L, index);
    return 1;
  });
  lua.lua_setglobal(L, to_luastring("addNotebookTab"));

  lua.lua_pushjsfunction(L, function(L) {
    const tab = luaToJS(L, 1);
    if (tab && tab.index !== undefined && notebooks[tab.index]) {
      if (tab.title !== undefined) notebooks[tab.index].title = tab.title;
      if (tab.body !== undefined) notebooks[tab.index].body = tab.body;
      if (tab.color !== undefined) notebooks[tab.index].color = tab.color;
    }
    return 0;
  });
  lua.lua_setglobal(L, to_luastring("editNotebookTab"));

  lua.lua_pushjsfunction(L, function(L) {
    jsToLua(L, notebooks);
    return 1;
  });
  lua.lua_setglobal(L, to_luastring("getNotebookTabs"));

  lua.lua_pushjsfunction(L, function(L) {
    const index = lua.lua_tointeger(L, 1);
    if (index >= 0 && index < notebooks.length) notebooks.splice(index, 1);
    return 0;
  });
  lua.lua_setglobal(L, to_luastring("removeNotebookTab"));
}
