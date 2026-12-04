/**
 * The resolver's filesystem and memo plumbing (utils/fence-resolver.js: read its contract). Split out of
 * the resolver for the size gate; fence-resolver.js re-exports resolveFenceFs and FENCE_FS_KEYS unchanged.
 * Leaf module: the real `fs` and ./trusted-real only lazily.
 */
'use strict';

/** The four filesystem calls the resolver makes, injected together or not at all. */
const FENCE_FS_KEYS = ['realpathSync', 'lstatSync', 'readlinkSync', 'readdirSync'];

/**
 * The filesystem the resolver uses: `deps.fs` when a caller injects one (it must carry ALL of
 * realpathSync, lstatSync, readlinkSync and readdirSync), else the real `fs`. A partial injection, or
 * one of those functions passed loose on `deps`, throws. Production callers inject nothing.
 * @param {object} [deps]
 * @returns {{realpathSync: Function, lstatSync: Function, readlinkSync: Function, readdirSync: Function}}
 */
function resolveFenceFs(deps = {}) {
  const loose = FENCE_FS_KEYS.filter((k) => deps[k] !== undefined);
  if (loose.length) { throw new TypeError(`fence: inject ${loose.join(', ')} as deps.fs together with ${FENCE_FS_KEYS.join(', ')}`); }
  if (deps.fs === undefined) {
    const fs = require('fs');
    return { realpathSync: (p) => require('./trusted-real').trustedRealpath(p), lstatSync: (p) => fs.lstatSync(p), // the trusted root only
      readlinkSync: (p) => fs.readlinkSync(p), readdirSync: (p, o) => fs.readdirSync(p, o) };
  }
  const missing = FENCE_FS_KEYS.filter((k) => !deps.fs || typeof deps.fs[k] !== 'function');
  if (missing.length) { throw new TypeError(`fence: an injected deps.fs must also provide ${missing.join(', ')}`); }
  return deps.fs;
}

/** fn() remembered in `memo[kind]` under `key` (its throw too); every time without a memo. */
function remembered(memo, kind, key, fn) {
  if (!memo || memo.closed) { return fn(); } // a closed memo (fence-memo.js) answers nothing and stores nothing
  const map = memo[kind];
  if (!map.has(key)) {
    try { map.set(key, { value: fn() }); } catch (err) { map.set(key, { err }); }
  }
  const hit = map.get(key);
  if (hit.err) { throw hit.err; }
  return hit.value;
}

/**
 * `dir`'s entries as `{name, link}`, listed once per memo. `link` is undefined when the filesystem
 * did not say (a model filesystem that lists bare names).
 */
function listing(io, memo, dir) {
  return remembered(memo, 'list', dir, () => {
    const raw = io.readdirSync(dir, { withFileTypes: true });
    if (!Array.isArray(raw)) { throw Object.assign(new TypeError('fence: a listing that is not an array'), { code: 'EINVAL' }); }
    return raw.map((d) => (typeof d === 'string' ? { name: d, link: undefined }
      : { name: String(d && d.name), link: d && typeof d.isSymbolicLink === 'function' ? d.isSymbolicLink() : undefined }));
  });
}

module.exports = { resolveFenceFs, FENCE_FS_KEYS, remembered, listing };
