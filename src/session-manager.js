/**
 * Session Manager Module
 *
 * Spec Reference: Section 8.1 What Gets Persisted, Section 7.4 Metadata Tracking
 * Session directory paths for sidecar sessions.
 */

const path = require('path');

/** Canonical session dir name — new sessions are written here. */
const SESSIONS_DIR = 'amicus_sessions';

/** Subagent sessions nest one level under their parent taskId dir. */
const SUBAGENTS_DIR = 'subagents';

/**
 * Get the canonical session directory path for a task (used for WRITES).
 * Spec Reference: §8.1 Session directory structure
 *
 * @param {string} projectDir - Project directory path
 * @param {string} taskId - Sidecar task ID
 * @returns {string} Path to the session directory
 *
 * @example
 * getSessionDir('/path/to/project', 'abc123')
 * // Returns: '/path/to/project/.claude/amicus_sessions/abc123'
 */
function getSessionDir(projectDir, taskId) {
  // Ids reach this door from files too (a wave's `legs`): the id must be a task id (utils/validators.js ::
  // TASK_ID_PATTERN), and the resolver (utils/fence-resolver.js) judges every component again.
  assertTaskId(taskId);
  const r = resolveSessionsPath(projectDir, taskId);
  if (!r.ok) { throw new Error(r.message); }
  return r.physical;
}

/**
 * Resolve an EXISTING session dir for reads. Currently identical to
 * getSessionDir (kept as a distinct name for call-site clarity/history —
 * pre-#19 it also probed a legacy session-dir root).
 *
 * @param {string} projectDir - Project directory path
 * @param {string} taskId - Sidecar task ID
 * @returns {string} Path to the resolved session directory
 */
function resolveExistingSessionDir(projectDir, taskId) {
  return getSessionDir(projectDir, taskId);
}

/** Throws unless `taskId` is a task id (utils/validators.js :: TASK_ID_PATTERN): never `''`, `.` or a path. */
function assertTaskId(taskId) {
  const { validateTaskId } = require('./utils/validators');
  if (typeof taskId === 'string' && /[\\/]|\.\./.test(taskId)) { throw new Error('Invalid task ID: path traversal detected'); }
  const v = typeof taskId === 'string' ? validateTaskId(taskId) : { valid: false };
  if (!v.valid) { throw new Error(v.error || 'Invalid task ID format. Must be 1-64 alphanumeric, hyphen, or underscore characters.'); }
}

/**
 * Resolve `<projectDir>/.claude/amicus_sessions[/rel]` through the resolver (utils/fence-resolver.js: read
 * its contract). `.claude` and the sessions dir may be links (one `.claude` shared across worktrees, a
 * dotfiles-managed one): each is followed when its target passes the text gate. Below the sessions dir
 * amicus owns every entry and never creates a link, so a link at any component of `rel`, or directly
 * inside the entry `rel` names, is refused; `rel` must be one plain relative path, resolved strictly
 * below the sessions dir (utils/fence-resolver.js :: resolveBelow). The project directory itself is
 * trusted. Never throws (except on a malformed test injection).
 * @param {string} projectDir
 * @param {string} [rel] a path below the sessions dir (an entry, or a file in one), or '' for the dir itself
 * @param {object} [opts] tests only: {fs, platform, memo} (see utils/fence-resolver.js :: resolveFenceFs)
 * @returns {{ok: true, physical: string, exists: boolean} | {ok: false, message: string}}
 *   `physical`: the path to operate on; spelled as `path.join(projectDir, '.claude', …)` when no link
 *   was followed on the way, else the link target's physical path.
 */
function resolveSessionsPath(projectDir, rel = '', opts = {}) {
  const lw = require('./utils/fence-resolver');
  const o = lw.resolverOptions(opts);
  const P = o.platform === 'win32' ? path.win32 : path.posix;
  const project = P.resolve(projectDir);
  const dir = P.resolve(P.join(projectDir, '.claude', SESSIONS_DIR));
  if (rel !== '' && require('./utils/fence-names').refusedRel(rel, o.platform)) {
    return { ok: false, message: sessionsRefusalText(P, project, { reason: 'name', at: dir }) };
  }
  const asGiven = P.join(projectDir, '.claude', SESSIONS_DIR, ...(rel ? [rel] : []));
  const target = P.resolve(asGiven);
  let r = lw.resolvePhysical(project, dir, { ...o, linkDepth: 2 }); // `.claude` and amicus_sessions only
  if (r.ok && rel && r.exists) { // below the physical sessions dir: no link at any depth, nothing outside it
    const b = lw.resolveBelow(r.physical, rel, { fs: o.io, platform: o.platform, memo: o.memo }, project);
    r = b.ok || r.physical === dir ? b : { ...b, at: P.join(dir, rel) }; // a refusal names the entry under the project
  } else if (r.ok && rel) { // the sessions dir does not exist yet: `rel` is created below it, so plain names only
    const fresh = rel.split(o.platform === 'win32' ? /[\\/]/ : '/');
    r = fresh.some((c) => require('./utils/fence-names').refusedName(c, o.platform, true)) ? { ok: false, reason: 'name', at: target }
      : { ok: true, physical: P.join(r.physical, ...fresh), exists: false };
  }
  if (r.ok && rel && r.exists) {
    const l = lw.linksIn(r.physical, o);
    if (!l.ok) { r = { ok: false, reason: 'unreadable', code: l.code, at: target }; }
    else if (l.links.length) { r = { ok: false, reason: 'link', at: P.join(target, l.links[0]) }; }
  }
  if (!r.ok) { return { ok: false, message: sessionsRefusalText(P, project, r) }; }
  return { ok: true, physical: r.physical === target ? asGiven : r.physical, exists: r.exists };
}

/** The refusal, naming the entry inside the user's own project and saying what to do. */
function sessionsRefusalText(P, project, r) {
  const { runText } = require('./council/run-text');
  const rel = P.relative(project, r.at);
  const named = rel && rel !== '..' && !rel.startsWith(`..${P.sep}`) && !P.isAbsolute(rel) ? rel : P.join('.claude', SESSIONS_DIR);
  if (r.reason === 'link') {
    return `The project's ${runText(named)} is a link inside amicus's sessions directory, where amicus creates `
      + 'no links and follows none. Replace it with the real file or directory.';
  }
  if (r.reason === 'name') {
    return `The project's ${runText(named)} is not a plain entry of amicus's sessions directory (a path, `
      + 'another spelling or a reserved name), so amicus does not use it. Use the session id exactly as `amicus list` shows it.';
  }
  return `The project's ${runText(named)} is a link to a network, device or unreadable location, which amicus `
    + 'does not follow. Replace it with a real directory, or with a link to a local one.';
}

/**
 * Why `<projectDir>/.claude/amicus_sessions[/rel]` may not be used, or null when it may
 * (resolveSessionsPath's refusal text). Never throws.
 * @param {string} projectDir
 * @param {string} [rel]
 * @param {object} [opts] tests only
 * @returns {string|null}
 */
function sessionsPathRefusal(projectDir, rel = '', opts = {}) {
  const r = resolveSessionsPath(projectDir, rel, opts);
  return r.ok ? null : r.message;
}

/**
 * The project's sessions dir for READERS, as the resolver returned it (operate on this path), or null
 * when resolveSessionsPath refuses it (the pointer readers, `amicus list` and `amicus_list` then see
 * no sessions).
 * @param {string} projectDir
 * @returns {string|null}
 */
function sessionsRootIfSafe(projectDir) {
  const r = resolveSessionsPath(projectDir);
  return r.ok ? r.physical : null;
}

/**
 * May the entry `name` (a path relative to `root`) of the sessions dir `root`, a path
 * sessionsRootIfSafe returned, be read? Only when no component below `root` is a link.
 * @param {string} root
 * @param {string} name
 * @returns {boolean}
 */
function isSafeSessionsEntry(root, name) {
  return require('./utils/fence-resolver').resolveBelow(root, name).ok;
}

/**
 * A session (wave, leg) dir BELOW a council run dir: `root` is the physical run dir, or its `_scratch`,
 * that path-fence.js :: fenceRunDir returned (a stage's root). No link is followed anywhere below it,
 * `.claude` included (contract point 4 of utils/fence-resolver.js). Throws, naming the entry, when refused.
 * @param {string} root
 * @param {string} taskId
 * @returns {string} the physical session dir
 */
function getRunSessionDir(root, taskId) {
  const lw = require('./utils/fence-resolver');
  assertTaskId(taskId); // wave and leg ids come from files: run.json `stages`, a wave's `legs`
  const rel = path.join('.claude', SESSIONS_DIR, taskId);
  const o = lw.resolverOptions();
  let r = lw.resolveBelow(root, rel);
  if (r.ok && r.exists) {
    const l = lw.linksIn(r.physical, o);
    if (!l.ok || l.links.length) { r = { ok: false, reason: l.ok ? 'link' : 'unreadable' }; }
  }
  if (!r.ok) {
    const { runText } = require('./council/run-text');
    throw new Error(r.reason === 'name'
      ? `The run directory's ${runText(rel)} is not a plain entry of its sessions directory, so amicus does not use it.`
      : `The run directory's ${runText(rel)} holds a link, which amicus does not follow inside a run directory.`);
  }
  return r.physical;
}

/** The entries below a council run dir a WRITER creates session dirs through (a stage root is the run dir or its `_scratch`). */
const RUN_WRITE_WAY = [['.claude'], ['.claude', SESSIONS_DIR], ['_scratch'], ['_scratch', '.claude'], ['_scratch', '.claude', SESSIONS_DIR]];

/**
 * Throws, naming the entry, when a link sits where a writer would create session dirs below the council
 * run dir `runDir` (or a stage root inside it): writers follow no link below a run dir, as readers do
 * (getRunSessionDir; utils/fence-resolver.js contract point 4). A missing entry is fine: it is created.
 * @param {string} runDir the run dir, or a stage root (`<runDir>/_scratch`)
 */
function assertRunDirWritable(runDir) {
  const lw = require('./utils/fence-resolver');
  const run = path.basename(path.resolve(runDir)) === '_scratch' ? path.dirname(path.resolve(runDir)) : runDir; // a stage root
  for (const parts of RUN_WRITE_WAY) {
    const rel = path.join(...parts);
    const r = lw.resolveBelow(run, rel);
    if (!r.ok) {
      const { runText } = require('./council/run-text');
      throw new Error(`The run directory's ${runText(rel)} is a link inside the run directory, where amicus creates no links and `
        + 'follows none. Choose an --out-dir that holds no links, or replace the link with a real directory.');
    }
  }
}

module.exports = {
  assertRunDirWritable,
  resolveSessionsPath,
  getRunSessionDir,
  sessionsPathRefusal,
  sessionsRootIfSafe,
  isSafeSessionsEntry,
  getSessionDir,
  resolveExistingSessionDir,
  SESSIONS_DIR,
  SUBAGENTS_DIR
};
