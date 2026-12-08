/**
 * The door from a path an MCP tool argument names (an agent's word, which hostile repository content can
 * steer) to the filesystem. Its first filesystem contact is the resolver's component walk
 * (utils/fence-resolver.js: read its contract), from the allowed project root that holds the path
 * (project-root-allowlist.js :: containingRoot; the roots are trusted, so only a root goes through Node's
 * realpath, utils/trusted-real.js). Before that walk the path is judged by its text only
 * (passesPathTextRule), and nothing calls existsSync, statSync or realpath on it.
 * - kind 'file' (a file the MCP server opens for reading): it must lie inside one of mcpReadRoots (the ONE
 *   root policy for these reads); no component below that root may be a link or junction, the last one
 *   included; the file must exist and be a regular file.
 * - kind 'dir' (a project): a link on the way is followed when its target passes the text gate, and the
 *   PHYSICAL path reached must lie under an allowed root; one that does not exist is refused (`missing`).
 * Operate on `physical`. Refusals name the argument, never its value raw (utils/fence-messages.js ::
 * agentPathSentence).
 */
'use strict';

const os = require('os');
const path = require('path');
const allow = require('./project-root-allowlist');

/** The refusal for a path that no allowed root holds. */
const OUTSIDE_ROOTS = 'is outside the allowed project roots (home, cwd, the client root, or AMICUS_PROJECT_DIR/AMICUS_PROJECT_ROOTS); '
  + 'pass a path inside one, or add its root to AMICUS_PROJECT_ROOTS.';
/** The refusal for a path the walk refused because it is, or a link on it leads to, a network or device location. */
const NETWORK_LINK = 'is, or goes through a link to, a network or device location outside the allowed project roots; '
  + 'pass a local path, or add its root to AMICUS_PROJECT_ROOTS.';

/** The refusal for a file read over MCP that lies in none of mcpReadRoots. */
const OUTSIDE_READ_ROOTS = 'is not inside a folder amicus reads over MCP: it must be in a folder the MCP client opened, a folder listed in '
  + "AMICUS_PROJECT_ROOTS, or the temp folder (the call's project counts when it lies in one of those, in AMICUS_PROJECT_DIR, or in "
  + 'the folder the server was started in). Move it there, or add its folder to AMICUS_PROJECT_ROOTS.';

/** The refusal for an MCP `project` under none of mcpProjectRoots. */
const OUTSIDE_PROJECT_ROOTS = 'is not inside a folder amicus accepts as a project over MCP: it must be in a folder the MCP client opened, '
  + 'the folder the server was started in, a folder listed in AMICUS_PROJECT_ROOTS (or AMICUS_PROJECT_DIR), or the temp folder. '
  + 'Add its folder to AMICUS_PROJECT_ROOTS to use it.';

/**
 * THE project policy over MCP: an agent-supplied `project` is accepted only at or below a root the client
 * declared, AMICUS_PROJECT_DIR, the folder the server was started in (even when that is the home folder or
 * holds it), an AMICUS_PROJECT_ROOTS entry, or the temp folder. The home folder as such and the server's
 * call-time cwd are not in it, and no source that is a filesystem root counts (mcp-root-sources.js; nor for
 * mcpReadRoots). The read doors keep mcpReadRoots; the command line keeps
 * project-root-allowlist.js :: allowedRoots.
 * @param {{clientRoots?: string[]}} call
 * @returns {string[]}
 */
function mcpProjectRoots({ clientRoots = [] } = {}) {
  return [...new Set([...rootSources(clientRoots), os.tmpdir()].filter(Boolean))];
}

/**
 * The sources of both rules, each one that is a filesystem root left out (and said once: mcp-root-sources.js).
 * @param {string[]} clientRoots
 * @param {{start?: boolean}} [o] `start: false` leaves out AMICUS_PROJECT_DIR and the start folder (the read rule's roots)
 * @returns {string[]}
 */
function rootSources(clientRoots, { start = true } = {}) {
  const listed = String(process.env.AMICUS_PROJECT_ROOTS || '').split(path.delimiter).map((r) => r.trim()).filter(Boolean);
  return require('./mcp-root-sources').usableSources([
    ...clientRoots.map((r) => ['the root the MCP client declared', r]),
    ...(start ? [['AMICUS_PROJECT_DIR', process.env.AMICUS_PROJECT_DIR], ['the folder the MCP server was started in', serverStartDir]] : []),
    ...listed.map((r) => ['an AMICUS_PROJECT_ROOTS entry', r]),
  ]);
}

/** The folder the MCP server process was started in (physical), captured once at start (mcp-server.js :: startMcpServer). */
let serverStartDir = null;
/** Capture (or, in tests, set or clear) the server's start folder. */
function setServerStartDir(dir) { serverStartDir = dir ? String(dir) : null; }

/**
 * THE root policy for files the MCP server reads on an agent's word (briefingFile, claudeReviewFile, a pack
 * given as a path, a template path named inside a pack): the call's project folder, unless it is or holds the
 * home folder (then "inside the project" would be all of home, so it does not count); a root the MCP client
 * declared and a folder listed in AMICUS_PROJECT_ROOTS, by the same rule (one that is or holds the home folder
 * does not count; such roots are listed on the result's non-enumerable `dropped`, and the refusal says so);
 * the operating system's temp folder (os.tmpdir(), a
 * trusted root: containingRoot also matches its real path). The home folder as such is not one; nor are the
 * server's cwd and AMICUS_PROJECT_DIR (unless one of them is the project). The project/cwd argument and outDir
 * keep their own policy (project-root-allowlist.js :: allowedRoots).
 * @param {{project?: string, clientRoots?: string[]}} call `project`: the call's PHYSICAL project folder
 * @returns {string[]}
 */
function mcpReadRoots({ project, clientRoots = [] } = {}) {
  const roots = []; const dropped = [];
  // A filesystem root is no source at all (mcp-root-sources.js); one that is or holds home is dropped and said in the refusal.
  for (const r of rootSources(clientRoots.filter(Boolean), { start: false })) { (holdsHome(r) ? dropped : roots).push(r); }
  // The agent picks `project`: it counts only at or below a source the agent cannot pick (none of them home).
  const starts = require('./mcp-root-sources').usableSources([['AMICUS_PROJECT_DIR', process.env.AMICUS_PROJECT_DIR],
    ['the folder the MCP server was started in', serverStartDir]]);
  const sources = [...roots, ...starts].filter((x) => x && !holdsHome(x));
  if (project && !holdsHome(project) && sources.some((src) => below(project, src))) { roots.push(project); }
  roots.push(os.tmpdir());
  const out = [...new Set(roots)];
  Object.defineProperty(out, 'dropped', { value: dropped, enumerable: false });
  return out;
}

/** Appended to an outside-roots refusal when a declared or listed root was dropped for holding home. */
const DROPPED_SENTENCE = ' A client root or AMICUS_PROJECT_ROOTS entry that is, or holds, the home folder does not count.';

/** Is the physical `p` at or below `src` (by its spelling, or by `src`'s trusted real path)? */
function below(p, src) {
  if (allow.isPathInside(p, src)) { return true; }
  try { return allow.isPathInside(p, require('./utils/trusted-real').trustedRealpath(src)); } catch { return false; }
}

/**
 * Is `dir` the home folder, or a folder that holds it (by spelling, or by the home folder's real path)?
 * Fails closed: when the home folder's real path cannot be read, every `dir` counts as holding it.
 * The darwin case probe stats the folder of HOME's own path at `dir`'s depth (homeProbe): the very folder `dir`
 * names when `dir` holds home, spelled from home's text, never from `dir`'s.
 */
function holdsHome(dir) {
  const home = os.homedir();
  if (allow.isPathInside(home, dir, { probe: homeProbe(home, dir) })) { return true; }
  try {
    const realHome = require('./utils/trusted-real').trustedRealpath(home);
    return allow.isPathInside(realHome, dir, { probe: homeProbe(realHome, dir) });
  } catch { return true; }
}

/** `h` cut to as many components as `dir` has (`h` itself when it has no more). Pure. */
function homeProbe(h, dir) {
  const H = path.resolve(h); const D = path.resolve(dir);
  const parts = (p) => p.slice(path.parse(p).root.length).split(path.sep).filter(Boolean);
  const n = parts(D).length; const hp = parts(H);
  return hp.length <= n ? H : path.join(path.parse(H).root, ...hp.slice(0, n));
}

/**
 * Judge the path an MCP argument names. Never throws (except on a malformed test injection).
 * @param {unknown} value the argument's value
 * @param {{label: string, base?: string, extraRoots?: string[], kind?: 'file'|'dir', deps?: object}} opts `label`: the
 *   argument's name; `base`: what a relative value is resolved against (default: the process cwd);
 *   `extraRoots`: allowed roots beyond allowedRoots' own (the resolved project, the client root); `deps`:
 *   tests only (utils/fence-resolver.js :: resolverOptions)
 * @returns {{ok: true, physical: string, exists: boolean} | {ok: false, message: string, missing?: true, outside?: true}}
 */
function agentPath(value, { label, base, extraRoots = [], kind = 'file', roots = null, named: nameIt = true, deps = {} }) {
  const { agentPathSentence } = require('./utils/fence-messages');
  if (typeof value !== 'string' || !value) { return { ok: false, message: `${label} must be a path.` }; }
  let abs;
  try { abs = path.resolve(base || process.cwd(), value); } catch { return { ok: false, message: `${label} cannot be read (ENOENT).` }; }
  // The value as the agent wrote it, and as resolved: on POSIX `\\host\share` resolves to a local name below the base,
  // so the text rule judges the written value too, as on Windows. A path too long to open is refused here too.
  const textError = allow.pathTextError(label, value, extraRoots) || allow.pathTextError(label, abs, extraRoots);
  if (textError) { return { ok: false, message: textError }; }
  const projectRoots = kind === 'dir' ? mcpProjectRoots({ clientRoots: extraRoots }) : null;
  // `deps` (tests only) reaches the root choice too: an injected filesystem answers the roots' realpath and the darwin
  // case probe, so a test that injects one sees no real call. Production injects nothing: the probe stats a trusted root.
  const root = allow.containingRoot(abs, [], kind === 'file' ? roots || mcpReadRoots({}) : projectRoots, deps);
  if (root === null && kind === 'file') {
    const dropped = roots && roots.dropped && roots.dropped.length ? DROPPED_SENTENCE : '';
    return { ok: false, outside: true, message: `${label} ${OUTSIDE_READ_ROOTS}${dropped}` };
  }
  const lw = require('./utils/fence-resolver');
  const o = lw.resolverOptions(deps);
  const P = o.platform === 'win32' ? path.win32 : path.posix;
  const r = lw.resolvePhysical(root === null ? process.cwd() : root, abs, { ...o, ...(kind === 'file' ? { linkDepth: 0 } : {}) });
  const refused = (x, extra = {}) => {
    const rel = x.at && root !== null ? P.relative(P.resolve(root), x.at) : '';
    const named = rel && rel !== '..' && !rel.startsWith(`..${P.sep}`) && !P.isAbsolute(rel) ? rel : P.basename(abs);
    return { ok: false, ...extra, message: x.reason === 'escapes' ? `${label} ${NETWORK_LINK}` : agentPathSentence(x, label, nameIt ? named : null) };
  };
  if (!r.ok) { return refused(r); }
  if (!r.exists) { return refused({ reason: 'missing' }, { missing: true }); }
  if (kind === 'dir') {
    const { canonicalProjectPath } = require('./utils/project-path');
    if (!allow.insideAllowedRoot(canonicalProjectPath(r.physical), [], deps, projectRoots)) { return { ok: false, outside: true, message: `${label} ${OUTSIDE_PROJECT_ROOTS}` }; }
    return { ok: true, physical: r.physical, exists: true };
  }
  let st;
  try { st = o.io.lstatSync(r.physical); } catch (err) { return refused({ reason: 'unreadable', code: require('./utils/root-gate').errorCode(err) }); }
  if (!st || typeof st.isFile !== 'function' || !st.isFile()) { return refused({ reason: 'not-file' }); }
  if (typeof st.nlink === 'number' && st.nlink > 1) { return refused({ reason: 'hard-link' }); } // a second name on disk
  return { ok: true, physical: r.physical, exists: true };
}

/**
 * THE project door over MCP, one function for an agent-supplied `project` (mcp-server.js :: resolveProjectDir)
 * and for a project the user-level session index names for an id (mcp-index-door.js): the text rule first
 * (passesPathTextRule), then agentPath (kind 'dir', mcpProjectRoots). The client's declared root is asked
 * for only when the path needs it (it fails the text rule, or lies outside the other sources), through
 * `clientRoot()`, which returns it or null.
 * @param {unknown} value
 * @param {() => (string|null)} [clientRoot]
 * @returns {{ok: true, physical: string, exists: boolean} | {ok: false, message: string, missing?: true, outside?: true}}
 */
function judgeMcpProject(value, clientRoot = () => null) {
  const root = () => { try { return clientRoot() || null; } catch { return null; } };
  let extra = [];
  if (!allow.passesPathTextRule(value)) {
    const tooLong = require('./utils/path-length').pathTextTooLong(value); // no root makes it openable: refused at once
    const r = tooLong ? null : root();
    if (!r || !allow.passesPathTextRule(value, [r])) { return { ok: false, message: allow.pathTextError('project', value, r ? [r] : []) }; }
    extra = [r];
  }
  let d = agentPath(value, { label: 'project', kind: 'dir', extraRoots: extra });
  if (d.outside && !extra.length) {
    const r = root();
    if (r) { d = agentPath(value, { label: 'project', kind: 'dir', extraRoots: [r] }); }
  }
  return d;
}

module.exports = { agentPath, judgeMcpProject, mcpReadRoots, mcpProjectRoots, holdsHome, OUTSIDE_PROJECT_ROOTS, setServerStartDir, OUTSIDE_ROOTS, OUTSIDE_READ_ROOTS, NETWORK_LINK };
