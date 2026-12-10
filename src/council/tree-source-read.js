/**
 * @module council/tree-source-read
 * #307 item 13: the read of one SOURCE file for the copy (tree-snapshot.js :: writeSnapshotFile) and for record
 * detection (tree-records.js :: diskReader), by its identity, so a file swapped between the check and the read is
 * withheld, never followed. One attempt, no retry (a source file is the user's, not a record amicus rewrites by rename):
 * 1. lstat the name (bigint): a link, a folder or anything not a regular file is `not-file`; over `maxBytes`, `too-big`
 *    (judged before the open, so a huge file is never buffered);
 * 2. open it with openFlags('r') (utils/run-file-write.js): O_NOFOLLOW and O_NONBLOCK where the platform has them,
 *    so a link put there after the lstat is refused (ELOOP); Windows has neither, and step 3 stands there alone;
 * 3. fstat the descriptor (bigint): it must still be a regular file with the device and file id the lstat saw. The ids
 *    are compared as BigInt: a plain Stats holds the 64-bit Windows file id as a double, which loses its low bits once
 *    the id passes 2^53 (measured 2026-12-10 on NTFS, Windows 11: 32 of 100 new files had an id past it, 21 lost
 *    low bits as a number), so two files could compare equal;
 * 4. read from the descriptor, never by the name again, and close it (exactly once on every path).
 * Leaf module: fs and ../utils/run-file-write.
 */
'use strict';

const fs = require('fs');
const { openFlags } = require('../utils/run-file-write');

const no = (reason) => ({ ok: false, reason });
const closeQuietly = (io, fd) => { try { io.closeSync(fd); } catch { /* a close that throws is not retried */ } };

/**
 * @param {string} file the source file's path
 * @param {number} maxBytes the most bytes it may hold
 * @param {{io?: object, readFile?: function(string, number): Buffer}} [deps] tests only: `io` supplies
 *   {lstatSync, openSync, fstatSync, closeSync}; `readFile` is called with (path, fd)
 * @returns {{ok: true, data: Buffer}|{ok: false, reason: 'missing'|'not-file'|'too-big'|'unreadable'}}
 */
function readSourceFile(file, maxBytes, deps = {}) {
  const io = deps.io || fs;
  let st;
  try { st = io.lstatSync(file, { bigint: true }); } catch (err) { return no(err && err.code === 'ENOENT' ? 'missing' : 'unreadable'); }
  if (!st.isFile()) { return no('not-file'); }
  if (Number(st.size) > maxBytes) { return no('too-big'); }
  let fd;
  try { fd = io.openSync(file, openFlags('r')); } catch (err) {
    const code = err && err.code;
    if (code === 'ELOOP' || code === 'EMLINK') { return no('not-file'); } // a link put there after the lstat
    return no(code === 'ENOENT' ? 'missing' : 'unreadable');
  }
  let now;
  try { now = io.fstatSync(fd, { bigint: true }); } catch { closeQuietly(io, fd); return no('unreadable'); }
  // Named mutant "IDENTITYSKIPPED": drop the dev/ino comparison below; reddens tests/council/tree-source-read.test.js "a file replaced by another between lstat and open is withheld, counted not-a-file, and the copy goes on".
  // Named mutant "IDENTITYASNUMBER": compare Number(now.ino) === Number(st.ino) (and dev likewise); reddens tests/council/tree-source-read.test.js "an fstat that agrees only as a double is not-file".
  const same = BigInt(now.dev) === BigInt(st.dev) && BigInt(now.ino) === BigInt(st.ino);
  if (!now.isFile() || !same) {
    // Named mutant "FDLEAK": delete the next line; reddens tests/council/tree-source-read.test.js "the descriptor is closed once on every path".
    closeQuietly(io, fd);
    return no('not-file'); // replaced or swapped since the lstat: withheld, not read
  }
  try {
    // Named mutant "READBYPATH": fs.readFileSync(file) for fs.readFileSync(fd); reddens tests/council/tree-source-read.test.js "a file replaced after the fstat is read from the descriptor: the copy holds the original bytes".
    return { ok: true, data: deps.readFile ? deps.readFile(file, fd) : fs.readFileSync(fd) };
  } catch (err) {
    return no(err && err.code === 'ERR_FS_FILE_TOO_LARGE' ? 'too-big' : 'unreadable');
  } finally { closeQuietly(io, fd); }
}

module.exports = { readSourceFile };
