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
 * The plans for a running session, wave or council run id: one per record amicus holds for the id
 * (utils/process-record.js :: lookupAll), whatever its kind: the session's own process, a resumed one, a wave and
 * the engine it started, a council run, and any launch record the MCP server wrote for a child it started.
 * Each is signalled only if it is confirmed. With no record at all, one plan says so (the no-record
 * sentence when the file names a pid). Keyed by the project whose sessions directory holds the session
 * (`ownerKnown`: `project` is that project already, as for a council run's pointer).
 * This is the one place plans for an abort are built.
 * @param {{project: string, taskId: string, meta: object, ownerKnown?: boolean}} o `meta`: the run's own file
 *   (its `pid` and `goPid` are compared with the records, never signalled)
 * @returns {Array<{pid: number|null, notices: string[], key: object, state: string}>}
 */
function plansFor({ project, taskId, meta, ownerKnown = false }) {
  const owner = ownerKnown ? project : require('./utils/session-path').sessionOwnerProject(project, taskId);
  const all = require('./utils/process-record').lookupAll({ project: owner, id: taskId });
  // The file's pid is compared with the record of the process the file describes: the engine's goPid with
  // the engine record; never with a launch or resume record (another process by design).
  const filePid = (kind) => (kind === 'wave-engine' ? meta.goPid : (kind === 'launch' || kind === 'resume' ? undefined : meta.pid));
  const recorded = all.map((f) => sig.planSignal({ project: owner, kind: f.kind, id: taskId, slot: f.slot, filePid: filePid(f.kind), found: f }));
  const kinds = new Set(all.map((f) => f.kind));
  // A wave whose file names an engine amicus holds no record of: said, never signalled (a session's own goPid is never said).
  const engineNone = kinds.has('wave') && !kinds.has('wave-engine')
    ? [sig.planSignal({ project: owner, kind: 'wave-engine', id: taskId, filePid: meta.goPid, found: { state: 'none' } })] : [];
  return recorded.length ? [...recorded, ...engineNone] : [sig.planSignal({ project: owner, kind: 'session', id: taskId, filePid: meta.pid, found: { state: 'none' } })];
}

/** The `processes` field of an amicus_abort result: each recorded process a stop is planned for, or nothing. */
function processesField(plans) {
  const list = byPid(plans).map((g) => ({ kind: g.kinds[0], pid: g.pid }));
  if (!list.length) { return {}; }
  return list.length > MAX_LISTED
    ? { processes: list.slice(0, MAX_LISTED), processesCut: true, processesCount: list.length } : { processes: list };
}

// At most this many processes are listed in a result or a line (in practice there are a few).
const MAX_LISTED = 16;

/** The planned processes, one entry per pid (a launch record and the child's own record name one process). */
function byPid(plans) {
  const groups = new Map();
  for (const p of plans.filter((x) => x.pid !== null)) {
    if (!groups.has(p.pid)) { groups.set(p.pid, { pid: p.pid, kinds: [] }); }
    groups.get(p.pid).kinds.push(p.key.kind);
  }
  return [...groups.values()];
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
  const groups = byPid(plans);
  const named = groups.slice(0, MAX_LISTED).map((g) => `${g.kinds.join('/')} ${g.pid}`).join(', ')
    + (groups.length > MAX_LISTED ? ` and ${groups.length - MAX_LISTED} more` : '');
  say(`Waiting up to ${graceSec}s for the processes amicus recorded (${named}) to exit gracefully...`);
  const done = await sig.stopPlanned(plans);
  const { killed, exited } = done;
  // A record that could not be used was reported above; then a record that is missing at the signal is not
  // said to have gone with its run (it may be that one), only that it did not match.
  const anyRefused = plans.some((p) => p.state === 'refused');
  const ended = anyRefused ? [] : done.ended;
  const refused = anyRefused ? [...done.refused, ...done.ended] : done.refused;
  const stuck = pids.filter((p) => ![killed, exited, ended, refused].some((l) => l.includes(p)));
  if (killed.length > 0) { say(`Process ${killed.join(', ')} did not exit in time — sent SIGTERM (a hard kill on Windows).`); }
  else if (stuck.length === 0 && refused.length === 0 && ended.length === 0) { say('Process exited cleanly.'); }
  for (const p of ended) { say(`amicus's record of process ${p} was removed during the grace period (its run ended), so it was not signalled.`); }
  if (refused.length > 0) { say(`Process ${refused.join(', ')} no longer matches amicus's record, so it was not signalled.`); }
  // 3.1 contract: an EPERM-unkillable pid lands in NEITHER array — it is still alive and could not be signalled.
  if (stuck.length > 0) { say(`Process ${stuck.join(', ')} is still running — could not signal it (insufficient permission). It may require manual termination.`); }
}

module.exports = { MAX_LISTED, plansFor, processesField, noticeField, stopSentence, stopAndNarrate };
