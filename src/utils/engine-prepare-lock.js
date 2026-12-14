/**
 * One engine folder's preparation lock (BACKLOG B-CL-32 (a)), split out of engine-prepare.js to keep that file under
 * the 300-line gate. The lock itself is engine-lock.js :: acquireRepairLock, keyed by lockKey; engine-prepare.js ::
 * prepareEngine takes it, waits on it and releases it.
 * - lockKey: the folder's real path, lower-cased on win32 (r1 C5, H6b): a symbolic link or a junction to the folder,
 *   and on win32 the folder in another case, share the folder's one lock.
 * - lockHeld: does a live process hold the lock right now? Checked without waiting (H5): a free lock is taken and
 *   released at once.
 * - takeFolderLock: takes the lock for this process; until its release runs, this process holds that folder's lock, and
 *   refreshes it every BEAT_MS (B-ENG-10 (b)). A lock this process left behind (its pid, not held: L2) is taken over at
 *   once.
 * - takeLock: engine-prepare.js :: prepareFolder's wait for the lock (moved here to keep that file under the gate),
 *   which ends at the whole preparation's one deadline.
 * - isLockLive (K1): the same question as lockHeld, read-only, asked of a folder that looks prepared, by prepareEngine,
 *   engine-prepare.js :: isEngineReady and the doctor row (doctor-engine-prepare-check.js :: evaluateEnginePrepared).
 */
'use strict';

/** The lock keys this process holds right now (takeFolderLock, not yet released): the own-pid rule (L2, leftBehind). */
const ownKeys = new Set();

/** How often takeLock tries a busy lock again. */
const LOCK_RETRY_MS = 1000;
const STOPPED = 'the preparation was stopped';

/**
 * How often a preparation lock's holder refreshes it (B-ENG-10 (b)): engine-lock.js :: lockStatus counts it stale four
 * beats (2 minutes) after its last refresh, whatever its pid, so a process id another process reused does not hold it.
 */
const BEAT_MS = 30000;

/** A debug log about the folder's lock (a failed refresh or release is ignored, with this log only). */
const debug = (msg, folder) => require('./logger').logger.debug(msg, { folder });

/**
 * The folder's lock key (r1 C5, H6b): its real path (fs.realpathSync.native) when that resolves, so a link to the folder
 * (a symbolic link, or a junction on win32) keys as the folder itself; the path as given when it does not (a folder that
 * does not exist yet). Then lower-cased on win32, as the file system there ignores case. Never throws.
 * @param {string} folder
 * @param {string} [platform] default: process.platform
 * @returns {string}
 */
const lockKey = (folder, platform) => {
  let key = folder;
  // Looked up on the module at call time, so the observing fs spy sees it (tests/fence-fs-forms.test.js).
  try { const nodeFs = require('fs'); key = nodeFs.realpathSync.native(folder); } catch { /* not there (yet): keyed as given */ }
  return (platform || process.platform) === 'win32' ? key.toLowerCase() : key;
};

/**
 * H5: does a live process hold the folder's lock right now? Checked without waiting: a free lock is released at once.
 * The probe takes it as a preparation lock (with BEAT_MS, never refreshed), so it reads it back and its release
 * removes the file only while it holds the probe's own nonce: a lock another taker put in its place is left (R-E5b;
 * but for the instant between that check and the removal, engine-lock.js :: acquireRepairLock's release).
 * @param {(opts: {pkgDir: string, beatMs?: number}) => {release: () => (boolean|void)}} acquire
 *   engine-lock.js :: acquireRepairLock or a seam
 * @param {string} folder
 * @param {string} [platform]
 * @returns {boolean}
 */
function lockHeld(acquire, folder, platform) {
  try { acquire({ pkgDir: lockKey(folder, platform), beatMs: BEAT_MS }).release(); return false; } catch (err) { return Boolean(err && err.code === 'EEXIST'); }
}

/**
 * Take the folder's lock for this process. Throws as `acquire` throws (EEXIST while a live process holds it). Until the
 * returned release runs, this process holds the folder's lock (isLockLive counts a lock file with its pid as live).
 * R-L2: a lock file that records this process's pid for a folder it does not hold is one it failed to remove
 * (leftBehind). acquireRepairLock counts it as held, as its pid is alive, so it is removed and the lock taken at once:
 * this process never waits on itself. A lock this process holds right now, or a foreign live one, still throws. A
 * leftover that cannot be removed throws ELEFTBEHIND, naming the folder, the lock file and the error (R7.1).
 * B-ENG-10 (b): the lock is taken with `beatMs` and refreshed every `beatMs` on an unref'd timer, which its release
 * clears; a refresh that fails (the lock is no longer this holder's, or cannot be written) is a debug log. A seam
 * `acquire` whose lock has no `refresh` is not refreshed.
 * @param {(opts: {pkgDir: string, beatMs?: number}) => {release: () => (boolean|void), refresh?: () => boolean}} acquire
 *   engine-lock.js :: acquireRepairLock or a seam
 * @param {string} folder
 * @param {string} [platform]
 * @param {{fs?: object, beatMs?: number}} [opts] `fs` (default: node's) reads and removes a leftover lock file;
 *   `beatMs` (default BEAT_MS) the lock's beat
 * @returns {() => void} the lock's release, run at most once; a throw, or a lock that is no longer this holder's, is a
 *   debug log (the lock goes stale on its own)
 */
function takeFolderLock(acquire, folder, platform, { fs = require('fs'), beatMs = BEAT_MS } = {}) {
  const key = lockKey(folder, platform);
  let lock;
  try { lock = acquire({ pkgDir: key, beatMs }); } catch (err) {
    const file = require('./engine-lock').lockPathFor(key);
    if (!err || err.code !== 'EEXIST' || !leftBehind(fs, key, file)) { throw err; }
    try { fs.rmSync(file, { force: true }); } catch (rmErr) { // R7.1: no acquire to wait on: it would be this process's own
      const why = (rmErr && rmErr.code) || 'unknown error';
      throw Object.assign(new Error(`the lock this amicus left behind for ${folder} could not be removed (${file}: ${why})`), { code: 'ELEFTBEHIND' });
    }
    lock = acquire({ pkgDir: key, beatMs });
  }
  ownKeys.add(key);
  const timer = beatMs > 0 && typeof lock.refresh === 'function' ? setInterval(() => beat(lock, folder), beatMs) : null;
  if (timer && typeof timer.unref === 'function') { timer.unref(); } // never keeps the process alive
  let done = false;
  return () => {
    if (done) { return; }
    done = true;
    if (timer) { clearInterval(timer); }
    ownKeys.delete(key);
    let released;
    try { released = lock.release(); } catch { released = false; }
    if (released === false) { debug('engine-prepare: the preparation lock was not removed (it goes stale on its own)', folder); }
  };
}

/** One refresh of a held lock (takeFolderLock's timer). Never throws: a failed refresh is a debug log. */
function beat(lock, folder) {
  let ok = false;
  try { ok = lock.refresh() === true; } catch { /* as a refresh that failed */ }
  if (!ok) { debug('engine-prepare: the preparation lock could not be refreshed', folder); }
}

/**
 * The folder's lock, tried every LOCK_RETRY_MS while a live process holds it, until ctx.deadline: the whole
 * preparation's (engine-prepare.js :: context), which every folder's lock wait and npm share, so no folder's wait gets
 * a fresh limit of its own and the last sleep is cut to the deadline. `onWait` runs once, at the first busy try (where
 * engine-prepare.js :: prepareFolder marks part of the time spent, so a later npm timeout is not recorded: R10). R6:
 * the wait also ends once its sleeps add up to the time left when it began (never above the preparation's limit), so a
 * clock that jumps back (an injected ctx.now: the default one never goes back since R13) does not lengthen it.
 * @param {{acquire: Function, controller: AbortController, deps: {platform?: string, fs?: object}, now: () => number,
 *   sleep: (ms: number) => Promise<void>, isPrepared: Function, isLockLive: (folder: string) => boolean,
 *   started: number, deadline: number}} ctx engine-prepare.js :: context
 * @param {string} folder
 * @param {() => void} onWait
 * @returns {Promise<{release: () => void}|{prepared: true}|{error: string, stopped?: true, noRecord?: true}>}
 *   `prepared`: at the deadline the folder was prepared (by the holder) AND no live process holds its lock any more
 *   (R12: the K1 rule of engine-prepare.js :: preparedNow, as a folder can look prepared before its holder's npm
 *   finishes); `stopped`: aborted; `noRecord`: the deadline came with the folder unprepared, or still held over a folder
 *   that looks prepared, and this waiter, which never ran npm, writes no failure record (ruling R2:
 *   engine-prepare.js :: fail skips it): the holder records its own outcome. That cause names the preparation's
 *   limit, not a waited time (ruling R4): with a shared deadline this wait may have been only what was left of it.
 *   Also `noRecord`, at once and with no WAIT: a leftover lock of this process's own it cannot remove (R7.1).
 */
async function takeLock(ctx, folder, onWait) {
  const limitMs = ctx.deadline - ctx.started; // PREPARE_TIMEOUT_MS
  const budget = Math.min(ctx.deadline - ctx.now(), limitMs);
  let slept = 0;
  let waited = false;
  for (;;) {
    if (ctx.controller.signal.aborted) { return { error: STOPPED, stopped: true }; }
    try { return { release: takeFolderLock(ctx.acquire, folder, ctx.deps.platform, { fs: ctx.deps.fs }) }; } catch (err) {
      if (err && err.code === 'ELEFTBEHIND') { return { error: err.message, noRecord: true }; } // no WAIT: no other amicus
      if (!err || err.code !== 'EEXIST') { return { error: `the lock for ${folder} could not be taken (${(err && err.code) || 'unknown error'})` }; }
    }
    if (!waited) {
      waited = true;
      onWait();
    }
    const left = Math.min(ctx.deadline - ctx.now(), budget - slept);
    if (left <= 0) {
      if (ctx.isPrepared(folder, { fs: ctx.deps.fs }) && !ctx.isLockLive(folder)) { return { prepared: true }; } // R12
      return { error: `another amicus was still preparing ${folder} when this preparation's ${limitMs / 1000} s ran out`, noRecord: true };
    }
    const ms = Math.min(LOCK_RETRY_MS, left);
    await ctx.sleep(ms);
    slept += ms;
  }
}

/** The pid a lock file records, or undefined. Reads only; never throws. */
function recordedPid(fs, file) {
  try {
    const meta = JSON.parse(fs.readFileSync(file, 'utf-8'));
    return meta && typeof meta === 'object' ? meta.pid : undefined;
  } catch {
    return undefined;
  }
}

/** L2: the lock file records this process's pid, but this process does not hold the key: left behind. Never throws. */
const leftBehind = (fs, key, file) => !ownKeys.has(key) && recordedPid(fs, file) === process.pid;

/**
 * K1: does a live process hold the folder's preparation lock right now? npm makes node_modules before it finishes, so a
 * folder whose package-lock.json survived while its node_modules was deleted passes engine-prepare-folder.js ::
 * isFolderPrepared while another amicus is still installing into it; such a folder is not prepared yet. True when the
 * lock file for the folder's key (lockKey, engine-lock.js :: lockPathFor) exists and engine-lock.js :: lockStatus
 * says it is 'live', so a stale lock never blocks readiness, and neither does one gone when it is read (B-ENG-10 (c):
 * released between the existence check and the read). L2: a lock that records this process's own pid is live only
 * while this process holds that folder's lock (takeFolderLock); otherwise it is one this process failed to remove
 * (engine-lock.js's release swallows a failed rmSync), and lockStatus alone would call it live, as its pid is alive.
 * A pid that another process has reused since the holder died cannot be told apart cheaply: a preparation lock
 * (refreshed every BEAT_MS) is stale four beats after its last refresh, whatever its pid; a lock with no beat stays
 * live until it is STALE_MS old. Read-only: it never creates, writes or removes the lock (it only checks the file
 * exists and reads it). Never throws: a check that fails counts as no live holder.
 * @param {string} folder
 * @param {{fs?: object, platform?: string}} [opts] `fs` (default: node's) is the lock check's; `platform` lockKey's
 * @returns {boolean}
 */
function isLockLive(folder, { fs = require('fs'), platform } = {}) {
  try {
    const { lockPathFor, lockStatus } = require('./engine-lock');
    const key = lockKey(folder, platform);
    const file = lockPathFor(key);
    if (!fs.existsSync(file)) { return false; }
    if (leftBehind(fs, key, file)) { return false; } // L2: left behind, not held
    return lockStatus(file, fs, Date.now()) === 'live'; // 'absent' (gone when read) and 'stale' are not
  } catch {
    return false;
  }
}

/** Test seam: forget which locks this process holds. */
function _resetForTests() { ownKeys.clear(); }

module.exports = { lockKey, lockHeld, takeFolderLock, takeLock, isLockLive, BEAT_MS, _resetForTests };
