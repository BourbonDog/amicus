/**
 * Global session index (issue #40).
 *
 * The on-disk session store is PROJECT-scoped:
 *   <project>/.claude/amicus_sessions/<taskId>/
 * but the project a lookup resolves to can differ from the one a session was
 * created under (a stdio MCP server defaults to its install-dir cwd, MCP roots
 * may be absent, etc.). When that happens a perfectly valid session reads back
 * as "not found".
 *
 * This module maintains ONE global index, under the config dir, mapping
 *   taskId -> canonicalProjectPath(project)
 * written at session START and consulted ONLY on a per-project miss. It is a
 * navigation aid, never authoritative: a corrupt/partial index must NEVER crash
 * a lookup, so every read is guarded and degrades to "no entry".
 *
 * Concurrency: parallel fan-out/council runs write here at once. Writes are
 * atomic via write-temp + rename (rename is atomic on a single filesystem), and
 * a unique temp name per write avoids two writers colliding on the temp file.
 */

const fs = require('fs');
const path = require('path');
const { getConfigDir } = require('./config');
const { canonicalProjectPath } = require('./project-path');
const { writeFileAtomic } = require('./atomic-write');

/** Index filename under the config dir. */
const INDEX_FILENAME = 'sessions-index.json';

/** @returns {string} Absolute path to the index file. */
function indexPath() {
  return path.join(getConfigDir(), INDEX_FILENAME);
}

/**
 * Whether `p` is an absolute project path in EITHER platform's spelling. canonicalProjectPath
 * stores a Windows path with forward slashes ('C:/x'), which POSIX
 * path.isAbsolute rejects (a '//srv/share/p' UNC form is accepted by both), so a row written on one platform's rules cannot be judged by the
 * other's. A drive-relative 'C:proj' is absolute in neither. Pure; also used by
 * session-index-prune.js :: listStaleSessionIndexEntries to refuse to judge a relative row.
 * @param {unknown} p
 * @returns {boolean}
 */
function isAbsoluteProjectPath(p) {
  return typeof p === 'string' && (path.posix.isAbsolute(p) || path.win32.isAbsolute(p));
}

/**
 * Read the index, returning a plain object. Never throws: a missing,
 * unreadable, or corrupt file yields an empty map.
 * @returns {Record<string, string>}
 */
function readIndex() {
  try { return parseIndex(readRaw()); } catch { return {}; }
}

/** Index text, '' when missing; throws on any other read error (e.g. a Windows file lock). */
function readRaw() {
  try { return fs.readFileSync(indexPath(), 'utf-8'); } catch (err) {
    if (err.code === 'ENOENT') { return ''; }
    throw err;
  }
}

/** Parse index text; corrupt/non-object content yields a fresh map. */
function parseIndex(raw) {
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) { return parsed; }
  } catch { /* corrupt — fresh map */ }
  return {};
}

/**
 * Record taskId -> canonical project path at session START.
 *
 * Best-effort and crash-safe: a failure here must never block starting a
 * session, and a pre-existing corrupt index is recovered to a fresh map rather
 * than propagated. The write is atomic (temp file + rename).
 *
 * @param {string} taskId
 * @param {string} project - any spelling of the project dir; a relative one is resolved against the current cwd; canonicalized here.
 */
function recordSession(taskId, project) {
  if (!taskId || !project) { return; }
  try {
    // B-IO-1: a relative spelling (AMICUS_PROJECT_DIR=./proj) means nothing to a reader in another cwd.
    const canonical = canonicalProjectPath(isAbsoluteProjectPath(project) ? project : path.resolve(process.cwd(), project));
    const dir = getConfigDir();
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    // corrupt -> {}; an index we cannot READ throws -> write skipped, so the
    // existing rows are never replaced by a one-entry map.
    const index = parseIndex(readRaw());
    index[taskId] = canonical;
    const target = path.join(dir, INDEX_FILENAME);
    // Atomic (temp + rename); writeFileAtomic mints a unique temp name per call
    // so concurrent writers never clobber the same temp file.
    writeFileAtomic(target, JSON.stringify(index, null, 2), { mode: 0o600 });
  } catch {
    // Index is a navigation aid; never let its failure break a session start.
  }
}

/**
 * Look up the canonical project path a taskId was created under.
 * @param {string} taskId
 * @returns {string|null} canonical project path, or null if unknown.
 */
function lookupSessionProject(taskId) {
  if (!taskId) { return null; }
  const index = readIndex(); // guarded; never throws
  const project = index[taskId];
  return (typeof project === 'string' && project) ? project : null;
}

module.exports = {
  INDEX_FILENAME,
  recordSession,
  lookupSessionProject,
  readIndex,
  isAbsoluteProjectPath,
};
