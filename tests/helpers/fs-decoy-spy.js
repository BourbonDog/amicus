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
 * (local targets): a call whose TEXT names one of them, or a path below one, is recorded in `below`
 * (and forwarded), since a reader must operate only on the physical path the resolver returned
 * (src/utils/fence-resolver.js, contract point 1), never on a path spelled through the link. The only
 * calls allowed on a link's own text are lstat and readlink (looking at it, not through it). `reach`
 * lists planted entries: a call on the entry's own text, or a listing of its parent, is recorded in
 * `reached` (the proof that the entry point got as far as the entry). Install it right before the call
 * under test and always uninstall() in a `finally`.
 *
 * What it can and cannot see is pinned by tests/helpers/fs-decoy-spy.test.js.
 */

const fs = require('fs');
const path = require('path');
const { fileURLToPath } = require('url');
const { wrapEveryFsFunction } = require('./fs-touch-spy');

const NO_FOLLOW = new Set(['lstat', 'lstatSync', 'readlink', 'readlinkSync', 'unlink', 'unlinkSync', 'rm', 'rmSync',
  'rmdir', 'rmdirSync', 'rename', 'renameSync', 'symlink', 'symlinkSync', 'lchown', 'lchownSync', 'lutimes', 'lutimesSync']);
/** The calls that may name a followed link's own text: they look at the link, not through it. */
const AT_LINK = new Set(['lstat', 'lstatSync', 'readlink', 'readlinkSync']);
const LISTING = new Set(['readdir', 'readdirSync', 'opendir', 'opendirSync']);

/** A path argument's text, or null when the argument is not a path. */
function textOf(a) {
  if (typeof a === 'string') { return a; }
  if (Buffer.isBuffer(a)) { return a.toString(); }
  if (a instanceof URL) { try { return fileURLToPath(a); } catch { return null; } }
  return null;
}

/**
 * @param {string[]} watched absolute local directories
 * @param {{refuse?: boolean, textBelow?: string[], reach?: string[]}} [opts]
 * @returns {{touches: string[], below: string[], reached: string[], uninstall: () => void}}
 */
function installDecoySpy(watched, { refuse = true, textBelow = [], reach = [] } = {}) {
  const touches = []; const below = []; const reached = [];
  const fold = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
  let native = null;
  const real = (p) => { try { return native(p); } catch { return null; } };
  const inside = (dirs, p, strictly) => {
    const f = fold(p);
    return dirs.some((r) => (!strictly && f === r) || f.startsWith(r.endsWith(path.sep) ? r : r + path.sep));
  };
  const roots = watched.map((w) => fold(path.resolve(w)));
  const links = textBelow.map((w) => fold(path.resolve(w)));
  const entries = reach.map((w) => fold(path.resolve(w)));
  const parents = reach.map((w) => fold(path.dirname(path.resolve(w))));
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
    const bare = key.replace(/^promises\./, '');
    for (const a of paths) {
      const t = textOf(a);
      if (t === null) { continue; }
      const f = fold(path.resolve(t));
      if (inside(links, f, true) || (links.includes(f) && !AT_LINK.has(bare))) { below.push(`${label}(${t})`); }
      if (entries.includes(f) || (LISTING.has(bare) && parents.includes(f))) { reached.push(`${label}(${t})`); }
    }
    const hits = paths.filter((a, i) => {
      const text = textOf(a);
      if (text === null) { return false; }
      const followLast = !(NO_FOLLOW.has(bare) && (i === 0 || key.startsWith('symlink')));
      return under(path.resolve(text)) || under(locate(text, followLast));
    });
    if (!hits.length) { return null; }
    touches.push(`${label}(${textOf(hits[0])})`);
    if (!refuse) { return null; }
    return Object.assign(new Error(`EACCES: fs-decoy-spy refused ${label}`), { code: 'EACCES' });
  });
  native = w.originals.realpathNative;
  return { touches, below, reached, uninstall: w.uninstall };
}

/** A decoy's contents (relative path, size, mtime) to compare before and after: nothing written or deleted. */
function snapshot(dir) {
  let top;
  try { top = fs.lstatSync(dir); } catch { return ['(gone)']; } // deleted: a control's own tmp file, or a decoy emptied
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

/**
 * Remove a temp tree without ever recursing through a link: every link in it (junction or symlink) is
 * unlinked first, then the tree is removed. Never throws.
 * @param {string} root
 */
function removeTree(root) {
  const unlinkLinks = (d) => {
    let list;
    try { list = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of list) {
      const p = path.join(d, e.name);
      let st = null;
      // Windows answers ENOENT from lstat for a junction whose target cannot be reached; its listing still says link.
      try { st = fs.lstatSync(p); } catch { /* judged by the listing */ }
      const link = (st !== null && st.isSymbolicLink()) || (typeof e.isSymbolicLink === 'function' && e.isSymbolicLink());
      if (link) { try { fs.unlinkSync(p); } catch { try { fs.rmdirSync(p); } catch { /* left */ } } } else if (st && st.isDirectory()) { unlinkLinks(p); }
    }
  };
  unlinkLinks(root);
  try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* a temp dir */ }
}

module.exports = { installDecoySpy, snapshot, removeTree };
