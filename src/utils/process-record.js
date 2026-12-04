/**
 * The user-level process record: every process amicus starts and may later signal on an abort (a
 * session's own process, a fan-out's, a council run's, a fan-out's own engine, the CLI child the MCP
 * server starts) is recorded here, under the user-level amicus folder (config.js :: getConfigDir, the
 * same folder as the cross-project session index), never under the project. An abort signals only a pid
 * found here (utils/abort-signal.js); a pid read from a file inside the project is never signalled.
 *
 * One small file per record, named by a hash of (physical project, kind, id), never by that text;
 * written to an exclusive-create temp file and renamed into place. The folder is created 0700 and judged
 * before every read (process-record-io.js). A record also holds the machine's boot time and host name.
 * At lookup a record is:
 *   gone     when it was made on another host or another boot (beyond BOOT_TOLERANCE_MS), or its
 *            process no longer exists;
 *   overAge  when it is older than MAX_AGE_MS (whatever its process);
 *   mismatch when the start identity recorded on Linux (process-record-io.js :: readStartIdentity) no
 *            longer matches the process now holding the pid.
 * Each of these is removed when seen. A process that recorded itself removes its record when its run
 * ends (removeOwnRecord: a fan-out leg, a sub-wave) or when it exits; a record left by a hard kill is
 * removed by the next lookup or prune. Prune runs on a record write at most once per PRUNE_INTERVAL_MS
 * and removes only gone, mismatched, over-age or malformed records; past MAX_RECORDS live ones it
 * removes nothing and logs one warning.
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const io = require('./process-record-io');

const DIRNAME = 'process-records';
const KINDS = Object.freeze(['session', 'wave', 'wave-engine', 'council']);
// The longest run amicus bounds: a council chain of about ten sequential waves at a per-leg timeout of
// about two hours, or a working day in one interactive session. A run older than this is still marked
// aborted by `abort` (and stops itself at its next check of the mark); amicus no longer signals it.
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
// Boot time is derived as now - os.uptime(). os.uptime() has whole-second resolution on Windows and
// macOS, and a later reading moves with any wall-clock step; 5 s covers the rounding with room, and is
// shorter than any real restart (shutdown, firmware and OS start take longer), so a new boot never
// reads as the old one. A wall-clock step larger than this reads as another boot: no signal (fails safe).
const BOOT_TOLERANCE_MS = 5000;
const MAX_RECORDS = 512;
const PRUNE_INTERVAL_MS = 10 * 60 * 1000;
const STAMP = '.pruned';
const NAME_RE = /^[0-9a-f]{40}\.json$/;
const OWN = Symbol.for('amicus.processRecord.own');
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
  return `${crypto.createHash('sha256').update(`v2\0${physical}\0${kind}\0${id}`).digest('hex').slice(0, 40)}.json`;
}

/** @returns {string} where the record for (project, kind, id) lives */
function recordFilePath(project, kind, id) { return path.join(recordsDir(), fileName(physicalProject(project), kind, id)); }

/** This machine's boot time in ms since the epoch, from the wall clock and os.uptime(). */
function bootTime() { return Math.round(Date.now() - os.uptime() * 1000); }

function seams(deps = {}) {
  return {
    fs: deps.fs || fs,
    kill: deps.kill || ((p) => process.kill(p, 0)), // a probe by construction: signal 0, whatever is asked
    readStart: deps.readStart || ((pid) => io.readStartIdentity(pid, deps)),
    now: deps.now || Date.now,
    bootTime: deps.bootTime || bootTime,
    hostname: deps.hostname || (() => os.hostname()),
    platform: deps.platform || process.platform,
    ioDeps: { fs: deps.fs, platform: deps.platform, getuid: deps.getuid },
  };
}

const validId = (id) => typeof id === 'string' && id.length > 0 && id.length <= 256;

/** Create the folder 0700 (tightening a loose mode on a folder this user owns), then judge it. */
function ensureFolder(s) {
  const dir = recordsDir();
  s.fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  let j = io.judgeFolder(dir, s.ioDeps);
  if (j.reason === 'mode') { try { s.fs.chmodSync(dir, 0o700); } catch { /* judged again below */ } j = io.judgeFolder(dir, s.ioDeps); }
  return j.ok ? dir : null;
}

function removeFile(s, file) { try { s.fs.unlinkSync(file); return true; } catch { return false; } }

/**
 * Record a process. Best-effort: false when nothing was written (an abort then sends no signal for it;
 * the callers say so when the run starts: recordOwn, recordStarted).
 * @param {{kind: string, id: string, project: string, pid: number, removeAtExit?: boolean}} r
 *   `removeAtExit`: this process removes the record when it exits (it started or is the process)
 * @param {object} [deps] tests only: {fs, kill, readStart, now, bootTime, hostname, platform, getuid}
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
    const start = s.readStart(pid);
    if (start === null && s.platform === 'linux') { logger.warn('Process start identity unreadable; the record holds none', { kind }); }
    const body = JSON.stringify({ v: 2, pid, kind, id, project: physical, recordedAt: new Date(s.now()).toISOString(),
      start, boot: s.bootTime(), host: s.hostname() });
    const tmp = path.join(dir, `.${path.basename(file)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`);
    try {
      s.fs.writeFileSync(tmp, body, { flag: 'wx', mode: 0o600 }); // exclusive create
      require('./atomic-write').renameRetrying(tmp, file);
    } catch (err) { removeFile(s, tmp); throw err; }
    if (removeAtExit) { ownRecords().set(file, pid); }
    maybePrune(s, dir);
    return true;
  } catch (err) {
    logger.debug('Process record not written', { kind, error: err && err.code });
    return false;
  }
}

/** Say once per process, on stderr, that a run's process could not be recorded (utils/abort-signal.js). */
function warnNotRecorded() {
  if (process[WARNED]) { return; }
  process[WARNED] = true;
  process.stderr.write(`Warning: ${require('./abort-signal').SENTENCES.unrecorded}\n`);
}

/** Record THIS process (its own pid); removed when its run ends or this process exits. Warns on failure. */
function recordOwn(kind, id, project, deps) {
  const ok = recordProcess({ kind, id, project, pid: process.pid, removeAtExit: true }, deps);
  if (!ok) { warnNotRecorded(); }
  return ok;
}

/**
 * Record a process this one started, by the pid its start returned (`removeAtExit` when this process
 * outlives it only as its owner, e.g. a wave's engine). A failure is said on stderr, or, when `child` is
 * given (an MCP-started CLI child), on that child's notice (mcp-debug-log.js :: logNoticeBlocks).
 */
function recordStarted(kind, id, project, pid, { child = null, removeAtExit = false } = {}) {
  const ok = recordProcess({ kind, id, project, pid, removeAtExit });
  if (!ok && child) {
    const n = require('./abort-signal').SENTENCES.unrecorded;
    child.logNotice = typeof child.logNotice === 'string' ? `${child.logNotice} ${n}` : n;
  } else if (!ok) { warnNotRecorded(); }
  return ok;
}

/** The records this process will remove at exit (one exit listener per process). */
function ownRecords() {
  if (!process[OWN]) {
    process[OWN] = new Map();
    process.on('exit', removeOwnRecords);
  }
  return process[OWN];
}

/**
 * Remove `file` when it still names `pid`. The file is first moved aside (an atomic rename), so a record
 * renamed into place meanwhile is never the one removed; a record found not to be ours goes back unless
 * a newer one has landed.
 */
function removeIfOurs(file, pid) {
  const aside = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`);
  try { fs.renameSync(file, aside); } catch { return; } // already gone
  const r = io.readRecordFile(aside);
  if (!(r.record && r.record.pid === pid)) { try { fs.linkSync(aside, file); } catch { /* a newer record is in place */ } }
  try { fs.unlinkSync(aside); } catch { /* gone */ }
}

/** A run of this process ended (a fan-out leg, a sub-wave): remove its own record now, not at exit. */
function removeOwnRecord(kind, id, project) {
  const own = process[OWN];
  if (!own) { return; }
  const file = recordFilePath(project, kind, id);
  if (!own.has(file)) { return; }
  removeIfOurs(file, own.get(file));
  own.delete(file);
}

/** Remove every record this process wrote for removal at exit, unless another process has since replaced it. */
function removeOwnRecords() {
  const own = process[OWN];
  if (!own) { return; }
  for (const [file, pid] of own) { removeIfOurs(file, pid); }
  own.clear();
}

/** The record names what was asked for, in this format (this process may be named: abort-signal.js says so). */
function matches(rec, physical, kind, id) {
  const { isProbeablePid } = require('./abort-coordinator');
  return rec.v === 2 && rec.kind === kind && rec.id === id && rec.project === physical && isProbeablePid(rec.pid)
    && (rec.start === null || typeof rec.start === 'string') && typeof rec.recordedAt === 'string'
    && Number.isFinite(Date.parse(rec.recordedAt)) && Number.isFinite(rec.boot) && typeof rec.host === 'string';
}

/**
 * Is the recorded process still the one recorded? `gone`: another host, another boot, or no such process;
 * `overAge`: older than MAX_AGE_MS; `mismatch`: the Linux start identity differs; `ok` otherwise.
 */
function judgeProcess(rec, s) {
  if (rec.host !== s.hostname() || Math.abs(rec.boot - s.bootTime()) > BOOT_TOLERANCE_MS) { return 'gone'; }
  if (!require('./abort-coordinator').isAlive(rec.pid, s.kill)) { return 'gone'; }
  if (s.now() - Date.parse(rec.recordedAt) > MAX_AGE_MS) { return 'overAge'; }
  if (typeof rec.start === 'string' && s.readStart(rec.pid) !== rec.start) { return 'mismatch'; }
  return 'ok';
}

/**
 * Look up the record for (project, kind, id).
 * @param {{project: string, kind: string, id: string}} q
 * @param {object} [deps] tests only: {fs, kill, readStart, now, bootTime, hostname, platform, getuid}
 * @returns {{state: 'ok', pid: number}|{state: 'none'|'gone'|'overAge'|'mismatch'}|{state: 'refused', reason: string}}
 *   `none`: no record here; `gone`/`overAge`/`mismatch`: see judgeProcess (the record is removed);
 *   `refused`: the folder or the record could not be judged safe (a process-record-io.js REASONS key)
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
  if (state !== 'ok') { removeFile(s, file); return { state }; }
  return { state: 'ok', pid: r.record.pid };
}

/** Prune when the stamp says the last prune is older than PRUNE_INTERVAL_MS. Never throws. */
function maybePrune(s, dir) {
  const stamp = path.join(dir, STAMP);
  try {
    let last = NaN;
    try { if (s.fs.lstatSync(stamp).isFile()) { last = Number(s.fs.readFileSync(stamp, 'utf-8')); } } catch { /* no stamp yet */ }
    const now = s.now();
    if (Number.isFinite(last) && now >= last && now - last < PRUNE_INTERVAL_MS) { return; }
    s.fs.writeFileSync(stamp, String(now), { mode: 0o600 });
    pruneWith(s, dir);
  } catch { /* best-effort */ }
}

/**
 * Remove gone, mismatched, over-age and malformed records, and stale temp files. A record whose process is
 * alive and matches is never removed; past MAX_RECORDS of those, one warning is logged and nothing more
 * is removed. Liveness is probed with signal 0 on the RECORDED pid only.
 * @param {object} [deps] tests only
 * @returns {number} records removed
 */
function pruneRecords(deps) {
  const s = seams(deps);
  const dir = recordsDir();
  return io.judgeFolder(dir, s.ioDeps).ok ? pruneWith(s, dir) : 0;
}

function pruneWith(s, dir) {
  let removed = 0; let live = 0;
  for (const name of s.fs.readdirSync(dir)) {
    const file = path.join(dir, name);
    if (name.endsWith('.tmp')) {
      try { if (s.now() - s.fs.lstatSync(file).mtimeMs > 60 * 60 * 1000 && removeFile(s, file)) { removed += 1; } } catch { /* gone */ }
      continue;
    }
    if (!NAME_RE.test(name)) { continue; }
    const r = io.readRecordFile(file, s.ioDeps);
    if (r.missing) { continue; }
    const rec = r.record;
    const bad = !!r.reason || !matches(rec, rec.project, rec.kind, rec.id) || judgeProcess(rec, s) !== 'ok';
    if (bad) { if (removeFile(s, file)) { removed += 1; } } else { live += 1; }
  }
  if (live > MAX_RECORDS) { require('./logger').logger.warn('More live process records than expected; none removed', { live, max: MAX_RECORDS }); }
  return removed;
}

module.exports = {
  KINDS, MAX_AGE_MS, BOOT_TOLERANCE_MS, MAX_RECORDS, PRUNE_INTERVAL_MS,
  recordsDir, physicalProject, recordFilePath, bootTime, recordProcess, recordOwn, recordStarted,
  removeOwnRecord, removeOwnRecords, lookupRecord, pruneRecords,
};
