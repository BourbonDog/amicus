/**
 * @module project-root-allowlist — containment check for MCP project/cwd input.
 *
 * The MCP `project` / cwd input becomes the session-store parent AND the spawned
 * sidecar `--cwd`. Untrusted input (a poisoned tool call, a rogue client root)
 * could point it at a system directory (C:/Windows, /etc). This module decides
 * whether a resolved project root is one we are willing to treat as a project.
 *
 * Policy (allow legit repos anywhere the user works, reject egregious escapes):
 *   ALLOW a path under any of —
 *     - os.homedir()
 *     - process.cwd()
 *     - os.tmpdir() (scratch space — session dirs/sidecars here are harmless, and
 *       it keeps behaviour consistent across platforms where tmp is NOT under home
 *       e.g. /tmp on Linux vs %USERPROFILE%\AppData\...\Temp on Windows)
 *     - AMICUS_PROJECT_DIR (single path)
 *     - AMICUS_PROJECT_ROOTS (path-list, os.delimiter-separated)
 *     - any extra root the caller passes (e.g. the MCP client's advertised root)
 *   REJECT anything outside all of the above (e.g. C:/Windows, /etc).
 *
 * isPathInside is lexical (path.resolve collapses `..`). isAllowedProjectRoot judges the
 * candidate's PHYSICAL path, reached by the resolver's component walk (utils/fence-resolver.js) from the
 * allowed root that holds it: the first filesystem contact on a candidate is that walk, in which a link is
 * followed only when its target passes the text gate; Node's realpath touches only the ROOTS, which are
 * trusted. A candidate the walk refuses or cannot read is NOT allowed (never decided on its lexical path);
 * one that does not exist yet is judged by the physical path of its deepest existing folder plus its
 * plain-name tail. Never throws.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { canonicalProjectPath } = require('./utils/project-path');
const { isRemoteRootText } = require('./utils/path-fence');
const { pathTextTooLong, limitsFor } = require('./utils/path-length');

/** Absolute, `..`-free form of `p` (lexical; no filesystem access). */
function resolvedPath(p) {
  return canonicalProjectPath(path.resolve(canonicalProjectPath(p)));
}

/** resolvedPath, then the symlink/junction target when the path exists. For the trusted ROOTS only. */
function realPath(p) {
  const r = resolvedPath(p);
  try { return canonicalProjectPath(fs.realpathSync.native(r)); } catch { return r; }
}

/**
 * Whether the volume holding `dir` ignores case. win32: yes. darwin: APFS can be
 * formatted case-sensitive, so probe — the case-swapped path must be the same inode.
 * A `dir` that does not exist keeps darwin's default (fold); nothing beneath it exists.
 * `o.fs`: the filesystem to probe with (null: none, darwin's default); `o.platform`: the platform's rule.
 */
function foldsCase(dir, o = {}) {
  const platform = o.platform || process.platform;
  if (platform === 'win32') { return true; }
  if (platform !== 'darwin') { return false; }
  const fsx = o.fs === undefined ? fs : o.fs;
  if (!fsx || typeof fsx.statSync !== 'function') { return true; } // no probe: darwin's default volume folds case
  const swapped = dir.replace(/[a-z]/gi, (ch) => (ch === ch.toLowerCase() ? ch.toUpperCase() : ch.toLowerCase()));
  let a;
  try { a = fsx.statSync(dir); } catch { return true; }
  if (swapped === dir) { return true; }
  try { const b = fsx.statSync(swapped); return a.ino === b.ino && a.dev === b.dev; } catch { return false; }
}

/**
 * True when `child` is `parent` or lives beneath it. Both are resolved and
 * canonicalized first so `..`, slash/case/trailing-slash differences can't
 * cause false answers.
 * Case-insensitive on win32, and on darwin when the probed volume is (foldsCase); elsewhere a
 * case-variant sibling like /tmp/FOO is a different dir. The volume probed is `parent`'s unless the
 * caller names a TRUSTED one (`o.probe`): a path an agent picked is never stat'ed here.
 * @param {string} child
 * @param {string} parent
 * @param {{probe?: string, fs?: object|null, platform?: string, fold?: boolean}} [o] foldsCase's filesystem and
 *   platform; `fold`: the case rule decided by the caller, with no probe
 * @returns {boolean}
 */
function isPathInside(child, parent, o = {}) {
  if (!child || !parent) { return false; }
  const folds = typeof o.fold === 'boolean' ? o.fold : foldsCase(resolvedPath(o.probe || parent), o);
  const fold = folds ? (s) => s.toLowerCase() : (s) => s;
  const c = fold(resolvedPath(child));
  const p = fold(resolvedPath(parent));
  if (c === p) { return true; }
  // Guard against prefix false-positives: '/foobar' is NOT inside '/foo'.
  const base = p.endsWith('/') ? p : `${p}/`;
  return c.startsWith(base);
}

/**
 * Collect the allowed root directories from env + os + caller extras.
 * @param {string[]} [extraRoots] additional roots (e.g. MCP client root).
 * @returns {string[]} canonical, de-duplicated, non-empty roots.
 */
function allowedRoots(extraRoots = []) {
  const roots = [os.homedir(), process.cwd(), os.tmpdir()];
  if (process.env.AMICUS_PROJECT_DIR) { roots.push(process.env.AMICUS_PROJECT_DIR); }
  if (process.env.AMICUS_PROJECT_ROOTS) {
    for (const r of process.env.AMICUS_PROJECT_ROOTS.split(path.delimiter)) {
      if (r.trim()) { roots.push(r.trim()); }
    }
  }
  for (const r of extraRoots) { if (r) { roots.push(r); } }
  return [...new Set(roots.filter(Boolean).map(canonicalProjectPath))];
}

/**
 * The deepest allowed root that holds `abs` by its text; when none does, by the root's own real path (a
 * root is trusted; its realpath is asked only then, so a listed share is not contacted for a path some
 * root already holds by text; a path no root holds by text makes every root, a listed share included,
 * go through realpath).
 * @param {string} abs
 * @param {string[]} [extraRoots]
 * @param {string[]} [roots] the roots to choose from instead of allowedRoots(extraRoots) (mcp-path-door.js :: mcpReadRoots)
 * @param {object} [deps] tests only: an injected `deps.fs` answers the roots' realpath too
 * @returns {string|null}
 */
function containingRoot(abs, extraRoots = [], roots = null, deps = {}) {
  const deepest = (holds) => (roots || allowedRoots(extraRoots)).map(canonicalProjectPath).filter(holds)
    .reduce((best, root) => (best === null || path.resolve(root).length > path.resolve(best).length ? root : best), null);
  const real = (root) => { try { return canonicalProjectPath(rootRealpath(root, deps)); } catch { return null; } };
  const o = probeOpts(deps);
  return deepest((root) => isPathInside(abs, root, o)) || deepest((root) => { const r = real(root); return r !== null && isPathInside(abs, r, o); });
}

/** isPathInside's case probe for a caller's `deps`: an injected `deps.fs` (tests) is the one probed, never the real fs. */
function probeOpts(deps = {}) {
  return deps.fs ? { fs: deps.fs, platform: deps.platform } : (deps.platform ? { platform: deps.platform } : {});
}

/**
 * A candidate path (an agent's word) resolved PHYSICALLY: the resolver's walk from the allowed root that holds
 * it by text (else from the process cwd, an allowed root, whose local root the text gate then compares with).
 * @param {string} candidate
 * @param {string[]} [extraRoots]
 * @param {object} [deps] tests only (utils/fence-resolver.js :: resolverOptions)
 * @returns {{ok: true, physical: string, exists: boolean} | {ok: false, reason: string, code?: string, at: string}}
 */
function physicalCandidate(candidate, extraRoots = [], deps = {}) {
  const lw = require('./utils/fence-resolver');
  const abs = resolvedPath(candidate);
  return lw.resolvePhysical(containingRoot(abs, extraRoots, null, deps) || process.cwd(), abs, lw.resolverOptions(deps));
}

/** A trusted root's real path: the injected `deps.fs` when a test gives one, else utils/trusted-real.js. Throws as realpath does. */
function rootRealpath(root, deps = {}) {
  return deps.fs ? String(deps.fs.realpathSync(root)) : require('./utils/trusted-real').trustedRealpath(root);
}

/**
 * Does the physical path `p` lie under an allowed root: by a root's text, else (asked only then) its real path?
 * An injected `deps.fs` (tests) answers the roots' realpath too.
 */
function insideAllowedRoot(p, extraRoots = [], deps = {}, onlyRoots = null) {
  const roots = onlyRoots ? onlyRoots.map(canonicalProjectPath) : allowedRoots(extraRoots); // `onlyRoots`: a caller's own root list (mcp-path-door.js)
  const real = (root) => { if (!deps.fs) { return realPath(root); } try { return canonicalProjectPath(rootRealpath(root, deps)); } catch { return resolvedPath(root); } };
  const o = probeOpts(deps);
  return roots.some((root) => isPathInside(p, root, o)) || roots.some((root) => isPathInside(p, real(root), o));
}

/**
 * Decide whether `candidate` is an allowed project root, on its PHYSICAL path (see the module doc).
 * @param {string} candidate the resolved project/cwd path.
 * @param {string[]} [extraRoots] additional allowed roots (e.g. client root).
 * @param {object} [deps] tests only
 * @returns {boolean}
 */
function isAllowedProjectRoot(candidate, extraRoots = [], deps = {}) {
  if (!candidate) { return false; }
  const r = physicalCandidate(candidate, extraRoots, deps);
  return r.ok && insideAllowedRoot(canonicalProjectPath(r.physical), extraRoots, deps); // refused or unreadable: not allowed
}

/** The refusal for an MCP path argument that fails passesPathTextRule. It never repeats the value. */
const REMOTE_PATH_REFUSAL = 'names a network or device path outside the allowed project roots; pass a local path, or add its root to AMICUS_PROJECT_ROOTS.';

/**
 * The text rule for a path an MCP tool call supplies, applied BEFORE any filesystem call on it:
 * resolving a path whose root names another machine makes the OS contact that machine, so a network
 * or device path (or, on darwin, a /net path: path-fence.js :: isRemoteRootText) is accepted only
 * when it lies, by text, under one of allowedRoots(extraRoots). Those roots come from the
 * environment, the user's own home/cwd/tmp and the client, so a project on a share the user listed
 * in AMICUS_PROJECT_ROOTS keeps working. A local path passes untouched (isAllowedProjectRoot still
 * decides it). Never throws; touches no file on any platform: a remote candidate is compared with the
 * roots without a probe: ignoring letter case on Windows (as Windows compares a share), exactly elsewhere.
 * @param {unknown} candidate
 * @param {string[]} [extraRoots]
 * @param {string} [platform]
 * @returns {boolean}
 */
function passesPathTextRule(candidate, extraRoots = [], platform = process.platform) {
  if (typeof candidate !== 'string' || !candidate) { return false; }
  if (pathTextTooLong(candidate, platform)) { return false; } // longer than the platform opens: pathTextError says so
  try {
    if (!isRemoteRootText(candidate, platform)) { return true; }
    return allowedRoots(extraRoots).some((root) => isPathInside(candidate, root, { fold: platform === 'win32' }));
  } catch { return false; }
}

/**
 * The refusal for an MCP path argument that fails passesPathTextRule, naming the argument and never its value:
 * the length sentence for a path longer than the platform opens (utils/path-length.js), else REMOTE_PATH_REFUSAL.
 * Null when it passes. Pure.
 * @param {string} label the argument's name
 * @param {unknown} candidate
 * @param {string[]} [extraRoots]
 * @param {string} [platform]
 * @returns {string|null}
 */
function pathTextError(label, candidate, extraRoots = [], platform = process.platform) {
  if (passesPathTextRule(candidate, extraRoots, platform)) { return null; }
  if (pathTextTooLong(candidate, platform)) {
    const lim = limitsFor(platform);
    return `${label} is longer than any path this system can open (at most ${lim.path} ${lim.unit === 'bytes' ? 'bytes' : 'characters'} in all and ${lim.name} in one name), `
      + 'so amicus does not look it up. Pass a shorter path.';
  }
  return `${label} ${REMOTE_PATH_REFUSAL}`;
}

module.exports = {
  isAllowedProjectRoot, isPathInside, allowedRoots, resolvedPath, passesPathTextRule, containingRoot, physicalCandidate, insideAllowedRoot,
  REMOTE_PATH_REFUSAL, pathTextError,
};
