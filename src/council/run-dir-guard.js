/**
 * A council run dir's door for WRITERS (utils/fence-resolver.js: read its contract). Called once by every
 * door that starts writing a run (the CLI `council run`, MCP `amicus_council_run`, MCP `amicus_verdict`
 * with an outDir, and council/run-state.js :: initCouncilRun for any direct caller of council/run.js)
 * BEFORE anything is created or written:
 * 1. The run dir is resolved PHYSICALLY from the trusted project (a link on the way is followed only when
 *    its target passes the text gate). A run dir that does not exist yet is placed below its physically
 *    resolved parent: the caller creates `physical`, never the text it started from.
 * 2. `inside`: the physical run dir must lie inside the project (by its spelling or its real path).
 * 3. When the run dir exists, the directories run writers write files into (the run dir, `_scratch`, and
 *    the two `.claude` / sessions dirs below them) must hold NO link of any kind: amicus never creates one
 *    there, so one found there is refused, naming it, and nothing has been written.
 * A link planted after this check is met by the file writers' own check (utils/run-file-write.js).
 * Leaf over the resolver: ../utils/fence-resolver, ../utils/fence-messages, ./run-text.
 */
'use strict';

const path = require('path');
const { resolvePhysical, linksIn, resolverOptions, insideTrusted } = require('../utils/fence-resolver');
const { refusalSentence, outDirLinkSentence } = require('../utils/fence-messages');
const { runText } = require('./run-text');

/** session-manager.js :: SESSIONS_DIR (not required here: session-manager requires this module). */
const SESSIONS = 'amicus_sessions';
/** The directories below a run dir that run writers write into (session dirs are created fresh in the two sessions dirs). */
const WRITTEN = [[], ['_scratch'], ['.claude'], ['.claude', SESSIONS], ['_scratch', '.claude'], ['_scratch', '.claude', SESSIONS]];

const pathFor = (platform) => (platform === 'win32' ? path.win32 : path.posix);

/** Is `p` at or below `base`? Pure. */
function isUnder(P, base, p) {
  const r = P.relative(base, p);
  return r === '' || (r !== '..' && !r.startsWith(`..${P.sep}`) && !P.isAbsolute(r));
}

/**
 * The `inside` requirement: does the PHYSICAL path `physical` (one the resolver returned) lie inside the
 * trusted `project`, by the project's own spelling or its real path? The one test for the run dir (here) and
 * for amicus's sessions folder (session-manager.js :: resolveSessionsPath). Never throws.
 * @param {string} project
 * @param {string} physical
 * @param {object} o resolverOptions
 * @returns {boolean}
 */
function insideProject(project, physical, o) {
  return insideTrusted(o, project, physical); // the resolver's own `inside` test: one mechanism
}

/**
 * The first link (or unlistable directory) in a directory a run writer writes into, below the PHYSICAL
 * run dir `run`, as {reason, code?, named} with `named` relative to the run dir; null when there is none.
 * @param {string} run
 * @param {object} o resolverOptions
 * @returns {{reason: 'link'|'unreadable', code?: string, named: string}|null}
 */
function linkBelowRun(run, o) {
  const P = pathFor(o.platform);
  for (const parts of WRITTEN) {
    const l = linksIn(P.join(run, ...parts), o);
    if (!l.ok) { return { reason: 'unreadable', code: l.code, named: parts.length ? P.join(...parts) : '.' }; }
    if (l.links.length) { return { reason: 'link', named: P.join(...parts, l.links[0]) }; }
  }
  return null;
}

/** The sentence for linkBelowRun's answer: a link leads with a dedicated out-dir (it may be the user's own, unrelated link). */
function belowText(bad, flag) {
  if (bad.reason === 'link') { return outDirLinkSentence(bad.named, flag.replace(/^an? /, '')); }
  return refusalSentence({ reason: bad.reason, code: bad.code, component: path.basename(bad.named) }, bad.named, 'run');
}

/**
 * May a council run write into `runDir`? Never throws (except on a malformed test injection).
 * @param {string} project the trusted project
 * @param {string} runDir the run dir as the caller spelled it (absolute, or relative to `project`)
 * @param {{inside?: boolean, flag?: string, deps?: object}} [opts] `inside`: the physical run dir must lie
 *   inside the project; `flag`: how the refusal names the option ('an --out-dir', 'an outDir');
 *   `deps`: tests only ({fs, platform, memo}, see utils/fence-resolver.js :: resolverOptions)
 * @returns {{ok: true, physical: string, exists: boolean} | {ok: false, message: string}}
 */
function guardRunDir(project, runDir, opts = {}) {
  const o = resolverOptions(opts.deps || {});
  const P = pathFor(o.platform);
  const flag = opts.flag || 'an --out-dir';
  const r = resolvePhysical(project, String(runDir), { ...o, ...(opts.inside ? { inside: true } : {}) }); // a link out is refused before it is stepped through
  // A link met on the way (the resolver's `viaLink`) is named; otherwise the run dir's own path lies outside.
  const outside = (viaLink) => ({ ok: false, message: `The run directory ${runText(String(runDir))} `
    + (viaLink ? 'leads, through a link, to a folder outside the project' : 'does not lie inside the project')
    + ` (${runText(String(project))}); ${flag.replace(/^an? /, '')} must resolve to a path inside the project directory.` });
  if (!r.ok) {
    if (r.reason === 'outside') { return outside(r.viaLink === true); }
    if (r.reason === 'escapes') {
      return { ok: false, message: `The run directory ${runText(String(runDir))} is, or is reached through a link to, a network or `
        + `device location, which amicus does not write to. Choose ${flag} on a local disk.` };
    }
    const rel = P.relative(P.resolve(project), r.at);
    const named = rel && isUnder(P, P.resolve(project), r.at) ? rel : r.at;
    return { ok: false, message: refusalSentence({ ...r, component: P.basename(r.at), platform: o.platform }, named, 'run') };
  }
  if (opts.inside && !insideProject(project, r.physical, o)) { return outside(); }
  if (r.exists) {
    const bad = linkBelowRun(r.physical, o);
    if (bad) { return { ok: false, message: belowText(bad, flag) }; }
  }
  return { ok: true, physical: r.physical, exists: r.exists };
}

/**
 * guardRunDir, throwing its refusal. For council/run-state.js :: initCouncilRun.
 * @param {string} project
 * @param {string} runDir
 * @returns {string} the physical run dir
 */
function assertRunDirGuarded(project, runDir) {
  const g = guardRunDir(project, runDir);
  if (!g.ok) { throw new Error(g.message); }
  return g.physical;
}

/**
 * Throws, naming the entry, when a directory a run writer writes into below the run dir `run` (a path the
 * guard returned) holds a link. For session-manager.js :: assertRunDirWritable (a stage root's launch).
 * @param {string} run
 * @param {string} [flag]
 */
function assertNoLinkBelowRun(run, flag = 'an --out-dir') {
  const o = resolverOptions();
  const bad = linkBelowRun(pathFor(o.platform).resolve(run), o);
  if (bad) { throw new Error(belowText(bad, flag)); }
}

module.exports = { guardRunDir, assertRunDirGuarded, assertNoLinkBelowRun, insideProject, WRITTEN };
