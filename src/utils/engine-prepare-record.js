/**
 * The failure record of engine preparation (BACKLOG B-CL-32 (a)), split out of engine-prepare.js to keep that
 * file under the 300-line gate: `getConfigDir()/engine-prepare-failure.json`, holding { at, cause, folder }.
 *
 * engine-prepare.js :: prepareEngine writes it while it still holds the folder's lock, so a process that takes
 * the lock next finds it and does not run npm again. For 24 h after it, runs do not retry unless forced
 * (doctor --fix); a success removes it. Nothing here throws.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { collapseExcerpt } = require('./text-sanitize');

const FAILURE_FILE = 'engine-prepare-failure.json';

function failurePath() { return path.join(require('./config').getConfigDir(), FAILURE_FILE); }

/** Write the record atomically; one that cannot be written is left unrecorded (the next run tries again). */
function writeFailureRecord(record) {
  try {
    const file = failurePath();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    require('./atomic-write').writeFileAtomic(file, JSON.stringify(record));
  } catch { /* unrecorded: the next run tries again */ }
}

/** Remove the record (a success); one that cannot be removed is removed by the next success. */
function clearFailureRecord() {
  try { fs.rmSync(failurePath(), { force: true }); } catch { /* the next success tries again */ }
}

/**
 * The failure record, if any. A record dated after `now`, unreadable or invalid, is null; never a throw.
 * @param {{now?: (() => number)|number}} [opts]
 * @returns {{at: number, cause: string, folder: string, when: string}|null} `when` as `YYYY-MM-DD HH:MM UTC`
 */
function readFailureRecord({ now = Date.now } = {}) {
  try {
    const rec = JSON.parse(fs.readFileSync(failurePath(), 'utf8'));
    const t = typeof now === 'function' ? now() : now;
    if (!rec || !Number.isFinite(rec.at) || rec.at > t || typeof rec.cause !== 'string' || typeof rec.folder !== 'string') { return null; }
    const when = `${new Date(rec.at).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
    return { at: rec.at, cause: collapseExcerpt(rec.cause, 240), folder: collapseExcerpt(rec.folder, 1000), when };
  } catch {
    return null;
  }
}

module.exports = { FAILURE_FILE, writeFailureRecord, clearFailureRecord, readFailureRecord };
