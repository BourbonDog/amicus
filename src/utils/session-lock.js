'use strict';

/**
 * @module session-lock
 * Atomic session lock files to prevent concurrent resume/continue. While a process holds a lock it rewrites the
 * lock's timestamp every REFRESH_MS, so a lock in use stays fresh however long the run or the window lasts. The limit:
 * if the computer sleeps, or refreshes fail, for longer than the stale time (isLockStale), another process can take it.
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const { isAlive } = require('./abort-coordinator');
const { writeFileAtomic } = require('./atomic-write');

const LOCK_FILENAME = 'session.lock';

const MODE_TIMEOUTS = {
  headless: 15 * 60 * 1000,
  interactive: 60 * 60 * 1000,
  mcp: 15 * 60 * 1000,
};

const REFRESH_MS = 60 * 1000;

/** The locks this process holds: lock path -> {data, text: exactly what it last wrote there, timer, noted}. */
const held = new Map();

/** Only a process-id shape is probed, and EPERM (alive, but not ours) means alive (abort-coordinator.js). */
function isPidAlive(pid) { return isAlive(pid); }

/** The owner is gone, or has not refreshed the lock for twice its mode's timeout (its pid may be reused by now). */
function isLockStale(lockData) {
  if (!isPidAlive(lockData.pid)) {
    return true;
  }
  const modeTimeout = MODE_TIMEOUTS[lockData.mode] || MODE_TIMEOUTS.headless;
  const ageMs = Date.now() - new Date(lockData.timestamp).getTime();
  if (ageMs > modeTimeout * 2) {
    return true;
  }
  return false;
}

/** The refusal for an existing lock that was not read (fence-messages.js sentences; a changing lock has its own). */
function lockUnreadSentence(err) {
  const m = require('./fence-messages');
  if (err.inconsistent) {
    return `The session's ${LOCK_FILENAME} kept changing while amicus read it, so amicus does not replace it: another process `
      + 'may be taking the session. Try again.';
  }
  if (err.reason === 'hard-link') { return m.hardLinkSentence(LOCK_FILENAME, 'sessions'); }
  if (err.reason === 'not-file') { return m.notRegularSentence(LOCK_FILENAME, 'sessions'); }
  return m.refusalSentence({ reason: 'link', component: LOCK_FILENAME }, LOCK_FILENAME, 'sessions');
}

function acquireLock(sessionDir, mode) {
  const lockPath = path.join(sessionDir, LOCK_FILENAME);
  const lockData = {
    pid: process.pid,
    timestamp: new Date().toISOString(),
    hostname: os.hostname(),
    mode,
  };

  // A link, or anything that is not a regular file, at the lock is refused before any create or read
  // (utils/run-file-write.js :: refuseLinkAt); the exclusive create
  // below never follows one either, and the check is repeated before an existing lock is read.
  require('./run-file-write').refuseLinkAt(lockPath, fs, 'sessions');
  // First attempt: atomic create
  try {
    createLock(lockPath, lockData);
    return;
  } catch (err) {
    if (err.code !== 'EEXIST') { throw err; }
  }

  // Lock file exists: a link there (one that appeared since the check above) is refused, never read through or replaced.
  require('./run-file-write').refuseLinkAt(lockPath, fs, 'sessions');
  let existingLock;
  try {
    existingLock = JSON.parse(require('./run-file-read').readSessionFile(lockPath)); // no link, no FIFO, the file judged
  } catch (err) {
    // A lock the read helper refused (a link, a hard link or not a regular file that appeared after the checks) or
    // could not read (it kept changing: another acquirer at work; or a read error, such as another program holding the
    // file) may be live: never replaced, the caller is told. Content that does not parse, an empty file and a lock gone
    // since the check mean a stale lock, which is replaced, as it always was.
    if (err && (err.linkRefused || err.inconsistent)) { throw new Error(lockUnreadSentence(err)); }
    if (err && err.code && err.code !== 'ENOENT') {
      throw new Error(`The session's ${LOCK_FILENAME} could not be read (${err.code}), so amicus does not replace it: another process may be `
        + 'using the session. Close any program that holds the file, check that you may read it, then try again.');
    }
    try { fs.unlinkSync(lockPath); } catch { /* already gone */ }
    createLock(lockPath, lockData);
    return;
  }

  if (isLockStale(existingLock)) {
    try { fs.unlinkSync(lockPath); } catch { /* race */ }
    try {
      createLock(lockPath, lockData);
      return;
    } catch (retryErr) {
      if (retryErr.code === 'EEXIST') {
        throw new Error('Session already active (concurrent lock acquisition)');
      }
      throw retryErr;
    }
  }

  throw new Error(
    `Session already active (PID ${existingLock.pid}, last active ${existingLock.timestamp})`
  );
}

/** Create the lock (exclusively, never over an existing file) and refresh it until releaseLock. */
function createLock(lockPath, data) {
  const text = JSON.stringify(data, null, 2);
  fs.writeFileSync(lockPath, text, { flag: 'wx', mode: 0o600 });
  stopRefresh(lockPath);
  const timer = setInterval(() => refreshLock(lockPath), REFRESH_MS);
  if (timer.unref) { timer.unref(); } // never keeps the process alive
  held.set(lockPath, { data, text, timer, noted: false });
}

function stopRefresh(lockPath) {
  const lock = held.get(lockPath);
  if (lock) { clearInterval(lock.timer); held.delete(lockPath); }
}

/** Is the lock on disk the one this process last wrote? Gone, or refused by the read (a link), is no; other errors throw. */
function isOwnLock(lockPath, lock) {
  try { return require('./run-file-read').readSessionFile(lockPath) === lock.text; } catch (err) {
    if (err && err.code === 'ENOENT') { return false; }
    throw err;
  }
}

/** The refresh timer's step. Never throws: a lock that is no longer ours ends it, a failed refresh is tried again. */
function refreshLock(lockPath) {
  const lock = held.get(lockPath);
  try {
    if (!isOwnLock(lockPath, lock)) {
      stopRefresh(lockPath);
      note(lockPath, 'is gone or was replaced, so another amicus process may be using this session too. '
        + 'Close one of the two before you go on.');
      return;
    }
    const text = JSON.stringify({ ...lock.data, timestamp: new Date().toISOString() }, null, 2);
    // Temp file and rename, not an in-place write: a process reading a half-written lock would replace it as corrupt.
    writeFileAtomic(lockPath, text, { mode: 0o600 });
    lock.text = text;
    lock.noted = false; // a later outage is said again
  } catch (err) {
    if (!lock.noted) {
      note(lockPath, `could not be refreshed (${err.code || err.message}); amicus tries again every minute. If this goes on, `
        + 'another amicus process may be able to take over this session: check the disk space and the folder\'s permissions.');
    }
    lock.noted = true;
  }
}

/** stderr, as logger.warn is dropped at the default log level. */
function note(lockPath, text) {
  const id = path.basename(path.dirname(lockPath));
  try { process.stderr.write(`Notice: the lock file of session ${id} ${text}\n`); } catch { /* a dead stderr never stops a run */ }
}

/** Stop refreshing the lock and remove it, if this process still owns it. Never throws. */
function releaseLock(sessionDir) {
  const lockPath = path.join(sessionDir, LOCK_FILENAME);
  const lock = held.get(lockPath);
  if (!lock) { return; }
  stopRefresh(lockPath);
  try {
    if (isOwnLock(lockPath, lock)) { fs.unlinkSync(lockPath); }
  } catch (err) {
    note(lockPath, `could not be removed (${err.code || err.message}); it stops counting once this amicus process ends.`);
  }
}

/** Does another live process hold the session's lock? One that exists but cannot be read may be live: yes. */
function isHeldByOther(sessionDir) {
  try {
    const lock = JSON.parse(require('./run-file-read').readSessionFile(path.join(sessionDir, LOCK_FILENAME)));
    return lock.pid !== process.pid && !isLockStale(lock);
  } catch (err) {
    return Boolean(err.code && (err.code !== 'ENOENT' || err.linkRefused)); // no code: the content does not parse
  }
}

/** Does this process hold the session's lock? By content, as two callers can spell one folder differently. Never throws. */
function isHeldHere(sessionDir) {
  try {
    const text = require('./run-file-read').readSessionFile(path.join(sessionDir, LOCK_FILENAME));
    return [...held.values()].some((lock) => lock.text === text);
  } catch { return false; }
}

module.exports = { acquireLock, releaseLock, isLockStale, isPidAlive, isHeldByOther, isHeldHere };
