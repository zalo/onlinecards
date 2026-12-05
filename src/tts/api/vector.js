// @ts-check
/**
 * TTS Vector type implementation for fengari Lua VM.
 * Implements the full Vector API from https://api.tabletopsimulator.com/types/
 */

import { lua, lauxlib, to_luastring } from "../fengari-slim.js";

const LUA_TNIL = lua.LUA_TNIL;
const LUA_TNUMBER = lua.LUA_TNUMBER;
const LUA_TSTRING = lua.LUA_TSTRING;
const LUA_TTABLE = lua.LUA_TTABLE;

const VECTOR_MT = to_luastring("TTS_Vector");

/**
 * @param {any} L
 * @param {number} idx
 * @returns {{x: number, y: number, z: number} | null}
 */
function checkVector(L, idx) {
  const udata = lauxlib.luaL_testudata(L, idx, VECTOR_MT);
  if (udata) return udata;
  // Also accept tables with x,y,z or [1],[2],[3]
  if (lua.lua_type(L, idx) === LUA_TTABLE) {
    return tableToVec(L, idx);
  }
  return null;
}

/**
 * @param {any} L
 * @param {number} idx
 * @returns {{x: number, y: number, z: number}}
 */
function toVector(L, idx) {
  const v = checkVector(L, idx);
  if (!v) {
    lauxlib.luaL_error(L, to_luastring("expected Vector or table with x,y,z"));
  }
  return /** @type {{x: number, y: number, z: number}} */ (v);
}

/**
 * @param {any} L
 * @param {number} idx
 */
function tableToVec(L, idx) {
  const absIdx = idx > 0 ? idx : lua.lua_gettop(L) + idx + 1;
  let x = 0, y = 0, z = 0;
  // Try named keys first
  lua.lua_getfield(L, absIdx, to_luastring("x"));
  if (lua.lua_type(L, -1) === LUA_TNUMBER) {
    x = lua.lua_tonumber(L, -1);
    lua.lua_pop(L, 1);
    lua.lua_getfield(L, absIdx, to_luastring("y"));
    y = lua.lua_type(L, -1) === LUA_TNUMBER ? lua.lua_tonumber(L, -1) : 0;
    lua.lua_pop(L, 1);
    lua.lua_getfield(L, absIdx, to_luastring("z"));
    z = lua.lua_type(L, -1) === LUA_TNUMBER ? lua.lua_tonumber(L, -1) : 0;
    lua.lua_pop(L, 1);
  } else {
    lua.lua_pop(L, 1);
    // Try numeric indices
    lua.lua_rawgeti(L, absIdx, 1);
    x = lua.lua_type(L, -1) === LUA_TNUMBER ? lua.lua_tonumber(L, -1) : 0;
    lua.lua_pop(L, 1);
    lua.lua_rawgeti(L, absIdx, 2);
    y = lua.lua_type(L, -1) === LUA_TNUMBER ? lua.lua_tonumber(L, -1) : 0;
    lua.lua_pop(L, 1);
    lua.lua_rawgeti(L, absIdx, 3);
    z = lua.lua_type(L, -1) === LUA_TNUMBER ? lua.lua_tonumber(L, -1) : 0;
    lua.lua_pop(L, 1);
  }
  return { x, y, z };
}

/**
 * @param {any} L
 * @param {number} x
 * @param {number} y
 * @param {number} z
 */
function pushVector(L, x, y, z) {
  const v = /** @type {any} */ (lua.lua_newuserdata(L, { x, y, z }));
  v.x = x; v.y = y; v.z = z;
  lauxlib.luaL_setmetatable(L, VECTOR_MT);
  return v;
}

/** @param {any} L */
export function registerVectorType(L) {
  // Create metatable
  lauxlib.luaL_newmetatable(L, VECTOR_MT);

  // __index: access x,y,z and methods
  lua.lua_pushjsfunction(L, function(L) {
    const v = /** @type {{x:number,y:number,z:number}} */ (lua.lua_touserdata(L, 1));
    const key = lua.lua_tojsstring(L, 2);

    // Named components
    if (key === "x" || key === "1") { lua.lua_pushnumber(L, v.x); return 1; }
    if (key === "y" || key === "2") { lua.lua_pushnumber(L, v.y); return 1; }
    if (key === "z" || key === "3") { lua.lua_pushnumber(L, v.z); return 1; }

    // Methods - look up in metatable methods table
    lauxlib.luaL_getmetatable(L, VECTOR_MT);
    lua.lua_getfield(L, -1, to_luastring("__methods"));
    lua.lua_getfield(L, -1, to_luastring(key));
    return 1;
  });
  lua.lua_setfield(L, -2, to_luastring("__index"));

  // __newindex: set x,y,z
  lua.lua_pushjsfunction(L, function(L) {
    const v = /** @type {{x:number,y:number,z:number}} */ (lua.lua_touserdata(L, 1));
    const key = lua.lua_tojsstring(L, 2);
    const val = lua.lua_tonumber(L, 3);
    if (key === "x" || key === "1") v.x = val;
    else if (key === "y" || key === "2") v.y = val;
    else if (key === "z" || key === "3") v.z = val;
    return 0;
  });
  lua.lua_setfield(L, -2, to_luastring("__newindex"));

  // __tostring
  lua.lua_pushjsfunction(L, function(L) {
    const v = /** @type {{x:number,y:number,z:number}} */ (lua.lua_touserdata(L, 1));
    lua.lua_pushliteral(L, `{${v.x}, ${v.y}, ${v.z}}`);
    return 1;
  });
  lua.lua_setfield(L, -2, to_luastring("__tostring"));

  // __eq
  lua.lua_pushjsfunction(L, function(L) {
    const a = toVector(L, 1);
    const b = toVector(L, 2);
    const tol = 0.03;
    lua.lua_pushboolean(L, Math.abs(a.x - b.x) < tol && Math.abs(a.y - b.y) < tol && Math.abs(a.z - b.z) < tol);
    return 1;
  });
  lua.lua_setfield(L, -2, to_luastring("__eq"));

  // __add
  lua.lua_pushjsfunction(L, function(L) {
    const a = toVector(L, 1);
    const b = toVector(L, 2);
    pushVector(L, a.x + b.x, a.y + b.y, a.z + b.z);
    return 1;
  });
  lua.lua_setfield(L, -2, to_luastring("__add"));

  // __sub
  lua.lua_pushjsfunction(L, function(L) {
    const a = toVector(L, 1);
    const b = toVector(L, 2);
    pushVector(L, a.x - b.x, a.y - b.y, a.z - b.z);
    return 1;
  });
  lua.lua_setfield(L, -2, to_luastring("__sub"));

  // __mul (scalar)
  lua.lua_pushjsfunction(L, function(L) {
    if (lua.lua_type(L, 1) === LUA_TNUMBER) {
      const s = lua.lua_tonumber(L, 1);
      const v = toVector(L, 2);
      pushVector(L, v.x * s, v.y * s, v.z * s);
    } else {
      const v = toVector(L, 1);
      const s = lua.lua_tonumber(L, 2);
      pushVector(L, v.x * s, v.y * s, v.z * s);
    }
    return 1;
  });
  lua.lua_setfield(L, -2, to_luastring("__mul"));

  // __unm (negate)
  lua.lua_pushjsfunction(L, function(L) {
    const v = toVector(L, 1);
    pushVector(L, -v.x, -v.y, -v.z);
    return 1;
  });
  lua.lua_setfield(L, -2, to_luastring("__unm"));

  // __len (magnitude)
  lua.lua_pushjsfunction(L, function(L) {
    const v = toVector(L, 1);
    lua.lua_pushnumber(L, Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z));
    return 1;
  });
  lua.lua_setfield(L, -2, to_luastring("__len"));

  // Methods table
  lua.lua_newtable(L);

  const methods = {
    // Mutating methods (return self)
    setAt(L) {
      const v = /** @type {{x:number,y:number,z:number}} */ (lua.lua_touserdata(L, 1));
      const key = lua.lua_tojsstring(L, 2);
      const val = lua.lua_tonumber(L, 3);
      if (key === "x") v.x = val;
      else if (key === "y") v.y = val;
      else if (key === "z") v.z = val;
      lua.lua_pushvalue(L, 1);
      return 1;
    },
    set(L) {
      const v = /** @type {{x:number,y:number,z:number}} */ (lua.lua_touserdata(L, 1));
      v.x = lua.lua_tonumber(L, 2);
      v.y = lua.lua_tonumber(L, 3);
      v.z = lua.lua_tonumber(L, 4);
      lua.lua_pushvalue(L, 1);
      return 1;
    },
    get(L) {
      const v = /** @type {{x:number,y:number,z:number}} */ (lua.lua_touserdata(L, 1));
      lua.lua_pushnumber(L, v.x);
      lua.lua_pushnumber(L, v.y);
      lua.lua_pushnumber(L, v.z);
      return 3;
    },
    copy(L) {
      const v = toVector(L, 1);
      pushVector(L, v.x, v.y, v.z);
      return 1;
    },
    add(L) {
      const v = /** @type {{x:number,y:number,z:number}} */ (lua.lua_touserdata(L, 1));
      const b = toVector(L, 2);
      v.x += b.x; v.y += b.y; v.z += b.z;
      lua.lua_pushvalue(L, 1);
      return 1;
    },
    sub(L) {
      const v = /** @type {{x:number,y:number,z:number}} */ (lua.lua_touserdata(L, 1));
      const b = toVector(L, 2);
      v.x -= b.x; v.y -= b.y; v.z -= b.z;
      lua.lua_pushvalue(L, 1);
      return 1;
    },
    scale(L) {
      const v = /** @type {{x:number,y:number,z:number}} */ (lua.lua_touserdata(L, 1));
      if (lua.lua_type(L, 2) === LUA_TNUMBER) {
        const s = lua.lua_tonumber(L, 2);
        v.x *= s; v.y *= s; v.z *= s;
      } else {
        const b = toVector(L, 2);
        v.x *= b.x; v.y *= b.y; v.z *= b.z;
      }
      lua.lua_pushvalue(L, 1);
      return 1;
    },
    normalize(L) {
      const v = /** @type {{x:number,y:number,z:number}} */ (lua.lua_touserdata(L, 1));
      const mag = Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z);
      if (mag > 0) { v.x /= mag; v.y /= mag; v.z /= mag; }
      lua.lua_pushvalue(L, 1);
      return 1;
    },
    clamp(L) {
      const v = /** @type {{x:number,y:number,z:number}} */ (lua.lua_touserdata(L, 1));
      const maxMag = lua.lua_tonumber(L, 2);
      const mag = Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z);
      if (mag > maxMag && mag > 0) {
        const s = maxMag / mag;
        v.x *= s; v.y *= s; v.z *= s;
      }
      lua.lua_pushvalue(L, 1);
      return 1;
    },
    inverse(L) {
      const v = /** @type {{x:number,y:number,z:number}} */ (lua.lua_touserdata(L, 1));
      v.x = -v.x; v.y = -v.y; v.z = -v.z;
      lua.lua_pushvalue(L, 1);
      return 1;
    },
    moveTowards(L) {
      const v = /** @type {{x:number,y:number,z:number}} */ (lua.lua_touserdata(L, 1));
      const target = toVector(L, 2);
      const maxDist = lua.lua_tonumber(L, 3);
      const dx = target.x - v.x, dy = target.y - v.y, dz = target.z - v.z;
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (dist <= maxDist || dist === 0) {
        v.x = target.x; v.y = target.y; v.z = target.z;
      } else {
        const s = maxDist / dist;
        v.x += dx * s; v.y += dy * s; v.z += dz * s;
      }
      lua.lua_pushvalue(L, 1);
      return 1;
    },
    project(L) {
      const v = /** @type {{x:number,y:number,z:number}} */ (lua.lua_touserdata(L, 1));
      const onto = toVector(L, 2);
      const dot = v.x * onto.x + v.y * onto.y + v.z * onto.z;
      const magSq = onto.x * onto.x + onto.y * onto.y + onto.z * onto.z;
      if (magSq > 0) {
        const s = dot / magSq;
        v.x = onto.x * s; v.y = onto.y * s; v.z = onto.z * s;
      }
      lua.lua_pushvalue(L, 1);
      return 1;
    },
    projectOnPlane(L) {
      const v = /** @type {{x:number,y:number,z:number}} */ (lua.lua_touserdata(L, 1));
      const normal = toVector(L, 2);
      const dot = v.x * normal.x + v.y * normal.y + v.z * normal.z;
      const magSq = normal.x * normal.x + normal.y * normal.y + normal.z * normal.z;
      if (magSq > 0) {
        const s = dot / magSq;
        v.x -= normal.x * s; v.y -= normal.y * s; v.z -= normal.z * s;
      }
      lua.lua_pushvalue(L, 1);
      return 1;
    },
    reflect(L) {
      const v = /** @type {{x:number,y:number,z:number}} */ (lua.lua_touserdata(L, 1));
      const normal = toVector(L, 2);
      const dot2 = 2 * (v.x * normal.x + v.y * normal.y + v.z * normal.z);
      v.x -= normal.x * dot2; v.y -= normal.y * dot2; v.z -= normal.z * dot2;
      lua.lua_pushvalue(L, 1);
      return 1;
    },

    // Query methods (return new values)
    magnitude(L) {
      const v = toVector(L, 1);
      lua.lua_pushnumber(L, Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z));
      return 1;
    },
    sqrMagnitude(L) {
      const v = toVector(L, 1);
      lua.lua_pushnumber(L, v.x * v.x + v.y * v.y + v.z * v.z);
      return 1;
    },
    normalized(L) {
      const v = toVector(L, 1);
      const mag = Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z);
      if (mag > 0) pushVector(L, v.x / mag, v.y / mag, v.z / mag);
      else pushVector(L, 0, 0, 0);
      return 1;
    },
    dot(L) {
      const a = toVector(L, 1);
      const b = toVector(L, 2);
      lua.lua_pushnumber(L, a.x * b.x + a.y * b.y + a.z * b.z);
      return 1;
    },
    cross(L) {
      const a = toVector(L, 1);
      const b = toVector(L, 2);
      pushVector(L,
        a.y * b.z - a.z * b.y,
        a.z * b.x - a.x * b.z,
        a.x * b.y - a.y * b.x
      );
      return 1;
    },
    distance(L) {
      const a = toVector(L, 1);
      const b = toVector(L, 2);
      const dx = a.x - b.x, dy = a.y - b.y, dz = a.z - b.z;
      lua.lua_pushnumber(L, Math.sqrt(dx * dx + dy * dy + dz * dz));
      return 1;
    },
    sqrDistance(L) {
      const a = toVector(L, 1);
      const b = toVector(L, 2);
      const dx = a.x - b.x, dy = a.y - b.y, dz = a.z - b.z;
      lua.lua_pushnumber(L, dx * dx + dy * dy + dz * dz);
      return 1;
    },
    angle(L) {
      const a = toVector(L, 1);
      const b = toVector(L, 2);
      const magA = Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z);
      const magB = Math.sqrt(b.x * b.x + b.y * b.y + b.z * b.z);
      if (magA === 0 || magB === 0) { lua.lua_pushnumber(L, 0); return 1; }
      const dot = (a.x * b.x + a.y * b.y + a.z * b.z) / (magA * magB);
      lua.lua_pushnumber(L, Math.acos(Math.max(-1, Math.min(1, dot))) * (180 / Math.PI));
      return 1;
    },
    equals(L) {
      const a = toVector(L, 1);
      const b = toVector(L, 2);
      const margin = lua.lua_isnumber(L, 3) ? lua.lua_tonumber(L, 3) : 0.03;
      lua.lua_pushboolean(L, Math.abs(a.x - b.x) < margin && Math.abs(a.y - b.y) < margin && Math.abs(a.z - b.z) < margin);
      return 1;
    },
    lerp(L) {
      const a = toVector(L, 1);
      const b = toVector(L, 2);
      const t = lua.lua_tonumber(L, 3);
      pushVector(L, a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t);
      return 1;
    },
    string(L) {
      const v = toVector(L, 1);
      const prefix = lua.lua_gettop(L) >= 2 ? lua.lua_tojsstring(L, 2) : "";
      lua.lua_pushliteral(L, `${prefix}{${v.x}, ${v.y}, ${v.z}}`);
      return 1;
    },
    heading(L) {
      const v = toVector(L, 1);
      // Returns angle in degrees on the XZ plane from +Z axis
      lua.lua_pushnumber(L, Math.atan2(v.x, v.z) * (180 / Math.PI));
      return 1;
    },
  };

  for (const [name, fn] of Object.entries(methods)) {
    lua.lua_pushjsfunction(L, fn);
    lua.lua_setfield(L, -2, to_luastring(name));
  }
  lua.lua_setfield(L, -2, to_luastring("__methods"));

  lua.lua_pop(L, 1); // pop metatable

  // Vector constructor function
  lua.lua_pushjsfunction(L, function(L) {
    const nargs = lua.lua_gettop(L);
    if (nargs >= 3) {
      pushVector(L, lua.lua_tonumber(L, 1), lua.lua_tonumber(L, 2), lua.lua_tonumber(L, 3));
    } else if (nargs === 1 && lua.lua_type(L, 1) === LUA_TTABLE) {
      const v = tableToVec(L, 1);
      pushVector(L, v.x, v.y, v.z);
    } else if (nargs === 1) {
      const n = lua.lua_tonumber(L, 1);
      pushVector(L, n, n, n);
    } else {
      pushVector(L, 0, 0, 0);
    }
    return 1;
  });
  lua.lua_setglobal(L, to_luastring("Vector"));

  // Static methods on the Vector table would require a more complex setup.
  // For now, Vector() works as a constructor. We also register Vector.min, Vector.max, Vector.between
  // by running a Lua snippet after setup.
}

export { pushVector, toVector, checkVector };
