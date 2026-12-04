'use strict';

/**
 * Observes every filesystem call (the fs-touch-spy technique: every fs function, sync and callback,
 * fs.realpathSync.native and every fs.promises function) and REFUSES, recording it, each call whose
 * path argument lies at or under one of the `watched` directories, by its text OR physically: the
 * argument is located with the original fs.realpathSync.native (its longest existing prefix), so a
 * call made THROUGH a link into a watched directory is caught although its text never names it. A
 * call that does not follow its last component (lstat, readlink, unlink, rm, rmdir, rename's source,
 * symlink's link path) is located by its parent, so looking AT a link is not counted as going
 * through it.
 *
 * Watched directories are LOCAL directories the test created (decoys standing in for network
 * targets, or, in a positive control, the real directory a reader is expected to read). With
 * `refuse: false` a watched call is recorded and forwarded. `textBelow` lists links that ARE followed
 * (local targets): a call whose TEXT names a path strictly below one of them is recorded in `below`
 * (and forwarded), since a reader must operate only on the physical path the resolver returned
 * (src/utils/fence-resolver.js, contract point 1), never on a path spelled through the link. Install it
 * right before the call under test and always uninstall() in a `finally`.
 */

const fs = require('fs');
const path = require('path');
const { wrapEveryFsFunction } = require('./fs-touch-spy');

const NO_FOLLOW = new Set(['lstat', 'lstatSync', 'readlink', 'readlinkSync', 'unlink', 'unlinkSync', 'rm', 'rmSync',
  'rmdir', 'rmdirSync', 'rename', 'renameSync', 'symlink', 'symlinkSync', 'lchown', 'lchownSync', 'lutimes', 'lutimesSync']);

/**
 * @param {string[]} watched absolute local directories
 * @param {{refuse?: boolean, textBelow?: string[]}} [opts]
 * @returns {{touches: string[], below: string[], uninstall: () => void}}
 */
function installDecoySpy(watched, { refuse = true, textBelow = [] } = {}) {
  const touches = []; const below = [];
  const fold = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
  let native = null;
  const real = (p) => { try { return native(p); } catch { return null; } };
  const inside = (dirs, p, strictly) => {
    const f = fold(p);
    return dirs.some((r) => (!strictly && f === r) || f.startsWith(r.endsWith(path.sep) ? r : r + path.sep));
  };
  const roots = watched.map((w) => fold(path.resolve(w)));
  const links = textBelow.map((w) => fold(path.resolve(w)));
  const under = (p) => inside(roots, p, false);
  /** Where the OS would take `p`: the real path of its longest existing prefix, plus the rest. */
  const locate = (p, followLast) => {
    const abs = path.resolve(p);
    let cur = followLast ? abs : path.dirname(abs);
    const rest = followLast ? [] : [path.basename(abs)];
    for (;;) {
      const r = real(cur);
      if (r) { return path.join(r, ...rest); }
      const parent = path.dirname(cur);
      if (parent === cur) { return abs; }
      rest.unshift(path.basename(cur));
      cur = parent;
    }
  };
  const w = wrapEveryFsFunction((key, label, paths) => {
    for (const a of paths) {
      if ((typeof a === 'string' || Buffer.isBuffer(a)) && inside(links, path.resolve(String(a)), true)) { below.push(`${label}(${String(a)})`); }
    }
    const hits = paths.filter((a, i) => {
      if (typeof a !== 'string' && !Buffer.isBuffer(a) && !(a instanceof URL)) { return false; }
      const text = a instanceof URL ? a.pathname : String(a);
      const followLast = !(NO_FOLLOW.has(key.replace(/^promises\./, '')) && (i === 0 || key.startsWith('symlink')));
      return under(path.resolve(text)) || under(locate(text, followLast));
    });
    if (!hits.length) { return null; }
    touches.push(`${label}(${String(hits[0])})`);
    if (!refuse) { return null; }
    return Object.assign(new Error(`EACCES: fs-decoy-spy refused ${label}`), { code: 'EACCES' });
  });
  native = w.originals.realpathNative;
  return { touches, below, uninstall: w.uninstall };
}

/** A decoy's contents (relative path, size, mtime) to compare before and after: nothing written or deleted. */
function snapshot(dir) {
  const top = fs.lstatSync(dir);
  if (!top.isDirectory()) { return [`|${top.size}|${top.mtimeMs}`]; } // a watched FILE (a positive control)
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      const st = fs.lstatSync(p);
      out.push(`${path.relative(dir, p)}|${e.isDirectory() ? 'd' : st.size}|${st.mtimeMs}`);
      if (e.isDirectory()) { walk(p); }
    }
  };
  walk(dir);
  return out.sort();
}

module.exports = { installDecoySpy, snapshot };
