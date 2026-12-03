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
// Leaves (`path` only): the text rules, and the link walk in front of fenceRunDir's realpath.
const {
  passesRootGate, isRunOwnRoot, isRemoteRootText, isInsideByText, errorCode,
} = require('./root-gate');
const { walkRunDirLinks, resolveFenceFs, guardEntries, RUN_DIR_ENTRIES, listOnce } = require('./link-walk');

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
 * @param {string} [platform] the separator's platform; the host's own unless a test injects one
 * @returns {boolean}
 */
function isRealpathContained(dirRealPath, targetRealPath, platform) {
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
  const sep = platform ? (platform === 'win32' ? '\\' : '/') : path.sep;
  const base = dir.endsWith(sep) ? dir : dir + sep;
  // The separator-qualified prefix (not a bare `startsWith(dir)`) is what defeats
  // the sibling-prefix trap: '/foobar' must not be considered inside '/foo'.
  return target.startsWith(base);
}

/**
 * The ONE door from a file-recorded run dir to the filesystem: passesRootGate on the text first,
 * then realpathSync on both sides and isRealpathContained. Never throws, except on a malformed test
 * injection (a partial `deps.fs`), which throws on every call so it cannot go unnoticed.
 * @param {string} dirPath the caller's project
 * @param {unknown} targetPath the run dir a pointer (or other file) recorded
 * @param {{fs?: {realpathSync, lstatSync, readlinkSync, readdirSync}, platform?: string}} [deps] tests
 *   only; an injected `fs` must carry all four (link-walk.js :: resolveFenceFs), else this throws
 * @returns {{ok: true, realDir: string, realTarget: string}
 *   | {ok: false, reason: 'escapes'}
 *   | {ok: false, reason: 'unreadable'|'dir-unreadable', code: string}}
 *   `unreadable` with code EINVAL for a non-string or empty target; `escapes` for a target the gate
 *   refuses or that resolves outside; `dir-unreadable` when the project itself cannot be resolved.
 */
function fenceRunDir(dirPath, targetPath, deps = {}) {
  const io = resolveFenceFs(deps);
  if (typeof targetPath !== 'string' || !targetPath) { return { ok: false, reason: 'unreadable', code: 'EINVAL' }; }
  if (!passesRootGate(dirPath, targetPath, deps.platform)) { return { ok: false, reason: 'escapes' }; }
  const realpath = (p) => io.realpathSync(p);
  let realDir;
  try { realDir = realpath(dirPath); } catch (err) { return { ok: false, reason: 'dir-unreadable', code: errorCode(err) }; }
  // Links below the project root are read (lstat, readlink) and their TARGETS gated before realpath
  // may follow them (utils/link-walk.js :: walkRunDirLinks); the project root itself is trusted.
  const walk = walkRunDirLinks(dirPath, realDir, targetPath, {
    gate: (t) => passesRootGate(dirPath, t, deps.platform), errorCode, platform: deps.platform || process.platform,
    // deps.listingCache: one reader call's Map, so dangling pointers list their parent once.
    lstat: (p) => io.lstatSync(p), readlink: (p) => io.readlinkSync(p), readdir: (p) => listOnce(deps.listingCache, io, p),
  });
  if (!walk.ok) { const refusal = { ...walk }; delete refusal.at; return refusal; } // `at` serves other callers' messages
  let realTarget;
  try { realTarget = realpath(targetPath); } catch (err) { return { ok: false, reason: 'unreadable', code: errorCode(err) }; }
  if (!isRealpathContained(realDir, realTarget, deps.platform)) { return { ok: false, reason: 'escapes' }; }
  // What readers open INSIDE the run dir (run.json, events.jsonl, _scratch, .claude, …): a link there is
  // followed only to a gated target inside the run dir (link-walk.js :: guardEntries). `entries: null`
  // skips this for a caller that opens nothing there (a writer's out-dir, a cached download).
  if (deps.entries !== null) {
    const g = guardEntries(realTarget, deps.entries || RUN_DIR_ENTRIES, { fs: io, platform: deps.platform, gateDir: dirPath });
    if (!g.ok) { return g.code ? { ok: false, reason: g.reason, code: g.code } : { ok: false, reason: g.reason }; }
  }
  return { ok: true, realDir, realTarget };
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
 * @param {{fs?: object, platform?: string}} [deps] tests only (see fenceRunDir)
 * @returns {boolean}
 */
function containsOnDisk(dirPath, targetPath, deps) {
  return fenceRunDir(dirPath, targetPath, deps).ok;
}

module.exports = {
  isRealpathContained, containsOnDisk, fenceRunDir, passesRootGate, isRunOwnRoot, isRemoteRootText, isInsideByText,
};
