/**
 * @module council/tree-snapshot-git
 * #307 step 3a: the glue from the git sources (tree-git.js) to the snapshot folder (tree-snapshot.js).
 * Reached through tree-snapshot.js :: buildTreeSnapshot, which loads this file on first use.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const git = require('./tree-git');
const { withheldReason } = require('./tree-withheld');
const names = require('../utils/fence-names');
const { createSnapshotDir, writeSnapshotFile, resolveCaps, capMessage } = require('./tree-snapshot');

/** A git path is posix: is any segment one the platform cannot hold as a plain name (backslash, colon, NUL, bad UTF-8)? */
function unsafePath(rel) {
  return rel.split('/').some((seg) => /[\\:\0�]/.test(seg) || (seg !== '' && names.refusedName(seg, process.platform, true)));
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
  for (const e of listed) {
    const why = e.path.endsWith('/') ? 'not-a-file' : (unsafePath(e.path) ? 'unsafe-name' : withheldReason(e.path));
    if (why) { count(why); } else { wanted.push(e); }
  }
  let problem = null;
  try {
    if (commit) {
      const read = await git.readBlobs(root, wanted, (e, buf, meta) => {
        if (buf === null) { count(meta.missing ? 'not-a-file' : 'unreadable'); return null; }
        problem = tally(writeSnapshotFile(dir, e.path, buf, counters, deps));
        return problem ? 'stop' : null;
      }, { ...deps, wantBlob: (e, size) => {
        if (counters.bytes + size <= resolveCaps().bytes) { return true; }
        problem = capMessage('cap-bytes', counters, resolveCaps());
        return 'stop';
      } });
      if (!read.ok) { problem = `Error: git could not read the files of ${opts.ref} (${read.message}).`; }
    } else {
      for (const e of wanted) {
        const abs = path.join(root, ...e.path.split('/'));
        let regular = false; // deleted from disk, a link, a submodule folder: not a regular file
        try { regular = fs.lstatSync(abs).isFile(); } catch { /* gone */ }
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
