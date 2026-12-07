/**
 * @module council/tree-snapshot
 * #307 step 3a: the temp folder that holds a clean copy of a tree for review seats to read, and the
 * copy of a prepared folder into it. Git sources (later tasks) fill the same folder through
 * writeSnapshotFile. The snapshot holds only files the user already has; it is NOT private: on
 * Windows mkdtempSync yields mode 666 and another local process can find the fixed prefix
 * (electron-custody.js measured both).
 *
 * Cleanup has three layers: release() (normal), a synchronous process 'exit' hook (a forced exit;
 * the pattern of run-retry-length-engine.js :: reapOnExit) and a sweep of `amicus-tree-*` leftovers
 * older than 24 hours at the next creation (a hard kill runs no hook).
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { withheldReason } = require('./tree-withheld');
const { resolveBelow } = require('../utils/fence-resolver');

const PREFIX = 'amicus-tree-';
const SWEEP_AGE_MS = 24 * 60 * 60 * 1000;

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

/** Remove a folder, best effort, synchronously (safe inside an 'exit' handler). */
function removeQuietly(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* best-effort cleanup */ }
}

/** Remove `amicus-tree-*` siblings in `root` whose mtime is over 24 hours old; never throws. */
function sweepOld(root, now) {
  let names = [];
  try { names = fs.readdirSync(root); } catch { return; }
  for (const name of names) {
    if (!name.startsWith(PREFIX)) { continue; }
    const full = path.join(root, name);
    try {
      const st = fs.lstatSync(full);
      if (st.isDirectory() && now - st.mtimeMs > SWEEP_AGE_MS) { removeQuietly(full); }
    } catch { /* gone already */ }
  }
}

/**
 * Create the snapshot folder under the physical temp root, after sweeping old leftovers.
 * @param {string} runId carried for the caller's logs; not part of the folder name
 * @param {{tmpRoot?: string, now?: number}} [deps] tests only
 * @returns {{dir: string, release: function(): void}} `dir` is a physical, long-form path; `release`
 *   removes the folder and the exit hook, and may be called twice
 */
function createSnapshotDir(runId, deps = {}) {
  const root = fs.realpathSync.native(deps.tmpRoot || os.tmpdir());
  sweepOld(root, deps.now === undefined ? Date.now() : deps.now);
  const dir = fs.mkdtempSync(path.join(root, PREFIX));
  try { fs.chmodSync(dir, 0o700); } catch { /* Windows ignores modes */ }
  const hook = () => removeQuietly(dir);
  // Named mutant NOEXITHOOK: delete the next line (a forced exit then leaves the folder behind).
  process.once('exit', hook);
  let released = false;
  const release = () => {
    if (released) { return; }
    released = true;
    process.removeListener('exit', hook);
    removeQuietly(dir);
  };
  return { dir, release };
}

/**
 * Write one regular file into the snapshot. Parents are created below `dir` one component at a
 * time, each judged by resolveBelow (no link followed, nothing outside `dir`).
 * @param {string} dir the snapshot folder from createSnapshotDir
 * @param {string} relPath posix-separated, relative to `dir`
 * @param {Buffer|string} bufferOrSourcePath the bytes, or the path of a regular file to read
 * @param {{files: number, bytes: number}} counters running totals, updated on success
 * @returns {{ok: true}|{ok: false, reason: 'cap-files'|'cap-bytes'|'path'}}
 */
function writeSnapshotFile(dir, relPath, bufferOrSourcePath, counters) {
  const caps = resolveCaps();
  // Named mutant CAPIGNORED: replace the next line's condition with `false`.
  if (counters.files + 1 > caps.files) { return { ok: false, reason: 'cap-files' }; }
  let data = bufferOrSourcePath;
  try {
    if (typeof data === 'string') {
      if (!fs.lstatSync(data).isFile()) { return { ok: false, reason: 'path' }; }
      data = fs.readFileSync(data);
    }
  } catch { return { ok: false, reason: 'path' }; }
  // Named mutant CAPIGNORED applies to this check too.
  if (counters.bytes + data.length > caps.bytes) { return { ok: false, reason: 'cap-bytes' }; }
  const parts = String(relPath).split('/');
  try {
    for (let i = 1; i < parts.length; i++) {
      const parent = resolveBelow(dir, parts.slice(0, i).join('/'));
      if (!parent.ok) { return { ok: false, reason: 'path' }; }
      if (!parent.exists) { fs.mkdirSync(parent.physical); }
    }
    const target = resolveBelow(dir, parts.join('/'));
    if (!target.ok) { return { ok: false, reason: 'path' }; }
    fs.writeFileSync(target.physical, data, { mode: 0o600 });
  } catch { return { ok: false, reason: 'path' }; }
  counters.files += 1;
  counters.bytes += data.length;
  return { ok: true };
}

/** The refusal for a tripped cap; names what was found so far, the cap and both env names. */
function capMessage(reason, counters, caps) {
  const what = reason === 'cap-files'
    ? `more than ${caps.files} files (${counters.files + 1} found so far)`
    : `more than ${Math.round(caps.bytes / 1024 / 1024)} MB (${counters.bytes} bytes copied so far)`;
  return `Error: --tree-from folder holds ${what}. Raise the cap with AMICUS_TREE_MAX_FILES or AMICUS_TREE_MAX_MB, or point it at a smaller folder.`;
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
function snapshotFromFolder(fromDir, runId, deps = {}) {
  try {
    if (!fs.statSync(fromDir).isDirectory()) { throw new Error('not a folder'); }
  } catch {
    return { ok: false, code: 'BAD_ARGS', message: `Error: --tree-from ${fromDir} is not a readable folder.` };
  }
  const { dir, release } = createSnapshotDir(runId, deps);
  const counters = { files: 0, bytes: 0 };
  const withheld = { secret: 0, 'engine-config': 0, instructions: 0, git: 0, 'not-a-file': 0 };
  const fail = (message) => { release(); return { ok: false, code: 'BAD_ARGS', message }; };
  const walk = (abs, rel) => {
    let entries;
    try { entries = fs.readdirSync(abs, { withFileTypes: true }); } catch (err) {
      return `Error: --tree-from cannot read ${abs} (${err.code || 'error'}).`;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const e of entries) {
      const childAbs = path.join(abs, e.name);
      const childRel = rel ? `${rel}/${e.name}` : e.name;
      // Named mutant FOLLOWLINKS: replace `e.isDirectory()` / `e.isFile()` below with
      // `fs.statSync(childAbs).isDirectory()` / `.isFile()` (a link is then walked or copied).
      if (e.isDirectory()) {
        const err = walk(childAbs, childRel);
        if (err) { return err; }
        continue;
      }
      const why = withheldReason(childRel);
      if (why) { withheld[why] += 1; continue; }
      if (!e.isFile()) { withheld['not-a-file'] += 1; continue; }
      const w = writeSnapshotFile(dir, childRel, childAbs, counters);
      if (!w.ok && w.reason === 'path') { withheld['not-a-file'] += 1; continue; }
      if (!w.ok) { return capMessage(w.reason, counters, resolveCaps()); }
    }
    return null;
  };
  const problem = walk(fromDir, '');
  if (problem) { return fail(problem); }
  return { ok: true, tree: { dir, source: 'folder', files: counters.files, bytes: counters.bytes, withheld, release } };
}

module.exports = { TREE_CAPS, resolveCaps, createSnapshotDir, writeSnapshotFile, snapshotFromFolder };
