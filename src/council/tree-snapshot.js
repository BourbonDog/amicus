/**
 * @module council/tree-snapshot
 * #307 step 3a: the temp snapshot folder that review seats read, and the copy of a prepared folder into it.
 * The git sources (tree-snapshot-git.js) fill the same folder through
 * writeSnapshotFile; buildTreeSnapshot is the one entry point. The snapshot holds only files the user already has.
 * What keeps other local users out is the temp root's own protection, nothing of amicus's: on POSIX mkdtemp's mode
 * 0700; on Windows the folder inherits the temp folder's ACL (measured 2026-12-07 on a per-user %TEMP%: the user,
 * SYSTEM and Administrators only; Node's mode bits mean nothing there). A shared or world-readable temp root removes that.
 *
 * Cleanup has three layers: release() (normal), a synchronous process 'exit' hook (a forced exit;
 * the pattern of run-retry-length-engine.js :: reapOnExit) and, at the next creation, a sweep of leftovers a hard
 * kill left (no hook runs): only marked folders whose owner process is gone and older than 24 hours (tree-sweep.js).
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { withheldReason } = require('./tree-withheld');
const { makeExcluder, physical } = require('./tree-exclude');
const { resolveBelow } = require('../utils/fence-resolver');
const { readSourceFile } = require('./tree-source-read');
const { errorTypeAndCode } = require('./tree-outcome'); // a throw is said by type and code, never its message (#307 follow-ups)
const names = require('../utils/fence-names');

const PREFIX = 'amicus-tree-';
const sweep = require('./tree-sweep');
/** Per build (keyed by its counters object): relative parent path -> physical path, verified below the root. */
const verified = new WeakMap();

/** Default caps; resolveCaps applies the env overrides. */
const TREE_CAPS = { files: 20000, bytes: 200 * 1024 * 1024 };

/**
 * The caps in force: TREE_CAPS, overridden by AMICUS_TREE_MAX_FILES and AMICUS_TREE_MAX_MB. A value
 * that is not a positive integer is ignored and the default kept.
 * @param {object} [env] defaults to process.env
 * @returns {{files: number, bytes: number}}
 */
function resolveCaps(env = process.env) {
  const positive = (v) => (/^[1-9]\d*$/.test(String(v || '')) ? Number(v) : null);
  const files = positive(env.AMICUS_TREE_MAX_FILES);
  const mb = positive(env.AMICUS_TREE_MAX_MB);
  return { files: files || TREE_CAPS.files, bytes: mb ? mb * 1024 * 1024 : TREE_CAPS.bytes };
}

/**
 * Create the snapshot folder under the physical temp root, after sweeping abandoned leftovers, with its owner
 * marker beside it (tree-sweep.js; the marker is a sibling file, so no seat reading the folder can read it).
 * @param {string} runId carried for the caller's logs; not part of the folder name
 * @param {{tmpRoot?: string, now?: number, pidAlive?: function}} [deps] tests only
 * @returns {{dir: string, release: function(): void}} `dir` is a physical, long-form path; `release`
 *   removes the folder, its marker and the exit hook, and may be called twice
 */
function createSnapshotDir(runId, deps = {}) {
  const root = fs.realpathSync.native(deps.tmpRoot || os.tmpdir());
  sweep.sweepOld(root, deps.now === undefined ? Date.now() : deps.now, deps);
  const dir = fs.mkdtempSync(path.join(root, PREFIX));
  try { fs.chmodSync(dir, 0o700); } catch { /* Windows ignores modes */ }
  try { sweep.writeMarker(dir); } catch (err) { sweep.removeQuietly(dir); throw err; }
  const removeBoth = () => { sweep.removeQuietly(dir); sweep.removeQuietly(sweep.markerOf(dir)); };
  const hook = () => removeBoth();
  // Named mutant NOEXITHOOK: delete the next line (a forced exit then leaves the folder behind).
  process.once('exit', hook);
  let released = false;
  const release = () => {
    if (released) { return; }
    released = true;
    process.removeListener('exit', hook);
    removeBoth();
  };
  return { dir, release };
}

/**
 * Write one regular file into the snapshot. Parents are created below `dir` one component at a
 * time, each judged by resolveBelow (no link followed, nothing outside `dir`); parents verified earlier
 * in the same build are remembered, and EVERY remembered ancestor is lstat'ed again before each write
 * and refused when it is no longer a plain folder (a junction or symlink swapped in). Guaranteed: no
 * write lands outside `dir` or through a link that is in place at that lstat. Not guaranteed: a swap
 * between that lstat and the open of the file (a race against a local process with access to the temp folder:
 * your own account's, or anyone's when the temp folder is shared; see the module docblock).
 * The source is read by its identity (council/tree-source-read.js): it is lstat'ed, opened without following a final
 * link where the platform can, and fstat'ed; a source that is no longer the same regular file at the fstat is not read
 * and counts as 'path'.
 *
 * @param {string} dir the snapshot folder from createSnapshotDir
 * @param {string} relPath posix-separated, relative to `dir`
 * @param {Buffer|string} bufferOrSourcePath the bytes, or the path of a regular file to read
 * @param {{files: number, bytes: number}} counters running totals, updated on success
 * @param {{readFile?: function, writeSync?: function, io?: object}} [deps] tests only: the read and write seams
 * @returns {{ok: true}|{ok: false, reason: 'cap-files'|'cap-bytes'|'path'|'unreadable'}} `unreadable`: a regular
 *   source file that could not be read, or a copy whose write failed after the file was created (it is removed)
 */
function writeSnapshotFile(dir, relPath, bufferOrSourcePath, counters, deps = {}) {
  const caps = resolveCaps();
  if (names.refusedRel(String(relPath), process.platform)) { return { ok: false, reason: 'path' }; } // no `..`, absolute or empty part
  // Named mutant CAPIGNORED: replace the next line's condition with `false`.
  if (counters.files + 1 > caps.files) { return { ok: false, reason: 'cap-files' }; }
  let data = bufferOrSourcePath;
  if (typeof data === 'string') { // the size is checked before the open and after the read (tree-source-read.js)
    const r = readSourceFile(data, caps.bytes - counters.bytes, deps);
    if (!r.ok) { return { ok: false, reason: { 'not-file': 'path', 'too-big': 'cap-bytes' }[r.reason] || 'unreadable' }; }
    data = r.data;
  }
  // Named mutant CAPIGNORED applies to this check too (a Buffer has no lstat size).
  if (counters.bytes + data.length > caps.bytes) { return { ok: false, reason: 'cap-bytes' }; }
  const parts = String(relPath).split('/');
  const name = parts[parts.length - 1];
  let target;
  let fd;
  try {
    // Parents already created and verified below `dir` during this build are remembered, so
    // resolveBelow (which lists every ancestor) runs once per NEW folder, not once per file.
    if (!verified.has(counters)) { verified.set(counters, new Map([['', dir]])); }
    const known = verified.get(counters);
    let parentPhysical = dir;
    for (let i = 1; i < parts.length; i++) {
      const key = parts.slice(0, i).join('/');
      if (known.has(key)) {
        parentPhysical = known.get(key);
      } else {
        const parent = resolveBelow(dir, key);
        if (!parent.ok) { return { ok: false, reason: 'path' }; }
        if (!parent.exists) { fs.mkdirSync(parent.physical); }
        known.set(key, parent.physical);
        parentPhysical = parent.physical;
      }
      const pst = fs.lstatSync(parentPhysical); // a remembered parent may have been swapped for a link since
      if (pst.isSymbolicLink() || !pst.isDirectory()) { return { ok: false, reason: 'path' }; }
    }
    // The file's own name must be one plain segment; 'wx' refuses an existing entry, a link included.
    if (names.refusedRel(name, process.platform) || names.refusedName(name, process.platform, true)) { return { ok: false, reason: 'path' }; }
    target = path.join(parentPhysical, name);
    fd = fs.openSync(target, 'wx', 0o600);
  } catch { return { ok: false, reason: 'path' }; }
  // Council round 2 B2: a copied file is whole or absent. Write until every byte is written; on any error after the file
  // was created, close it, remove it and count it 'unreadable' (the copy goes on, as for any file that cannot be copied).
  // Named mutant PARTIALFILEKEPT: delete the unlink line below (a short or failed write then leaves a part file).
  // M6: the descriptor is closed at most once (a close that throws is not retried on a number the OS may have reused).
  const close = (n) => (deps.closeSync ? deps.closeSync(n) : fs.closeSync(n));
  let open = true;
  try {
    let off = 0;
    while (off < data.length) {
      const n = deps.writeSync ? deps.writeSync(fd, data, off, data.length - off) : fs.writeSync(fd, data, off, data.length - off);
      if (!(n > 0)) { throw new Error('the write made no progress'); }
      off += n;
    }
    open = false;
    close(fd);
  } catch {
    if (open) { open = false; try { close(fd); } catch { /* the write already failed */ } }
    try { fs.unlinkSync(target); } catch { /* best effort: the copy's folder is removed at release */ }
    return { ok: false, reason: 'unreadable' };
  }
  counters.files += 1;
  counters.bytes += data.length;
  return { ok: true };
}

/**
 * The refusal for a tripped cap: what was found so far, the cap and both env names (the caller names the flag).
 * `listed`: the counters are the whole listing, judged before any copy (I1), not a running total.
 */
function capMessage(reason, counters, caps, listed = false) {
  const what = reason === 'cap-files'
    ? `more than ${caps.files} files (${listed ? `${counters.files} listed` : `${counters.files + 1} found so far`})`
    : `more than ${Math.round(caps.bytes / 1024 / 1024)} MB (${counters.bytes} bytes ${listed ? 'listed' : 'copied so far'})`;
  return `Error: the tree holds ${what}. Raise the cap with AMICUS_TREE_MAX_FILES or AMICUS_TREE_MAX_MB, or choose a smaller tree.`;
}

/**
 * Copy the regular, non-withheld files of `fromDir` into a new snapshot. Links are never followed.
 * @param {string} fromDir the prepared folder
 * @param {string} runId
 * @param {object} [deps] as createSnapshotDir
 * @returns {{ok: true, tree: {dir: string, source: 'folder', files: number, bytes: number,
 *   withheld: Record<string, number>, release: function(): void}}
 *   | {ok: false, code: 'BAD_ARGS', message: string}}
 */
function snapshotFromFolder(fromDir, runId, deps = {}, exclude = []) {
  try {
    if (!fs.statSync(fromDir).isDirectory()) { throw new Error('not a folder'); }
  } catch {
    return { ok: false, code: 'BAD_ARGS', message: `Error: --tree-from ${fromDir} is not a readable folder.` };
  }
  // Council round 2 B1: a source inside a folder the rules leave out whole is refused before anything is made.
  const inside = require('./tree-source-root').protectedRootReason(fromDir);
  if (inside) { return { ok: false, code: 'BAD_ARGS', message: `Error: ${inside}.` }; }
  let made;
  try { made = createSnapshotDir(runId, deps); } catch (err) {
    return { ok: false, code: 'BAD_ARGS',
      message: `Error: cannot create the snapshot folder under ${deps.tmpRoot || os.tmpdir()} (${errorTypeAndCode(err)}).` };
  }
  const { dir, release } = made;
  // m6: anything that throws after the folder exists (a very deep tree's RangeError, an fs error) releases it here.
  // Named mutant FOLDERTHROWKEEPS: replace the catch body with `throw err;`.
  try { return fillFromFolder(fromDir, dir, release, deps, exclude); } catch (err) {
    release();
    // Named mutant "FOLDERMESSAGESAID": `(${err && err.message})` for `(${errorTypeAndCode(err)})`; reddens tests/council/tree-snapshot-folder-guards.test.js "a throw while a --tree-from copy is made or filled says the error's type and code, never its message".
    return { ok: false, code: 'BAD_ARGS', message: `Error: the copy of --tree-from ${fromDir} failed (${errorTypeAndCode(err)}).` };
  }
}

/**
 * C3 (council round 1): the physical path of the folder `abs` when, right now, it is a real folder (not a link) whose
 * physical path lies below `rootPhys`; else null. Residual: a swap between this check and the read that follows.
 * Named mutant FOLDERSWAPFOLLOWED: make this return `abs` at once.
 * @returns {string|null}
 */
function folderStillPlain(abs, rootPhys) {
  try {
    const st = fs.lstatSync(abs);
    if (st.isSymbolicLink() || !st.isDirectory()) { return null; }
    const real = fs.realpathSync.native(abs);
    const fold = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
    const root = fold(rootPhys);
    return fold(real).startsWith(root.endsWith(path.sep) ? root : root + path.sep) ? real : null;
  } catch { return null; }
}

/** The body of snapshotFromFolder once its folder exists; may throw (the caller releases). */
function fillFromFolder(fromDir, dir, release, deps, exclude) {
  const counters = { files: 0, bytes: 0 };
  const withheld = { secret: 0, 'engine-config': 0, instructions: 0, git: 0, 'not-a-file': 0, unreadable: 0 };
  const fail = (message) => { release(); return { ok: false, code: 'BAD_ARGS', message }; };
  // m5: the snapshot's own folder is left out, so a source that holds the temp root never copies the copy into itself.
  // Named mutant COPYINTOSELF: drop `dir` from the next line.
  const excluded = makeExcluder([...(exclude || []), dir, sweep.markerOf(dir)], deps); // and its owner marker beside it
  const fromPhys = physical(fromDir);
  const tr = require('./tree-records');
  const read = tr.diskReader((rel) => path.join(fromDir, ...rel.split('/')), deps);
  const found = tr.detectRecords(tr.listFolderFiles(fromDir), (rel) => tr.decideContent(rel.slice(rel.lastIndexOf('/') + 1).toLowerCase(), read(rel)));
  const ctx = { recordDirs: found.dirs, recordFiles: found.files, rootName: require('./tree-source-root').rootNameOf(fromDir) }; // B1
  const records = (childRel, isDir) => excluded(path.join(fromPhys, childRel)) || withheldReason(isDir ? `${childRel}/x` : childRel, ctx) === 'amicus-records'; // one of amicus's own records
  const list = (p) => (deps.readdirSync ? deps.readdirSync(p, { withFileTypes: true }) : fs.readdirSync(p, { withFileTypes: true }));
  const walk = (abs, rel) => {
    let entries;
    try { entries = list(abs); } catch (err) {
      return `Error: --tree-from cannot read ${abs} (${err.code || 'error'}).`;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const e of entries) {
      const childAbs = path.join(abs, e.name);
      const childRel = rel ? `${rel}/${e.name}` : e.name;
      // Named mutant FOLLOWLINKS: replace `e.isDirectory()` / `e.isFile()` below with
      // `fs.statSync(childAbs).isDirectory()` / `.isFile()` (a link is then walked or copied).
      if (e.isDirectory()) {
        // A withheld folder (.git, .opencode) is skipped whole and counted once under its reason.
        const lower = e.name.toLowerCase();
        if (lower === '.git' || lower === '.opencode') { withheld[withheldReason(childRel)] += 1; continue; }
        if (records(childRel, true)) { withheld['amicus-records'] = (withheld['amicus-records'] || 0) + 1; continue; }
        // Council round 4 B1: a folder the rules withhold whole (.ssh, .gnupg, .config/gcloud) is not entered, so one that
        // cannot be read never fails the copy; counted once. Named mutant UNREADABLESECRETFAILS: delete the next line.
        const whole = withheldReason(`${childRel}/x`, ctx); if (whole) { withheld[whole] += 1; continue; }
        // C3: the listing is old news by now; the folder is judged again just before it is read, and read by that verified path.
        const verifiedDir = folderStillPlain(childAbs, fromPhys);
        if (verifiedDir === null) { withheld['not-a-file'] += 1; continue; } // swapped for a link (or gone) since the listing
        const err = walk(verifiedDir, childRel);
        if (err) { return err; }
        continue;
      }
      if (records(childRel)) { withheld['amicus-records'] = (withheld['amicus-records'] || 0) + 1; continue; }
      const why = withheldReason(childRel, ctx);
      if (why) { withheld[why] += 1; continue; }
      if (!e.isFile()) { withheld['not-a-file'] += 1; continue; }
      const w = writeSnapshotFile(dir, childRel, childAbs, counters, deps);
      if (!w.ok && w.reason === 'path') { withheld['not-a-file'] += 1; continue; }
      if (!w.ok && w.reason === 'unreadable') { withheld.unreadable += 1; continue; }
      if (!w.ok) { return capMessage(w.reason, counters, resolveCaps()); }
    }
    return null;
  };
  const problem = walk(fromDir, '');
  if (problem) { return fail(problem); }
  return { ok: true, tree: { dir, source: 'folder', files: counters.files, bytes: counters.bytes, withheld, release } };
}

/**
 * The one entry point: build the snapshot a tree run's seats read.
 * @param {{source: 'working-tree'|'ref'|'folder', scope?: 'tracked'|'all', project?: string, ref?: string, fromDir?: string, runId?: string, exclude?: string[], top?: string}} opts
 *   `scope` (working tree only): 'tracked' copies the files git tracks; 'all' (the default) adds the untracked ones git does not ignore; `noHardLinks` (working tree only, set over MCP): a file with nlink > 1 counts as 'not-a-file'
 * @param {object} [deps] tests only (tmpRoot, now, readFile, and the tree-git seams)
 * @returns {Promise<{ok: true, tree: {dir: string, source: string, files: number, bytes: number,
 *   withheld: Record<string, number>, release: function(): void, ref?: string, commit?: string}}
 *   | {ok: false, code: 'BAD_ARGS', message: string}>} `withheld` gains `unsafe-name` only when a git path
 *   was refused for its name; a git ref also sets `ref` (as typed) and `commit`; the working tree sets `scope`
 */
async function buildTreeSnapshot(opts, deps = {}) {
  if (opts.source === 'folder') { return snapshotFromFolder(opts.fromDir, opts.runId, deps, opts.exclude); }
  return require('./tree-snapshot-git').snapshotFromGit(opts, deps); // loaded here: that file requires this one
}

module.exports = { PREFIX, TREE_CAPS, resolveCaps, createSnapshotDir, writeSnapshotFile, snapshotFromFolder, buildTreeSnapshot, capMessage };
