/**
 * What amicus_status says about a session between amicus_resume and the moment the child it started takes the session
 * over (sidecar/resume.js :: updateSessionStatus writes `running`, the child's pid and a new `resumedAt`). Until then
 * metadata.json holds the previous run's status, which must not be shown as the new run's: the session reads as
 * `running` while a child that has not taken it over is alive, and a child that ended before it did is reported as
 * `resumeFailed`, until a later resume of that session succeeds. This server's own resumes are kept in memory; one
 * another amicus server is starting is known by its launch record (mcp-launch-record.js).
 */
'use strict';

const path = require('path');

/**
 * Session directory -> the latest resume this server started: {resumedAt, failed}. `resumedAt` is the stored one from
 * before the spawn: once the stored one differs, a resume has taken the session over, this one or another.
 */
const resumes = new Map();

/** metadata.json through `readMeta`, or null when it cannot be read. */
function readOrNull(readMeta) { try { return readMeta(); } catch { return null; } }

/**
 * Start a resume's child and follow it until it exits.
 * @param {string} sessionDir
 * @param {() => object|null} readMeta reads the session's metadata.json. What it throws before the spawn is thrown on, and
 *   nothing is started: without the stored `resumedAt`, a resume that failed could not be told from one that worked
 * @param {() => {pid?: number, once?: Function, logNotice?: string}} start spawns the child; what it throws is thrown on
 * @returns {object} the child
 */
function startResume(sessionDir, readMeta, start) {
  const entry = { resumedAt: (readMeta() || {}).resumedAt, failed: null }; // before the spawn
  const child = start();
  if (!child || typeof child.pid !== 'number' || typeof child.once !== 'function') { return child; }
  const log = child.logNotice ? '' : ` The reason is in its log: ${path.join(sessionDir, 'debug.log')}`; // logNotice: no log was opened
  resumes.set(sessionDir, entry);
  child.once('exit', (code, signal) => {
    if (resumes.get(sessionDir) !== entry) { return; } // a later resume of this session is followed instead
    const meta = readOrNull(readMeta);
    if (meta && meta.resumedAt !== entry.resumedAt) { resumes.delete(sessionDir); return; }
    entry.failed = `The last resume of this session did not start: its process ended (${signal ? `signal ${signal}` : `exit code ${code}`}) `
      + 'before it took the session over. The status and result shown are from an earlier run, not from this resume. '
      + `Read them before you call amicus_resume again.${log}`;
  });
  return child;
}

/**
 * The pids of the live children recorded as started for a session. Read BEFORE metadata.json: a child removes its
 * launch record only after it has written the metadata, so a record that is gone means the metadata is the child's.
 * @returns {number[]}
 */
function launchedPids(project, id) {
  try {
    const owner = require('./utils/session-path').sessionOwnerProject(project, id);
    return require('./utils/process-record').lookupAll({ project: owner, id })
      .filter((r) => r.kind === 'launch' && r.state === 'ok').map((r) => r.pid);
  } catch { return []; }
}

/**
 * @param {string} sessionDir
 * @param {object} metadata a session's metadata.json (never a wave's)
 * @param {number[]} launched launchedPids, read before `metadata`
 * @returns {{starting: boolean, resumeFailed?: string}} `starting`: a resume's child is alive and has not taken the
 *   session over. The metadata of a start or continue names its own child, so their launch records never say so.
 */
function resumeState(sessionDir, metadata, launched) {
  const own = resumes.get(sessionDir);
  const untaken = !!own && own.resumedAt === metadata.resumedAt; // no resume has taken the session over since
  if ((untaken && !own.failed) || launched.some((pid) => pid !== metadata.pid)) { return { starting: true }; }
  return untaken ? { starting: false, resumeFailed: own.failed } : { starting: false };
}

/** The metadata as status shows it while a resume is starting: running, with nothing of the previous run's end. */
function startingView(metadata) {
  const view = { ...metadata, status: 'running' };
  for (const k of ['pid', 'reason', 'completedAt', 'abortedAt', 'crashedAt', 'lateError']) { delete view[k]; }
  return view;
}

module.exports = { startResume, launchedPids, resumeState, startingView };
