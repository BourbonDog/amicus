/**
 * The door from a path an MCP tool argument names (an agent's word, which hostile repository content can
 * steer) to the filesystem. Its first filesystem contact is the resolver's component walk
 * (utils/fence-resolver.js: read its contract), from the allowed project root that holds the path
 * (project-root-allowlist.js :: containingRoot; the roots are trusted, so only a root goes through Node's
 * realpath, utils/trusted-real.js). Before that walk the path is judged by its text only
 * (passesPathTextRule), and nothing calls existsSync, statSync or realpath on it.
 * - kind 'file' (a file the MCP server opens for reading): no component below the root may be a link or
 *   junction, the last one included; the file must exist and be a regular file.
 * - kind 'dir' (a project): a link on the way is followed when its target passes the text gate, and the
 *   PHYSICAL path reached must lie under an allowed root; one that does not exist is refused (`missing`).
 * Operate on `physical`. Refusals name the argument, never its value raw (utils/fence-messages.js ::
 * agentPathSentence).
 */
'use strict';

const path = require('path');
const allow = require('./project-root-allowlist');

/** The refusal for a path that no allowed root holds. */
const OUTSIDE_ROOTS = 'is outside the allowed project roots (home, cwd, the client root, or AMICUS_PROJECT_DIR/AMICUS_PROJECT_ROOTS); '
  + 'pass a path inside one, or add its root to AMICUS_PROJECT_ROOTS.';
/** The refusal for a path the walk refused because it is, or a link on it leads to, a network or device location. */
const NETWORK_LINK = 'is, or goes through a link to, a network or device location outside the allowed project roots; '
  + 'pass a local path, or add its root to AMICUS_PROJECT_ROOTS.';

/**
 * Judge the path an MCP argument names. Never throws (except on a malformed test injection).
 * @param {unknown} value the argument's value
 * @param {{label: string, base?: string, extraRoots?: string[], kind?: 'file'|'dir', deps?: object}} opts `label`: the
 *   argument's name; `base`: what a relative value is resolved against (default: the process cwd);
 *   `extraRoots`: allowed roots beyond allowedRoots' own (the resolved project, the client root); `deps`:
 *   tests only (utils/fence-resolver.js :: resolverOptions)
 * @returns {{ok: true, physical: string, exists: boolean} | {ok: false, message: string, missing?: true, outside?: true}}
 */
function agentPath(value, { label, base, extraRoots = [], kind = 'file', deps = {} }) {
  const { agentPathSentence } = require('./utils/fence-messages');
  if (typeof value !== 'string' || !value) { return { ok: false, message: `${label} must be a path.` }; }
  let abs;
  try { abs = path.resolve(base || process.cwd(), value); } catch { return { ok: false, message: `${label} cannot be read (ENOENT).` }; }
  if (!allow.passesPathTextRule(abs, extraRoots)) { return { ok: false, message: `${label} ${allow.REMOTE_PATH_REFUSAL}` }; }
  const root = allow.containingRoot(abs, extraRoots);
  if (root === null && kind === 'file') { return { ok: false, outside: true, message: `${label} ${OUTSIDE_ROOTS}` }; }
  const lw = require('./utils/fence-resolver');
  const o = lw.resolverOptions(deps);
  const P = o.platform === 'win32' ? path.win32 : path.posix;
  const r = lw.resolvePhysical(root === null ? process.cwd() : root, abs, { ...o, ...(kind === 'file' ? { linkDepth: 0 } : {}) });
  const refused = (x, extra = {}) => {
    const rel = x.at && root !== null ? P.relative(P.resolve(root), x.at) : '';
    const named = rel && rel !== '..' && !rel.startsWith(`..${P.sep}`) && !P.isAbsolute(rel) ? rel : P.basename(abs);
    return { ok: false, ...extra, message: x.reason === 'escapes' ? `${label} ${NETWORK_LINK}` : agentPathSentence(x, label, named) };
  };
  if (!r.ok) { return refused(r); }
  if (!r.exists) { return refused({ reason: 'missing' }, { missing: true }); }
  if (kind === 'dir') {
    const { canonicalProjectPath } = require('./utils/project-path');
    if (!allow.insideAllowedRoot(canonicalProjectPath(r.physical), extraRoots)) { return { ok: false, outside: true, message: `${label} ${OUTSIDE_ROOTS}` }; }
    return { ok: true, physical: r.physical, exists: true };
  }
  let st;
  try { st = o.io.lstatSync(r.physical); } catch (err) { return refused({ reason: 'unreadable', code: require('./utils/root-gate').errorCode(err) }); }
  if (!st || typeof st.isFile !== 'function' || !st.isFile()) { return refused({ reason: 'not-file' }); }
  return { ok: true, physical: r.physical, exists: true };
}

module.exports = { agentPath, OUTSIDE_ROOTS, NETWORK_LINK };
