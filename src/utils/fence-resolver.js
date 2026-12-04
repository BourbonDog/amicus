/**
 * THE RESOLVER: the one door to the filesystem for a path that derives from a file inside a project tree.
 *
 * Contract (read it before adding a reader or a writer):
 * 1. Every filesystem call amicus makes on a path that derives from a file inside a project tree (a
 *    council pointer's runDir, a run.json `stages[].project`, a session id read from a wave record, a
 *    session's `filesRead` entry) goes through this module first, and the caller then operates ONLY on
 *    the `physical` path it returns, never on the text it started from.
 * 2. The text gate (root-gate.js :: passesRootGate) judges every path before it is looked at. The path
 *    is resolved PHYSICALLY here, component by component with lstat and readlink: a link's target is
 *    gated by its text before it is stepped through, and `..` pops the physical path reached so far.
 * 3. Node's fs.realpathSync (JS or native) is never called on file-derived input. Only the TRUSTED root
 *    (the user's own cwd, --cwd or --project, or an MCP argument that has passed the text gate and the
 *    allowlist) may go through realpath (utils/trusted-real.js), only to place a path outside its text.
 * 4. Links. On the way FROM the trusted root TO the sessions dir or a run dir (`.claude` included) a
 *    link is followed when its target passes the text gate. BELOW a run dir or the sessions dir amicus
 *    owns every entry and never creates a link: any link found there is refused (reason 'link').
 * 5. Memo: lstat, readlink, listing and trusted-root answers are remembered for ONE reader call
 *    (utils/fence-memo.js), never across calls.
 * 6. Names. Every component is judged, so no caller has to remember to validate an id: one that exists
 *    must be listed by its parent under that name (a letter-case variant takes the listed spelling where
 *    names ignore case; a short name or a stream is refused, reason 'name'); one that does not exist yet
 *    must be a plain name (utils/fence-names.js :: refusedName). resolveBelow takes one plain relative path
 *    and returns only a path strictly below its root.
 * Leaf module: `path`, ./root-gate, ./fence-names and ./fence-memo at load time; the real `fs` only lazily.
 * path-fence.js :: fenceRunDir is the run dir's door onto it; session-manager.js :: resolveSessionsPath
 * the sessions dir's.
 */
'use strict';

const path = require('path');
const rootGate = require('./root-gate');
const { currentFenceMemo } = require('./fence-memo');
const names = require('./fence-names');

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

/** More links than this on one path is refused as a loop (ELOOP); real layouts need a handful. */
const MAX_LINKS = 16;

const pathFor = (platform) => (platform === 'win32' ? path.win32 : path.posix);

/** `abs` relative to `base` when it lies at or below it, else null. Pure. */
function within(P, base, abs) {
  const r = P.relative(base, abs);
  return r === '' || (r !== '..' && !r.startsWith(`..${P.sep}`) && !P.isAbsolute(r)) ? r : null;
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

/**
 * `trusted` through realpath, once per memo: the TRUSTED root only (contract point 3). Throws as
 * realpath does.
 * @param {{io: object, platform: string, memo: object|null}} o
 * @param {string} trusted
 * @returns {string}
 */
function realOfTrusted(o, trusted) {
  const key = pathFor(o.platform || process.platform).resolve(trusted);
  return String(remembered(o.memo, 'real', key, () => o.io.realpathSync(trusted)));
}

/** The options every resolver call takes; `deps` as resolveFenceFs, `memo` defaulting to the current call's. */
function resolverOptions(deps = {}) {
  return { io: resolveFenceFs(deps), platform: deps.platform || process.platform,
    memo: deps.memo !== undefined ? deps.memo : currentFenceMemo() };
}

/**
 * Resolve `target` physically, starting from the trusted root `trusted` (contract points 2 to 4).
 * Never throws (except on a malformed test injection, see resolveFenceFs).
 * @param {string} trusted the trusted root, as given (never a file-derived string)
 * @param {string} target an absolute path, or one relative to `trusted`
 * @param {{io: object, platform: string, memo: object|null, gateDir?: string, linkDepth?: number,
 *   realBase?: string, spellReal?: boolean}} o  `linkDepth`: how many of `target`'s own components
 *   below `trusted` may be links (default: all); a link at a deeper component is refused. `realBase`:
 *   `trusted` through realpath when the caller already has it. `spellReal`: spell a path inside
 *   `trusted` from its REAL path (what realpath would have answered for an ordinary layout) instead of
 *   from `trusted` as given.
 * @returns {{ok: true, physical: string, exists: boolean}
 *   | {ok: false, reason: 'escapes'|'link'|'name'|'unreadable', code?: string, at: string}}
 *   `exists: false`: a component is missing; `physical` then joins the rest below the last component
 *   that exists. `at`: the refused entry spelled as the caller spelled `target`.
 */
function resolvePhysical(trusted, target, o) {
  const platform = o.platform || process.platform;
  const P = pathFor(platform);
  const SEP = platform === 'win32' ? /[\\/]+/ : /\/+/;
  const { io, memo } = o;
  const gate = (t) => rootGate.passesRootGate(o.gateDir || trusted, t, platform);
  const parts = (s) => s.split(SEP).filter((c) => c && c !== '.');
  const refuse = (reason, at, code) => (code ? { ok: false, reason, code, at } : { ok: false, reason, at });
  try {
    const base = P.resolve(trusted);
    let realBase = o.realBase;
    const realOfBase = () => {
      if (realBase === undefined) { try { realBase = realOfTrusted(o, base); } catch { realBase = null; } }
      return realBase;
    };
    /** Where to walk an absolute path from: `base` when it lies inside `trusted` (by its text or its real spelling), else its own root. */
    const start = (abs) => {
      let r = within(P, base, abs);
      if (r === null && realOfBase()) { r = within(P, realOfBase(), abs); }
      if (r !== null) { return { cur: o.spellReal && realOfBase() ? realOfBase() : base, rest: parts(r), under: true }; }
      const root = P.parse(abs).root;
      return { cur: root, rest: parts(abs.slice(root.length)), under: false };
    };
    /**
     * `name`'s entry in `dir`'s listing: the one spelled exactly so, else (where names ignore case) its
     * only letter-case variant, whose spelling the walk then takes; null when none is listed. Throws
     * when a dir that exists cannot be listed (refused, not trusted).
     */
    const listed = (dir, name) => {
      let list;
      try { list = listing(io, memo, dir); } catch (e) {
        if (['ENOENT', 'ENOTDIR'].includes(rootGate.errorCode(e))) { return null; }
        throw e;
      }
      const exact = list.find((d) => d.name === name);
      if (exact || (platform !== 'win32' && platform !== 'darwin')) { return exact || null; }
      const variants = list.filter((d) => d.name.toLowerCase() === name.toLowerCase());
      return variants.length === 1 ? variants[0] : null;
    };
    const abs = P.resolve(base, String(target));
    if (!gate(abs)) { return refuse('escapes', abs); }
    const depth = o.linkDepth === undefined ? Infinity : o.linkDepth;
    const s0 = start(abs);
    let text = s0.under ? base : s0.cur; // `at` is named as the caller spelled it
    let items = s0.rest.map((c, i) => {
      text = P.join(text, c);
      return { c, may: s0.under ? i < depth : depth === Infinity, t: text };
    });
    let cur = s0.cur;
    let links = 0;
    let firstLink = null; // the first link met on the way: the entry a refusal names
    while (items.length) {
      const it = items.shift();
      if (it.c === '..') { cur = P.dirname(cur); continue; }
      if (names.refusedName(it.c, platform, false)) { return refuse('name', firstLink || it.t); } // fence-names.js
      const spelled = P.join(cur, it.c);
      if (!gate(spelled)) { return refuse('escapes', firstLink || it.t); } // judged before it is looked at
      let st; let lerr = null;
      try { st = remembered(memo, 'lstat', spelled, () => io.lstatSync(spelled)); } catch (err) { lerr = err; }
      let entry; // the parent lists every component the walk steps through, under the name it is spelled by
      try { entry = listed(cur, it.c); } catch (err) { return refuse('unreadable', firstLink || it.t, rootGate.errorCode(lerr || err)); }
      const next = P.join(cur, entry ? entry.name : it.c); // a letter-case variant: the listed spelling
      if (entry && entry.name !== it.c) {
        // Judge the LISTED entry, never the caller's spelling: the volume's case table and JS lowercasing can
        // disagree, so the caller's text may open another entry than the one the walk steps through.
        if (!gate(next)) { return refuse('escapes', firstLink || it.t); }
        st = undefined; lerr = null;
        try { st = remembered(memo, 'lstat', next, () => io.lstatSync(next)); } catch (err) { lerr = err; }
      }
      if (lerr) {
        // Missing: nothing beyond it can be a link. Windows reports ENOENT from lstat on a junction whose
        // target is a network path, so ENOENT counts as missing only when the parent's listing lacks the name.
        const code = rootGate.errorCode(lerr);
        if (entry && entry.link === true && !it.may) { return refuse('link', it.t); } // a link where none may be
        if ((code === 'ENOENT' || code === 'ENOTDIR') && !entry) {
          const tail = [it, ...items];
          if (tail.some((x) => x.c === '..')) { return refuse('unreadable', firstLink || it.t, 'ENOENT'); }
          if (tail.some((x) => names.refusedName(x.c, platform, true))) { return refuse('name', firstLink || it.t); }
          return { ok: true, physical: P.join(next, ...items.map((x) => x.c)), exists: false };
        }
        return refuse('unreadable', firstLink || it.t, code);
      }
      // Fail closed: an answer of no known shape (a partial test mock) is refused, never read as "not a link".
      if (!st || typeof st.isSymbolicLink !== 'function') { return refuse('unreadable', firstLink || it.t, 'EINVAL'); }
      // An entry lstat finds but its parent does not list by this name is an alias (a short name, a stream).
      if (!entry) { return refuse('name', firstLink || it.t); }
      if (!st.isSymbolicLink()) { cur = next; continue; }
      if (!it.may) { return refuse('link', it.t); } // below a run dir or the sessions dir: never followed
      firstLink = firstLink || it.t;
      if (++links > MAX_LINKS) { return refuse('unreadable', firstLink, 'ELOOP'); }
      let raw;
      try { raw = String(remembered(memo, 'readlink', next, () => io.readlinkSync(next))); } catch (err) {
        return refuse('unreadable', firstLink, rootGate.errorCode(err));
      }
      raw = raw.replace(/^\\\\\?\\([A-Za-z]:\\)/, '$1'); // a junction's local target in the `\\?\C:\` spelling
      const spliced = (cs) => cs.map((c) => ({ c, may: true, t: it.t }));
      if (!P.isAbsolute(raw) && !/^[A-Za-z]:/.test(raw)) { items = spliced(parts(raw)).concat(items); continue; } // relative: from `cur`
      const linkTarget = P.resolve(P.parse(cur).root, raw); // a root-relative `\x` is on the LINK's drive, not the process's
      // Both spellings are judged: on POSIX resolve() folds a leading `//`, which the gate refuses as a root.
      if (!gate(raw) || !gate(linkTarget)) { return refuse('escapes', firstLink); }
      if (parts(raw).includes('..')) { // walked raw from its root, so its `..` too pops the physical path
        cur = P.parse(linkTarget).root;
        items = spliced(parts(raw.slice(P.parse(raw).root.length))).concat(items);
        continue;
      }
      const s = start(linkTarget);
      cur = s.cur;
      items = spliced(s.rest).concat(items);
    }
    return { ok: true, physical: cur, exists: true };
  } catch (err) { return refuse('unreadable', String(target), rootGate.errorCode(err)); }
}

/**
 * The names of the links directly inside `dir`, from one listing (contract point 4: below a run dir or
 * the sessions dir every one of them is refused). A missing `dir`, or a file, holds none.
 * @param {string} dir a physical path the resolver returned
 * @param {{io: object, memo: object|null}} o
 * @returns {{ok: true, links: string[]} | {ok: false, code: string}}
 */
function linksIn(dir, o) {
  let entries;
  try { entries = listing(o.io, o.memo, dir); } catch (err) {
    const code = rootGate.errorCode(err);
    return code === 'ENOENT' || code === 'ENOTDIR' ? { ok: true, links: [] } : { ok: false, code };
  }
  // Fail closed: a listing that does not say which entries are links cannot rule one out.
  if (entries.some((d) => d.link === undefined)) { return { ok: false, code: 'EINVAL' }; }
  return { ok: true, links: entries.filter((d) => d.link).map((d) => d.name) };
}

/**
 * Resolve `rel` below `root`, a physical path the resolver already returned for a run dir, a session
 * dir or the sessions dir: no link is followed anywhere below `root` (contract point 4). `rel` must be
 * one plain relative path (utils/fence-names.js :: refusedRel: not absolute or drive-relative, no empty,
 * `.` or `..` component), and the result must lie strictly below `root`; anything else is refused
 * (reason 'escapes').
 * @param {string} root
 * @param {string} rel
 * @param {object} [deps] tests only: {fs, platform, memo}
 * @param {string} [gateDir] the project the text gate compares with (default `root`)
 * @returns {ReturnType<typeof resolvePhysical>}
 */
function resolveBelow(root, rel, deps = {}, gateDir) {
  const o = resolverOptions(deps);
  const P = pathFor(o.platform);
  if (names.refusedRel(rel, o.platform)) { return { ok: false, reason: 'escapes', at: P.resolve(root) }; }
  const r = resolvePhysical(root, rel, { ...o, linkDepth: 0, realBase: null, gateDir: gateDir || root });
  const below = r.ok ? within(P, P.resolve(root), r.physical) : null;
  return !r.ok || below ? r : { ok: false, reason: 'escapes', at: P.resolve(root) }; // strictly below `root`, or refused
}

/**
 * The names in `dir`, from the very listing the resolver judges it by (remembered for the reader call in
 * progress, contract point 5): a reader that enumerates a directory the resolver also looks at lists it
 * once. Throws as readdirSync does.
 * @param {string} dir a physical path the resolver returned
 * @returns {string[]}
 */
function listedNames(dir) {
  const o = resolverOptions();
  return listing(o.io, o.memo, dir).map((d) => d.name);
}

module.exports = {
  listedNames, resolvePhysical, resolveBelow, linksIn, resolverOptions, realOfTrusted, resolveFenceFs, FENCE_FS_KEYS, MAX_LINKS,
};
