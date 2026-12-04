/**
 * The records this process wrote about itself (utils/process-record.js :: recordOwn) or about a process
 * it owns (a wave's engine; an MCP-started child, until the child records itself): it refreshes them while it runs (a heartbeat, so the age limit counts from
 * when the owner was last seen, not from when the run started), removes each when that run ends
 * (removeOwnRecord: a fan-out leg, a sub-wave) and the rest when it exits. It never touches a record
 * another process has since written under the same key.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const io = require('./process-record-io');

const OWN = Symbol.for('amicus.processRecord.own');
const HEARTBEAT_MS = 5 * 60 * 1000;

const rec = () => require('./process-record');

/** The own records (file -> {pid, kind, id, project}); the first call installs the exit step and the heartbeat. */
function ownRecords() {
  if (!process[OWN]) {
    process[OWN] = new Map();
    process.on('exit', removeOwnRecords);
    const t = setInterval(() => { try { heartbeatOwnRecords(); } catch { /* best-effort */ } }, HEARTBEAT_MS);
    if (typeof t.unref === 'function') { t.unref(); }
  }
  return process[OWN];
}

/** Note a record this process owns. */
function noteOwn(file, entry) { ownRecords().set(file, entry); }

/**
 * Refresh `seenAt` on every own record that still names the pid it was written with.
 * @param {object} [deps] tests only (process-record.js seams)
 */
function heartbeatOwnRecords(deps) {
  const own = process[OWN];
  if (!own) { return; }
  const kill = (deps && deps.kill) || ((p) => process.kill(p, 0)); // a probe by construction
  const readStart = (deps && deps.readStart) || ((pid) => io.readStartIdentity(pid, deps));
  for (const [file, e] of own) {
    if (e.stopped) { continue; }
    const r = io.readRecordFile(file);
    if (!(r.record && r.record.pid === e.pid)) { continue; } // gone, or replaced by another process: not ours to refresh
    // A process owned on behalf of another (a wave's engine, an MCP-started child) is refreshed only while it
    // is alive and, where the platform gives one (Linux), still has its recorded start time; once it is seen
    // gone or changed, never again (its record is then left to lookup and prune).
    if (e.pid !== process.pid) {
      const same = typeof r.record.start !== 'string' || readStart(e.pid) === r.record.start;
      if (!require('./abort-coordinator').isAlive(e.pid, kill) || !same) { e.stopped = true; continue; }
    }
    rec().refreshRecord(file, r.record, deps); // a new file renamed over it, re-checked just before the rename
  }
}

/** Stop owning a record (its process has ended and the record is gone or someone else's). */
function forget(file) { const own = process[OWN]; if (own) { own.delete(file); } }

/** A private temp name beside `file` (the prune removes a stale one after an hour). */
function asideOf(file) {
  return path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`);
}

/**
 * Remove `file` when it still names `pid`. A record that is not ours is left where it is. Ours is first
 * moved aside (an atomic rename) and read again, so a record renamed into place between the first read
 * and the move goes back (unless a newer one has landed) instead of being removed.
 */
function removeIfOurs(file, pid) {
  const first = io.readRecordFile(file);
  if (!(first.record && first.record.pid === pid)) { return; }
  const aside = asideOf(file);
  try { fs.renameSync(file, aside); } catch { return; } // already gone
  const r = io.readRecordFile(aside);
  if (!(r.record && r.record.pid === pid)) { try { fs.linkSync(aside, file); } catch { /* a newer record is in place */ } }
  try { fs.unlinkSync(aside); } catch { /* gone */ }
}

/** A run of this process ended (a fan-out leg, a sub-wave): remove its own record now, not at exit. */
function removeOwnRecord(kind, id, project) {
  const own = process[OWN];
  if (!own) { return; }
  const file = rec().recordFilePath(project, kind, id);
  if (!own.has(file)) { return; }
  removeIfOurs(file, own.get(file).pid);
  own.delete(file);
}

/** Remove every record this process owns, unless another process has since replaced it. */
function removeOwnRecords() {
  const own = process[OWN];
  if (!own) { return; }
  for (const [file, e] of own) { removeIfOurs(file, e.pid); }
  own.clear();
}

/**
 * A resumed session records itself. When the session's record still names a process (the original, or a
 * process amicus cannot confirm), the resume does not replace it: it records itself under its own key
 * (kind `resume`), and an abort of the session stops both recorded processes (abort-process.js :: plansFor).
 * @returns {'session'|'resume'} the kind recorded
 */
function recordResume(taskId, project, deps) {
  const found = rec().lookupRecord({ project, kind: 'session', id: taskId }, deps);
  // none: no record; gone, mismatch, overAge: the lookup has just removed it; ok naming this process: our own.
  const free = ['none', 'gone', 'mismatch', 'overAge'].includes(found.state) || (found.state === 'ok' && found.pid === process.pid);
  const kind = free ? 'session' : 'resume';
  rec().recordOwn(kind, taskId, project, deps);
  return kind;
}

module.exports = { HEARTBEAT_MS, ownRecords, noteOwn, forget, heartbeatOwnRecords, removeIfOurs, removeOwnRecord, removeOwnRecords, recordResume };
