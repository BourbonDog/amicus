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
 * isPathInside is lexical (path.resolve collapses `..`); isAllowedProjectRoot
 * also realpaths existing paths so a link under home is judged by its target.
 * Never throws.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { canonicalProjectPath } = require('./utils/project-path');
const { isRemoteRootText } = require('./utils/path-fence');

/** Absolute, `..`-free form of `p` (lexical; no filesystem access). */
function resolvedPath(p) {
  return canonicalProjectPath(path.resolve(canonicalProjectPath(p)));
}

/** resolvedPath, then the symlink/junction target when the path exists. */
function realPath(p) {
  const r = resolvedPath(p);
  try { return canonicalProjectPath(fs.realpathSync.native(r)); } catch { return r; }
}

/**
 * Whether the volume holding `dir` ignores case. win32: yes. darwin: APFS can be
 * formatted case-sensitive, so probe — the case-swapped path must be the same inode.
 * A `dir` that does not exist keeps darwin's default (fold); nothing beneath it exists.
 */
function foldsCase(dir) {
  if (process.platform === 'win32') { return true; }
  if (process.platform !== 'darwin') { return false; }
  const swapped = dir.replace(/[a-z]/gi, (ch) => (ch === ch.toLowerCase() ? ch.toUpperCase() : ch.toLowerCase()));
  let a;
  try { a = fs.statSync(dir); } catch { return true; }
  if (swapped === dir) { return true; }
  try { const b = fs.statSync(swapped); return a.ino === b.ino && a.dev === b.dev; } catch { return false; }
}

/**
 * True when `child` is `parent` or lives beneath it. Both are resolved and
 * canonicalized first so `..`, slash/case/trailing-slash differences can't
 * cause false answers.
 * Case-insensitive on win32, and on darwin when the parent's volume is
 * (foldsCase); elsewhere a case-variant sibling like /tmp/FOO is a different dir.
 * @param {string} child
 * @param {string} parent
 * @returns {boolean}
 */
function isPathInside(child, parent) {
  if (!child || !parent) { return false; }
  const fold = foldsCase(resolvedPath(parent)) ? (s) => s.toLowerCase() : (s) => s;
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
 * Decide whether `candidate` is an allowed project root.
 * @param {string} candidate the resolved project/cwd path.
 * @param {string[]} [extraRoots] additional allowed roots (e.g. client root).
 * @returns {boolean}
 */
function isAllowedProjectRoot(candidate, extraRoots = []) {
  if (!candidate) { return false; }
  const real = realPath(candidate);
  return allowedRoots(extraRoots).some((root) => isPathInside(real, realPath(root)));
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
 * decides it). Never throws; touches no file on win32 or linux (on darwin, isPathInside's case probe
 * stats the ROOT only).
 * @param {unknown} candidate
 * @param {string[]} [extraRoots]
 * @param {string} [platform]
 * @returns {boolean}
 */
function passesPathTextRule(candidate, extraRoots = [], platform = process.platform) {
  if (typeof candidate !== 'string' || !candidate) { return false; }
  try {
    if (!isRemoteRootText(candidate, platform)) { return true; }
    return allowedRoots(extraRoots).some((root) => isPathInside(candidate, root));
  } catch { return false; }
}

module.exports = { isAllowedProjectRoot, isPathInside, allowedRoots, resolvedPath, passesPathTextRule, REMOTE_PATH_REFUSAL };
