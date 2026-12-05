// @ts-check
/**
 * TTS Color type implementation for fengari Lua VM.
 */

import { lua, lauxlib, to_luastring } from "../fengari-slim.js";

const LUA_TNUMBER = lua.LUA_TNUMBER;
const LUA_TSTRING = lua.LUA_TSTRING;
const LUA_TTABLE = lua.LUA_TTABLE;

const COLOR_MT = to_luastring("TTS_Color");

/** @type {Record<string, [number, number, number, number]>} */
const NAMED_COLORS = {
  White:  [1, 1, 1, 1],
  Brown:  [0.443, 0.231, 0.09, 1],
  Red:    [0.856, 0.1, 0.094, 1],
  Orange: [0.956, 0.392, 0.113, 1],
  Yellow: [0.905, 0.898, 0.172, 1],
  Green:  [0.192, 0.701, 0.168, 1],
  Teal:   [0.129, 0.694, 0.607, 1],
  Blue:   [0.118, 0.53, 1, 1],
  Purple: [0.627, 0.125, 0.941, 1],
  Pink:   [0.96, 0.439, 0.807, 1],
  Grey:   [0.5, 0.5, 0.5, 1],
  Black:  [0.25, 0.25, 0.25, 1],
};

/**
 * @param {any} L
 * @param {number} r
 * @param {number} g
 * @param {number} b
 * @param {number} [a]
 */
function pushColor(L, r, g, b, a = 1) {
  const c = /** @type {any} */ (lua.lua_newuserdata(L, { r, g, b, a }));
  c.r = r; c.g = g; c.b = b; c.a = a;
  lauxlib.luaL_setmetatable(L, COLOR_MT);
  return c;
}

/**
 * @param {any} L
 * @param {number} idx
 */
function toColor(L, idx) {
  const udata = lauxlib.luaL_testudata(L, idx, COLOR_MT);
  if (udata) return udata;
  if (lua.lua_type(L, idx) === LUA_TTABLE) {
    const absIdx = idx > 0 ? idx : lua.lua_gettop(L) + idx + 1;
    let r = 0, g = 0, b = 0, a = 1;
    lua.lua_getfield(L, absIdx, to_luastring("r"));
    if (lua.lua_type(L, -1) === LUA_TNUMBER) {
      r = lua.lua_tonumber(L, -1); lua.lua_pop(L, 1);
      lua.lua_getfield(L, absIdx, to_luastring("g"));
      g = lua.lua_type(L, -1) === LUA_TNUMBER ? lua.lua_tonumber(L, -1) : 0; lua.lua_pop(L, 1);
      lua.lua_getfield(L, absIdx, to_luastring("b"));
      b = lua.lua_type(L, -1) === LUA_TNUMBER ? lua.lua_tonumber(L, -1) : 0; lua.lua_pop(L, 1);
      lua.lua_getfield(L, absIdx, to_luastring("a"));
      a = lua.lua_type(L, -1) === LUA_TNUMBER ? lua.lua_tonumber(L, -1) : 1; lua.lua_pop(L, 1);
    } else {
      lua.lua_pop(L, 1);
      lua.lua_rawgeti(L, absIdx, 1);
      r = lua.lua_type(L, -1) === LUA_TNUMBER ? lua.lua_tonumber(L, -1) : 0; lua.lua_pop(L, 1);
      lua.lua_rawgeti(L, absIdx, 2);
      g = lua.lua_type(L, -1) === LUA_TNUMBER ? lua.lua_tonumber(L, -1) : 0; lua.lua_pop(L, 1);
      lua.lua_rawgeti(L, absIdx, 3);
      b = lua.lua_type(L, -1) === LUA_TNUMBER ? lua.lua_tonumber(L, -1) : 0; lua.lua_pop(L, 1);
      lua.lua_rawgeti(L, absIdx, 4);
      a = lua.lua_type(L, -1) === LUA_TNUMBER ? lua.lua_tonumber(L, -1) : 1; lua.lua_pop(L, 1);
    }
    return { r, g, b, a };
  }
  if (lua.lua_type(L, idx) === LUA_TSTRING) {
    const name = lua.lua_tojsstring(L, idx);
    const c = NAMED_COLORS[name];
    if (c) return { r: c[0], g: c[1], b: c[2], a: c[3] };
  }
  lauxlib.luaL_error(L, to_luastring("expected Color, table, or color name string"));
  return { r: 0, g: 0, b: 0, a: 1 };
}

/** @param {any} L */
export function registerColorType(L) {
  lauxlib.luaL_newmetatable(L, COLOR_MT);

  // __index
  lua.lua_pushjsfunction(L, function(L) {
    const c = /** @type {{r:number,g:number,b:number,a:number}} */ (lua.lua_touserdata(L, 1));
    const key = lua.lua_tojsstring(L, 2);
    if (key === "r" || key === "1") { lua.lua_pushnumber(L, c.r); return 1; }
    if (key === "g" || key === "2") { lua.lua_pushnumber(L, c.g); return 1; }
    if (key === "b" || key === "3") { lua.lua_pushnumber(L, c.b); return 1; }
    if (key === "a" || key === "4") { lua.lua_pushnumber(L, c.a); return 1; }
    // Methods
    lauxlib.luaL_getmetatable(L, COLOR_MT);
    lua.lua_getfield(L, -1, to_luastring("__methods"));
    lua.lua_getfield(L, -1, to_luastring(key));
    return 1;
  });
  lua.lua_setfield(L, -2, to_luastring("__index"));

  // __newindex
  lua.lua_pushjsfunction(L, function(L) {
    const c = /** @type {{r:number,g:number,b:number,a:number}} */ (lua.lua_touserdata(L, 1));
    const key = lua.lua_tojsstring(L, 2);
    const val = lua.lua_tonumber(L, 3);
    if (key === "r" || key === "1") c.r = val;
    else if (key === "g" || key === "2") c.g = val;
    else if (key === "b" || key === "3") c.b = val;
    else if (key === "a" || key === "4") c.a = val;
    return 0;
  });
  lua.lua_setfield(L, -2, to_luastring("__newindex"));

  // __tostring
  lua.lua_pushjsfunction(L, function(L) {
    const c = /** @type {{r:number,g:number,b:number,a:number}} */ (lua.lua_touserdata(L, 1));
    lua.lua_pushliteral(L, `Color(${c.r}, ${c.g}, ${c.b}, ${c.a})`);
    return 1;
  });
  lua.lua_setfield(L, -2, to_luastring("__tostring"));

  // __eq
  lua.lua_pushjsfunction(L, function(L) {
    const a = toColor(L, 1);
    const b = toColor(L, 2);
    const tol = 0.01;
    lua.lua_pushboolean(L,
      Math.abs(a.r - b.r) < tol && Math.abs(a.g - b.g) < tol &&
      Math.abs(a.b - b.b) < tol && Math.abs(a.a - b.a) < tol);
    return 1;
  });
  lua.lua_setfield(L, -2, to_luastring("__eq"));

  // Methods
  lua.lua_newtable(L);
  const methods = {
    set(L) {
      const c = /** @type {{r:number,g:number,b:number,a:number}} */ (lua.lua_touserdata(L, 1));
      c.r = lua.lua_tonumber(L, 2);
      c.g = lua.lua_tonumber(L, 3);
      c.b = lua.lua_tonumber(L, 4);
      if (lua.lua_gettop(L) >= 5) c.a = lua.lua_tonumber(L, 5);
      lua.lua_pushvalue(L, 1);
      return 1;
    },
    get(L) {
      const c = /** @type {{r:number,g:number,b:number,a:number}} */ (lua.lua_touserdata(L, 1));
      lua.lua_pushnumber(L, c.r);
      lua.lua_pushnumber(L, c.g);
      lua.lua_pushnumber(L, c.b);
      lua.lua_pushnumber(L, c.a);
      return 4;
    },
    copy(L) {
      const c = toColor(L, 1);
      pushColor(L, c.r, c.g, c.b, c.a);
      return 1;
    },
    toHex(L) {
      const c = toColor(L, 1);
      const includeAlpha = lua.lua_gettop(L) >= 2 && lua.lua_toboolean(L, 2);
      const hex = (v) => Math.round(v * 255).toString(16).padStart(2, "0");
      let s = hex(c.r) + hex(c.g) + hex(c.b);
      if (includeAlpha) s += hex(c.a);
      lua.lua_pushliteral(L, s);
      return 1;
    },
    lerp(L) {
      const a = toColor(L, 1);
      const b = toColor(L, 2);
      const t = lua.lua_tonumber(L, 3);
      pushColor(L,
        a.r + (b.r - a.r) * t,
        a.g + (b.g - a.g) * t,
        a.b + (b.b - a.b) * t,
        a.a + (b.a - a.a) * t
      );
      return 1;
    },
    equals(L) {
      const a = toColor(L, 1);
      const b = toColor(L, 2);
      const tol = lua.lua_isnumber(L, 3) ? lua.lua_tonumber(L, 3) : 0.01;
      lua.lua_pushboolean(L,
        Math.abs(a.r - b.r) < tol && Math.abs(a.g - b.g) < tol &&
        Math.abs(a.b - b.b) < tol && Math.abs(a.a - b.a) < tol);
      return 1;
    },
    dump(L) {
      const c = toColor(L, 1);
      const prefix = lua.lua_gettop(L) >= 2 ? lua.lua_tojsstring(L, 2) : "";
      lua.lua_pushliteral(L, `${prefix}Color(${c.r}, ${c.g}, ${c.b}, ${c.a})`);
      return 1;
    },
  };
  for (const [name, fn] of Object.entries(methods)) {
    lua.lua_pushjsfunction(L, fn);
    lua.lua_setfield(L, -2, to_luastring(name));
  }
  lua.lua_setfield(L, -2, to_luastring("__methods"));

  lua.lua_pop(L, 1); // pop metatable

  // Color constructor: Color(r,g,b[,a]) or Color({r,g,b}) or Color.fromString("Red")
  // We create a table with __call metamethod and static fields
  lua.lua_newtable(L); // Color table

  // Named color constants
  for (const [name, [r, g, b, a]] of Object.entries(NAMED_COLORS)) {
    pushColor(L, r, g, b, a);
    lua.lua_setfield(L, -2, to_luastring(name));
  }

  // Color.fromString
  lua.lua_pushjsfunction(L, function(L) {
    const name = lua.lua_tojsstring(L, 1);
    const c = NAMED_COLORS[name];
    if (c) pushColor(L, c[0], c[1], c[2], c[3]);
    else pushColor(L, 0, 0, 0, 1);
    return 1;
  });
  lua.lua_setfield(L, -2, to_luastring("fromString"));

  // Color.list
  lua.lua_newtable(L);
  let i = 1;
  for (const name of Object.keys(NAMED_COLORS)) {
    lua.lua_pushliteral(L, name);
    lua.lua_rawseti(L, -2, i++);
  }
  lua.lua_setfield(L, -2, to_luastring("list"));

  // __call metamethod for Color(r,g,b,a) constructor
  const colorMeta = lua.lua_newtable(L);
  lua.lua_pushjsfunction(L, function(L) {
    // arg1 is the Color table itself (from __call), real args start at 2
    const nargs = lua.lua_gettop(L) - 1;
    if (nargs >= 3) {
      const r = lua.lua_tonumber(L, 2);
      const g = lua.lua_tonumber(L, 3);
      const b = lua.lua_tonumber(L, 4);
      const a = nargs >= 4 ? lua.lua_tonumber(L, 5) : 1;
      pushColor(L, r, g, b, a);
    } else if (nargs === 1 && lua.lua_type(L, 2) === LUA_TTABLE) {
      const c = toColor(L, 2);
      pushColor(L, c.r, c.g, c.b, c.a);
    } else if (nargs === 1 && lua.lua_type(L, 2) === LUA_TSTRING) {
      const name = lua.lua_tojsstring(L, 2);
      const c = NAMED_COLORS[name];
      if (c) pushColor(L, c[0], c[1], c[2], c[3]);
      else pushColor(L, 0, 0, 0, 1);
    } else {
      pushColor(L, 0, 0, 0, 1);
    }
    return 1;
  });
  lua.lua_setfield(L, -2, to_luastring("__call"));
  lua.lua_setmetatable(L, -2);

  lua.lua_setglobal(L, to_luastring("Color"));
}

export { pushColor, toColor, NAMED_COLORS };
