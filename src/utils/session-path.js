/**
 * Session path resolution.
 *
 * Resolves the on-disk directory for a session taskId under a project, with the
 * path-traversal guard and (issue #40) a cross-project fallback via the global
 * session index when the session is not found under the project this lookup
 * defaulted to.
 *
 * Extracted from validators.js to keep that module under the size gate.
 */

const fs = require('fs');
const path = require('path');
const { SESSIONS_DIR, resolveSessionsPath } = require('../session-manager');
const { lookupSessionProject } = require('./session-index');
const { canonicalProjectPath } = require('./project-path');

/** Resolve a session path under a single root, throwing on path traversal. */
function safeSessionDirUnder(project, root, taskId) {
  // Resolve so both sides share the same drive/separator form; on Windows path.join
  // yields a driveless root (\tmp\...) while path.resolve(taskId) adds the drive.
  const sessionsDir = path.resolve(path.join(project, '.claude', root));
  const resolved = path.resolve(sessionsDir, taskId);
  if (!resolved.startsWith(sessionsDir + path.sep)) {
    throw new Error('Invalid task ID: path traversal detected');
  }
  const v = require('./validators').validateTaskId(taskId); // ids reach here from files too (a wave's `legs`)
  if (!v.valid) { throw new Error(v.error); }
  // Resolved by the resolver (session-manager.js :: resolveSessionsPath): operate on the path returned.
  if (root !== SESSIONS_DIR) { return resolved; }
  const r = resolveSessionsPath(project, taskId);
  if (!r.ok) { throw new Error(r.message); }
  return r.physical === path.join(project, '.claude', SESSIONS_DIR, taskId) ? resolved : r.physical;
}

/** Probe the canonical root under one project; null if it doesn't exist. */
function existingDirUnderProject(project, taskId) {
  const canonical = safeSessionDirUnder(project, SESSIONS_DIR, taskId);
  if (fs.existsSync(canonical)) { return canonical; }
  return null;
}

/**
 * Resolve an EXISTING session path under the canonical amicus_sessions dir.
 *
 * On a per-project MISS (#40), consult the global index for the project the
 * taskId was actually recorded under and probe there — so a session created
 * under project A is still found when the lookup defaulted to project B. The
 * index read is guarded (corrupt index → null), the indexed project is
 * re-validated through the same traversal guard, and an index hit is only
 * returned when the dir actually exists; otherwise fall back to the canonical
 * (writeable) path under the given project.
 *
 * @throws {Error} If resolved path escapes the sessions directory
 */
function safeSessionDir(project, taskId) {
  const local = existingDirUnderProject(project, taskId);
  if (local) { return local; }

  const indexedProject = lookupSessionProject(taskId);
  if (indexedProject && canonicalProjectPath(indexedProject) !== canonicalProjectPath(project)) {
    const indexed = existingDirUnderProject(indexedProject, taskId);
    if (indexed) { return indexed; }
  }

  // Default to the canonical (writeable) path under the given project.
  return safeSessionDirUnder(project, SESSIONS_DIR, taskId);
}

/**
 * The project whose session directory safeSessionDir picks for taskId: the given project when the session
 * is there, else the project the user-level index recorded it under (when it is there), else the given
 * project. The process record of a session is keyed by this project (utils/process-record.js).
 * @returns {string}
 */
function sessionOwnerProject(project, taskId) {
  try { if (existingDirUnderProject(project, taskId)) { return project; } } catch { return project; }
  const indexedProject = lookupSessionProject(taskId);
  if (indexedProject && canonicalProjectPath(indexedProject) !== canonicalProjectPath(project)) {
    try { if (existingDirUnderProject(indexedProject, taskId)) { return indexedProject; } } catch { /* the given project */ }
  }
  return project;
}

module.exports = { safeSessionDir, safeSessionDirUnder, sessionOwnerProject };
