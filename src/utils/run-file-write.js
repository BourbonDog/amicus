/**
 * The one write call of the council run-dir writers (and of the events stream, which also lives in a run
 * dir or a session dir below one), and of every writer that writes IN PLACE into a session directory (a solo
 * session, a wave, a leg; the session forms below, whose refusal names the sessions directory). The files
 * written by temp file and rename (utils/atomic-write.js: metadata.json, progress.json, wave.json, run.json,
 * tally.json, verdict.json) do not come here: a rename replaces a link NAME at the target and never writes
 * through it. Reads have their twin in utils/run-file-read.js. Amicus creates no link
 * inside a run dir or a session dir (utils/fence-resolver.js, contract point 4), so a link found at the
 * very file a writer is about to write is refused, naming the file, instead of being written through. The folder itself was checked once, before the run's first
 * write (council/run-dir-guard.js); this check is the last one, at the file, for a link that appeared
 * later. Where the platform has O_NOFOLLOW the open refuses a link too, so one planted between the check
 * and the open is not followed either (Windows has no such flag: the check alone stands there).
 * The open flags come from Node's own table of the platform's numbers (fs/promises' `constants`), never from
 * an `fs` object: a test that replaces `fs` (a partial mock has no `constants`) or a caller that injects one
 * cannot change or break them.
 * Leaf module: fs, fs/promises, path and ./fence-messages.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { refusalSentence, hardLinkSentence, notRegularSentence } = require('./fence-messages');

/** Node's own table of this platform's open flags (the same object as the real fs.constants). */
function platformConstants() { return require('fs/promises').constants; }

/** O_NONBLOCK from the table, or 0 where it has none. */
function nonBlock(c) { return typeof c.O_NONBLOCK === 'number' ? c.O_NONBLOCK : 0; }

/**
 * The open flags for a write (`'w'`), an append (`'a'`) or a read (`'r'`, utils/run-file-read.js): O_NOFOLLOW
 * added where the platform has it, fs's own string flag where it has not (Windows, or a table without the flag).
 * @param {'w'|'a'|'r'} kind
 * @param {string} [platform] process.platform unless a test injects one
 * @param {object} [c] the flag table: Node's own unless a test injects one
 * @returns {number|string}
 */
function openFlags(kind, platform = process.platform, c = platformConstants()) {
  if (platform === 'win32' || !c || typeof c.O_NOFOLLOW !== 'number') { return kind; }
  if (kind === 'r') { return c.O_RDONLY | c.O_NOFOLLOW | nonBlock(c); } // a FIFO cannot block a read
  // O_NONBLOCK: a FIFO put at the name after refuseLinkAt looked cannot block the open (a regular file ignores it).
  return c.O_WRONLY | c.O_CREAT | c.O_NOFOLLOW | nonBlock(c) | (kind === 'a' ? c.O_APPEND : c.O_TRUNC);
}

/** openFlags for a writer's `io`: a test's io may carry `platform` and `constants`; the real fs carries neither. */
function flagsFor(kind, io) {
  return io === fs ? openFlags(kind) : openFlags(kind, io.platform || process.platform, io.constants || platformConstants());
}

/**
 * The write options with O_NOFOLLOW open flags for a write (`'w'`) or an append (`'a'`) where the
 * platform has the flag; `opts` unchanged (fs's own default flag) where it has not.
 * @param {object} opts
 * @param {'w'|'a'} kind
 * @param {object} [io] the writer's io (flagsFor)
 * @returns {object}
 */
function noFollow(opts, kind, io = fs) {
  const flag = flagsFor(kind, io);
  return typeof flag === 'number' ? { ...opts, flag } : opts;
}

/**
 * Throws, naming the file, unless `file` is missing or is a plain regular file: a link, anything that is not a regular
 * file (a FIFO, a socket, a device, a directory: opening a FIFO waits for its other end) and a regular file with
 * another name on disk (a hard link) are refused before any open. Every in-place writer of a run or session folder
 * and the session lock (utils/session-lock.js) call it. Fails closed: an lstat that fails other than ENOENT is
 * thrown, never read as "not a link".
 * @param {string} file
 * @param {{lstatSync: Function}} io
 * @param {'run'|'sessions'} [where] which directory the refusal names (fence-messages.js)
 */
function refuseLinkAt(file, io, where = 'run') {
  let st;
  try { st = io.lstatSync(file); } catch (err) {
    if (err && err.code === 'ENOENT') { return; }
    throw err;
  }
  const name = path.basename(file);
  if (!st || typeof st.isSymbolicLink !== 'function' || typeof st.isFile !== 'function') { // fail closed on a stat of no known shape
    throw new Error(refusalSentence({ reason: 'unreadable', code: 'EINVAL' }, name, where));
  }
  if (st.isSymbolicLink()) { throw new Error(refusalSentence({ reason: 'link', component: name }, name, where)); }
  if (!st.isFile()) { throw new Error(notRegularSentence(name, where)); } // never opened
  // A regular file with another name on disk (a hard link): writing it would change that name's contents too.
  if (typeof st.isFile === 'function' && st.isFile() && st.nlink > 1) { throw new Error(hardLinkSentence(name, where)); }
}

/**
 * fs.writeFileSync for a file inside a council run dir: refused when the file is a link.
 * @param {string} file
 * @param {string|Buffer} data
 * @param {{mode?: number}} [opts]
 * @param {object} [io] tests only: {lstatSync, writeFileSync, platform?, constants?}
 */
function writeRunFile(file, data, opts = {}, io = fs) {
  refuseLinkAt(file, io);
  io.writeFileSync(file, data, noFollow(opts, 'w', io));
}

/**
 * fs.appendFileSync for a file inside a council run dir (or a session dir): refused when the file is a link.
 * @param {string} file
 * @param {string|Buffer} data
 * @param {{mode?: number}} [opts]
 * @param {object} [io] tests only: {lstatSync, appendFileSync, platform?, constants?}
 */
function appendRunFile(file, data, opts = {}, io = fs) {
  refuseLinkAt(file, io);
  io.appendFileSync(file, data, noFollow(opts, 'a', io));
}

/**
 * fs.openSync for writing (`'w'`) or appending (`'a'`) a file that a descriptor or a stream will carry (a
 * child's debug.log): the same check, then the open with O_NOFOLLOW where the platform has it. Returns the
 * descriptor; the caller closes it.
 * @param {string} file
 * @param {'w'|'a'} [kind]
 * @param {'run'|'sessions'} [where]
 * @param {object} [io] tests only: {lstatSync, openSync, platform?, constants?}
 * @returns {number}
 */
function openRunFileForWrite(file, kind = 'w', where = 'run', io = fs) {
  refuseLinkAt(file, io, where);
  return io.openSync(file, flagsFor(kind, io));
}

/** writeRunFile for a file inside a session directory: the refusal names the sessions directory. */
function writeSessionFile(file, data, opts = {}, io = fs) {
  refuseLinkAt(file, io, 'sessions');
  io.writeFileSync(file, data, noFollow(opts, 'w', io));
}

/**
 * Create a file inside a session directory only when there is none: `wx` never replaces one and never follows a link.
 * @returns {boolean} false when a file (or a link) is there already
 */
function createSessionFile(file, data, opts = {}) {
  try { fs.writeFileSync(file, data, { ...opts, flag: 'wx' }); } catch (err) {
    if (err.code === 'EEXIST') { return false; }
    throw err;
  }
  return true;
}

/** appendRunFile for a file inside a session directory: the refusal names the sessions directory. */
function appendSessionFile(file, data, opts = {}, io = fs) {
  refuseLinkAt(file, io, 'sessions');
  io.appendFileSync(file, data, noFollow(opts, 'a', io));
}

module.exports = { writeRunFile, appendRunFile, openRunFileForWrite, writeSessionFile, createSessionFile, appendSessionFile, refuseLinkAt, openFlags, platformConstants };
