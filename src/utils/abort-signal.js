/**
 * The one bridge from an abort to a signal. An abort of (project, kind, id) signals only the pid the
 * user-level process record holds for it (utils/process-record.js); a pid read from a file inside the
 * project (metadata.json, run.json, spawn.pid) is used only to say whether the record and the file
 * disagree, and is never signalled, never printed. No record means no signal. The record is looked up
 * again immediately before every signal, including the one after the grace period, and must still
 * name the same pid and pass every check. Every sentence here is fixed text: one per outcome.
 */
'use strict';

const BY_HAND = 'If it is still running, end it yourself (Task Manager on Windows, Activity Monitor or kill on macOS and Linux).';

const SENTENCES = Object.freeze({
  none: "amicus has no record of starting this run's process on this machine, so it did not stop it. "
    + 'The run may have been started by an earlier version of amicus, on another machine, or with another '
    + `configuration folder (AMICUS_CONFIG_DIR). ${BY_HAND}`,
  gone: 'The process amicus recorded for this run has exited, so no signal was sent.',
  unconfirmed: 'A process with the id amicus recorded for this run is running, but amicus cannot confirm it is the '
    + 'one it started (the record was made during an earlier start of this machine, or on another machine), '
    + `so amicus did not stop it. ${BY_HAND}`,
  otherBoot: "amicus's record of this run's process was made during an earlier start of this machine, or on "
    + 'another machine, and no process with that id is running here, so no signal was sent. If the run is '
    + 'still running on another machine, end it yourself there (Task Manager on Windows, Activity Monitor or '
    + 'kill on macOS and Linux).',
  mismatch: 'The process id amicus recorded for this run now belongs to a different process, so no signal was sent. '
    + BY_HAND,
  overAge: "amicus's record of this run's process is more than 24 hours old, so amicus did not stop it. " + BY_HAND,
  self: 'The process amicus recorded for this run is the one running this abort, so no signal was sent; '
    + 'it stops at its next check of the abort mark.',
  fileIgnored: "The process id in this run's own files differs from amicus's record of the process it started; "
    + "amicus used its record and ignored the file's value.",
  unrecorded: "amicus could not record this run's process (its machine token in amicus's local folder, or its "
    + 'process-records folder, could not be used), so `amicus abort` can mark this run aborted but cannot stop '
    + 'its process.',
});

/** @param {string} reason a process-record-io.js REASONS key */
function refusedSentence(reason) {
  const { REASONS } = require('./process-record-io');
  return `amicus could not read its process record safely (${REASONS[reason] || REASONS.unreadable}), so no signal was sent. ${BY_HAND}`;
}

const STATE_SENTENCE = Object.freeze({ gone: 'gone', mismatch: 'mismatch', overAge: 'overAge', unconfirmed: 'unconfirmed', otherBoot: 'otherBoot' });
// At the re-lookup before a signal: the record has gone because its run ended (not a disagreement).
const ENDED = new Set(['none', 'gone']);

/**
 * Which process to stop for an abort, and what to say.
 * @param {{project: string, kind: string, id: string, slot?: string, filePid?: unknown, found?: object}} q
 *   `filePid`: the value the run's own file holds (compared only, never signalled); `found`: the record's
 *   lookup when the caller has just made it (utils/process-record.js :: lookupAll); a pid planned from it is still
 *   looked up again by its key before any signal (stopPlanned)
 * @param {object} [deps] tests only, passed to the record lookup
 * @returns {{pid: number|null, notices: string[], key: {project: string, kind: string, id: string}, state: string}}
 *   `key`: what stopPlanned looks up again before it signals; `state`: the lookup's outcome, or 'self'
 */
function planSignal({ project, kind, id, slot = '', filePid, found: pre }, deps) {
  const { lookupRecord } = require('./process-record');
  const { isProbeablePid, isSignallablePid } = require('./abort-coordinator');
  const key = { project, kind, id, slot };
  const hasFilePid = isProbeablePid(filePid);
  const found = pre || lookupRecord(key, deps);
  const { state } = found;
  if (state === 'ok') {
    if (!isSignallablePid(found.pid)) { return { pid: null, notices: [SENTENCES.self], key, state: 'self' }; } // this process or its parent
    return { pid: found.pid, notices: hasFilePid && filePid !== found.pid ? [SENTENCES.fileIgnored] : [], key, state };
  }
  if (STATE_SENTENCE[state]) { return { pid: null, notices: [SENTENCES[STATE_SENTENCE[state]]], key, state }; }
  if (state === 'refused') { return { pid: null, notices: [refusedSentence(found.reason)], key, state }; }
  return { pid: null, notices: hasFilePid ? [SENTENCES.none] : [], key, state: 'none' };
}

/** @returns {{pids: number[], notices: string[]}} every planned pid and every sentence, once each */
function mergePlans(plans) {
  const pids = [...new Set(plans.map((p) => p.pid).filter((p) => p !== null))];
  const notices = [...new Set(plans.flatMap((p) => p.notices))];
  return { pids, notices };
}

/**
 * Stop the planned (recorded) processes: wait for them to honour the abort marker, then SIGTERM a survivor
 * (abort-coordinator.js :: waitThenKill). Immediately before each signal the record is looked up again
 * (`verify`): it must still be there, pass every check (age, boot, liveness, Linux start identity) and
 * name the same pid, or that pid is not signalled. Nothing else is ever passed to a signal helper from an
 * abort.
 * @param {Array<{pid: number|null, key: object}>} plans
 * @param {object} [opts] waitThenKill's options; `lookupDeps`: tests only, for the re-lookup
 * @returns {Promise<{killed: number[], exited: number[], ended: number[], refused: number[]}>} `ended`: not
 *   signalled because the record went with its run; `refused`: not signalled because the record disagreed
 */
async function stopPlanned(plans, opts = {}) {
  const { lookupRecord } = require('./process-record');
  const why = new Map();
  const verify = (pid) => plans.some((p) => p.pid === pid && (() => {
    const again = lookupRecord(p.key, opts.lookupDeps);
    if (again.state === 'ok' && again.pid === pid) { return true; }
    why.set(pid, again.state);
    return false;
  })());
  const r = await require('./abort-coordinator').waitThenKill(mergePlans(plans).pids, { ...opts, verify });
  const ended = r.refused.filter((pid) => ENDED.has(why.get(pid)));
  return { ...r, ended, refused: r.refused.filter((pid) => !ended.includes(pid)) };
}

module.exports = { SENTENCES, refusedSentence, planSignal, mergePlans, stopPlanned };
