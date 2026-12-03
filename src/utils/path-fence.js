/**
 * Shared realpath-containment fence.
 *
 * Single source of truth for "is this resolved path inside that resolved
 * directory" — the primitive that defeats symlink escapes AND tampered/stale
 * pointer files (a `council-<id>.json` pointer's `runDir` is validated only
 * for truthiness by src/council/run-state.js's readPointer, so nothing
 * upstream of this check guarantees it stays inside the project).
 *
 * It is a LEAF: `fs` + `path` at load time and nothing else, no require cycle
 * possible. (SEC-3's debug-mode diagnostic requires src/utils/logger.js lazily,
 * inside the flag branch — logger.js has zero requires of its own, so even that
 * cannot introduce a cycle, and nothing is loaded at all with the flag unset.)
 * That was first needed inside the v4.4 workspace layer —
 * src/workspace/artifact-guard.js requires src/workspace/run-scan.js for
 * readPointer, so if run-scan.js also required artifact-guard.js for this
 * helper, the two would require each other and one side's destructured import
 * would silently resolve to undefined depending on load order.
 *
 * It lives in src/utils/ rather than src/workspace/ because its consumers are
 * no longer all workspace modules: the shipped v4.3 surfaces
 * (src/mcp-council-awareness.js behind amicus_status / amicus_abort /
 * amicus_list, src/cli-handlers-watch.js and src/observe/watch-render.js behind
 * `amicus watch`) fence the same pointer with the same check. Keeping it under
 * src/workspace/ would have made three stable shipped surfaces depend on a
 * feature directory added in v4.4 — the only inverted require in the tree, and
 * one that would turn any future reorganisation of that layer into a breaking
 * change for those tools. src/utils/ is the neutral layer src/workspace/
 * already depends on (formatCost, fold-marker), so the arrow now points one way.
 */
'use strict';

const fs = require('fs');
const path = require('path');
// Also a leaf (`path` only): the link walk in front of fenceRunDir's realpath.
const { walkRunDirLinks } = require('./link-walk');

/**
 * ⚠️ SEC-3: isRealpathContained is a pure string-prefix comparison, and it is only SOUND
 * if both arguments were already resolved through realpathSync. Nothing enforced that, so
 * a caller who forgot got a silently WEAKER check rather than an error — a raw
 * (unresolved) path containing a symlink can prefix-match a directory it does not
 * physically live under.
 *
 * This is a DIAGNOSTIC, opt-in via `AMICUS_DEBUG_FENCE=1`, and it MUST NEVER THROW: the
 * fence must never become the failure it exists to prevent. Every step is wrapped, and a
 * non-existent path is a legitimate argument here (callers fence paths before probing
 * them), so it is not reported. The logger is required lazily so this module keeps its
 * `fs` + `path` load-time surface (see the header) for the 99.99% of calls that run with
 * the flag unset.
 * @param {string} dir already-stringified dirRealPath
 * @param {string} target already-stringified targetRealPath
 */
function assertResolvedArgs(dir, target) {
  try {
    const { logger } = require('./logger');
    for (const [name, p] of [['dirRealPath', dir], ['targetRealPath', target]]) {
      if (!path.isAbsolute(p)) {
        logger.warn('path-fence: argument is not absolute', { arg: name, value: p });
        continue;
      }
      try {
        if (fs.existsSync(p) && fs.realpathSync(p) !== p) {
          logger.warn('path-fence: argument is not realpath-resolved', { arg: name, value: p });
        }
      } catch { /* unreadable / dangling: not this diagnostic's business */ }
    }
  } catch { /* a broken logger must never break the fence */ }
}

/**
 * True when `targetRealPath` is exactly `dirRealPath` or a proper descendant
 * of it. Both arguments MUST already be resolved through realpathSync — this
 * is a pure string-prefix check.
 * @param {string} dirRealPath
 * @param {string} targetRealPath
 * @returns {boolean}
 */
function isRealpathContained(dirRealPath, targetRealPath) {
  const dir = String(dirRealPath);
  const target = String(targetRealPath);
  // SEC-3: debug-mode contract check only — never a gate, never a throw (see above).
  if (process.env.AMICUS_DEBUG_FENCE === '1') { assertResolvedArgs(dir, target); }
  if (target === dir) { return true; }
  // ⚠️ COUNCIL REVIEW R2 (A6): when dirRealPath IS a filesystem root, it already
  // ends in a separator ('/' on POSIX, 'C:\\' on Windows) — blindly appending
  // another (the old `dirRealPath + path.sep`) doubles it ('//' / 'C:\\\\'), and
  // no real path ever starts with that, so containment silently returned false
  // for every path under a root dirRealPath. Only append the separator when it
  // isn't already there.
  const base = dir.endsWith(path.sep) ? dir : dir + path.sep;
  // The separator-qualified prefix (not a bare `startsWith(dir)`) is what defeats
  // the sibling-prefix trap: '/foobar' must not be considered inside '/foo'.
  return target.startsWith(base);
}

// ---------------------------------------------------------------------------------------------
// THE ROOT GATE. A run-dir string read from a FILE (a council pointer `council-<id>.json`, a
// run.json) can be written by anyone who can write the project tree, a freshly cloned repository
// included. Resolving a path on Windows whose root names another machine makes the OS connect to
// that machine before any containment answer exists (measured 2026-12-03: realpathSync blocked
// about 21 s while the OS tried to reach an unanswering address). So the TEXT is judged first, with
// path.win32 / path.posix string functions only: no filesystem call and no network call happens
// before a string has passed passesRootGate.
// ---------------------------------------------------------------------------------------------

/** A Windows root that names another machine or the device namespace: `\\host\share\`, `\\?\…`, `\\.\…`. */
const NETWORK_OR_DEVICE_ROOT = /^\\\\/;

/**
 * The root Windows would read `p` from, as a comparison key. path.win32.resolve turns `//host/share`,
 * mixed slashes and doubled separators into `\\host\share\…`, the same string fs.realpathSync goes on
 * to touch (it resolves first). parse() stops a device-namespace UNC at `\\?\UNC\`, so the machine and
 * share are appended for those. ASCII letters are lower-cased and nothing else is folded: a non-ASCII
 * case variant, or a host spelled with a trailing dot or space, is a DIFFERENT root (refused). Applied
 * on every platform: no writer stores such text (each stores path.resolve(project, …)), so refusing it
 * off Windows refuses nothing legitimate.
 * @param {string} p
 * @returns {string}
 */
function windowsRootKey(p) {
  const resolved = path.win32.resolve(p);
  let root = path.win32.parse(resolved).root;
  if (/^\\\\[?.]\\unc\\$/i.test(root)) {
    root += `${resolved.slice(root.length).split('\\').slice(0, 2).join('\\')}\\`;
  }
  return root.replace(/[A-Z]/g, (c) => c.toLowerCase());
}

/**
 * True when `p` resolves under `/net`. On macOS that directory is an automount map (`/net -hosts`
 * in /etc/auto_master) that mounts the host named by the next segment on first access. The match
 * ignores case, as the default macOS volume does. From reading only: UNMEASURED on a Mac.
 * @param {string} p
 * @returns {boolean}
 */
function isUnderNet(p) {
  return /^\/net(\/|$)/i.test(path.posix.resolve(p));
}

/** The /net root key of `p` (`/net/<host>`, ASCII lower-cased), or `''` when `p` is not under /net. */
function netHostKey(p) {
  const m = /^\/net(?:\/([^/]*))?/i.exec(path.posix.resolve(p));
  return m ? `/net/${(m[1] || '').replace(/[A-Z]/g, (c) => c.toLowerCase())}` : '';
}

/**
 * The root gate: may `targetPath` (a run dir read from a file) be handed to the filesystem at all,
 * given that it should lie inside `dirPath` (the caller's own project)? Pure string work. False for
 * a non-string or empty target; for a target whose Windows root is a network or device root other
 * than `dirPath`'s own (a project that itself lives on `\\server\share` keeps its runs, which share
 * that root; a project opened as `Z:\proj` does not see runs recorded as `\\server\share\proj\…`);
 * and, on darwin only, for a target under `/net` when `dirPath` is not. Linux gets the Windows-root
 * rule and nothing else. Everything that passes still goes through the realpath containment check.
 * @param {string} dirPath
 * @param {unknown} targetPath
 * @param {string} [platform] process.platform unless a test injects one
 * @returns {boolean}
 */
function passesRootGate(dirPath, targetPath, platform = process.platform) {
  if (typeof targetPath !== 'string' || !targetPath) { return false; }
  try {
    const key = windowsRootKey(targetPath);
    if (NETWORK_OR_DEVICE_ROOT.test(key) && key !== windowsRootKey(String(dirPath))) { return false; }
    if (platform === 'darwin' && isUnderNet(targetPath) && netHostKey(targetPath) !== netHostKey(String(dirPath))) { return false; }
    return true;
  } catch { return false; } // path.resolve reads process.cwd(), which throws when the cwd is gone: refuse
}

/**
 * True when the TEXT of `p` names another machine or the device namespace (a Windows root such as
 * `\\host\share\`, `//host/share/`, `\\?\…`, `\\.\…`) or, on darwin, lies under `/net`. Pure string
 * work; throws only if path.resolve cannot read the cwd (callers catch). Used to judge an MCP path
 * argument before any filesystem call (project-root-allowlist.js :: passesPathTextRule).
 * @param {string} p
 * @param {string} [platform]
 * @returns {boolean}
 */
function isRemoteRootText(p, platform = process.platform) {
  return NETWORK_OR_DEVICE_ROOT.test(windowsRootKey(p)) || (platform === 'darwin' && isUnderNet(p));
}

/**
 * True when `rel`, a path recorded in a file (a session's `filesRead` entry), is a RELATIVE path whose
 * text stays inside `dir`: not absolute in either the POSIX or the Windows sense, not a network,
 * device or /net path, and not climbing out with `..`. Pure string work, judged before any fs call.
 * @param {string} dir
 * @param {unknown} rel
 * @returns {boolean}
 */
function isInsideByText(dir, rel) {
  if (typeof rel !== 'string' || !rel || path.posix.isAbsolute(rel) || path.win32.isAbsolute(rel) || /^[A-Za-z]:/.test(rel)) { return false; }
  try {
    const base = path.resolve(dir);
    const r = path.relative(base, path.resolve(base, rel));
    return !isRemoteRootText(rel) && (r === '' || (r !== '..' && !r.startsWith(`..${path.sep}`) && !path.isAbsolute(r)));
  } catch { return false; }
}

/** An fs error's code when it is a bare symbolic errno (no path can ride in it), else 'UNKNOWN'. */
function errorCode(err) {
  const code = err && err.code;
  return typeof code === 'string' && /^[A-Z][A-Z0-9_]{1,15}$/.test(code) ? code : 'UNKNOWN';
}

/**
 * The ONE door from a file-recorded run dir to the filesystem: passesRootGate on the text first,
 * then realpathSync on both sides and isRealpathContained. Never throws.
 * @param {string} dirPath the caller's project
 * @param {unknown} targetPath the run dir a pointer (or other file) recorded
 * @param {{realpathSync?: function(string): string, platform?: string}} [deps] tests only
 * @returns {{ok: true, realDir: string, realTarget: string}
 *   | {ok: false, reason: 'escapes'}
 *   | {ok: false, reason: 'unreadable'|'dir-unreadable', code: string}}
 *   `unreadable` with code EINVAL for a non-string or empty target; `escapes` for a target the gate
 *   refuses or that resolves outside; `dir-unreadable` when the project itself cannot be resolved.
 */
function fenceRunDir(dirPath, targetPath, deps = {}) {
  if (typeof targetPath !== 'string' || !targetPath) { return { ok: false, reason: 'unreadable', code: 'EINVAL' }; }
  if (!passesRootGate(dirPath, targetPath, deps.platform)) { return { ok: false, reason: 'escapes' }; }
  const realpath = deps.realpathSync || ((p) => fs.realpathSync(p));
  let realDir;
  try { realDir = realpath(dirPath); } catch (err) { return { ok: false, reason: 'dir-unreadable', code: errorCode(err) }; }
  // Links below the project root are read (lstat, readlink) and their TARGETS gated before realpath
  // may follow them (utils/link-walk.js :: walkRunDirLinks); the project root itself is trusted.
  const walk = walkRunDirLinks(dirPath, realDir, targetPath, {
    gate: (t) => passesRootGate(dirPath, t, deps.platform), errorCode, platform: deps.platform || process.platform,
    lstat: deps.lstatSync || ((p) => fs.lstatSync(p)), readlink: deps.readlinkSync || ((p) => fs.readlinkSync(p)),
    readdir: deps.readdirSync || ((p) => fs.readdirSync(p)),
  });
  if (!walk.ok) { return walk; }
  let realTarget;
  try { realTarget = realpath(targetPath); } catch (err) { return { ok: false, reason: 'unreadable', code: errorCode(err) }; }
  return isRealpathContained(realDir, realTarget)
    ? { ok: true, realDir, realTarget }
    : { ok: false, reason: 'escapes' };
}

/**
 * Fail-closed boolean form of fenceRunDir: true only when the run dir passes the root gate AND
 * resolves inside dirPath. A missing directory, a dangling symlink, a permission error, a
 * non-string, or a network/device root other than dirPath's own is REFUSED rather than trusted.
 * The CLI/MCP readers (src/mcp-council-awareness.js, src/cli-handlers-watch.js,
 * src/observe/watch-render.js, src/sidecar/list-search.js, src/cli-handlers-pack.js) collapse every
 * failure into one outcome, so they take this form; the Workspace readers take fenceRunDir, because
 * each tells "unreadable" apart from "escapes" in the row it renders.
 * @param {string} dirPath
 * @param {unknown} targetPath
 * @param {{realpathSync?: function(string): string, platform?: string}} [deps] tests only
 * @returns {boolean}
 */
function containsOnDisk(dirPath, targetPath, deps) {
  return fenceRunDir(dirPath, targetPath, deps).ok;
}

/**
 * Is `value`, a path stored inside run.json (a stage's `project`), one of the two roots the engine
 * records there for the run dir the pointer was fenced to? Those are the run dir itself (council/run.js,
 * run-chair.js) and its `_scratch` directory, where judge, debate and re-vote legs run
 * (council/run.js, run-debate-stage.js, run-debate-revote.js). Any other value is not believed and is
 * never followed. Pure string work: both sides resolved, ASCII case folded on win32.
 * @param {unknown} value
 * @param {string} runDir
 * @param {string} [platform]
 * @returns {boolean}
 */
function isRunOwnRoot(value, runDir, platform = process.platform) {
  if (typeof value !== 'string' || !value || typeof runDir !== 'string' || !runDir) { return false; }
  const P = platform === 'win32' ? path.win32 : path.posix;
  const fold = (s) => (platform === 'win32' ? s.replace(/[A-Z]/g, (c) => c.toLowerCase()) : s);
  try {
    const v = fold(P.resolve(value));
    const r = P.resolve(runDir);
    return v === fold(r) || v === fold(P.join(r, '_scratch'));
  } catch { return false; }
}

module.exports = {
  isRealpathContained, containsOnDisk, fenceRunDir, passesRootGate, isRunOwnRoot, isRemoteRootText, isInsideByText,
};
