/**
 * One engine folder's preparation lock (BACKLOG B-CL-32 (a)), split out of engine-prepare.js to keep that file under
 * the 300-line gate. The lock itself is engine-lock.js :: acquireRepairLock, keyed by lockKey; engine-prepare.js ::
 * prepareEngine takes it, waits on it and releases it.
 * - lockKey: the folder, lower-cased on win32 (H6b), as the file system there ignores case: two spellings of one
 *   folder share one lock.
 * - lockHeld: does a live process hold the lock right now? Checked without waiting (H5): a free lock is taken and
 *   released at once.
 * - onceRelease: a lock's release that runs at most once and never throws.
 * - isLockLive (K1): the same question, read-only, asked of a folder that looks prepared, by prepareEngine,
 *   engine-prepare.js :: isEngineReady and the doctor row (doctor-engine-prepare-check.js :: evaluateEnginePrepared).
 */
'use strict';

/**
 * The folder's lock key (H6b): lower-cased on win32, as the file system there ignores case.
 * @param {string} folder
 * @param {string} [platform] default: process.platform
 * @returns {string}
 */
const lockKey = (folder, platform) => ((platform || process.platform) === 'win32' ? folder.toLowerCase() : folder);

/**
 * H5: does a live process hold the folder's lock right now? Checked without waiting: a free lock is released at once.
 * @param {(opts: {pkgDir: string}) => {release: () => void}} acquire engine-lock.js :: acquireRepairLock or a seam
 * @param {string} folder
 * @param {string} [platform]
 * @returns {boolean}
 */
function lockHeld(acquire, folder, platform) {
  try { acquire({ pkgDir: lockKey(folder, platform) }).release(); return false; } catch (err) { return Boolean(err && err.code === 'EEXIST'); }
}

/**
 * @param {{release: () => void}} lock
 * @returns {() => void} the lock's release, run at most once; a throw is swallowed (the lock goes stale on its own)
 */
function onceRelease(lock) {
  let done = false;
  return () => { if (!done) { done = true; try { lock.release(); } catch { /* the lock goes stale on its own */ } } };
}

/**
 * K1: does a live process hold the folder's preparation lock right now? npm makes node_modules before it finishes, so a
 * folder whose package-lock.json survived while its node_modules was deleted passes engine-prepare-folder.js ::
 * isFolderPrepared while another amicus is still installing into it; such a folder is not prepared yet. True when the
 * lock file for the folder's key (lockKey, engine-lock.js :: lockPathFor) exists and engine-lock.js :: isStaleLock
 * says it is not stale, so a stale lock never blocks readiness. Read-only: it never creates, writes or removes the
 * lock (it only checks the file exists and reads it). Never throws: a check that fails counts as no live holder.
 * @param {string} folder
 * @param {{fs?: object, platform?: string}} [opts] `fs` (default: node's) is the lock check's; `platform` lockKey's
 * @returns {boolean}
 */
function isLockLive(folder, { fs = require('fs'), platform } = {}) {
  try {
    const { lockPathFor, isStaleLock } = require('./engine-lock');
    const file = lockPathFor(lockKey(folder, platform));
    return fs.existsSync(file) && !isStaleLock(file, fs, Date.now());
  } catch {
    return false;
  }
}

module.exports = { lockKey, lockHeld, onceRelease, isLockLive };
