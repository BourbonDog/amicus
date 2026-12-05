/**
 * Shared realpath-containment fence.
 *
 * Single source of truth for "is this resolved path inside that resolved
 * directory" — the primitive that defeats symlink escapes AND tampered/stale
 * pointer files (a `council-<id>.json` pointer's `runDir` is validated only
 * for truthiness by src/council/run-state.js's readPointer, so nothing
 * upstream of this check guarantees it stays inside the project).
 *
 * It is a LEAF: `path` and its own leaves (root-gate, fence-resolver) at load time, no require cycle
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

const path = require('path');
// Leaves: the text rules, and the resolver (utils/fence-resolver.js: read its contract).
const {
  passesRootGate, isRunOwnRoot, isRemoteRootText, isInsideByText, errorCode,
} = require('./root-gate');
const { resolvePhysical, linksIn, resolverOptions, realOfTrusted } = require('./fence-resolver');
const { nameKind } = require('./fence-messages');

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
 * small load-time surface (see the header) for the 99.99% of calls that run with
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
      // Through the resolver, never Node's realpath (the target may come from a file: fence-resolver.js,
      // contract point 3); a path it refuses or cannot find is not this diagnostic's business.
      const r = resolvePhysical(path.parse(p).root, p, { ...resolverOptions(), trustedRoots: false }); // the spelling as given
      if (r.ok && r.exists && r.physical !== p) {
        logger.warn('path-fence: argument is not realpath-resolved', { arg: name, value: p });
      }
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
 * The ONE door from a file-recorded run dir to the filesystem. The text gate first; then the run dir
 * is resolved physically by the resolver (utils/fence-resolver.js: links on the way to it are followed when
 * their target passes the gate), and it must lie inside the project; then ONE listing of the run dir:
 * a link anywhere in it is refused (amicus never creates one there). Node's realpath touches only the
 * project. Never throws, except on a malformed test injection (a partial `deps.fs`).
 * @param {string} dirPath the caller's project (trusted)
 * @param {unknown} targetPath the run dir a pointer (or other file) recorded
 * @param {{fs?: object, platform?: string, memo?: object|null, entries?: null}} [deps] tests only, except
 *   `entries: null`, which skips the listing for a caller that opens nothing in the dir (a writer's
 *   own out-dir, a cached download)
 * @returns {{ok: true, realDir: string, realTarget: string}
 *   | {ok: false, reason: 'escapes', link?: string}
 *   | {ok: false, reason: 'unreadable'|'dir-unreadable', code: string}}
 *   `realTarget` is the PHYSICAL run dir the resolver reached: the only path a reader may open below.
 *   `link`: the entry of the run dir that is a link (its name, as listed), when that is why it escapes.
 */
function fenceRunDir(dirPath, targetPath, deps = {}) {
  const o = resolverOptions(deps);
  if (typeof targetPath !== 'string' || !targetPath) { return { ok: false, reason: 'unreadable', code: 'EINVAL' }; }
  if (!passesRootGate(dirPath, targetPath, o.platform)) { return { ok: false, reason: 'escapes' }; }
  const P = o.platform === 'win32' ? path.win32 : path.posix;
  let realDir;
  try { realDir = realOfTrusted(o, dirPath); } catch (err) {
    return { ok: false, reason: 'dir-unreadable', code: errorCode(err) };
  }
  const inside = (base, p) => {
    const rel = P.relative(base, p);
    return rel === '' || (rel !== '..' && !rel.startsWith(`..${P.sep}`) && !P.isAbsolute(rel));
  };
  const r = resolvePhysical(dirPath, targetPath, { ...o, realBase: realDir, spellReal: true });
  // A name its parent does not list (fence-resolver.js contract point 6) is, to the fence, not there.
  if (r.reason === 'name') { // a plain name its folder stores under another spelling is said so (utils/fence-messages.js)
    return { ok: false, reason: 'unreadable', code: 'ENOENT', ...(nameKind(P.basename(r.at), o.platform) === 'spelling' ? { spelling: true } : {}) };
  }
  if (!r.ok) { return r.reason === 'unreadable' ? { ok: false, reason: 'unreadable', code: r.code } : { ok: false, reason: 'escapes' }; }
  if (!r.exists) { return { ok: false, reason: 'unreadable', code: 'ENOENT' }; }
  if (!inside(P.resolve(dirPath), r.physical) && !inside(realDir, r.physical)) { return { ok: false, reason: 'escapes' }; }
  if (deps.entries !== null) {
    const l = linksIn(r.physical, o);
    if (!l.ok) { return { ok: false, reason: 'unreadable', code: l.code }; }
    if (l.links.length) { return { ok: false, reason: 'escapes', link: l.links[0] }; }
  }
  return { ok: true, realDir, realTarget: r.physical };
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

/**
 * The PHYSICAL run dir fenceRunDir reached, the only path a reader or writer may operate on below it
 * (utils/fence-resolver.js, contract point 1), or null when the fence refuses it.
 * @param {string} dirPath
 * @param {unknown} targetPath
 * @param {object} [deps] tests only, and `memo` (see fenceRunDir)
 * @returns {string|null}
 */
function fencedRunDir(dirPath, targetPath, deps) {
  const f = fenceRunDir(dirPath, targetPath, deps);
  return f.ok ? f.realTarget : null;
}

/**
 * A path a file recorded RELATIVE to the project (a session's `filesRead` entry), through the resolver
 * (utils/fence-resolver.js): its text must stay inside the project (isInsideByText), a link on the way is
 * followed only to a target the text gate passes, and the physical path reached must stay inside the
 * project. Operate on `physical` only. Never throws.
 * @param {string} project the trusted project
 * @param {unknown} rel
 * @returns {{ok: true, physical: string, exists: boolean} | {ok: false}}
 */
function resolveInProject(project, rel) {
  if (!isInsideByText(project, rel)) { return { ok: false }; }
  const o = resolverOptions();
  const r = resolvePhysical(project, rel, o);
  if (!r.ok) { return { ok: false }; }
  const P = o.platform === 'win32' ? path.win32 : path.posix;
  let real = null;
  try { real = realOfTrusted(o, project); } catch { /* only the project's own spelling, then */ }
  return isUnder(P, P.resolve(project), r.physical) || (real !== null && isUnder(P, real, r.physical)) ? r : { ok: false };
}

/**
 * What a Workspace row or panel says for a run dir fenceRunDir refused because an entry in it is a link
 * (its `link`): the entry named (control and bidi characters removed: council/run-text.js :: runText)
 * and what to do.
 * @param {string} link
 * @returns {string}
 */
function runDirLinkText(link) {
  const { runText } = require('../council/run-text');
  return `run directory holds a link (${runText(String(link))}), which amicus does not follow inside a run directory: `
    + 'replace it with the real file or directory';
}

/** Is `p` at or below `base`? Pure. */
function isUnder(P, base, p) {
  const rel = P.relative(base, p);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${P.sep}`) && !P.isAbsolute(rel));
}

module.exports = {
  runDirLinkText, resolveInProject, fencedRunDir, isRealpathContained, containsOnDisk, fenceRunDir, passesRootGate, isRunOwnRoot, isRemoteRootText, isInsideByText,
};
