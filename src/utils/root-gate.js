/**
 * The pointer fence's TEXT rules: pure string work, no filesystem call and no network call.
 *
 * Extracted from utils/path-fence.js (fix round 2) so the fence (path-fence.js) and the link walk
 * (fence-resolver.js) can both use them without a require cycle. path-fence.js re-exports every name, so
 * callers keep requiring it. Leaf module: `path` and ./path-length (itself a leaf) only.
 */
'use strict';

const path = require('path');
const { pathTextTooLong } = require('./path-length');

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
 * for a target longer than the platform can open (utils/path-length.js); and, on darwin only, for a target under `/net` when `dirPath` is not. Linux gets the Windows-root
 * rule and nothing else. Everything that passes still goes through the realpath containment check.
 * @param {string} dirPath
 * @param {unknown} targetPath
 * @param {string} [platform] process.platform unless a test injects one
 * @returns {boolean}
 */
function passesRootGate(dirPath, targetPath, platform = process.platform) {
  if (typeof targetPath !== 'string' || !targetPath) { return false; }
  if (pathTextTooLong(targetPath, platform)) { return false; } // longer than the platform opens (utils/path-length.js)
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
 * device or /net path, and not climbing out with `..` in either sense (a `..\` climb is refused on POSIX
 * too, where it would only name a local file). Pure string work, judged before any fs call.
 * @param {string} dir
 * @param {unknown} rel
 * @returns {boolean}
 */
function isInsideByText(dir, rel) {
  if (typeof rel !== 'string' || !rel || path.posix.isAbsolute(rel) || path.win32.isAbsolute(rel) || /^[A-Za-z]:/.test(rel)) { return false; }
  try {
    const base = path.resolve(dir);
    const r = path.relative(base, path.resolve(base, rel));
    const climbs = [path.posix, path.win32].some((P) => { const n = P.normalize(rel); return n === '..' || n.startsWith(`..${P.sep}`); });
    return !isRemoteRootText(rel) && !climbs && (r === '' || (r !== '..' && !r.startsWith(`..${path.sep}`) && !path.isAbsolute(r)));
  } catch { return false; }
}

/** An fs error's code when it is a bare symbolic errno (no path can ride in it), else 'UNKNOWN'. */
function errorCode(err) {
  const code = err && err.code;
  return typeof code === 'string' && /^[A-Z][A-Z0-9_]{1,15}$/.test(code) ? code : 'UNKNOWN';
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
  NETWORK_OR_DEVICE_ROOT, windowsRootKey, isUnderNet, netHostKey, passesRootGate, isRemoteRootText,
  isInsideByText, isRunOwnRoot, errorCode,
};
