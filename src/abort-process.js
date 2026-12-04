/**
 * The process step of an abort of a session or a wave, shared by `amicus abort` (cli-handlers-abort.js)
 * and amicus_abort (mcp-server.js). The process to stop is the one amicus recorded itself in the
 * user-level record (utils/process-record.js), looked up through utils/abort-signal.js. Which processes
 * those are is decided by the records found for the id, never by the `type` in the session's
 * metadata.json; the pids in that file are only compared with the records, never signalled, never printed.
 */
'use strict';

const sig = require('./utils/abort-signal');

/**
 * The plans for a running session or wave id. Every kind is looked up for the id, keyed by the project
 * whose sessions directory holds it: a recorded session process and a resumed one (a resume of a session
 * whose original was still alive records itself as `resume`: process-record-own.js :: recordResume); else
 * a recorded wave process and the engine that wave started; else nothing to signal (and the no-record
 * sentence when the file names a pid).
 * This is the one place plans for a session or wave are built.
 * @param {{project: string, taskId: string, meta: object}} o `meta`: the session's metadata.json
 * @returns {Array<{pid: number|null, notices: string[], key: object, state: string}>}
 */
function plansFor({ project, taskId, meta }) {
  const owner = require('./utils/session-path').sessionOwnerProject(project, taskId);
  const plan = (kind, filePid) => sig.planSignal({ project: owner, kind, id: taskId, filePid });
  const [session, resume, wave, engine] = [plan('session', meta.pid), plan('resume', meta.pid), plan('wave', meta.pid), plan('wave-engine', meta.goPid)];
  const has = (p) => p.state !== 'none';
  if (has(session) || has(resume)) { return [session, resume, wave, engine].filter(has); } // a session's own goPid is never signalled
  if (has(wave)) { return [wave, engine]; }
  return [session, ...(has(engine) ? [engine] : [])];
}

/** The `notice` field of an amicus_abort result: every sentence once, or nothing. */
function noticeField(plans) {
  const { notices } = sig.mergePlans(plans);
  return notices.length ? { notice: notices.join(' ') } : {};
}

/**
 * What an amicus_abort result says will happen to the process: a stop only when one is planned.
 * @param {'session'|'fan-out'|'council run'} what
 * @param {boolean} planned a recorded pid will be signalled if it outlives the grace period
 */
function stopSentence(what, planned) {
  return planned
    ? `if the ${what} process amicus recorded is still running after the grace period, amicus stops it.`
    : `the ${what} stops itself at its next check of the abort mark; amicus is not stopping its process.`;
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
  say(`Waiting up to ${graceSec}s for the process amicus recorded (pid ${pids.join(', ')}) to exit gracefully...`);
  const { killed, exited, ended, refused } = await sig.stopPlanned(plans);
  const stuck = pids.filter((p) => ![killed, exited, ended, refused].some((l) => l.includes(p)));
  if (killed.length > 0) { say(`Process ${killed.join(', ')} did not exit in time — sent SIGTERM (a hard kill on Windows).`); }
  else if (stuck.length === 0 && refused.length === 0 && ended.length === 0) { say('Process exited cleanly.'); }
  for (const p of ended) { say(`amicus's record of process ${p} was removed during the grace period (its run ended), so it was not signalled.`); }
  if (refused.length > 0) { say(`Process ${refused.join(', ')} no longer matches amicus's record, so it was not signalled.`); }
  // 3.1 contract: an EPERM-unkillable pid lands in NEITHER array — it is still alive and could not be signalled.
  if (stuck.length > 0) { say(`Process ${stuck.join(', ')} is still running — could not signal it (insufficient permission). It may require manual termination.`); }
}

module.exports = { plansFor, noticeField, stopSentence, stopAndNarrate };
