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
  // A link on the way (.claude, the sessions dir, this entry) is followed only to a target that passes
  // the text gate (sessionsPathRefusal below); otherwise refuse, naming the entry.
  const refusal = sessionsPathRefusal(projectDir, taskId);
  if (refusal) { throw new Error(refusal); }
  return sessionDir;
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
 * Why `<projectDir>/.claude/amicus_sessions[/rel]` may not be used, or null when it may. `.claude`,
 * the sessions dir and its entries can be links (shared across worktrees, dotfiles-managed, or
 * committed to a repository). Each is looked at without being followed, and a link is followed only
 * when its target passes the pointer fence's text gate (utils/link-walk.js :: guardBelow): a network,
 * device or macOS /net target, an unreadable link or a too-long chain is refused. The project
 * directory itself is trusted. The message names the entry (inside the user's own project) and says
 * what to do. Never throws.
 * @param {string} projectDir
 * @param {string} [rel] a path inside the sessions dir (an entry), or '' for the dir itself
 * @param {object} [opts] tests only: {fs, platform} (see link-walk.js :: resolveFenceFs)
 * @returns {string|null}
 */
function sessionsPathRefusal(projectDir, rel = '', opts = {}) {
  const lw = require('./utils/link-walk');
  const P = (opts.platform || process.platform) === 'win32' ? path.win32 : path.posix;
  const project = P.resolve(projectDir);
  const root = P.join(project, '.claude', SESSIONS_DIR);
  // .claude and the sessions dir: followed to any target the text gate passes (a shared .claude).
  let r = lw.guardBelow(project, root, opts);
  // The entry, and what a reader opens in it: followed only inside the sessions dir.
  const entry = rel ? P.join(root, String(rel)) : null;
  if (r.ok && entry) { r = lw.guardBelow(root, entry, { ...opts, contain: true, gateDir: project }); }
  if (r.ok && entry) { r = lw.guardEntries(entry, lw.SESSION_DIR_ENTRIES, { ...opts, gateDir: project }); }
  if (r.ok) { return null; }
  const { runText } = require('./council/run-text');
  const named = r.at ? P.relative(project, r.at) : P.join('.claude', SESSIONS_DIR);
  return `The project's ${runText(named)} is a link to a network, device or unreadable location, or out of its `
    + 'directory, which amicus does not follow. Replace it with a real directory, or with a link to a local one.';
}

/**
 * The project's sessions dir for READERS, or null when sessionsPathRefusal refuses it (the pointer
 * readers, `amicus list` and `amicus_list` then see no sessions).
 * @param {string} projectDir
 * @returns {string|null}
 */
function sessionsRootIfSafe(projectDir) {
  return sessionsPathRefusal(projectDir) ? null : path.join(projectDir, '.claude', SESSIONS_DIR);
}

/**
 * May the entry `name` of the sessions dir `root` (already passed by sessionsRootIfSafe) be read?
 * One level down the rule is stricter: a link entry is followed only to a target that passes the text
 * gate AND stays inside the sessions dir.
 * @param {string} root
 * @param {string} name
 * @returns {boolean}
 */
function isSafeSessionsEntry(root, name) {
  return require('./utils/link-walk').guardBelow(root, path.join(root, name), { contain: true }).ok;
}

module.exports = {
  sessionsPathRefusal,
  sessionsRootIfSafe,
  isSafeSessionsEntry,
  getSessionDir,
  resolveExistingSessionDir,
  SESSIONS_DIR,
  SUBAGENTS_DIR
};
