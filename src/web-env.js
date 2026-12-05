// @ts-check

/**
 * Calls an Emscripten module factory with the Node-style `process` global
 * hidden. Current Workers runtimes expose `process.versions.node`, which makes
 * web-targeted Emscripten builds (PhysX) either refuse to start or take their
 * Node code path. The environment is detected synchronously when the factory
 * is called, so `process` is restored before the returned promise settles.
 * @template T
 * @param {() => T} factory
 * @returns {T}
 */
export function asWebEnvironment(factory) {
  const desc = Object.getOwnPropertyDescriptor(globalThis, 'process');
  if (!desc) return factory();
  Object.defineProperty(globalThis, 'process', { value: undefined, configurable: true, writable: true });
  try {
    return factory();
  } finally {
    Object.defineProperty(globalThis, 'process', desc);
  }
}
