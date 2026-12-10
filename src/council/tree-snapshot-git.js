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
const { findRecords } = require('./tree-records-git');
const { makeExcluder } = require('./tree-exclude');
const names = require('../utils/fence-names');
const { createSnapshotDir, writeSnapshotFile, resolveCaps, capMessage } = require('./tree-snapshot');
const { resolveBelow } = require('../utils/fence-resolver');
// An fs error's message holds a path in the repository, and a reason here reaches run.json and the MCP status: the
// catches below say its type and code only (#307 follow-ups). git's own stderr (the listing) is said as git wrote it.
const { errorTypeAndCode } = require('./tree-outcome');

/** A git path is posix: is any segment one the platform cannot hold as a plain name (backslash, colon, NUL, bad UTF-8)? */
function unsafePath(rel) {
  return rel.split('/').some((seg) => /[\\:\0�]/.test(seg) || (seg !== '' && names.refusedName(seg, process.platform, true)));
}

/**
 * The physical path of the working-tree file `rel` below the physical root `rootPhys`, reached through
 * resolveBelow (no link followed) and, for every remembered parent, an lstat before each use; null when
 * a parent is missing or a link or the path escapes. `cache` is per build: parent rel -> physical.
 * Residual: a parent swapped for a link between its lstat and the later read is followed; a file swapped
 * there is withheld (tree-source-read.js).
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
 * The cap refusal for a whole listing, judged before any copy, or null. A ref is judged by its file count (git
 * gives no sizes in the listing already made); the working tree by the count of its regular files and the sum of
 * their lstat sizes. The per-write checks in writeSnapshotFile still hold for what changes during the copy.
 * @returns {string|null}
 */
function overCapListing(wanted, commit, rootPhys, parents) {
  const caps = resolveCaps();
  if (commit) { return wanted.length > caps.files ? capMessage('cap-files', { files: wanted.length, bytes: 0 }, caps, true) : null; }
  let files = 0;
  let bytes = 0;
  for (const e of wanted) {
    const abs = sourcePath(rootPhys, e.path, parents);
    let st = null;
    try { st = abs === null ? null : fs.lstatSync(abs); } catch { st = null; }
    if (st && st.isFile()) { files += 1; bytes += st.size; }
  }
  if (files > caps.files) { return capMessage('cap-files', { files, bytes }, caps, true); }
  return bytes > caps.bytes ? capMessage('cap-bytes', { files, bytes }, caps, true) : null;
}

/**
 * Snapshot a git source: the working tree (tracked files, plus with `scope: 'all'` untracked ones git does not ignore) or
 * the files of a ref (objects read, nothing checked out), always of the whole repository.
 * @returns {Promise<object>} as buildTreeSnapshot
 */
async function snapshotFromGit(opts, deps) {
  const bad = (message) => ({ ok: false, code: 'BAD_ARGS', message });
  // The CLI hands over the repository top it already read (opts.top, council round 4 B2/D7); anything else asks git.
  const top = typeof opts.top === 'string' && opts.top ? { ok: true, root: opts.top } : git.gitTopLevel(opts.project, deps);
  if (!top.ok) { return bad(top.message); }
  const root = top.root;
  const inside = require('./tree-source-root').protectedRootRefusal(root, { defaulted: opts.defaulted === true }); // council round 2 B1: before any other git read
  if (inside) { return inside.remedy ? { ...bad(`Error: ${inside.sentence}`), remedy: inside.remedy } : bad(`Error: ${inside.sentence}.`); } // a default's reason sits in the notice's brackets
  const oldGit = oldGitPartialCloneRefusal(root, deps); // before any other git read here; nothing is created yet
  // The refusal already says what to do (--tree-from, or git 2.45), so a default's notice closes with --no-tree alone, not
  // the generic --tree tip (--tree is refused the same way). Named mutant "OLDGITNOREMEDY": `if (oldGit) { return bad(oldGit); }`;
  // reddens tests/council/tree-git-version.test.js "a default copy refused for old git carries a remedy that does not say --tree".
  if (oldGit) { return opts.defaulted === true ? { ...bad(oldGit), remedy: require('./tree-default-text').REMEDY_IN_REASON } : bad(oldGit); }
  let commit = null;
  if (opts.source === 'ref') {
    const r = git.resolveRef(root, opts.ref, deps);
    if (!r.ok) { return bad(r.message); }
    commit = r.commit;
  }
  let listed;
  try { listed = commit ? git.listRef(root, commit, deps) : git.listWorkingTree(root, deps, opts.scope).map((p) => ({ path: p })); } catch (err) {
    return bad(`Error: git could not list the files (${err.message}).`);
  }
  const counters = { files: 0, bytes: 0 };
  const withheld = { secret: 0, 'engine-config': 0, instructions: 0, git: 0, 'not-a-file': 0, unreadable: 0 };
  const count = (k) => { withheld[k] = (withheld[k] || 0) + 1; };
  const tally = (w) => { // a failed write is counted; a tripped cap is returned as the refusal
    if (w.ok) { return null; }
    if (w.reason === 'path') { count('not-a-file'); } else if (w.reason === 'unreadable') { count('unreadable'); } else { return capMessage(w.reason, counters, resolveCaps()); }
    return null;
  };
  const wanted = [];
  const parents = new Map();
  let rootPhys;
  try {
    rootPhys = fs.realpathSync.native(root); // the repository top is the user's own folder (trusted)
    const excluded = makeExcluder(opts.exclude, deps); // this run's own records (--out-dir, --claude-review, ...)
    // Record folders are found by what they hold (tree-records.js), decided before anything is copied.
    const rec = await findRecords({ root, listed, commit, locate: (rel) => sourcePath(rootPhys, rel, parents), deps });
    const recordCtx = { recordDirs: rec.recordDirs, recordFiles: rec.recordFiles, rootName: require('./tree-source-root').rootNameOf(root) }; // B1
    for (const e of listed) {
      let why = e.path.endsWith('/') ? 'not-a-file' : (unsafePath(e.path) ? 'unsafe-name' : null);
      // Named mutant OWNRECORDSCOPIED: replace the next line's condition with `false`.
      if (!why && excluded(path.join(rootPhys, e.path))) { why = 'amicus-records'; }
      // Named mutant RUNFOLDERCOPIED: pass no `recordDirs` and strip the run-folder rule in tree-withheld.js.
      if (!why) { why = withheldReason(e.path, recordCtx); }
      if (why) { count(why); } else { wanted.push(e); }
    }
  // Named mutant "SNAPSHOTMESSAGESAID": `(${err.message})` for `(${errorTypeAndCode(err)})` here and in the copy step's catch; reddens tests/council/tree-git.test.js "the listing step (an uncoded throw before any folder is made)" and "the copy step (a coded and an uncoded throw while the files are read)".
  } catch (err) { return bad(err.userMessage || `Error: the snapshot failed (${errorTypeAndCode(err)}).`); }
  // I1: a listing over a cap is refused BEFORE any folder is made or any file copied (counts for a ref; counts and
  // lstat sizes for the working tree). Named mutant CAPAFTERCOPY: make the `if (over)` below `if (false)`.
  const over = overCapListing(wanted, commit, rootPhys, parents);
  if (over) { return bad(over); }
  let made;
  try { made = createSnapshotDir(opts.runId, deps); } catch (err) {
    return bad(`Error: cannot create the snapshot folder (${errorTypeAndCode(err)}).`);
  }
  const { dir, release } = made;
  let problem = null;
  try {
    if (commit) {
      const read = await (deps.readBlobs || git.readBlobs)(root, wanted, (e, buf, meta) => {
        // C2: an object the clone does not have (a partial clone) is its own count, announced; never 'not-a-file'.
        // Named mutant MISSINGASNOTAFILE: make the 'missing' below 'not-a-file'.
        if (buf === null) { count(meta.missing ? 'missing' : 'unreadable'); return null; }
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
        // Wave 3 W1: over MCP (opts.noHardLinks) a file with a second name on disk is not one either, as mcp-path-door.js
        // refuses it. Named mutant HARDLINKCOPIED: drop the `&& !(...)` condition below (a hard-linked file then copies).
        try { const st = abs === null ? null : fs.lstatSync(abs); regular = st !== null && st.isFile() && !(opts.noHardLinks && st.nlink > 1); } catch { /* gone */ }
        if (!regular) { count('not-a-file'); continue; }
        problem = tally(writeSnapshotFile(dir, e.path, abs, counters, deps));
        if (problem) { break; }
      }
    }
  } catch (err) { problem = err.userMessage || `Error: the snapshot failed (${errorTypeAndCode(err)}).`; }
  if (problem) { release(); return bad(problem); }
  const tree = { dir, source: opts.source, files: counters.files, bytes: counters.bytes, withheld, release };
  if (commit) { tree.ref = opts.ref; tree.commit = commit; }
  if (!commit) { tree.scope = opts.scope === 'tracked' ? 'tracked' : 'all'; } // which working-tree copy it was (owner ruling 2026-12-07)
  return { ok: true, tree };
}

module.exports = { snapshotFromGit };
