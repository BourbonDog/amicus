/**
 * The link walk in front of fenceRunDir's realpath (utils/path-fence.js :: fenceRunDir).
 *
 * The text gate judges the run dir string a pointer records, but a component of that dir can be a
 * symlink or junction committed to the repository whose TARGET names another machine (or, on macOS,
 * the /net automount map). realpath would follow it before anything could refuse it. So the run
 * dir's components below the project root are walked with lstat, which reads a link without
 * following it; each link's target is read with readlink and handed to the same text gate, and only
 * a target that passes is walked further. The project root itself is trusted: a project that is
 * reached through a link keeps its runs, and a link target that lies inside the project continues
 * from the project's real root. A component that does not exist ends the walk: nothing beyond it can
 * be a link, and realpath then reports it as unreadable. Any other lstat failure is refused.
 * Leaf module: `path` at load time (the real `fs` only lazily, in resolveFenceFs), so it cannot form a
 * require cycle with path-fence.js.
 */
'use strict';

const path = require('path');

/** The four filesystem calls the fence and the walk make, injected together or not at all. */
const FENCE_FS_KEYS = ['realpathSync', 'lstatSync', 'readlinkSync', 'readdirSync'];

/**
 * The filesystem the fence uses: `deps.fs` when a caller injects one (it must carry ALL of
 * realpathSync, lstatSync, readlinkSync and readdirSync), else the real `fs`. A partial injection,
 * or one of those functions passed loose on `deps`, throws: injecting a resolver alone would leave
 * the walk's lstat/readlink/readdir real, so a test or probe handing the fence a placeholder path
 * could make real calls on it. Production callers inject nothing.
 * @param {object} [deps]
 * @returns {{realpathSync: Function, lstatSync: Function, readlinkSync: Function, readdirSync: Function}}
 */
function resolveFenceFs(deps = {}) {
  const loose = FENCE_FS_KEYS.filter((k) => deps[k] !== undefined);
  if (loose.length) { throw new TypeError(`fence: inject ${loose.join(', ')} as deps.fs together with ${FENCE_FS_KEYS.join(', ')}`); }
  if (deps.fs === undefined) {
    const fs = require('fs');
    return { realpathSync: (p) => fs.realpathSync(p), lstatSync: (p) => fs.lstatSync(p),
      readlinkSync: (p) => fs.readlinkSync(p), readdirSync: (p) => fs.readdirSync(p) };
  }
  const missing = FENCE_FS_KEYS.filter((k) => !deps.fs || typeof deps.fs[k] !== 'function');
  if (missing.length) { throw new TypeError(`fence: an injected deps.fs must also provide ${missing.join(', ')}`); }
  return deps.fs;
}

/** More links than this on one path is refused as a loop (ELOOP); real layouts need a handful. */
const MAX_LINKS = 16;

/**
 * Walk `targetPath`'s components below the project, looking at each with lstat before traversing it.
 * Every path is judged by `io.gate` (the text gate) BEFORE it is looked at. A link is read with
 * readlink: an ABSOLUTE target is gated whole and walked from its own root (from the project's real
 * root when it lies inside the project, so a project reached through a link keeps working); a
 * RELATIVE target's raw components are walked from the link's own directory, and `..` pops the
 * PHYSICAL path reached so far, as the kernel resolves it (the target string is never collapsed
 * lexically: `run -> sub/../x` looks at `sub` first). More than MAX_LINKS links refuses (ELOOP).
 * @param {string} dirPath the caller's project, as given
 * @param {string} realDir dirPath through realpath
 * @param {string} targetPath the run dir text, which has already passed the gate
 * @param {{gate: function(string): boolean, lstat: function(string): {isSymbolicLink: function(): boolean},
 *   readlink: function(string): string, readdir: function(string): string[], platform: string,
 *   errorCode: function(*): string}} io
 * @returns {{ok: true, physical: string} | {ok: false, reason: 'escapes', at: string}
 *   | {ok: false, reason: 'unreadable', code: string, at?: string}}  `at`: the first link met on the
 *   way (the entry to replace), else the path that was refused
 */
function walkRunDirLinks(dirPath, realDir, targetPath, io) {
  const P = io.platform === 'win32' ? path.win32 : path.posix;
  const SEP = io.platform === 'win32' ? /[\\/]+/ : /\/+/;
  const projectText = P.resolve(dirPath);
  const inside = (base, abs) => {
    const r = P.relative(base, abs);
    return r === '' || (r !== '..' && !r.startsWith(`..${P.sep}`) && !P.isAbsolute(r)) ? r : null;
  };
  /** Where to walk `abs` from: the project's real root when it lies inside the project, else its own root. */
  const start = (abs) => {
    for (const base of [projectText, realDir]) {
      const r = inside(base, abs);
      if (r !== null) { return { cur: realDir, rest: r ? r.split(SEP) : [] }; }
    }
    const root = P.parse(abs).root;
    return { cur: root, rest: abs.slice(root.length).split(SEP) };
  };
  let { cur, rest } = start(P.resolve(targetPath));
  let links = 0;
  let firstLink = null; // the first link met: the entry a refusal names (what the user can replace)
  while (rest.length) {
    const comp = rest.shift();
    if (!comp || comp === '.') { continue; }
    if (comp === '..') { cur = P.dirname(cur); continue; }
    const next = P.join(cur, comp);
    if (!io.gate(next)) { return { ok: false, reason: 'escapes', at: firstLink || next }; } // judged before it is looked at
    let st;
    try { st = io.lstat(next); } catch (err) {
      // Missing: nothing beyond can be a link (realpath reports it). Any other failure on an entry that
      // exists (a link Node cannot read, a permission error) is refused rather than handed to realpath.
      // Windows reports ENOENT from lstat on a junction whose target is a network path, so ENOENT
      // counts as missing only when the parent's listing (a local directory) does not hold the name.
      const code = io.errorCode(err);
      const fold = (x) => (io.platform === 'win32' ? x.toLowerCase() : x);
      let listed;
      // A missing parent holds nothing; a parent that exists but cannot be listed cannot tell a missing
      // name from an unreadable link, so that case is refused.
      try { listed = io.readdir(cur).some((n) => fold(String(n)) === fold(comp)); } catch (e) {
        listed = !['ENOENT', 'ENOTDIR'].includes(io.errorCode(e));
      }
      return (code === 'ENOENT' || code === 'ENOTDIR') && !listed
        ? { ok: true, physical: P.join(next, ...rest) } : { ok: false, reason: 'unreadable', code, at: firstLink || next };
    }
    // A stat object without isSymbolicLink (only a test's mocked fs returns one) reads as "not a link".
    if (!(st && typeof st.isSymbolicLink === 'function' && st.isSymbolicLink())) { cur = next; continue; }
    firstLink = firstLink || next;
    if (++links > MAX_LINKS) { return { ok: false, reason: 'unreadable', code: 'ELOOP', at: firstLink || next }; }
    let raw;
    try { raw = String(io.readlink(next)); } catch (err) { return { ok: false, reason: 'unreadable', code: io.errorCode(err), at: firstLink || next }; }
    // A junction can report its local target in the `\\?\C:\` spelling: read that as the drive path.
    raw = raw.replace(/^\\\\\?\\([A-Za-z]:\\)/, '$1');
    if (!P.isAbsolute(raw) && !/^[A-Za-z]:/.test(raw)) { rest = raw.split(SEP).concat(rest); continue; } // relative: walk it from `cur`
    const target = P.resolve(raw);
    if (!io.gate(target)) { return { ok: false, reason: 'escapes', at: firstLink || next }; }
    // An absolute target holding `..` is walked raw from its root, so its `..` too pops the physical path.
    const s = raw.split(SEP).includes('..')
      ? { cur: P.parse(target).root, rest: raw.slice(P.parse(raw).root.length).split(SEP) }
      : start(target);
    cur = s.cur;
    rest = s.rest.concat(rest);
  }
  return { ok: true, physical: cur };
}

/**
 * Look at every component of `target` BELOW `root` (an already-trusted directory: a project, or a run
 * or sessions directory that has passed its own check) with the same walk: each path judged by the
 * text gate (against `opts.gateDir`, default `root`) before it is looked at, each link's target gated
 * before it is followed. With `opts.contain`, the physical path reached must also stay inside
 * `root`'s physical directory, so a link below a fenced root cannot lead out of it (a local link that
 * resolves inside the same root keeps working). Never throws (except on a malformed test injection,
 * see resolveFenceFs).
 * @param {string} root
 * @param {string} target an absolute path below `root`
 * @param {{fs?: object, platform?: string, gateDir?: string, listingCache?: Map, contain?: boolean}} [opts]
 * @returns {{ok: true} | {ok: false, reason: string, code?: string, at?: string}}
 */
function guardBelow(root, target, opts = {}) {
  const { passesRootGate, errorCode } = require('./root-gate');
  // Only a test that replaces the `fs` module wholesale (jest.mock('fs') without lstat/readdir) leaves
  // nothing to walk: answer as the code before this walk did, with no look at all.
  if (opts.fs === undefined && FENCE_FS_KEYS.some((k) => typeof require('fs')[k] !== 'function')) { return { ok: true }; }
  const io = resolveFenceFs(opts);
  const platform = opts.platform || process.platform;
  const P = platform === 'win32' ? path.win32 : path.posix;
  const gateDir = opts.gateDir || root;
  try {
    let realRoot = root;
    try { realRoot = io.realpathSync(root); } catch (err) {
      if (['ENOENT', 'ENOTDIR'].includes(errorCode(err))) { return { ok: true }; } // no root: nothing below it exists
      return { ok: false, reason: 'unreadable', code: errorCode(err), at: root };
    }
    const r = walkRunDirLinks(root, realRoot, target, {
      gate: (t) => passesRootGate(gateDir, t, platform), errorCode, platform,
      lstat: (p) => io.lstatSync(p), readlink: (p) => io.readlinkSync(p), readdir: (p) => listOnce(opts.listingCache, io, p),
    });
    if (!r.ok) {
      // Name the entry under `root` as the caller spelled it, not under its physical directory.
      const back = r.at ? P.relative(realRoot, r.at) : null;
      if (back !== null && back !== '..' && !back.startsWith(`..${P.sep}`) && !P.isAbsolute(back)) { r.at = P.join(root, back); }
      return r;
    }
    if (!opts.contain) { return { ok: true }; }
    const rel = P.relative(realRoot, r.physical);
    const inside = rel === '' || (rel !== '..' && !rel.startsWith(`..${P.sep}`) && !P.isAbsolute(rel));
    return inside ? { ok: true } : { ok: false, reason: 'escapes', at: target };
  } catch (err) { return { ok: false, reason: 'unreadable', code: errorCode(err) }; }
}

/**
 * guardBelow, contained, for each of `names` directly inside `dir`, sharing one directory listing
 * cache; the first refusal, or {ok: true}. The names are the files and directories a reader opens
 * there (RUN_DIR_ENTRIES, SESSION_DIR_ENTRIES).
 * @param {string} dir
 * @param {string[]} names
 * @param {object} [opts] as guardBelow
 * @returns {{ok: true} | {ok: false, reason: string, code?: string, at?: string}}
 */
function guardEntries(dir, names, opts = {}) {
  const shared = { ...opts, contain: true, listingCache: opts.listingCache || new Map() };
  const P = (opts.platform || process.platform) === 'win32' ? path.win32 : path.posix;
  for (const name of names) {
    const r = guardBelow(dir, P.join(dir, name), shared);
    if (!r.ok) { return r; }
  }
  return { ok: true };
}

/** What a reader opens directly inside a council run dir (run-state, events, Workspace, pack, list). */
const RUN_DIR_ENTRIES = ['run.json', 'spawn.pid', 'events.jsonl', 'briefing.md', 'briefing-stage1.md',
  'briefing-input.md', 'verdict.json', 'tally.json', 'tally-provisional.json', 'tally-input.json',
  'report.html', 'chair-output.md', 'chair-packet.md', 'bundle-stage2.md', '_scratch', '.claude'];
/** What a reader opens directly inside a session (or wave, or leg) directory. */
const SESSION_DIR_ENTRIES = ['metadata.json', 'progress.json', 'conversation.jsonl', 'summary.md', 'briefing.md',
  'wave.json', 'events.jsonl', 'initial_context.md', 'session.lock', 'debug.log'];

/** A directory listing, read once per `cache` (one reader call), or every time without a cache. */
function listOnce(cache, io, dir) {
  if (!cache) { return io.readdirSync(dir); }
  if (!cache.has(dir)) {
    try { cache.set(dir, { names: io.readdirSync(dir) }); } catch (err) { cache.set(dir, { err }); }
  }
  const hit = cache.get(dir);
  if (hit.err) { throw hit.err; }
  return hit.names;
}

module.exports = {
  walkRunDirLinks, resolveFenceFs, FENCE_FS_KEYS, guardBelow, guardEntries, listOnce, RUN_DIR_ENTRIES, SESSION_DIR_ENTRIES,
};
