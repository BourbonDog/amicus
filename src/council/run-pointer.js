// src/council/run-pointer.js
'use strict';

/**
 * @module council/run-pointer
 * The sessions-dir pointer of a council run (`council-<runId>.json` -> {runId, runDir}), which lets
 * status, wait, list and abort resolve a council runId without knowing --out-dir. Every read and write
 * goes through the sessions dir's door (session-manager.js :: resolveSessionsPath), so a pointer is
 * read and written only below the PHYSICAL sessions dir: a link on the way there is followed only when
 * its target passes the text gate, and no link below it is followed, replaced or written through.
 * Split from council/run-state.js (fix wave A), which re-exports every name.
 */

const fs = require('fs');
const path = require('path');
const { writeFileAtomic } = require('../utils/atomic-write');
const { SESSIONS_DIR, resolveSessionsPath, sessionsRootIfSafe, isSafeSessionsEntry } = require('../session-manager');

function stripPrefix(runId) { return String(runId).replace(/^council-/, ''); }

/** `<project>/.claude/amicus_sessions/council-<runId>.json`, as spelled (readers and writers go through the door). */
function pointerPath(project, runId) {
  return path.join(project, '.claude', SESSIONS_DIR, `council-${stripPrefix(runId)}.json`);
}

/** The pointer's file name, or null when `runId` is not a run id (utils/validators.js :: TASK_ID_PATTERN). */
function pointerName(runId) {
  const id = stripPrefix(runId);
  return require('../utils/validators').TASK_ID_PATTERN.test(id) ? `council-${id}.json` : null;
}

/**
 * Write the pointer below the physical sessions dir: what is missing of `.claude/amicus_sessions` is
 * created below the last directory that exists on the resolver's path, and a pointer that is a link is
 * refused. Throws with the door's message when the door refuses.
 * @returns {string} the physical path written
 */
function writePointer(project, runId, runDir) {
  const name = pointerName(runId);
  if (!name) { throw new Error('Invalid run ID format. Must be 1-64 alphanumeric, hyphen, or underscore characters.'); }
  const r = resolveSessionsPath(project, name);
  if (!r.ok) { throw new Error(r.message); }
  fs.mkdirSync(path.dirname(r.physical), { recursive: true, mode: 0o700 });
  writeFileAtomic(r.physical, JSON.stringify({ runId: stripPrefix(runId), runDir }, null, 2), { mode: 0o600 });
  return r.physical;
}

/** @returns {{runId: string, runDir: string}|null} */
function readPointer(project, runId) {
  const name = pointerName(runId);
  const r = name ? resolveSessionsPath(project, name) : { ok: false };
  if (!r.ok || !r.exists) { return null; }
  try {
    const ptr = JSON.parse(require('../utils/run-file-read').readSessionFile(r.physical));
    return (ptr && ptr.runId && ptr.runDir) ? ptr : null;
  } catch { return null; }
}

/** All council pointers in the project sessions dir (one resolver memo for the whole listing). */
function listPointers(project) {
  return require('../utils/fence-memo').withFenceMemo(() => {
    const root = sessionsRootIfSafe(project);
    let names = [];
    try { names = root ? require('../utils/fence-resolver').listedNames(root) : []; } catch { return []; } // the resolver's listing
    const out = [];
    for (const n of names) {
      const m = /^council-([a-zA-Z0-9_-]{1,64})\.json$/.exec(n);
      if (!m || !isSafeSessionsEntry(root, n)) { continue; }
      try {
        const ptr = JSON.parse(require('../utils/run-file-read').readSessionFile(path.join(root, n)));
        // #281 (review C1): `pointerId` is the FILENAME's id, the one a caller may print; `runId` is file content.
        if (ptr && ptr.runId && ptr.runDir) { out.push({ ...ptr, pointerId: m[1] }); }
      } catch { /* skip corrupt pointer */ }
    }
    return out;
  });
}

module.exports = { pointerPath, writePointer, readPointer, listPointers, stripPrefix };
