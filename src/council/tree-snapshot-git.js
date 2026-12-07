/**
 * @module council/tree-snapshot-git
 * #307 step 3a: the glue from the git sources (tree-git.js) to the snapshot folder (tree-snapshot.js).
 * Reached through tree-snapshot.js :: buildTreeSnapshot, which loads this file on first use.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const git = require('./tree-git');
// Named mutant OLDGITPROMISOR: make oldGitPartialCloneRefusal return null at once (the refusal is dropped).
const { oldGitPartialCloneRefusal } = require('./tree-git-version');
const { withheldReason } = require('./tree-withheld');
const { detectRecords, diskReader, isCandidateName, MAX_RECORD_BYTES } = require('./tree-records');
const { makeExcluder } = require('./tree-exclude');
const names = require('../utils/fence-names');
const { createSnapshotDir, writeSnapshotFile, resolveCaps, capMessage } = require('./tree-snapshot');
const { resolveBelow } = require('../utils/fence-resolver');

/** A git path is posix: is any segment one the platform cannot hold as a plain name (backslash, colon, NUL, bad UTF-8)? */
function unsafePath(rel) {
  return rel.split('/').some((seg) => /[\\:\0�]/.test(seg) || (seg !== '' && names.refusedName(seg, process.platform, true)));
}

/**
 * The physical path of the working-tree file `rel` below the physical root `rootPhys`, reached through
 * resolveBelow (no link followed) and, for every remembered parent, an lstat before each use; null when
 * a parent is missing or a link or the path escapes. `cache` is per build: parent rel -> physical.
 * Residual: a parent or file swapped for a link between its lstat and the later read is followed.
 * @param {string} rootPhys
 * @param {string} rel posix path from git
 * @param {Map<string, string>} cache
 * @returns {string|null}
 */
function sourcePath(rootPhys, rel, cache) {
  const parts = rel.split('/');
  let phys = rootPhys;
  try {
    for (let i = 1; i < parts.length; i++) {
      const key = parts.slice(0, i).join('/');
      if (!cache.has(key)) {
        const r = resolveBelow(rootPhys, key);
        if (!r.ok || !r.exists) { return null; }
        cache.set(key, r.physical);
      }
      phys = cache.get(key);
      const st = fs.lstatSync(phys);
      if (st.isSymbolicLink() || !st.isDirectory()) { return null; }
    }
  } catch { return null; }
  return path.join(phys, parts[parts.length - 1]);
}

/**
 * Snapshot a git source: the working tree (tracked files plus untracked ones git does not ignore) or
 * the files of a ref (objects read, nothing checked out), always of the whole repository.
 * @returns {Promise<object>} as buildTreeSnapshot
 */
async function snapshotFromGit(opts, deps) {
  const bad = (message) => ({ ok: false, code: 'BAD_ARGS', message });
  const top = git.gitTopLevel(opts.project, deps);
  if (!top.ok) { return bad(top.message); }
  const root = top.root;
  const oldGit = oldGitPartialCloneRefusal(root, deps); // before any other git read here; nothing is created yet
  if (oldGit) { return bad(oldGit); }
  let commit = null;
  if (opts.source === 'ref') {
    const r = git.resolveRef(root, opts.ref, deps);
    if (!r.ok) { return bad(r.message); }
    commit = r.commit;
  }
  let listed;
  try { listed = commit ? git.listRef(root, commit, deps) : git.listWorkingTree(root, deps).map((p) => ({ path: p })); } catch (err) {
    return bad(`Error: git could not list the files (${err.message}).`);
  }
  let made;
  try { made = createSnapshotDir(opts.runId, deps); } catch (err) {
    return bad(`Error: cannot create the snapshot folder (${err.code || err.message}).`);
  }
  const { dir, release } = made;
  const counters = { files: 0, bytes: 0 };
  const withheld = { secret: 0, 'engine-config': 0, instructions: 0, git: 0, 'not-a-file': 0, unreadable: 0 };
  const count = (k) => { withheld[k] = (withheld[k] || 0) + 1; };
  const tally = (w) => { // a failed write is counted; a tripped cap is returned as the refusal
    if (w.ok) { return null; }
    if (w.reason === 'path') { count('not-a-file'); } else if (w.reason === 'unreadable') { count('unreadable'); } else { return capMessage(w.reason, counters, resolveCaps()); }
    return null;
  };
  const wanted = [];
  let problem = null;
  try {
    const rootPhys = fs.realpathSync.native(root); // the repository top is the user's own folder (trusted)
    const excluded = makeExcluder(opts.exclude, deps); // this run's own records (--out-dir, --claude-review, ...)
    const parents = new Map();
    // The candidate record files (run.json / verdict.json) are read, so a record folder is found by what it holds.
    const candidates = new Map();
    if (commit) {
      const want = listed.filter((e) => isCandidateName(e.path.split('/').pop().toLowerCase()));
      const got = await (deps.readBlobs || git.readBlobs)(root, want, (e, buf) => { if (buf) { candidates.set(e.path, buf); } return null; },
        { ...deps, wantBlob: (e, size) => size <= MAX_RECORD_BYTES });
      if (!got.ok) { throw new Error(`git could not read the candidate record files (${got.message})`); }
    }
    const readCandidate = commit ? (rel) => candidates.get(rel) || null : diskReader((rel) => sourcePath(rootPhys, rel, parents));
    const found = detectRecords(listed.filter((e) => !e.path.endsWith('/')).map((e) => e.path), readCandidate);
    const recordCtx = { recordDirs: found.dirs, recordFiles: found.files };
    for (const e of listed) {
      let why = e.path.endsWith('/') ? 'not-a-file' : (unsafePath(e.path) ? 'unsafe-name' : null);
      // Named mutant OWNRECORDSCOPIED: replace the next line's condition with `false`.
      if (!why && excluded(path.join(rootPhys, e.path))) { why = 'amicus-records'; }
      // Named mutant RUNFOLDERCOPIED: pass no `recordDirs` and strip the run-folder rule in tree-withheld.js.
      if (!why) { why = withheldReason(e.path, recordCtx); }
      if (why) { count(why); } else { wanted.push(e); }
    }
    if (commit) {
      const read = await (deps.readBlobs || git.readBlobs)(root, wanted, (e, buf, meta) => {
        if (buf === null) { count(meta.missing ? 'not-a-file' : 'unreadable'); return null; }
        problem = tally(writeSnapshotFile(dir, e.path, buf, counters, deps));
        return problem ? 'stop' : null;
      }, { ...deps, wantBlob: (e, size) => {
        // Named mutant HEADERCAP: make the next line `if (true) { return true; }` (a huge blob is then buffered).
        if (counters.bytes + size <= resolveCaps().bytes) { return true; }
        problem = capMessage('cap-bytes', counters, resolveCaps());
        return 'stop';
      } });
      if (!read.ok) { problem = `Error: git could not read the files of ${opts.ref} (${read.message}).`; }
    } else {
      for (const e of wanted) {
        const abs = sourcePath(rootPhys, e.path, parents);
        let regular = false; // deleted from disk, below a link, a link itself, a submodule folder: not a regular file
        try { regular = abs !== null && fs.lstatSync(abs).isFile(); } catch { /* gone */ }
        if (!regular) { count('not-a-file'); continue; }
        problem = tally(writeSnapshotFile(dir, e.path, abs, counters, deps));
        if (problem) { break; }
      }
    }
  } catch (err) { problem = `Error: the snapshot failed (${err.message}).`; }
  if (problem) { release(); return bad(problem); }
  const tree = { dir, source: opts.source, files: counters.files, bytes: counters.bytes, withheld, release };
  if (commit) { tree.ref = opts.ref; tree.commit = commit; }
  return { ok: true, tree };
}

module.exports = { snapshotFromGit };
