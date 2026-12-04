/**
 * The user-level process record: every process amicus starts and may later signal on an abort (a
 * session's own process, a fan-out's, a council run's, a fan-out's own engine, the CLI child the MCP
 * server starts) is recorded here, under the user-level amicus folder (config.js :: getConfigDir, the
 * same folder as the cross-project session index), never under the project. An abort signals only a pid
 * found here (utils/abort-signal.js); a pid read from a file inside the project is never signalled.
 *
 * One small file per record, named by a hash of (physical project, kind, id), never by that text;
 * written to an exclusive-create temp file and renamed into place. The folder is created 0700 and judged
 * before every read (process-record-io.js). A record whose process is gone, or whose start identity no
 * longer matches (Linux only; see process-record-io.js :: readStartIdentity), is removed when seen.
 * A process that recorded itself removes its record when it exits; a record left by a process that did
 * not get to (a hard kill) is removed by the next lookup or prune. Prune runs on a record write at most
 * once per PRUNE_INTERVAL_MS and keeps the folder at MAX_RECORDS records younger than MAX_AGE_MS.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const io = require('./process-record-io');

const DIRNAME = 'process-records';
const KINDS = Object.freeze(['session', 'wave', 'wave-engine', 'council']);
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_RECORDS = 512;
const PRUNE_INTERVAL_MS = 10 * 60 * 1000;
const STAMP = '.pruned';
const NAME_RE = /^[0-9a-f]{40}\.json$/;
const OWN = Symbol.for('amicus.processRecord.own');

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
  return `${crypto.createHash('sha256').update(`v1\0${physical}\0${kind}\0${id}`).digest('hex').slice(0, 40)}.json`;
}

/** @returns {string} where the record for (project, kind, id) lives */
function recordFilePath(project, kind, id) { return path.join(recordsDir(), fileName(physicalProject(project), kind, id)); }

function seams(deps = {}) {
  return {
    fs: deps.fs || fs,
    kill: deps.kill || ((p) => process.kill(p, 0)), // a probe by construction: signal 0, whatever is asked
    readStart: deps.readStart || ((pid) => io.readStartIdentity(pid, deps)),
    now: deps.now || Date.now,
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
 * Record a process. Best-effort: false when nothing was written (an abort then sends no signal for it).
 * @param {{kind: string, id: string, project: string, pid: number, removeAtExit?: boolean}} r
 *   `removeAtExit`: this process removes the record when it exits (it started or is the process)
 * @param {object} [deps] tests only: {fs, kill, readStart, now, platform, getuid}
 * @returns {boolean}
 */
function recordProcess({ kind, id, project, pid, removeAtExit = false }, deps) {
  const { isProbeablePid } = require('./abort-coordinator');
  if (!KINDS.includes(kind) || !validId(id) || !isProbeablePid(pid) || !project) { return false; }
  const s = seams(deps);
  try {
    const dir = ensureFolder(s);
    if (!dir) { return false; }
    const physical = physicalProject(project);
    const file = path.join(dir, fileName(physical, kind, id));
    const body = JSON.stringify({ v: 1, pid, kind, id, project: physical, recordedAt: new Date(s.now()).toISOString(), start: s.readStart(pid) });
    const tmp = path.join(dir, `.${path.basename(file)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`);
    try {
      s.fs.writeFileSync(tmp, body, { flag: 'wx', mode: 0o600 }); // exclusive create
      require('./atomic-write').renameRetrying(tmp, file);
    } catch (err) { removeFile(s, tmp); throw err; }
    if (removeAtExit) { ownRecords().set(file, pid); }
    maybePrune(s, dir);
    return true;
  } catch (err) {
    require('./logger').logger.debug('Process record not written', { kind, error: err && err.code });
    return false;
  }
}

/** Record THIS process (its own pid); the record is removed when this process exits. */
function recordOwn(kind, id, project, deps) {
  return recordProcess({ kind, id, project, pid: process.pid, removeAtExit: true }, deps);
}

/** The records this process will remove at exit (one exit listener per process). */
function ownRecords() {
  if (!process[OWN]) {
    process[OWN] = new Map();
    process.on('exit', removeOwnRecords);
  }
  return process[OWN];
}

/** Remove every record this process wrote for removal at exit, unless another process has since replaced it. */
function removeOwnRecords() {
  const own = process[OWN];
  if (!own) { return; }
  for (const [file, pid] of own) {
    const r = io.readRecordFile(file);
    if (r.record && r.record.pid === pid) { try { fs.unlinkSync(file); } catch { /* already gone */ } }
  }
  own.clear();
}

/** The record names what was asked for, with a process-id shape (this process may be named: abort-signal.js says so). */
function matches(rec, physical, kind, id) {
  const { isProbeablePid } = require('./abort-coordinator');
  return rec.v === 1 && rec.kind === kind && rec.id === id && rec.project === physical && isProbeablePid(rec.pid)
    && (rec.start === null || typeof rec.start === 'string') && typeof rec.recordedAt === 'string';
}

/** Is the recorded process still the one recorded: alive, and (where an identity was recorded) the same start. */
function stillTheProcess(rec, s) {
  if (!require('./abort-coordinator').isAlive(rec.pid, s.kill)) { return false; }
  return typeof rec.start !== 'string' || s.readStart(rec.pid) === rec.start;
}

/**
 * Look up the record for (project, kind, id).
 * @param {{project: string, kind: string, id: string}} q
 * @param {object} [deps] tests only: {fs, kill, readStart, platform, getuid}
 * @returns {{state: 'ok', pid: number}|{state: 'none'}|{state: 'gone'}|{state: 'refused', reason: string}}
 *   `none`: never recorded; `gone`: recorded, but that process has ended (the record is removed);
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
  if (!stillTheProcess(r.record, s)) { removeFile(s, file); return { state: 'gone' }; }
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
 * Remove records whose process is gone, malformed records, records past MAX_AGE_MS, and then the oldest
 * beyond MAX_RECORDS. Liveness is probed with signal 0 on the RECORDED pid only.
 * @param {object} [deps] tests only
 * @returns {number} records removed
 */
function pruneRecords(deps) {
  const s = seams(deps);
  const dir = recordsDir();
  return io.judgeFolder(dir, s.ioDeps).ok ? pruneWith(s, dir) : 0;
}

function pruneWith(s, dir) {
  let removed = 0; const keep = [];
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
    const at = rec && typeof rec.recordedAt === 'string' ? Date.parse(rec.recordedAt) : NaN;
    const bad = !!r.reason || !Number.isFinite(at) || !require('./abort-coordinator').isProbeablePid(rec.pid)
      || s.now() - at > MAX_AGE_MS || !stillTheProcess(rec, s);
    if (bad) { if (removeFile(s, file)) { removed += 1; } } else { keep.push({ file, at }); }
  }
  keep.sort((a, b) => a.at - b.at);
  for (const k of keep.slice(0, Math.max(0, keep.length - MAX_RECORDS))) { if (removeFile(s, k.file)) { removed += 1; } }
  return removed;
}

module.exports = {
  KINDS, MAX_AGE_MS, MAX_RECORDS, PRUNE_INTERVAL_MS,
  recordsDir, physicalProject, recordFilePath, recordProcess, recordOwn, removeOwnRecords, lookupRecord, pruneRecords,
};
