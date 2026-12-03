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
  const sessionDir = path.join(projectDir, '.claude', SESSIONS_DIR, taskId);
  // Defense-in-depth: reject a taskId that would escape the sessions dir
  // (path separators / '..'). Callers pre-validate today; this is a backstop.
  const base = path.resolve(projectDir, '.claude', SESSIONS_DIR);
  const resolved = path.resolve(sessionDir);
  if (resolved !== base && !resolved.startsWith(base + path.sep)) {
    throw new Error('Invalid task ID: path traversal detected');
  }
  // Resolved by the resolver (utils/fence-resolver.js); the caller operates on the path returned.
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

/**
 * Resolve `<projectDir>/.claude/amicus_sessions[/rel]` through the resolver (utils/fence-resolver.js: read
 * its contract). `.claude` and the sessions dir may be links (one `.claude` shared across worktrees, a
 * dotfiles-managed one): each is followed when its target passes the text gate. Below the sessions dir
 * amicus owns every entry and never creates a link, so the entry `rel` and anything directly inside it
 * that is a link is refused. The project directory itself is trusted. Never throws (except on a
 * malformed test injection).
 * @param {string} projectDir
 * @param {string} [rel] an entry of the sessions dir, or '' for the dir itself
 * @param {object} [opts] tests only: {fs, platform, memo} (see utils/fence-resolver.js :: resolveFenceFs)
 * @returns {{ok: true, physical: string, exists: boolean} | {ok: false, message: string}}
 *   `physical`: the path to operate on; spelled as `path.join(projectDir, '.claude', …)` when no link
 *   was followed on the way, else the link target's physical path.
 */
function resolveSessionsPath(projectDir, rel = '', opts = {}) {
  const lw = require('./utils/fence-resolver');
  const o = lw.resolverOptions(opts);
  const P = o.platform === 'win32' ? path.win32 : path.posix;
  const asGiven = P.join(projectDir, '.claude', SESSIONS_DIR, ...(rel ? [String(rel)] : []));
  // A test's partial fs mock (jest.mock('fs') without lstat/readdir) leaves nothing to look at.
  if (opts.fs === undefined && lw.FENCE_FS_KEYS.some((k) => typeof require('fs')[k] !== 'function')) {
    return { ok: true, physical: asGiven, exists: true };
  }
  const project = P.resolve(projectDir);
  const target = P.resolve(asGiven);
  let r = lw.resolvePhysical(project, target, { ...o, linkDepth: 2 }); // `.claude` and amicus_sessions only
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
  const rel = path.join('.claude', SESSIONS_DIR, String(taskId));
  if (path.relative(path.join(root, '.claude', SESSIONS_DIR), path.join(root, rel)) !== String(taskId)) {
    throw new Error('Invalid task ID: path traversal detected');
  }
  const o = lw.resolverOptions();
  let r = lw.resolveBelow(root, rel);
  if (r.ok && r.exists) {
    const l = lw.linksIn(r.physical, o);
    if (!l.ok || l.links.length) { r = { ok: false }; }
  }
  if (!r.ok) {
    const { runText } = require('./council/run-text');
    throw new Error(`The run directory's ${runText(rel)} holds a link, which amicus does not follow inside a run directory.`);
  }
  return r.physical;
}

module.exports = {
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
