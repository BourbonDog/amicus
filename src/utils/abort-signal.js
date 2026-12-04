/**
 * The one bridge from an abort to a signal. An abort of (project, kind, id) signals only the pid the
 * user-level process record holds for it (utils/process-record.js); a pid read from a file inside the
 * project (metadata.json, run.json, spawn.pid) is used only to say whether the record and the file
 * disagree, and is never signalled, never printed. No record means no signal. Every sentence here is
 * fixed text.
 */
'use strict';

const SENTENCES = Object.freeze({
  legacy: 'This run was started by an earlier version of amicus, so amicus did not stop its process; '
    + 'if it is still running, end it yourself (Task Manager on Windows, Activity Monitor or kill on macOS and Linux).',
  gone: 'The process amicus recorded for this run has already exited, so no signal was sent.',
  self: 'The process amicus recorded for this run is the one running this abort, so no signal was sent; '
    + 'it stops at its next check of the abort mark.',
  fileIgnored: "The process id in this run's own files differs from amicus's record of the process it started; "
    + "amicus used its record and ignored the file's value.",
});

/** @param {string} reason a process-record-io.js REASONS key */
function refusedSentence(reason) {
  const { REASONS } = require('./process-record-io');
  return `amicus sent no signal because ${REASONS[reason] || REASONS.unreadable}.`;
}

/**
 * Which process to stop for an abort, and what to say.
 * @param {{project: string, kind: string, id: string, filePid?: unknown}} q `filePid`: the value the run's
 *   own file holds (compared only, never signalled)
 * @param {object} [deps] tests only, passed to the record lookup
 * @returns {{pid: number|null, notices: string[]}}
 */
function planSignal({ project, kind, id, filePid }, deps) {
  const { lookupRecord } = require('./process-record');
  const hasFilePid = filePid !== undefined && filePid !== null;
  const found = lookupRecord({ project, kind, id }, deps);
  if (found.state === 'ok') {
    if (!require('./abort-coordinator').isSignallablePid(found.pid)) { return { pid: null, notices: [SENTENCES.self] }; } // this process or its parent
    return { pid: found.pid, notices: hasFilePid && filePid !== found.pid ? [SENTENCES.fileIgnored] : [] };
  }
  if (found.state === 'gone') { return { pid: null, notices: [SENTENCES.gone] }; }
  if (found.state === 'refused') { return { pid: null, notices: [refusedSentence(found.reason)] }; }
  return { pid: null, notices: hasFilePid ? [SENTENCES.legacy] : [] };
}

/** @returns {{pids: number[], notices: string[]}} every planned pid and every sentence, once each */
function mergePlans(plans) {
  const pids = [...new Set(plans.map((p) => p.pid).filter((p) => p !== null))];
  const notices = [...new Set(plans.flatMap((p) => p.notices))];
  return { pids, notices };
}

/**
 * Stop the planned (recorded) processes: wait for them to honour the abort marker, then SIGTERM a survivor
 * (abort-coordinator.js :: waitThenKill). Nothing else is ever passed to a signal helper from an abort.
 * @param {Array<{pid: number|null}>} plans
 * @param {object} [opts] waitThenKill's options
 * @returns {Promise<{killed: number[], exited: number[]}>}
 */
function stopPlanned(plans, opts) {
  return require('./abort-coordinator').waitThenKill(mergePlans(plans).pids, opts);
}

module.exports = { SENTENCES, refusedSentence, planSignal, mergePlans, stopPlanned };
