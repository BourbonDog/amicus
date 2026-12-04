/**
 * The one write call of the council run-dir writers (and of the events stream, which also lives in a run
 * dir or a session dir below one), and of every writer into a session directory (a solo session, a wave,
 * a leg; the session forms below, whose refusal names the sessions directory). Amicus creates no link
 * inside a run dir or a session dir (utils/fence-resolver.js, contract point 4), so a link found at the
 * very file a writer is about to write is refused, naming the file, instead of being written through. The folder itself was checked once, before the run's first
 * write (council/run-dir-guard.js); this check is the last one, at the file, for a link that appeared
 * later. Where the platform has O_NOFOLLOW the open refuses a link too, so one planted between the check
 * and the open is not followed either (Windows has no such flag: the check alone stands there).
 * Leaf module: fs, path and ./fence-messages.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { refusalSentence, hardLinkSentence } = require('./fence-messages');

/**
 * The open flags for a write (`'w'`) or an append (`'a'`): O_NOFOLLOW added where the platform has it,
 * fs's own string flag where it has not.
 * @param {'w'|'a'} kind
 * @returns {number|string}
 */
function openFlags(kind) {
  const c = fs.constants;
  if (process.platform === 'win32' || typeof c.O_NOFOLLOW !== 'number') { return kind; }
  return c.O_WRONLY | c.O_CREAT | c.O_NOFOLLOW | (kind === 'a' ? c.O_APPEND : c.O_TRUNC);
}

/**
 * The write options with O_NOFOLLOW open flags for a write (`'w'`) or an append (`'a'`) where the
 * platform has the flag; `opts` unchanged (fs's own default flag) where it has not.
 * @param {object} opts
 * @param {'w'|'a'} kind
 * @returns {object}
 */
function noFollow(opts, kind) {
  const flag = openFlags(kind);
  return typeof flag === 'number' ? { ...opts, flag } : opts;
}

/**
 * Throws, naming the file, unless `file` is missing, or is neither a link nor a regular file with another
 * name on disk (a hard link). Fails closed: an lstat that fails
 * other than ENOENT is thrown, never read as "not a link".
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
  if (!st || typeof st.isSymbolicLink !== 'function') {
    throw new Error(refusalSentence({ reason: 'unreadable', code: 'EINVAL' }, name, where));
  }
  if (st.isSymbolicLink()) { throw new Error(refusalSentence({ reason: 'link', component: name }, name, where)); }
  // A regular file with another name on disk (a hard link): writing it would change that name's contents too.
  if (typeof st.isFile === 'function' && st.isFile() && st.nlink > 1) { throw new Error(hardLinkSentence(name, where)); }
}

/**
 * fs.writeFileSync for a file inside a council run dir: refused when the file is a link.
 * @param {string} file
 * @param {string|Buffer} data
 * @param {{mode?: number}} [opts]
 * @param {object} [io] tests only: {lstatSync, writeFileSync}
 */
function writeRunFile(file, data, opts = {}, io = fs) {
  refuseLinkAt(file, io);
  io.writeFileSync(file, data, noFollow(opts, 'w'));
}

/**
 * fs.appendFileSync for a file inside a council run dir (or a session dir): refused when the file is a link.
 * @param {string} file
 * @param {string|Buffer} data
 * @param {{mode?: number}} [opts]
 * @param {object} [io] tests only: {lstatSync, appendFileSync}
 */
function appendRunFile(file, data, opts = {}, io = fs) {
  refuseLinkAt(file, io);
  io.appendFileSync(file, data, noFollow(opts, 'a'));
}

/**
 * fs.openSync for writing (`'w'`) or appending (`'a'`) a file that a descriptor or a stream will carry (a
 * child's debug.log): the same check, then the open with O_NOFOLLOW where the platform has it. Returns the
 * descriptor; the caller closes it.
 * @param {string} file
 * @param {'w'|'a'} [kind]
 * @param {'run'|'sessions'} [where]
 * @param {object} [io] tests only: {lstatSync, openSync}
 * @returns {number}
 */
function openRunFileForWrite(file, kind = 'w', where = 'run', io = fs) {
  refuseLinkAt(file, io, where);
  return io.openSync(file, openFlags(kind));
}

/** writeRunFile for a file inside a session directory: the refusal names the sessions directory. */
function writeSessionFile(file, data, opts = {}, io = fs) {
  refuseLinkAt(file, io, 'sessions');
  io.writeFileSync(file, data, noFollow(opts, 'w'));
}

/** appendRunFile for a file inside a session directory: the refusal names the sessions directory. */
function appendSessionFile(file, data, opts = {}, io = fs) {
  refuseLinkAt(file, io, 'sessions');
  io.appendFileSync(file, data, noFollow(opts, 'a'));
}

module.exports = { writeRunFile, appendRunFile, openRunFileForWrite, writeSessionFile, appendSessionFile, refuseLinkAt };
