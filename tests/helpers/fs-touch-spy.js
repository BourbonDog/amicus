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
 */

const fs = require('fs');

const TWO_PATH = new Set(['rename', 'renameSync', 'copyFile', 'copyFileSync', 'cp', 'cpSync',
  'link', 'linkSync', 'symlink', 'symlinkSync']);

/**
 * @param {string[]} markers substrings that identify a planted path
 * @returns {{touches: string[], uninstall: () => void}}
 */
function installFsTouchSpy(markers) {
  const touches = [];
  const restores = [];
  const hit = (arg) => {
    if (arg === null || arg === undefined) { return false; }
    const text = Buffer.isBuffer(arg) ? arg.toString() : String(arg);
    return markers.some((m) => text.includes(m));
  };
  const wrap = (owner, key, label) => {
    const original = owner[key];
    if (typeof original !== 'function') { return null; }
    const wrapped = function fsTouchSpy(...args) {
      const paths = TWO_PATH.has(key) ? args.slice(0, 2) : args.slice(0, 1);
      if (paths.some(hit)) {
        touches.push(`${label}(${String(args[0])})`);
        const err = Object.assign(new Error(`EACCES: fs-touch-spy refused ${label}`), { code: 'EACCES' });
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
    return original;
  };
  for (const key of Object.keys(fs)) { if (/^[a-z]/.test(key)) { wrap(fs, key, key); } }
  // fs.realpathSync is now the wrapper, carrying a copy of the ORIGINAL .native: wrap that copy too.
  // Restoring fs.realpathSync (above) brings the original function back with its own untouched .native.
  if (typeof fs.realpathSync.native === 'function') { wrap(fs.realpathSync, 'native', 'realpathSync.native'); }
  for (const key of Object.keys(fs.promises)) { wrap(fs.promises, key, `promises.${key}`); }
  return {
    touches,
    uninstall() { while (restores.length) { restores.pop()(); } },
  };
}

module.exports = { installFsTouchSpy };
