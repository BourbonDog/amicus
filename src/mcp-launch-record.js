/**
 * The launch record the MCP server writes for an amicus CLI child it starts (start, resume, continue,
 * fan-out, council run): its own record, keyed by (project, id, the child's pid) under the kind `launch`
 * (utils/process-record.js), so it never overwrites the record of a session or run that is already going
 * (a resume of a running session, say). The server removes it when that child exits (it holds the
 * handle); the child removes it itself once it has written its own record, which it does only after the
 * checks that make it the session's or run's owner (for a resume, after it holds the session lock). If the
 * server exits first, its exit step removes the record; if it dies without one, the record is judged like any other (machine token, boot, liveness,
 * Linux start time) and is over-age after utils/process-record.js :: LAUNCH_MAX_AGE_MS.
 */
'use strict';

/**
 * Record a started child by the pid its spawn returned. A record that cannot be written is said on this
 * result, through the child's notice (mcp-debug-log.js :: logNoticeBlocks).
 * @param {string} id the session, wave or run id the child works on
 * @param {string} project the project whose sessions directory holds it
 * @param {{pid?: number, once?: Function, logNotice?: string}} child the spawn handle
 */
function recordLaunch(id, project, child) {
  if (!child || typeof child.pid !== 'number') { return; }
  const pr = require('./utils/process-record');
  const pid = child.pid;
  // Owned by this server (removeAtExit): refreshed while the child is alive and keeps its start identity, so a
  // slow child keeps its record past LAUNCH_MAX_AGE_MS; removed at the child's exit, or at this server's.
  if (!pr.recordProcess({ kind: 'launch', id, project, pid, removeAtExit: true })) {
    const n = require('./utils/abort-signal').SENTENCES.unrecorded;
    child.logNotice = typeof child.logNotice === 'string' ? `${child.logNotice} ${n}` : n;
    return;
  }
  if (typeof child.once === 'function') { child.once('exit', () => { pr.removeLaunchRecord(id, project, pid); }); }
}

module.exports = { recordLaunch };
