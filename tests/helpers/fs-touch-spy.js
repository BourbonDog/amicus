'use strict';

/**
 * Records, and refuses, every filesystem call whose path argument contains one of the given markers.
 *
 * Wraps every function on `fs` (sync and callback forms), `fs.realpathSync.native` and every
 * `fs.promises` function, keeping each function's own properties. A matching call is NEVER forwarded:
 * a sync call throws, a promise rejects and a callback form is called back with an EACCES error. So a
 * test can plant a network path, and even when the code under test is broken no call can reach the
 * network, on any platform. Only the path arguments are inspected (the first, or the first two for
 * rename/copy/link/symlink), never the data a write carries. Install it right before the call under
 * test and always call `uninstall()` (in a `finally` or `afterEach`).
 *
 * wrapEveryFsFunction is the same wrapping with the decision handed to the caller
 * (helpers/fs-decoy-spy.js uses it).
 */

const fs = require('fs');

const TWO_PATH = new Set(['rename', 'renameSync', 'copyFile', 'copyFileSync', 'cp', 'cpSync',
  'link', 'linkSync', 'symlink', 'symlinkSync']);

/**
 * Wrap every fs function, fs.realpathSync.native and every fs.promises function. `refuse(key, label,
 * paths)` is asked before each call with the call's path arguments; an Error it returns is thrown (sync),
 * rejected (promises) or called back (callback form) INSTEAD of the call. The originals are captured
 * before anything is wrapped, so a `refuse` that calls fs itself must use `originals`.
 * @param {(key: string, label: string, paths: Array<*>) => (Error|null)} refuse
 * @returns {{uninstall: () => void, originals: {realpathNative: Function}}}
 */
function wrapEveryFsFunction(refuse) {
  const restores = [];
  const originals = { realpathNative: fs.realpathSync.native };
  const wrap = (owner, key, label) => {
    const original = owner[key];
    if (typeof original !== 'function') { return; }
    const wrapped = function fsWrapped(...args) {
      const paths = TWO_PATH.has(key) ? args.slice(0, 2) : args.slice(0, 1);
      const err = refuse(key, label, paths);
      if (err) {
        if (label.startsWith('promises.')) { return Promise.reject(err); }
        const callback = args[args.length - 1];
        if (!key.endsWith('Sync') && typeof callback === 'function') { process.nextTick(callback, err); return undefined; }
        throw err;
      }
      return original.apply(this, args);
    };
    for (const prop of Object.keys(original)) { wrapped[prop] = original[prop]; }
    owner[key] = wrapped;
    restores.push(() => { owner[key] = original; });
  };
  for (const key of Object.keys(fs)) { if (/^[a-z]/.test(key)) { wrap(fs, key, key); } }
  // fs.realpathSync is now the wrapper, carrying a copy of the ORIGINAL .native: wrap that copy too.
  // Restoring fs.realpathSync (above) brings the original function back with its own untouched .native.
  if (typeof fs.realpathSync.native === 'function') { wrap(fs.realpathSync, 'native', 'realpathSync.native'); }
  for (const key of Object.keys(fs.promises)) { wrap(fs.promises, key, `promises.${key}`); }
  return { originals, uninstall() { while (restores.length) { restores.pop()(); } } };
}

/**
 * @param {string[]} markers substrings that identify a planted path
 * @returns {{touches: string[], uninstall: () => void}}
 */
function installFsTouchSpy(markers) {
  const touches = [];
  const hit = (arg) => {
    if (arg === null || arg === undefined) { return false; }
    const text = Buffer.isBuffer(arg) ? arg.toString() : String(arg);
    return markers.some((m) => text.includes(m));
  };
  const w = wrapEveryFsFunction((key, label, paths) => {
    if (!paths.some(hit)) { return null; }
    touches.push(`${label}(${String(paths[0])})`);
    return Object.assign(new Error(`EACCES: fs-touch-spy refused ${label}`), { code: 'EACCES' });
  });
  return { touches, uninstall: w.uninstall };
}

module.exports = { installFsTouchSpy, wrapEveryFsFunction };
