// @ts-check
/**
 * TTS JSON module: JSON.encode() and JSON.decode()
 */

import { lua, lauxlib, to_luastring } from "../fengari-slim.js";

const LUA_TNIL = lua.LUA_TNIL;
const LUA_TBOOLEAN = lua.LUA_TBOOLEAN;
const LUA_TNUMBER = lua.LUA_TNUMBER;
const LUA_TSTRING = lua.LUA_TSTRING;
const LUA_TTABLE = lua.LUA_TTABLE;

/**
 * Convert a Lua stack value at idx to a JS value (recursive for tables).
 * @param {any} L
 * @param {number} idx
 * @returns {any}
 */
function luaToJS(L, idx) {
  const absIdx = idx > 0 ? idx : lua.lua_gettop(L) + idx + 1;
  const t = lua.lua_type(L, absIdx);
  switch (t) {
    case LUA_TNIL: return null;
    case LUA_TBOOLEAN: return lua.lua_toboolean(L, absIdx);
    case LUA_TNUMBER: return lua.lua_tonumber(L, absIdx);
    case LUA_TSTRING: return lua.lua_tojsstring(L, absIdx);
    case LUA_TTABLE: {
      // Determine if array or object by checking for sequential integer keys
      let isArray = true;
      let maxN = 0;
      lua.lua_pushnil(L);
      while (lua.lua_next(L, absIdx) !== 0) {
        if (lua.lua_type(L, -2) === LUA_TNUMBER) {
          const k = lua.lua_tonumber(L, -2);
          if (Number.isInteger(k) && k > 0) {
            maxN = Math.max(maxN, k);
          } else {
            isArray = false;
          }
        } else {
          isArray = false;
        }
        lua.lua_pop(L, 1);
      }

      if (isArray && maxN > 0) {
        const arr = [];
        for (let i = 1; i <= maxN; i++) {
          lua.lua_rawgeti(L, absIdx, i);
          arr.push(luaToJS(L, -1));
          lua.lua_pop(L, 1);
        }
        return arr;
      }

      const obj = {};
      lua.lua_pushnil(L);
      while (lua.lua_next(L, absIdx) !== 0) {
        const key = lua.lua_type(L, -2) === LUA_TSTRING
          ? lua.lua_tojsstring(L, -2)
          : String(lua.lua_tonumber(L, -2));
        obj[key] = luaToJS(L, -1);
        lua.lua_pop(L, 1);
      }
      return obj;
    }
    default: return null;
  }
}

/**
 * Push a JS value onto the Lua stack (recursive for arrays/objects).
 * @param {any} L
 * @param {any} value
 */
function jsToLua(L, value) {
  if (value === null || value === undefined) {
    lua.lua_pushnil(L);
  } else if (typeof value === "boolean") {
    lua.lua_pushboolean(L, value);
  } else if (typeof value === "number") {
    lua.lua_pushnumber(L, value);
  } else if (typeof value === "string") {
    lua.lua_pushliteral(L, value);
  } else if (Array.isArray(value)) {
    lua.lua_newtable(L);
    for (let i = 0; i < value.length; i++) {
      jsToLua(L, value[i]);
      lua.lua_rawseti(L, -2, i + 1);
    }
  } else if (typeof value === "object") {
    lua.lua_newtable(L);
    for (const [k, v] of Object.entries(value)) {
      jsToLua(L, v);
      lua.lua_setfield(L, -2, to_luastring(k));
    }
  } else {
    lua.lua_pushnil(L);
  }
}

/** @param {any} L */
export function registerJSONModule(L) {
  lua.lua_newtable(L); // JSON table

  // JSON.encode(data) -> string
  lua.lua_pushjsfunction(L, function(L) {
    const value = luaToJS(L, 1);
    try {
      lua.lua_pushliteral(L, JSON.stringify(value));
    } catch (e) {
      lua.lua_pushliteral(L, "null");
    }
    return 1;
  });
  lua.lua_setfield(L, -2, to_luastring("encode"));

  // JSON.encode_pretty(data) -> string
  lua.lua_pushjsfunction(L, function(L) {
    const value = luaToJS(L, 1);
    try {
      lua.lua_pushliteral(L, JSON.stringify(value, null, 2));
    } catch (e) {
      lua.lua_pushliteral(L, "null");
    }
    return 1;
  });
  lua.lua_setfield(L, -2, to_luastring("encode_pretty"));

  // JSON.decode(json_string) -> value
  lua.lua_pushjsfunction(L, function(L) {
    const str = lua.lua_tojsstring(L, 1);
    try {
      const value = JSON.parse(str);
      jsToLua(L, value);
    } catch (e) {
      lua.lua_pushnil(L);
    }
    return 1;
  });
  lua.lua_setfield(L, -2, to_luastring("decode"));

  lua.lua_setglobal(L, to_luastring("JSON"));
}

export { luaToJS, jsToLua };
