/**
 * @module utils/engine-lock
 * Stale-aware single-flight lock for the engine self-heal (report #2).
 *
 * Only one process may copy the opencode engine into a given install at a time:
 * the report saw multiple live MCP processes, so two could self-heal the SAME
 * npx-cache copy at once and a leg could spawn a half-written opencode.exe. The
 * lock is a file in the OS temp dir keyed by the destination pkgDir, recording
 * the holder PID + timestamp so a LATER caller can detect and STEAL a lock
 * orphaned by a killed/crashed repair rather than wedging every future repair.
 * Mirrors src/sidecar/electron-lock.js (kept separate so the shipped GUI heal is
 * never touched).
 *
 * The engine preparation's lock (engine-prepare-lock.js :: takeFolderLock) is the same lock taken with `beatMs`
 * (B-ENG-10 (b)): it also records `beat` and a random `nonce`, its holder rewrites `at` every beat, and it is stale
 * once `at` is more than STALE_BEATS beats old whatever its pid, so a process id another process reused no longer
 * holds it. A refresh or a release acts only on a lock that holds the holder's own nonce, but a release checks the
 * nonce and then removes the file by path, so a successor's lock made in the instant between the two can still go.
 * A lock without `beat` is judged as it always was.
 */

'use strict';

const fsDefault = require('fs');
const path = require('path');
const os = require('os');

/** A real engine copy (a few tens of MB) finishes well within this. */
const STALE_MS = 15 * 60 * 1000;

/**
 * How long an empty or unparseable lock counts as one being created: acquireRepairLock's exclusive create
 * makes the file an instant before its JSON is in it, and a contender in that instant must not take it.
 * A heartbeat's in-place rewrite (refresh) caught mid-write is covered the same way.
 */
const CREATE_GRACE_MS = 10 * 1000;

/** A lock with a `beat` is stale once its `at` is more than this many beats old, whatever its pid. */
const STALE_BEATS = 4;

/** Temp-dir lockfile path, keyed by the destination install dir. */
function lockPathFor(pkgDir) {
  const key = require('crypto').createHash('sha1').update(pkgDir).digest('hex').slice(0, 16);
  return path.join(os.tmpdir(), `amicus-engine-repair-${key}.lock`);
}

/** 'absent' for a file that is gone (ENOENT), 'live' for one that is there but could not be read or stat'ed. */
const failedRead = (err) => (err && err.code === 'ENOENT' ? 'absent' : 'live');

/**
 * The state of a lockfile, from one read (B-ENG-10 (b), (c)). 'absent': it is gone (ENOENT), so a lock released
 * while being read is not live. 'live': it cannot be read for another reason (isStaleLock never counted that stale), or
 * it is a live holder's. 'stale': it predates STALE_MS; it has a positive numeric `beat` and a numeric `at` more than
 * STALE_BEATS beats old, whatever its pid; its holder process is gone (ESRCH); its pid is no process id; or it is
 * empty / corrupt / not a JSON object AND its mtime is at least CREATE_GRACE_MS old. Such a lock younger than that is
 * one being created or rewritten (live), as is a lock held by a live, recent process (real contention).
 * @param {string} lockPath
 * @param {object} [fs] default: node's
 * @param {number} [now] default: Date.now()
 * @returns {'absent'|'stale'|'live'}
 */
function lockStatus(lockPath, fs = fsDefault, now = Date.now()) {
  let raw;
  try {
    raw = fs.readFileSync(lockPath, 'utf-8');
  } catch (err) {
    return failedRead(err);
  }
  let meta = null;
  try { meta = JSON.parse(raw); } catch { /* empty / corrupt: as a non-object, below */ }
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) { // not a { pid, at } record (null, 42, "x", [])
    try { return now - fs.statSync(lockPath).mtimeMs >= CREATE_GRACE_MS ? 'stale' : 'live'; } catch (err) { return failedRead(err); } // young: being written
  }
  if (typeof meta.at === 'number' && now - meta.at > STALE_MS) {
    return 'stale';
  }
  if (typeof meta.beat === 'number' && meta.beat > 0 && typeof meta.at === 'number' && now - meta.at > STALE_BEATS * meta.beat) {
    return 'stale'; // its holder stopped refreshing it: a live pid is not its holder (one reused since)
  }
  if (require('./abort-coordinator').isProbeablePid(meta.pid)) { // probe only a process-id shape
    try {
      process.kill(meta.pid, 0); // throws if the process is gone
      return 'live'; // holder alive
    } catch (err) {
      return err && err.code === 'ESRCH' ? 'stale' : 'live'; // ESRCH => dead; EPERM => alive
    }
  }
  return 'stale';
}

/**
 * Is an existing lockfile orphaned? lockStatus says 'stale'; an absent lock is not stale.
 * @returns {boolean}
 */
function isStaleLock(lockPath, fs = fsDefault, now = Date.now()) {
  return lockStatus(lockPath, fs, now) === 'stale';
}

/** The nonce a lockfile's text records, or undefined. Never throws. */
function nonceOf(raw) {
  try {
    const meta = JSON.parse(raw);
    return meta && typeof meta === 'object' ? meta.nonce : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Acquire the single-flight repair lock. Throws an EEXIST-coded error ONLY when
 * a live, recent process genuinely holds it, or another is creating it (an empty
 * lock inside CREATE_GRACE_MS); otherwise steals an orphaned lock.
 * With `beatMs` (a positive number: the engine preparation's lock, B-ENG-10 (b)) the record is
 * { pid, at, beat, nonce }, `nonce` 16 hex characters from crypto.randomBytes(8). After creating it the taker reads it
 * back and throws an EEXIST-coded error, removing nothing, when it does not hold this nonce (another process took it
 * in the same instant). `refresh` rewrites `at` in place only while the file holds this nonce, reading, checking and
 * writing through one descriptor (so it never writes over a successor that replaced the file meanwhile), never
 * recreates a missing file, and says whether it did; `release` removes the file only while it holds this nonce, and
 * says whether it did (a check, then a removal by path: a successor's lock made between the two can still go). Without
 * `beatMs` the record is { pid, at }, `refresh` is a no-op returning false and `release` removes the file whatever it
 * holds.
 * @param {{pkgDir:string, fs?:object, now?: () => number, beatMs?: number}} opts `now`: the clock (tests)
 * @returns {{ release: () => (boolean|void), refresh: () => boolean }}
 */
function acquireRepairLock({ pkgDir, fs = fsDefault, now = Date.now, beatMs }) {
  const lockPath = lockPathFor(pkgDir);
  const beating = typeof beatMs === 'number' && beatMs > 0;
  const nonce = beating ? require('crypto').randomBytes(8).toString('hex') : undefined;
  const record = () => JSON.stringify(beating ? { pid: process.pid, at: now(), beat: beatMs, nonce } : { pid: process.pid, at: now() });

  function create() {
    // Exclusive create WITH content: 'wx' throws EEXIST if held. The file can still be
    // seen empty for an instant (open, then write), which lockStatus's grace covers.
    fs.writeFileSync(lockPath, record(), { flag: 'wx' });
  }

  try {
    create();
  } catch (e) {
    if (!e || e.code !== 'EEXIST') { throw e; }
    if (!isStaleLock(lockPath, fs, now())) { throw e; } // live holder (or one creating it) -> honest contention
    try { fs.rmSync(lockPath, { force: true }); } catch { /* ignore */ }
    create();
  }

  if (!beating) {
    return {
      release() {
        try { fs.rmSync(lockPath, { force: true }); } catch { /* ignore */ }
      },
      refresh: () => false,
    };
  }

  /** The lock file's text while it holds this nonce, else null. Never throws. */
  const ownText = () => {
    try {
      const raw = fs.readFileSync(lockPath, 'utf-8');
      return nonceOf(raw) === nonce ? raw : null;
    } catch {
      return null;
    }
  };
  if (ownText() === null) { // read-back: another process removed this lock and took its own in the same instant
    throw Object.assign(new Error(`EEXIST: another process took the lock ${lockPath} as this one created it`), { code: 'EEXIST' });
  }
  return {
    release() {
      if (ownText() === null) { return false; } // a successor's lock, or none: not this holder's to remove
      try { fs.rmSync(lockPath, { force: true }); return true; } catch { return false; }
    },
    refresh() {
      // One descriptor for the read, the nonce check and the write: 'r+' never creates the file, and a file that
      // another process removed or replaced after the open is not the one written (R-E5b).
      let fd;
      try {
        fd = fs.openSync(lockPath, 'r+');
        const raw = readAll(fs, fd);
        if (nonceOf(raw.toString('utf-8')) !== nonce) { return false; }
        fs.writeSync(fd, record().padEnd(raw.length), 0); // padded (JSON allows trailing spaces): no old byte stays
        return true;
      } catch {
        return false;
      } finally {
        if (fd !== undefined) { try { fs.closeSync(fd); } catch { /* ignore */ } }
      }
    },
  };
}

/** Every byte an open descriptor's file holds, read from position 0. */
function readAll(fs, fd) {
  const chunks = [];
  const buf = Buffer.alloc(4096);
  for (let pos = 0; ;) {
    const n = fs.readSync(fd, buf, 0, buf.length, pos);
    if (!(n > 0)) { return Buffer.concat(chunks); }
    chunks.push(Buffer.from(buf.subarray(0, n)));
    pos += n;
  }
}

module.exports = { acquireRepairLock, isStaleLock, lockStatus, lockPathFor, STALE_MS, CREATE_GRACE_MS };
