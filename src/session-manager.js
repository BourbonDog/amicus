/**
 * Session Manager Module
 *
 * Spec Reference: Section 8.1 What Gets Persisted, Section 7.4 Metadata Tracking
 * Session directory paths for sidecar sessions.
 */

const path = require('path');

/** Canonical session dir name — new sessions are written here. */
const SESSIONS_DIR = 'amicus_sessions';

/** Thrown when the project's .claude or sessions dir is itself a link. Fixed text. */
const LINKED_SESSIONS_MESSAGE = "The project's .claude or sessions directory is a link, which amicus does not follow.";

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
  // A committed link is never followed (sessionsRootUnlessLinked below): refuse rather than resolve.
  if (!sessionsRootUnlessLinked(projectDir)) { throw new Error(LINKED_SESSIONS_MESSAGE); }
  const sessionDir = path.join(projectDir, '.claude', SESSIONS_DIR, taskId);
  // Defense-in-depth: reject a taskId that would escape the sessions dir
  // (path separators / '..'). Callers pre-validate today; this is a backstop.
  const base = path.resolve(projectDir, '.claude', SESSIONS_DIR);
  const resolved = path.resolve(sessionDir);
  if (resolved !== base && !resolved.startsWith(base + path.sep)) {
    throw new Error('Invalid task ID: path traversal detected');
  }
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
 * True when `name` inside the local directory `parent` is a link (symlink or junction), or exists but
 * cannot be lstat'ed: Windows reports ENOENT from lstat on a junction whose target is a network path,
 * and the parent's listing tells that apart from a missing entry. Never follows the entry.
 * @param {string} parent
 * @param {string} name
 * @returns {boolean}
 */
function isLinkedEntry(parent, name) {
  const fs = require('fs');
  try { return fs.lstatSync(path.join(parent, name)).isSymbolicLink(); } catch {
    const fold = (s) => (process.platform === 'win32' ? String(s).toLowerCase() : String(s));
    try { return fs.readdirSync(parent).some((e) => fold(e) === fold(name)); } catch { return false; }
  }
}

/**
 * The project's sessions dir for READS, or null when `.claude` or the sessions dir is itself a link.
 * Both can be committed to a repository, and a link's target is never judged by the pointer fence's
 * text gate, so a linked sessions dir is not read at all (the council pointer readers and `amicus
 * list` use this).
 * @param {string} projectDir
 * @returns {string|null}
 */
function sessionsRootUnlessLinked(projectDir) {
  if (isLinkedEntry(projectDir, '.claude') || isLinkedEntry(path.join(projectDir, '.claude'), SESSIONS_DIR)) { return null; }
  return path.join(projectDir, '.claude', SESSIONS_DIR);
}

module.exports = {
  LINKED_SESSIONS_MESSAGE,
  isLinkedEntry,
  sessionsRootUnlessLinked,
  getSessionDir,
  resolveExistingSessionDir,
  SESSIONS_DIR,
  SUBAGENTS_DIR
};
