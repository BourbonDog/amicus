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

/** Session directory -> the latest resume this server started: {pid, resumedAt, failed}. */
const resumes = new Map();

/**
 * Follow a resume's child until it exits. Call it right after the spawn, before the launch record is written.
 * @param {string} sessionDir
 * @param {{pid?: number, once?: Function, logNotice?: string}} child the spawn handle
 * @param {() => object|null} readMeta reads the session's metadata.json
 */
function trackResume(sessionDir, child, readMeta) {
  if (!child || typeof child.pid !== 'number' || typeof child.once !== 'function') { return; }
  const read = () => { try { return readMeta() || {}; } catch { return {}; } };
  const log = child.logNotice ? '' : ` The reason is in its log: ${path.join(sessionDir, 'debug.log')}`; // logNotice: no log was opened
  const entry = { pid: child.pid, resumedAt: read().resumedAt, failed: null };
  resumes.set(sessionDir, entry);
  child.once('exit', (code, signal) => {
    if (resumes.get(sessionDir) !== entry) { return; } // a later resume of this session is followed instead
    const meta = read();
    if (tookOver(entry, meta)) { resumes.delete(sessionDir); return; }
    entry.resumedAt = meta.resumedAt;
    entry.failed = `The last resume of this session did not start: its process ended (${signal ? `signal ${signal}` : `exit code ${code}`}) `
      + `before it took the session over. The status and result shown are from the run before it. To try again, call amicus_resume.${log}`;
  });
}

/** The child wrote the metadata. `resumedAt` too: a new child can be given the pid the previous run had. */
function tookOver(entry, meta) { return meta.pid === entry.pid && meta.resumedAt !== entry.resumedAt; }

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
  if (own && !own.failed && !tookOver(own, metadata)) { return { starting: true }; }
  if (launched.some((pid) => pid !== metadata.pid)) { return { starting: true }; }
  // A later `resumedAt` than the one at the failure: a resume has succeeded since.
  return own && own.failed && own.resumedAt === metadata.resumedAt ? { starting: false, resumeFailed: own.failed } : { starting: false };
}

/** The metadata as status shows it while a resume is starting: running, with nothing of the previous run's end. */
function startingView(metadata) {
  const view = { ...metadata, status: 'running' };
  for (const k of ['pid', 'reason', 'completedAt', 'abortedAt', 'crashedAt', 'lateError']) { delete view[k]; }
  return view;
}

module.exports = { trackResume, launchedPids, resumeState, startingView };
