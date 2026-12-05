// @ts-check
/**
 * Slim fengari import that avoids Node.js-only modules (loadlib, ldblib, liolib)
 * which require 'path' and 'readline-sync' that break PartyKit's esbuild bundler.
 *
 * We manually open only the safe libraries instead of using luaL_openlibs.
 * Library name constants are hardcoded to avoid importing lualib.js (which
 * transitively requires the problematic modules).
 */

// Core fengari modules (no Node.js dependencies)
const core = require("fengari/src/fengaricore.js");
const lua = require("fengari/src/lua.js");
const lauxlib = require("fengari/src/lauxlib.js");

// Safe libraries (no Node.js dependencies)
const { luaopen_base } = require("fengari/src/lbaselib.js");
const { luaopen_coroutine } = require("fengari/src/lcorolib.js");
const { luaopen_math } = require("fengari/src/lmathlib.js");
const { luaopen_string } = require("fengari/src/lstrlib.js");
const { luaopen_table } = require("fengari/src/ltablib.js");
const { luaopen_utf8 } = require("fengari/src/lutf8lib.js");

// Re-export the core utilities
export const to_luastring = core.to_luastring;
export const to_jsstring = core.to_jsstring;
export const luastring_eq = core.luastring_eq;
export const luastring_of = core.luastring_of;

export { lua, lauxlib };

/**
 * Open only the safe standard libraries (no loadlib, debug, io, os).
 * Library name constants hardcoded from Lua 5.3 spec to avoid importing lualib.js.
 * @param {any} L
 */
export function openSafeLibs(L) {
  const libs = [
    ["_G", luaopen_base],
    ["coroutine", luaopen_coroutine],
    ["table", luaopen_table],
    ["string", luaopen_string],
    ["math", luaopen_math],
    ["utf8", luaopen_utf8],
  ];

  for (const [name, openFunc] of libs) {
    lauxlib.luaL_requiref(L, core.to_luastring(name), openFunc, 1);
    lua.lua_pop(L, 1);
  }
}
