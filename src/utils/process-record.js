/**
 * The user-level process record: every process amicus starts and may later signal on an abort (a
 * session's own process, a resumed session's, a fan-out's, a council run's, a fan-out's own engine, the
 * CLI child the MCP server starts) is recorded here, under the user-level amicus folder
 * (config.js :: getConfigDir, the same folder as the cross-project session index), never under the
 * project. An abort signals only a pid found here (utils/abort-signal.js); a pid read from a file inside
 * the project is never signalled.
 *
 * One small file per record, named by a hash of (physical project, kind, id), never by that text;
 * written to an exclusive-create temp file and renamed into place. The folder is created 0700 and judged
 * before every read (process-record-io.js). A record holds this machine's token (machine-token.js; no
 * token, nothing is recorded), this boot's identity (process-record-machine.js) and, on Linux, the
 * process's start time; "this boot" below means the same token and the same boot. At lookup (judgeProcess):
 *   overAge     not refreshed by its owner for MAX_AGE_MS (process-record-own.js :: heartbeat)  -> deleted
 *   unconfirmed another boot or machine as far as amicus can tell, a process with that id is alive  -> kept
 *   otherBoot   another boot or machine, no process with that id here                            -> kept
 *   gone        this boot, the process has exited                                                -> deleted
 *   mismatch    this boot, the pid now belongs to another process (Linux start time)              -> deleted
 *   ok          this boot, alive, matching                                                       -> kept
 * Only `ok` is ever signalled. Prune (process-record-prune.js) deletes by the same rule.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const io = require('./process-record-io');
const machine = require('./process-record-machine');
const own = require('./process-record-own');
const prune = require('./process-record-prune');

const DIRNAME = 'process-records';
const KINDS = Object.freeze(['session', 'resume', 'wave', 'wave-engine', 'council']);
// A record not refreshed by its owner for this long is over-age. The owner refreshes it every few minutes
// while it runs, so a live run never reaches it unless its process is wedged for a day; a run that does
// is still marked aborted by `abort` (and stops itself at its next check of the mark), but is not signalled.
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const DELETE_STATES = new Set(['overAge', 'gone', 'mismatch']);
const WARNED = Symbol.for('amicus.processRecord.warned');

/** @returns {string} the record folder, under the user-level amicus folder (AMICUS_CONFIG_DIR honoured). */
function recordsDir() { return path.join(require('./config').getConfigDir(), DIRNAME); }

/** The project's physical path, in the session index's canonical spelling. */
function physicalProject(project) {
  const { canonicalProjectPath } = require('./project-path');
  try { return canonicalProjectPath(require('./trusted-real').trustedRealpath(project)); } catch {
    return canonicalProjectPath(path.resolve(String(project)));
  }
}

function fileName(physical, kind, id) {
  return `${crypto.createHash('sha256').update(`v4\0${physical}\0${kind}\0${id}`).digest('hex').slice(0, 40)}.json`;
}

/** @returns {string} where the record for (project, kind, id) lives */
function recordFilePath(project, kind, id) { return path.join(recordsDir(), fileName(physicalProject(project), kind, id)); }

/** The injected seams (tests), defaulted. */
function seams(deps = {}) {
  return {
    fs: deps.fs || fs,
    kill: deps.kill || ((p) => process.kill(p, 0)), // a probe by construction: signal 0, whatever is asked
    readStart: deps.readStart || ((pid) => io.readStartIdentity(pid, deps)),
    bootId: deps.bootId || (() => io.readBootId(deps)),
    bootTime: deps.bootTime || machine.DEFAULTS.bootTime,
    uptime: deps.uptime || machine.DEFAULTS.uptime,
    hostname: deps.hostname || machine.DEFAULTS.hostname,
    token: deps.token || (() => require('./machine-token').machineToken()),
    now: deps.now || Date.now,
    platform: deps.platform || process.platform,
    ioDeps: { fs: deps.fs, platform: deps.platform, getuid: deps.getuid },
    guardDeps: deps.realHomedir ? { homedir: deps.realHomedir } : {}, // tests only: a fake account home
  };
}

const validId = (id) => typeof id === 'string' && id.length > 0 && id.length <= 256;

/** Create the folder 0700 (tightening a loose mode on a folder this user owns), then judge it. */
function ensureFolder(s) {
  const dir = recordsDir();
  if (require('./test-write-guard').isTestWriteToRealUserFolder(dir, s.guardDeps)) { return null; } // a test run never writes the real folder
  s.fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  let j = io.judgeFolder(dir, s.ioDeps);
  if (j.reason === 'mode') { try { s.fs.chmodSync(dir, 0o700); } catch { /* judged again below */ } j = io.judgeFolder(dir, s.ioDeps); }
  return j.ok ? dir : null;
}

/** Write a record object to `file`: an exclusive-create temp file, renamed into place. */
function writeRecordFile(s, file, obj) {
  if (require('./test-write-guard').isTestWriteToRealUserFolder(file, s.guardDeps)) { throw new Error('test run: real record folder'); }
  const tmp =path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`);
  try {
    s.fs.writeFileSync(tmp, JSON.stringify(obj), { flag: 'wx', mode: 0o600 });
    require('./atomic-write').renameRetrying(tmp, file);
  } catch (err) { try { s.fs.unlinkSync(tmp); } catch { /* gone */ } throw err; }
}

/**
 * Record a process. Best-effort: false when nothing was written (an abort then sends no signal for it;
 * the callers say so when the run starts: recordOwn, recordStarted).
 * @param {{kind: string, id: string, project: string, pid: number, removeAtExit?: boolean}} r
 *   `removeAtExit`: this process owns the record (it is, or started, the process): it refreshes it and
 *   removes it when the run ends or this process exits (process-record-own.js)
 * @param {object} [deps] tests only (see seams)
 * @returns {boolean}
 */
function recordProcess({ kind, id, project, pid, removeAtExit = false }, deps) {
  const { isProbeablePid } = require('./abort-coordinator');
  if (!KINDS.includes(kind) || !validId(id) || !isProbeablePid(pid) || !project) { return false; }
  const s = seams(deps);
  const { logger } = require('./logger');
  try {
    const dir = ensureFolder(s);
    if (!dir) { return false; }
    const physical = physicalProject(project);
    const file = path.join(dir, fileName(physical, kind, id));
    const here = machine.currentMachine(s);
    if (here.token === null) { return false; } // no machine token: nothing this record could later be confirmed by
    const start = s.readStart(pid);
    if (start === null && s.platform === 'linux') { logger.warn('Process start identity unreadable; the record holds none', { kind }); }
    const at = new Date(s.now()).toISOString();
    writeRecordFile(s, file, { v: 4, pid, kind, id, project: physical, recordedAt: at, seenAt: at, start, ...here });
    if (removeAtExit) { own.noteOwn(file, { pid, kind, id, project }); }
    prune.maybePrune(s, dir);
    return true;
  } catch (err) {
    logger.debug('Process record not written', { kind, error: err && err.code });
    return false;
  }
}

/** Rewrite an existing own record with `seenAt` = now (process-record-own.js :: heartbeatOwnRecords). */
function refreshRecord(file, record, deps) {
  const s = seams(deps);
  try { writeRecordFile(s, file, { ...record, seenAt: new Date(s.now()).toISOString() }); } catch { /* next beat */ }
}

/** Say once per process, on stderr, that a run's process could not be recorded (utils/abort-signal.js). */
function warnNotRecorded() {
  if (process[WARNED]) { return; }
  process[WARNED] = true;
  process.stderr.write(`Warning: ${require('./abort-signal').SENTENCES.unrecorded}\n`);
}

/** Record THIS process (its own pid); refreshed while it runs, removed when its run ends. Warns on failure. */
function recordOwn(kind, id, project, deps) {
  const ok = recordProcess({ kind, id, project, pid: process.pid, removeAtExit: true }, deps);
  if (!ok) { warnNotRecorded(); }
  return ok;
}

/**
 * Record a process this one started, by the pid its start returned (`removeAtExit` when this process
 * owns it, e.g. a wave's engine). A failure is said on stderr, or, when `child` is given (an MCP-started
 * CLI child), on that child's notice (mcp-debug-log.js :: logNoticeBlocks).
 */
function recordStarted(kind, id, project, pid, { child = null, removeAtExit = false } = {}) {
  const ok = recordProcess({ kind, id, project, pid, removeAtExit });
  if (!ok && child) {
    const n = require('./abort-signal').SENTENCES.unrecorded;
    child.logNotice = typeof child.logNotice === 'string' ? `${child.logNotice} ${n}` : n;
  } else if (!ok) { warnNotRecorded(); }
  return ok;
}

/** The record names what was asked for, in this format (this process may be named: abort-signal.js says so). */
function matches(r, physical, kind, id) {
  const { isProbeablePid } = require('./abort-coordinator');
  const time = (t) => typeof t === 'string' && Number.isFinite(Date.parse(t));
  return r.v === 4 && r.kind === kind && r.id === id && r.project === physical && isProbeablePid(r.pid)
    && (r.start === null || typeof r.start === 'string') && time(r.recordedAt) && time(r.seenAt)
    && (r.bootId === null || typeof r.bootId === 'string') && Number.isFinite(r.boot) && Number.isFinite(r.uptime)
    && typeof r.host === 'string' && (r.token === null || typeof r.token === 'string');
}

/** One of the states in the module comment. */
function judgeProcess(r, s) {
  if (s.now() - Date.parse(r.seenAt) > MAX_AGE_MS) { return 'overAge'; }
  const alive = require('./abort-coordinator').isAlive(r.pid, s.kill);
  if (!machine.sameBoot(r, machine.currentMachine(s))) { return alive ? 'unconfirmed' : 'otherBoot'; }
  if (!alive) { return 'gone'; }
  if (typeof r.start === 'string' && s.readStart(r.pid) !== r.start) { return 'mismatch'; }
  return 'ok';
}

/**
 * Look up the record for (project, kind, id).
 * @param {{project: string, kind: string, id: string}} q
 * @param {object} [deps] tests only (see seams)
 * @returns {{state: 'ok', pid: number}|{state: 'none'|'overAge'|'unconfirmed'|'otherBoot'|'gone'|'mismatch'}|{state: 'refused', reason: string}}
 *   `none`: no record here; `refused`: the folder or the record could not be judged safe (a
 *   process-record-io.js REASONS key); the rest as in the module comment
 */
function lookupRecord({ project, kind, id }, deps) {
  const s = seams(deps);
  const dir = recordsDir();
  const folder = io.judgeFolder(dir, s.ioDeps);
  if (folder.missing) { return { state: 'none' }; }
  if (!folder.ok) { return { state: 'refused', reason: folder.reason }; }
  const physical = physicalProject(project);
  const file = path.join(dir, fileName(physical, kind, id));
  const r = io.readRecordFile(file, s.ioDeps);
  if (r.missing) { return { state: 'none' }; }
  if (r.reason) { return { state: 'refused', reason: r.reason }; }
  if (!matches(r.record, physical, kind, id)) { return { state: 'refused', reason: 'malformed' }; }
  const state = judgeProcess(r.record, s);
  if (state === 'ok') { return { state, pid: r.record.pid }; }
  if (DELETE_STATES.has(state)) { try { s.fs.unlinkSync(file); } catch { /* gone */ } }
  return { state };
}

module.exports = {
  KINDS, MAX_AGE_MS, DELETE_STATES, MAX_RECORDS: prune.MAX_RECORDS, PRUNE_INTERVAL_MS: prune.PRUNE_INTERVAL_MS,
  recordsDir, physicalProject, recordFilePath, seams, matches, judgeProcess, refreshRecord,
  recordProcess, recordOwn, recordStarted, lookupRecord,
  pruneRecords: prune.pruneRecords, heartbeatOwnRecords: own.heartbeatOwnRecords, recordResume: own.recordResume,
  removeOwnRecord: own.removeOwnRecord, removeOwnRecords: own.removeOwnRecords,
};
