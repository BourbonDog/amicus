/**
 * The unfinished-preparation marker: a dotfile in an engine folder from just before amicus's npm starts until a verified success, so a preparation that stops half-way is never read as prepared (BACKLOG B-ENG-10 (a)).
 *
 * engine-prepare-folder.js :: runNpmInstall writes it (markUnfinished) after
 * engine-prepare-manifest.js :: declarePlugin and before npm starts; superviseNpm removes it (clearUnfinished) only once
 * npm exits 0 and the folder passes the verified check (isFolderPrepared and the plugin's own package.json). A stop, a Ctrl+C, the time limit, an
 * npm failure or a hard kill leaves it. Most of those release the folder's lock, and a failed npm can leave an older
 * package-lock.json beside a partial node_modules, which passes the engine's own skip test: without the marker the
 * next run would read that folder as prepared.
 * - isUnfinished: the marker is there and not superseded. Superseded: another installer (the engine itself) finished
 *   after amicus stopped, so the folder passes the verified check and its package-lock.json is STRICTLY newer than the
 *   marker. Equal times (a coarse file system) stay unfinished: npm runs again rather than trust an install it cannot
 *   date. A marker whose state cannot be read (any error but ENOENT or ENOTDIR, which mean absent) counts as
 *   unfinished. It never writes.
 * - isFolderComplete: isFolderPrepared, and not unfinished.
 * engine-prepare-folder.js is required inside the functions: it requires this module when it loads.
 */
'use strict';

const nodeFs = require('fs');
const path = require('path');

const MARKER_FILE = '.amicus-prepare-unfinished';

/**
 * Mark `dir` as being prepared: writes `{ pid, at }` (not exclusive: an older marker is overwritten). Never throws.
 * @param {string} dir
 * @param {{fs?: object, now?: () => number}} [opts] `now` gives `at` (default: the wall clock)
 * @returns {{ok: true}|{ok: false, cause: string}}
 */
function markUnfinished(dir, { fs = nodeFs, now = Date.now } = {}) {
  try {
    fs.writeFileSync(path.join(dir, MARKER_FILE), JSON.stringify({ pid: process.pid, at: now() }));
    return { ok: true };
  } catch (err) {
    return { ok: false, cause: `the folder ${dir} could not be marked as being prepared (${(err && err.code) || 'unknown'})` };
  }
}

/**
 * Remove `dir`'s marker. Never throws.
 * @param {string} dir
 * @param {{fs?: object}} [opts]
 * @returns {boolean} true when no marker is left (removed, or there was none)
 */
function clearUnfinished(dir, { fs = nodeFs } = {}) {
  try {
    fs.rmSync(path.join(dir, MARKER_FILE), { force: true });
    return true;
  } catch {
    return false;
  }
}

/** Another installer finished after the marker: the verified check passes and the lock is strictly newer. Never throws. */
function superseded(dir, fs, marker) {
  try {
    const ef = require('./engine-prepare-folder');
    return ef.isFolderPrepared(dir, { fs }) && ef.pluginInstalled(dir, fs)
      && fs.statSync(path.join(dir, 'package-lock.json')).mtimeMs > marker.mtimeMs;
  } catch {
    return false;
  }
}

/**
 * Is `dir` marked as a preparation that has not been seen to finish? Read-only; never throws.
 * @param {string} dir
 * @param {{fs?: object}} [opts]
 * @returns {boolean}
 */
function isUnfinished(dir, { fs = nodeFs } = {}) {
  let marker;
  try {
    marker = fs.statSync(path.join(dir, MARKER_FILE));
  } catch (err) {
    return !(err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')); // absent (ENOTDIR: a file in the folder's place)
  }
  return !superseded(dir, fs, marker);
}

/**
 * The engine's own skip test passes AND no unfinished preparation is marked.
 * @param {string} dir
 * @param {{fs?: object}} [opts]
 * @returns {boolean}
 */
function isFolderComplete(dir, { fs = nodeFs } = {}) {
  return require('./engine-prepare-folder').isFolderPrepared(dir, { fs }) && !isUnfinished(dir, { fs });
}

module.exports = { MARKER_FILE, markUnfinished, clearUnfinished, isUnfinished, isFolderComplete };
