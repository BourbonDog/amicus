/**
 * THE read of a file inside a session, wave or run folder (summary.md, metadata.json, conversation.jsonl, wave.json,
 * initial_context.md, briefing.md, progress.json, events.jsonl, run.json, a council run's own files), the reading twin
 * of utils/run-file-write.js. Amicus creates no link inside those folders (utils/fence-resolver.js, contract point 4),
 * never gives one of its files a second name, and writes only regular files there. It is the SECOND layer: every
 * reader reaches its folder through a door that already refuses a folder holding a link, with its own sentence
 * (session-manager.js :: resolveSessionsPath's link sweep, path-fence.js :: fenceRunDir, resolveBelow). This helper
 * judges the file itself as it is read: a hard link and a non-regular file (which no door sweeps for), a link that
 * appeared after the door looked, and a reader handed a folder path directly. One ATTEMPT:
 * 1. lstat the name: a link, a regular file with another name on disk (a hard link), or anything that is not a regular
 *    file (a FIFO, a socket, a device, a directory) is REFUSED, without opening it;
 * 2. open it with O_NOFOLLOW and O_NONBLOCK where the platform has them (the write helper's flag table, openFlags('r')):
 *    a link put there after the lstat is not followed (ELOOP: refused), and a FIFO put there cannot block the process.
 *    Windows has neither flag and needs neither for the second: a named pipe lives only in `\\.\pipe\`, never in a
 *    folder, and opening a regular file does not block;
 * 3. fstat the descriptor: it must be the same plain regular one-name file the lstat judged (device and inode).
 * A mismatch at step 3 is NOT a refusal by itself: amicus rewrites its records by temp file and rename
 * (utils/atomic-write.js), which gives the name a new inode between two syscalls. The descriptor is closed and the
 * attempt starts again from the lstat, at most READ_ATTEMPTS times, with no sleep. The first attempt that sees the
 * same plain file at lstat and fstat is read. So there are three outcomes besides the text:
 * - missing: the lstat (or the open) answers ENOENT, thrown as fs throws it;
 * - refused: an attempt saw a link, a hard link or not a regular file; thrown with code ENOENT, `linkRefused: true`
 *   and `reason` ('link' | 'hard-link' | 'not-file'), so it reads as a missing file, and said (below);
 * - inconsistent: the attempts ran out (the file kept changing); thrown with code EAGAIN and `inconsistent: true`,
 *   never said. A poller skips its tick; a read-modify-write fails its write (readRecordForWrite).
 * A refusal is said for each (file path, reason) it has not said before (one sanitized line: stderr, the CLI's --json
 * notices, the next MCP tool result). The remembered set holds NOTED_MAX entries; past that the oldest is forgotten,
 * so a refusal that comes back after many others may be said again. Errors name only the base name.
 * Leaf module: fs, path and ./run-file-write at load time.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { openFlags, platformConstants } = require('./run-file-write');

/** How many lstat/open/fstat attempts a read makes before it reports the file as changing (no sleep between). */
const READ_ATTEMPTS = 3;
/** How many (path, reason) refusals are remembered as already said. */
const NOTED_MAX = 256;

const noted = new Map();

const WHY = Object.freeze({
  link: 'it is a link',
  'hard-link': 'it shares its contents with another name on disk (a hard link)',
  'not-file': 'it is not a regular file',
}); // also the reason phrases of utils/leg-record.js

/** Say a refusal of `file` for `reason`, unless it was already said for that path and reason. */
function noteRefusedRead(file, reason, where) {
  const key = `${reason}\0${file}`;
  if (noted.has(key)) { return; }
  noted.set(key, true);
  if (noted.size > NOTED_MAX) { noted.delete(noted.keys().next().value); } // the oldest is forgotten
  const { runText } = require('../council/run-text');
  const folder = where === 'run' ? 'a council run folder' : 'a session folder';
  const line = `Notice: a file in ${folder} (${runText(path.basename(String(file)))}) was not read because ${WHY[reason]}; `
    + 'amicus reads only the plain files it wrote there, so it was treated as missing.';
  try { process.stderr.write(`${line}\n`); } catch { /* a dead stderr never blocks a reader */ }
  require('./process-notices').recordProcessNotice(line);
  require('../mcp-pending-notices').queueMcpNotice(line);
}

/** The refusal: reads as a missing file (code ENOENT), naming only the base name. */
function refused(file, where, reason) {
  noteRefusedRead(file, reason, where);
  const name = path.basename(String(file));
  return Object.assign(new Error(`ENOENT: ${name} was not read (${WHY[reason]})`), { code: 'ENOENT', linkRefused: true, reason });
}

/** What a stat says the entry is: 'file' (a plain regular file with one name), or the refusal reason. Fails closed. */
function shapeOf(st) {
  if (!st || typeof st.isSymbolicLink !== 'function' || typeof st.isFile !== 'function') { return 'not-file'; }
  if (st.isSymbolicLink()) { return 'link'; }
  if (!st.isFile()) { return 'not-file'; }
  return st.nlink > 1 ? 'hard-link' : 'file';
}

/**
 * Open `file` after the checks of one or more attempts (module doc). Returns the descriptor and its fstat; the caller
 * reads from it and closes it.
 * @param {string} file
 * @param {{where?: 'sessions'|'run', io?: object}} [o] `where`: which folder kind a notice names; `io`: tests only
 *   ({lstatSync, openSync, fstatSync, closeSync, platform?, constants?})
 * @returns {{fd: number, stat: object, io: object}}
 */
function openSessionFile(file, o = {}) {
  const io = o.io || require('fs');
  const where = o.where || 'sessions';
  const flags = io === fs ? openFlags('r') : openFlags('r', io.platform || process.platform, io.constants || platformConstants());
  for (let attempt = 0; attempt < READ_ATTEMPTS; attempt++) {
    const st = io.lstatSync(file); // a missing file throws here, as fs.readFileSync would
    const shape = shapeOf(st);
    if (shape !== 'file') { throw refused(file, where, shape); }
    let fd;
    try { fd = io.openSync(file, flags); } catch (err) {
      if (err && (err.code === 'ELOOP' || err.code === 'EMLINK')) { throw refused(file, where, 'link'); } // a link put there after the lstat
      throw err;
    }
    let now = null;
    try { now = io.fstatSync(fd); } catch (err) { io.closeSync(fd); throw err; }
    if (shapeOf(now) === 'file' && now.dev === st.dev && now.ino === st.ino) { return { fd, stat: now, io }; }
    io.closeSync(fd); // replaced (a rename) or swapped since the lstat: judge the name again
  }
  const name = path.basename(String(file));
  throw Object.assign(new Error(`EAGAIN: ${name} could not be read consistently (the file kept changing)`), { code: 'EAGAIN', inconsistent: true });
}

/**
 * fs.readFileSync(file, encoding) for a file inside a session, wave or run folder (module doc).
 * @param {string} file
 * @param {string|null} [encoding] 'utf-8' by default; null for a Buffer
 * @param {{where?: 'sessions'|'run', io?: object}} [o]
 * @returns {string|Buffer}
 */
function readSessionFile(file, encoding = 'utf-8', o = {}) {
  const { fd, io } = openSessionFile(file, o);
  try { return encoding === null ? io.readFileSync(fd) : io.readFileSync(fd, encoding); } finally { io.closeSync(fd); }
}

/**
 * readSessionFile, or null when the file is missing or was refused. "Inconsistent" and any other error are thrown.
 * @param {string} file
 * @param {string|null} [encoding]
 * @param {object} [o]
 * @returns {string|Buffer|null}
 */
function readSessionFileIfPresent(file, encoding = 'utf-8', o = {}) {
  try { return readSessionFile(file, encoding, o); } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) { return null; }
    throw err;
  }
}

/**
 * The read of a record amicus is about to rewrite (a read-modify-write of run.json, metadata.json, progress.json):
 * the text, or null ONLY when the file is missing. A refused file is an error ("not updated"), and so is an
 * inconsistent read: merging a patch into an empty record would drop every field the record held.
 * @param {string} file
 * @param {object} [o]
 * @returns {string|null}
 */
function readRecordForWrite(file, o = {}) {
  try { return readSessionFile(file, 'utf-8', o); } catch (err) {
    if (err && err.linkRefused) {
      const name = path.basename(String(file));
      throw Object.assign(new Error(`${name} was not read because ${WHY[err.reason]}, so amicus does not update it.`),
        { code: 'EREFUSED', reason: err.reason });
    }
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) { return null; }
    throw err;
  }
}

/** readSessionFile for a file inside a council run folder (the notice names a run folder). */
function readRunFile(file, encoding = 'utf-8', o = {}) { return readSessionFile(file, encoding, { ...o, where: 'run' }); }

/** Forget which refusals were said (a test seam). */
function resetReadNotices() { noted.clear(); }

module.exports = {
  readSessionFile, readSessionFileIfPresent, readRecordForWrite, readRunFile, openSessionFile, resetReadNotices, WHY,
  READ_ATTEMPTS, NOTED_MAX,
};
