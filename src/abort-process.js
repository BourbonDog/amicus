/**
 * The process step of an abort of a session or a wave, shared by `amicus abort` (cli-handlers-abort.js)
 * and amicus_abort (mcp-server.js). The process to stop is the one amicus recorded itself in the
 * user-level record (utils/process-record.js), looked up through utils/abort-signal.js; the pid in the
 * session's metadata.json is only compared with it, never signalled and never printed.
 */
'use strict';

const sig = require('./utils/abort-signal');

/**
 * The plans for a running session or wave: a session's own process; a wave's process and the engine the
 * wave started for itself. Keyed by the project whose sessions directory holds the session.
 * @param {{project: string, taskId: string, meta: object}} o `meta`: the session's metadata.json
 * @returns {Array<{pid: number|null, notices: string[]}>}
 */
function plansFor({ project, taskId, meta }) {
  const owner = require('./utils/session-path').sessionOwnerProject(project, taskId);
  if (meta.type === 'wave') {
    return [
      sig.planSignal({ project: owner, kind: 'wave', id: taskId, filePid: meta.pid }),
      sig.planSignal({ project: owner, kind: 'wave-engine', id: taskId, filePid: meta.goPid }),
    ];
  }
  return [sig.planSignal({ project: owner, kind: 'session', id: taskId, filePid: meta.pid })];
}

/** The `notice` field of an amicus_abort result: every sentence once, or nothing. */
function noticeField(plans) {
  const { notices } = sig.mergePlans(plans);
  return notices.length ? { notice: notices.join(' ') } : {};
}

/**
 * `amicus abort`: stop the recorded processes, narrating each step. The sentences go to stderr; the
 * narration goes to `say` (stdout in human mode, stderr with --json, whose stdout carries only the doc).
 * Awaited on purpose: bin/amicus.js arms its force-exit watchdog only after the handler returns.
 * @param {{project: string, taskId: string, meta: object, say: (line: string) => void}} o
 */
async function stopAndNarrate({ project, taskId, meta, say }) {
  const plans = plansFor({ project, taskId, meta });
  const { pids, notices } = sig.mergePlans(plans);
  for (const n of notices) { process.stderr.write(`${n}\n`); }
  if (pids.length === 0) { return; }
  const graceSec = Math.ceil(require('./utils/abort-coordinator').abortGraceMs() / 1000);
  const what = meta.type === 'wave' ? 'wave' : 'session';
  say(`Waiting up to ${graceSec}s for the ${what} process (pid ${pids.join(', ')}) to exit gracefully...`);
  const { killed, exited } = await sig.stopPlanned(plans);
  const stuck = pids.filter((p) => !killed.includes(p) && !exited.includes(p));
  if (killed.length > 0) { say(`Process ${killed.join(', ')} did not exit in time — sent SIGTERM (a hard kill on Windows).`); }
  else if (stuck.length === 0) { say('Process exited cleanly.'); }
  // 3.1 contract: an EPERM-unkillable pid lands in NEITHER array — it is still alive and could not be signalled.
  if (stuck.length > 0) { say(`Process ${stuck.join(', ')} is still running — could not signal it (insufficient permission). It may require manual termination.`); }
}

module.exports = { plansFor, noticeField, stopAndNarrate };
