/**
 * THE read of a file inside a session, wave or run folder (summary.md, metadata.json, conversation.jsonl, wave.json,
 * initial_context.md, briefing.md, run.json, a council run's own files), the reading twin of utils/run-file-write.js.
 * Amicus creates no link inside those folders (utils/fence-resolver.js, contract point 4) and never gives one of its
 * files a second name, so:
 * 1. the file is lstat'ed; a link, or a regular file with another name on disk (a hard link), is not read;
 * 2. it is opened with O_NOFOLLOW where the platform has it (the write helper's flag table: openFlags('r')), so a
 *    link put there after the lstat is not followed either;
 * 3. the descriptor is fstat'ed and must be the file the lstat judged (same device and inode, still one name): a
 *    swap between the check and the open is refused where it can be seen (on Windows, which has no O_NOFOLLOW, this
 *    is what refuses a link swapped in: the descriptor is then the link's target).
 * A refusal throws an error with code ENOENT, so it reads to the caller exactly as a missing file does, and it is said
 * once per file name and folder kind (one sanitized notice: stderr, the CLI's --json notices, and the next MCP tool
 * result). The error names only the file's base name. Leaf module: fs, path and ./run-file-write at load time.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { openFlags, platformConstants } = require('./run-file-write');

const noted = new Set();

/** Say once that `name` in a `where` folder was not read (sanitized). */
function noteRefusedRead(name, where) {
  const key = `${where}\0${name}`;
  if (noted.has(key)) { return; }
  noted.add(key);
  const { runText } = require('../council/run-text');
  const folder = where === 'run' ? 'a council run folder' : 'a session folder';
  const line = `Notice: a file in ${folder} (${runText(name)}) was not read because it is a link or shares its contents with `
    + 'another name on disk (a hard link); amicus reads only the files it wrote there, so it was treated as missing.';
  try { process.stderr.write(`${line}\n`); } catch { /* a dead stderr never blocks a reader */ }
  require('./process-notices').recordProcessNotice(line);
  require('../mcp-pending-notices').queueMcpNotice(line);
}

/** The refusal: reads as a missing file (code ENOENT), naming only the base name. */
function refused(file, where) {
  const name = path.basename(String(file));
  noteRefusedRead(name, where);
  return Object.assign(new Error(`ENOENT: ${name} was not read (a link or a hard link)`), { code: 'ENOENT', linkRefused: true });
}

/** True when a stat describes a link, or a regular file with more than one name; also for an answer of no known shape. */
function isLinked(st) {
  if (!st || typeof st.isSymbolicLink !== 'function') { return true; } // fail closed: never read as "not a link"
  return st.isSymbolicLink() || (typeof st.isFile === 'function' && st.isFile() && st.nlink > 1);
}

/**
 * fs.readFileSync(file, encoding) for a file inside a session, wave or run folder (module doc).
 * @param {string} file
 * @param {string|null} [encoding] 'utf-8' by default; null for a Buffer
 * @param {{where?: 'sessions'|'run', io?: object}} [o] `where`: which folder kind a notice names; `io`: tests only
 *   ({lstatSync, openSync, fstatSync, readFileSync, closeSync, platform?, constants?})
 * @returns {string|Buffer}
 */
function readSessionFile(file, encoding = 'utf-8', o = {}) {
  const io = o.io || require('fs');
  const where = o.where || 'sessions';
  const st = io.lstatSync(file); // a missing file throws here, as fs.readFileSync would
  if (isLinked(st)) { throw refused(file, where); }
  const flags = io === fs ? openFlags('r') : openFlags('r', io.platform || process.platform, io.constants || platformConstants());
  let fd;
  try { fd = io.openSync(file, flags); } catch (err) {
    if (err && (err.code === 'ELOOP' || err.code === 'EMLINK')) { throw refused(file, where); } // a link put there after the lstat
    throw err;
  }
  try {
    const now = io.fstatSync(fd);
    if (!now || isLinked(now) || now.dev !== st.dev || now.ino !== st.ino) { throw refused(file, where); }
    return encoding === null ? io.readFileSync(fd) : io.readFileSync(fd, encoding);
  } finally { io.closeSync(fd); }
}

/**
 * readSessionFile, or null when the file is missing or was refused (any other error is thrown, as before).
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

/** readSessionFile for a file inside a council run folder (the notice names a run folder). */
function readRunFile(file, encoding = 'utf-8', o = {}) { return readSessionFile(file, encoding, { ...o, where: 'run' }); }

/** Forget which refusals were said (a test seam). */
function resetReadNotices() { noted.clear(); }

module.exports = { readSessionFile, readSessionFileIfPresent, readRunFile, resetReadNotices };
