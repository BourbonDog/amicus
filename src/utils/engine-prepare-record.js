/**
 * Engine preparation's failure record (BACKLOG B-CL-32 (a)).
 *
 * The record is `getConfigDir()/engine-prepare-failure.json`, holding { at, cause, folder, folders }: `at`, `cause` and
 * `folder` are the first recorded failure of the run that wrote it (what the doctor row and the MCP line show), and
 * `folders` the folders it backs off (r1 D3; engine-prepare-backoff.js :: recordFailure says which). It was split out of
 * engine-prepare.js to keep that file under the 300-line gate. engine-prepare.js :: prepareFolder writes an npm
 * failure while it still holds the folder's lock, so a process that takes the lock next finds it and does not
 * run npm again; the other recorded failures (a lock that could not be taken for a reason not listed below, the
 * engine version unread, a throw) are written without a lock held. Not recorded: a stopped npm, which prints nothing
 * either: one this preparation aborted, or one ended by SIGINT, SIGTERM, SIGHUP or SIGBREAK, by exit 130 or by a Windows
 * console Ctrl+C (engine-prepare-npm.js :: interrupted; any other signal, such as SIGKILL, is a failure and is recorded);
 * and four FAILED results, as none shows npm cannot prepare the folder: a wait on another
 * process's lock that reached the deadline (ruling R2: the holder records its own outcome); a preparation that ran out
 * of time before npm ran on a folder (ruling R3); an npm timeout after the preparation spent part of its time on a
 * lock wait or another folder's npm (ruling R10); a lock this process left behind that it cannot remove (ruling R7.1:
 * engine-prepare-lock.js :: takeFolderLock, ELEFTBEHIND). For 24 h after a record, runs do not retry the folders it
 * names unless forced (doctor --fix), and still prepare every other folder; a success removes it. Nothing here throws.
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
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    require('./atomic-write').writeFileAtomic(file, JSON.stringify(record));
  } catch { /* unrecorded: the next run tries again */ }
}

/** Remove the record (a success); one that cannot be removed is removed by the next success. */
function clearFailureRecord() {
  try { fs.rmSync(failurePath(), { force: true }); } catch { /* the next success tries again */ }
}

/** A non-empty array of strings. */
const isFolderList = (v) => Array.isArray(v) && v.length > 0 && v.every((f) => typeof f === 'string');

/**
 * The failure record, if any. A record dated after `now`, unreadable or invalid, is null; never a throw. `cause` and
 * `folder` come back as one clean line each, for display; `folders` (r1 D3) as written, for matching only (never shown):
 * a record without a valid `folders` list reads as `[folder]`.
 * @param {{now?: (() => number)|number}} [opts]
 * @returns {{at: number, cause: string, folder: string, folders: string[], when: string}|null} `when` as
 *   `YYYY-MM-DD HH:MM UTC`
 */
function readFailureRecord({ now = Date.now } = {}) {
  try {
    const rec = JSON.parse(fs.readFileSync(failurePath(), 'utf8'));
    const t = typeof now === 'function' ? now() : now;
    if (!rec || !Number.isFinite(rec.at) || rec.at > t || typeof rec.cause !== 'string' || typeof rec.folder !== 'string') { return null; }
    const when = `${new Date(rec.at).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
    const folders = isFolderList(rec.folders) ? [...rec.folders] : [rec.folder];
    return { at: rec.at, cause: collapseExcerpt(rec.cause, 240), folder: collapseExcerpt(rec.folder, 1000), folders, when };
  } catch {
    return null;
  }
}

module.exports = { FAILURE_FILE, writeFailureRecord, clearFailureRecord, readFailureRecord };
