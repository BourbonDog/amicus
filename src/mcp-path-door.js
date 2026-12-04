/**
 * The door from a path an MCP tool argument names (an agent's word, which hostile repository content can
 * steer) to the filesystem. Its first filesystem contact is the resolver's component walk
 * (utils/fence-resolver.js: read its contract), from the allowed project root that holds the path
 * (project-root-allowlist.js :: allowedRoots; the roots are trusted, so only a root goes through Node's
 * realpath, utils/trusted-real.js). Before that walk the path is judged by its text only
 * (passesPathTextRule), and nothing calls existsSync, statSync or realpath on it.
 * - kind 'file' (a file the MCP server opens for reading): no component below the root may be a link or
 *   junction, the last one included; the file must exist and be a regular file. Operate on `physical`.
 * Refusals name the argument, never its value raw (utils/fence-messages.js :: agentPathSentence).
 */
'use strict';

const path = require('path');
const { passesPathTextRule, allowedRoots, isPathInside, REMOTE_PATH_REFUSAL } = require('./project-root-allowlist');

/** The refusal for a path that no allowed root holds. */
const OUTSIDE_ROOTS = 'is outside the allowed project roots (home, cwd, the client root, or AMICUS_PROJECT_DIR/AMICUS_PROJECT_ROOTS); '
  + 'pass a path inside one, or add its root to AMICUS_PROJECT_ROOTS.';

/**
 * The deepest allowed root that holds `abs`, by its text or by the root's own real path (a root is trusted).
 * @param {string} abs
 * @param {string[]} extraRoots
 * @returns {string|null}
 */
function containingRoot(abs, extraRoots) {
  const { trustedRealpath } = require('./utils/trusted-real');
  let best = null;
  for (const root of allowedRoots(extraRoots)) {
    let holds = isPathInside(abs, root);
    if (!holds) { try { holds = isPathInside(abs, trustedRealpath(root)); } catch { /* a root that does not exist holds nothing */ } }
    if (holds && (best === null || path.resolve(root).length > path.resolve(best).length)) { best = root; }
  }
  return best;
}

/**
 * Judge the path an MCP argument names. Never throws (except on a malformed test injection).
 * @param {unknown} value the argument's value
 * @param {{label: string, base?: string, extraRoots?: string[], kind?: 'file', deps?: object}} opts `label`: the
 *   argument's name; `base`: what a relative value is resolved against (default: the process cwd);
 *   `extraRoots`: allowed roots beyond allowedRoots' own (the resolved project, the client root); `deps`:
 *   tests only (utils/fence-resolver.js :: resolverOptions)
 * @returns {{ok: true, physical: string, exists: boolean, root: string} | {ok: false, message: string}}
 */
function agentPath(value, { label, base, extraRoots = [], kind = 'file', deps = {} }) {
  const { agentPathSentence } = require('./utils/fence-messages');
  if (typeof value !== 'string' || !value) { return { ok: false, message: `${label} must be a path.` }; }
  let abs;
  try { abs = path.resolve(base || process.cwd(), value); } catch { return { ok: false, message: `${label} cannot be read (ENOENT).` }; }
  if (!passesPathTextRule(abs, extraRoots)) { return { ok: false, message: `${label} ${REMOTE_PATH_REFUSAL}` }; }
  const root = containingRoot(abs, extraRoots);
  if (root === null) { return { ok: false, message: `${label} ${OUTSIDE_ROOTS}` }; }
  const lw = require('./utils/fence-resolver');
  const o = lw.resolverOptions(deps);
  const P = o.platform === 'win32' ? path.win32 : path.posix;
  const r = lw.resolvePhysical(root, abs, { ...o, ...(kind === 'file' ? { linkDepth: 0 } : {}) });
  const refused = (x) => {
    const rel = x.at ? P.relative(P.resolve(root), x.at) : '';
    const named = rel && rel !== '..' && !rel.startsWith(`..${P.sep}`) && !P.isAbsolute(rel) ? rel : P.basename(abs);
    return { ok: false, message: x.reason === 'escapes' ? `${label} ${REMOTE_PATH_REFUSAL}` : agentPathSentence(x, label, named) };
  };
  if (!r.ok) { return refused(r); }
  if (kind === 'file') {
    if (!r.exists) { return refused({ reason: 'missing' }); }
    let st;
    try { st = o.io.lstatSync(r.physical); } catch (err) { return refused({ reason: 'unreadable', code: require('./utils/root-gate').errorCode(err) }); }
    if (!st || typeof st.isFile !== 'function' || !st.isFile()) { return refused({ reason: 'not-file' }); }
  }
  return { ok: true, physical: r.physical, exists: r.exists, root };
}

module.exports = { agentPath, containingRoot, OUTSIDE_ROOTS };
