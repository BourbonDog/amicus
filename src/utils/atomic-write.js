/**
 * Atomic file write helper.
 *
 * Writes data to a unique temp file alongside the target, then renames it into
 * place. Rename is atomic on a single filesystem, so a crash mid-write leaves
 * the original file intact rather than a truncated/corrupt one. This is the
 * pattern already used by council/verdict.js, session-index.js, and
 * model-catalog.js; this module shares it for metadata writes.
 *
 * Links: the temp file is created in the target's folder, and the rename replaces whatever NAME is at the
 * target: POSIX rename(2) replaces a symbolic link there (one to a directory too) without following it; on Windows a
 * file link is replaced, and a rename onto a directory link (a junction or directory symlink) fails, since Windows
 * treats that link as a directory. So a link at the target is replaced or the write fails; it is never written
 * through. This writer does
 * not go through utils/run-file-write.js, whose refusal is for the writers that write in place.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

/**
 * Atomically write `data` to `filePath` via temp file + rename.
 *
 * The temp name is unique per write (pid + random suffix) so concurrent writers
 * never collide on the same temp file. On any failure the temp file is cleaned
 * up best-effort. Errors propagate to the caller.
 *
 * @param {string} filePath - Destination path.
 * @param {string|Buffer} data - Content to write.
 * @param {{mode?: number}} [opts] - Write options; `mode` sets file permissions.
 */
/** Block the thread for `ms` (callers here are all synchronous). */
// shortcut: blocks the whole event loop (the MCP server's too) for up to ~0.9 s of win32 rename retries, make the write path async if that stall is ever seen.
function sleepSync(ms) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }

const LOCK_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);

/** Windows antivirus/indexers briefly hold the target open: retry ~10x within ~1 s there. */
function renameRetrying(tmp, filePath) {
  for (let i = 0; ; i++) {
    try { return fs.renameSync(tmp, filePath); } catch (err) {
      if (process.platform !== 'win32' || !LOCK_CODES.has(err.code) || i >= 9) { throw err; }
      sleepSync(20 * (i + 1)); // 20..180 ms, 900 ms total
    }
  }
}

function writeFileAtomic(filePath, data, opts = {}) {
  const dir = path.dirname(filePath);
  const base = path.basename(filePath);
  const tmp = path.join(dir, `.${base}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`);
  try {
    fs.writeFileSync(tmp, data, { mode: opts.mode });
    renameRetrying(tmp, filePath); // atomic on a single filesystem
  } catch (err) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* best-effort cleanup */ }
    throw err;
  }
}

/**
 * writeFileAtomic for a file the user may have linked elsewhere (a `.env` in a dotfiles repo): writes to the
 * link's target, so the link survives. A link to a file that does not exist yet creates that file.
 * A dangling link is resolved one level only.
 * @param {string} filePath @param {string|Buffer} data @param {{mode?: number}} [opts]
 */
function writeFileAtomicFollowingLinks(filePath, data, opts) {
  let target;
  try {
    target = fs.realpathSync(filePath);
  } catch (err) {
    if (err.code !== 'ENOENT') { throw err; }
    try { target = path.resolve(path.dirname(filePath), fs.readlinkSync(filePath)); } catch { target = filePath; }
  }
  writeFileAtomic(target, data, opts);
}

module.exports = { writeFileAtomic, writeFileAtomicFollowingLinks, renameRetrying, sleepSync, LOCK_CODES };
