#!/usr/bin/env node
/**
 * Patches fengari's loadlib.js and ldblib.js to remove Node.js-only requires
 * (path, readline-sync) that break PartyKit's esbuild bundler.
 *
 * These modules are not needed for our TTS Lua runtime since we don't use
 * the Lua `require` function or the debug.debug() interactive prompt.
 */

const fs = require('fs');
const path = require('path');

const fengariDir = path.join(__dirname, '..', 'node_modules', 'fengari', 'src');

// Patch loadlib.js: replace require('path') with a stub
const loadlibPath = path.join(fengariDir, 'loadlib.js');
let loadlib = fs.readFileSync(loadlibPath, 'utf8');
if (!loadlib.includes('/* PATCHED */')) {
  // Replace the path require with an inline stub
  loadlib = loadlib.replace(
    "const pathlib = require('path');",
    "/* PATCHED */ const pathlib = { sep: '/', resolve: (...a) => a.join('/'), dirname: (p) => p };"
  );
  // Replace the dynamic require for Lua modules with a stub that always fails
  loadlib = loadlib.replace(
    /return require\(path\);/g,
    "/* PATCHED */ throw new Error('require not available in this environment');"
  );
  fs.writeFileSync(loadlibPath, loadlib);
  console.log('Patched loadlib.js');
}

// Patch ldblib.js: replace require('readline-sync') with a stub
const dbliblPath = path.join(fengariDir, 'ldblib.js');
let dblib = fs.readFileSync(dbliblPath, 'utf8');
if (!dblib.includes('/* PATCHED */')) {
  dblib = dblib.replace(
    "const readlineSync = require('readline-sync');",
    "/* PATCHED */ const readlineSync = { question: () => '', setDefaultOptions: () => {} };"
  );
  fs.writeFileSync(dbliblPath, dblib);
  console.log('Patched ldblib.js');
}

// Patch loslib.js: replace fs/tmp/child_process requires with stubs
const oslibPath = path.join(fengariDir, 'loslib.js');
let oslib = fs.readFileSync(oslibPath, 'utf8');
if (!oslib.includes('/* PATCHED */')) {
  oslib = oslib.replace(
    "const fs = require('fs');",
    "/* PATCHED */ const fs = {};"
  );
  oslib = oslib.replace(
    "const tmp = require('tmp');",
    "/* PATCHED */ const tmp = { tmpNameSync: () => '/tmp/lua_tmp' };"
  );
  oslib = oslib.replace(
    "const child_process = require('child_process');",
    "/* PATCHED */ const child_process = { execSync: () => 0 };"
  );
  fs.writeFileSync(oslibPath, oslib);
  console.log('Patched loslib.js');
}

// Remove Node.js-only transitive dependencies that break the bundler
// (readline-sync depends on tmp which depends on path)
const nodeModulesDir = path.join(__dirname, '..', 'node_modules');
for (const pkg of ['readline-sync', 'tmp']) {
  const pkgDir = path.join(nodeModulesDir, pkg);
  if (fs.existsSync(pkgDir)) {
    fs.rmSync(pkgDir, { recursive: true, force: true });
    console.log(`Removed ${pkg} (Node.js-only dependency not needed at runtime)`);
  }
}

console.log('Fengari patching complete.');
