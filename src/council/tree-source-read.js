/**
 * @module council/tree-source-read
 * #307 item 13: the read of one SOURCE file for the copy (tree-snapshot.js :: writeSnapshotFile) and for record
 * detection (tree-records.js :: diskReader), by its identity, so a file swapped between the check and the read is
 * withheld, never followed. One attempt, no retry (a source file is the user's, not a record amicus rewrites by rename):
 * 1. lstat the name (bigint): a link, a folder or anything not a regular file is `not-file`; over `maxBytes`, `too-big`
 *    (judged before the open, so a file over it at the lstat is never opened; one that grows after the lstat is
 *    refused as `too-big` as soon as the read has passed the cap, never buffered whole: step 4 holds at most
 *    `maxBytes`, and the chunk in hand);
 * 2. open it with openFlags('r') (utils/run-file-write.js): O_NOFOLLOW and O_NONBLOCK where the platform has them,
 *    so a link put there after the lstat is refused (ELOOP); Windows has neither, and step 3 stands there alone;
 * 3. fstat the descriptor (bigint): it must still be a regular file with the device and file id the lstat saw, and
 *    that id must not be 0. On a file system that gives distinct files the same non-zero id the check cannot tell a
 *    swap; which file systems do so was not measured. The ids
 *    are compared as BigInt: a plain Stats holds the 64-bit Windows file id as a double, which loses its low bits once
 *    the id passes 2^53 (measured 2026-12-10 on NTFS, Windows 11: 32 of 100 new files had an id past it, 21 lost
 *    low bits as a number), so two files could compare equal;
 * 4. read from the descriptor in chunks, never by the name again, stopping once more than `maxBytes` has been read
 *    (`too-big`); a short chunk is copied to a buffer of exactly the bytes read. The descriptor is closed exactly once
 *    on every path.
 * Leaf module: fs and ../utils/run-file-write.
 */
'use strict';

const fs = require('fs');
const { openFlags } = require('../utils/run-file-write');

const no = (reason) => ({ ok: false, reason });
const closeQuietly = (io, fd) => { try { io.closeSync(fd); } catch { /* a close that throws is not retried */ } };

const CHUNK = 64 * 1024;

/** A copy of the first n bytes in its own allocation (not pooled), so the rest of the chunk is not kept alive behind a view. */
function shrunk(buf, n) {
  const out = Buffer.allocUnsafeSlow(n);
  buf.copy(out, 0, 0, n);
  return out;
}

/** Reads the descriptor in chunks; returns null as soon as the bytes read pass maxBytes. Holds only the bytes read, each short chunk copied to a right-sized buffer (never maxBytes plus one chunk). */
function readBounded(io, fd, maxBytes) {
  const parts = [];
  let total = 0;
  for (;;) {
    const buf = Buffer.allocUnsafe(Math.min(CHUNK, maxBytes - total + 1));
    const n = io.readSync(fd, buf, 0, buf.length, null);
    if (n === 0) { break; }
    total += n;
    if (total > maxBytes) { return null; }
    parts.push(n === buf.length ? buf : shrunk(buf, n));
  }
  return Buffer.concat(parts, total);
}

/**
 * @param {string} file the source file's path
 * @param {number} maxBytes the most bytes it may hold
 * @param {{io?: object, readFile?: function(string, number): Buffer}} [deps] tests only: `io` supplies
 *   {lstatSync, openSync, fstatSync, readSync, closeSync}; `readFile` (replaces the chunked read) is called with (path, fd)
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
  let same;
  try { // a stat an injected io shaped wrongly throws here: closed and unreadable, like a throwing fstat
    const now = io.fstatSync(fd, { bigint: true });
    // Named mutant "IDENTITYSKIPPED": drop the dev/ino comparison below; reddens tests/council/tree-source-read.test.js "a file replaced by another between lstat and open is withheld, counted not-a-file, and the copy goes on".
    // Named mutant "IDENTITYASNUMBER": compare Number(now.ino) === Number(st.ino) (and dev likewise); reddens tests/council/tree-source-read.test.js "an fstat that agrees only as a double is not-file".
    // Named mutant "NOTFILEOPEN": delete `now.isFile() && ` below; reddens tests/council/tree-source-read.test.js "an fstat that is not a regular file is not-file".
    // Named mutant "ZEROID": delete `BigInt(st.ino) !== 0n && ` below; reddens tests/council/tree-source-read.test.js "a file id of 0 is not-file: there is no identity to check".
    // File id 0 (a file system that reports none) would make every swap match: such a file is withheld.
    same = now.isFile() && BigInt(st.ino) !== 0n && BigInt(now.dev) === BigInt(st.dev) && BigInt(now.ino) === BigInt(st.ino);
  } catch { closeQuietly(io, fd); return no('unreadable'); }
  if (!same) {
    // Named mutant "FDLEAK": delete the next line; reddens tests/council/tree-source-read.test.js "the descriptor is closed once on every path".
    closeQuietly(io, fd);
    return no('not-file'); // replaced or swapped since the lstat: withheld, not read
  }
  try {
    // Named mutant "READBYPATH": read by the name (fs.readFileSync(file)) in place of the descriptor; reddens tests/council/tree-source-read.test.js "a file replaced after the fstat is read from the descriptor: the copy holds the original bytes".
    // Named mutant "READUNBOUNDED": replace the next line's readBounded(io, fd, maxBytes) with fs.readFileSync(fd); reddens tests/council/tree-source-read.test.js "a file that grows after the lstat is too-big, and no more than maxBytes plus one chunk is requested".
    const data = deps.readFile ? deps.readFile(file, fd) : readBounded(io, fd, maxBytes);
    return data && data.length <= maxBytes ? { ok: true, data } : no('too-big'); // grew after the lstat: refused (the chunked read stopped at the cap; a `readFile` seam's result is checked here)
  } catch (err) {
    return no(err && err.code === 'ERR_FS_FILE_TOO_LARGE' ? 'too-big' : 'unreadable');
  } finally { closeQuietly(io, fd); }
}

module.exports = { readSourceFile };
