/**
 * Crash Handler - Updates metadata to 'error' on uncaught exceptions
 *
 * Installed by bin/amicus.js for MCP-spawned processes that have a --task-id.
 * When the process crashes, the handler marks the session as failed so the
 * MCP client can detect the error instead of seeing a stuck 'running' status.
 */

const fs = require('fs');
const path = require('path');
const { SessionPaths } = require('./session-utils');
const { writeFileAtomic } = require('../utils/atomic-write');
const { isHeldByOther } = require('../utils/session-lock');

/**
 * Create a crash handler that updates session metadata on error.
 *
 * @param {string} taskId - The sidecar task ID
 * @param {string} project - The project root directory
 * @returns {function(Error): void} Handler function to call with the error
 */
function installCrashHandler(taskId, project) {
  return function handleCrash(err) {
    try {
      // Operates on an EXISTING (possibly legacy) session — resolve dual-dir.
      const sessionDir = SessionPaths.resolveSessionDir(project, taskId);
      const metaPath = SessionPaths.metadataFile(sessionDir);

      if (!fs.existsSync(metaPath)) {
        return;
      }

      const metadata = JSON.parse(require('../utils/run-file-read').readSessionFile(metaPath));

      if (metadata.status !== 'running') {
        return;
      }

      // The session is another live process's: marking it or removing its lock would break that run.
      if (isHeldByOther(sessionDir)) {
        process.stderr.write(`Error: ${err.message} (session ${taskId} is in use by another amicus process and was left as it is)\n`);
        return;
      }

      metadata.status = 'error';
      metadata.reason = err.message;
      metadata.errorAt = new Date().toISOString();

      writeFileAtomic(metaPath, JSON.stringify(metadata, null, 2), { mode: 0o600 });

      // Delete session lock if it exists
      const lockPath = path.join(sessionDir, 'session.lock');
      try {
        fs.unlinkSync(lockPath);
      } catch {
        // Lock may not exist yet
      }
    } catch (_ignored) {
      // Crash handler must never throw - swallow all errors
    }
  };
}

module.exports = { installCrashHandler };
