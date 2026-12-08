/**
 * @module council/tree-records-git
 * #307 step 3a, fix round 3: find amicus's record folders in a git source (tree-records.js has the rule).
 * - working tree: the candidate files are read from disk; the root and every folder above a listed file are also
 *   probed for a `run.json` / `verdict.json` that git ignores (so it is absent from the listing).
 * - ref: each distinct (blob, kind) is read ONCE, only the yes/no answer is kept (never the bytes), the bytes read are
 *   charged against the snapshot's byte cap and the candidates counted against its file cap.
 */
'use strict';

const fs = require('fs');
const git = require('./tree-git');
const { detectRecords, diskReader, decideContent, isCandidateName, MAX_RECORD_BYTES } = require('./tree-records');
const { resolveCaps, capMessage } = require('./tree-snapshot');

const baseName = (p) => p.slice(p.lastIndexOf('/') + 1).toLowerCase();

/** An Error carrying the refusal sentence the caller returns as is. */
function refusal(message) { const e = new Error(message); e.userMessage = message; return e; }

/**
 * @param {{root: string, listed: Array<{path: string, blob?: string}>, commit: (string|null),
 *   locate: function(string): (string|null), deps: object}} ctx `locate`: the physical path of a working-tree file, or null
 * @returns {Promise<{recordDirs: Set<string>, recordFiles: Set<string>}>}
 * @throws {Error} with `userMessage` for a refusal (a cap, a git failure)
 */
async function findRecords({ root, listed, commit, locate, deps }) {
  const paths = listed.filter((e) => !e.path.endsWith('/')).map((e) => e.path);
  let decide;
  let all = paths;
  if (commit) {
    const caps = resolveCaps();
    const cands = listed.filter((e) => isCandidateName(baseName(e.path)));
    const byKey = new Map(); // `${blob}:${kind}` -> the one entry to read
    for (const e of cands) { const k = `${e.blob}:${baseName(e.path)}`; if (!byKey.has(k)) { byKey.set(k, e); } }
    // A6 (council round 2): the message counts the candidates listed, not the cap plus one.
    if (byKey.size > caps.files) { throw refusal(capMessage('cap-files', { files: byKey.size, bytes: 0 }, caps, true)); }
    const answers = new Map(); // key -> 'record' | 'other' | 'undecidable' (the bytes are dropped at once)
    let bytes = 0;
    let capped = null;
    const got = await (deps.readBlobs || git.readBlobs)(root, [...byKey.values()], (e, buf) => {
      const k = `${e.blob}:${baseName(e.path)}`;
      answers.set(k, buf === null ? 'undecidable' : // a missing object (a partial clone), an oversize blob: fail closed
         decideContent(baseName(e.path), buf));
      return null;
    }, { ...deps, wantBlob: (e, size) => {
      if (size > MAX_RECORD_BYTES) { return false; }
      // B3: the message counts the bytes read before the blob that trips the cap, not that blob too.
      // Named mutant CANDBYTESUNCHARGED: delete this check and the charge below (the reads are then unbounded).
      if (bytes + size > caps.bytes) { capped = capMessage('cap-bytes', { files: 0, bytes }, caps); return 'stop'; }
      bytes += size;
      return true;
    } });
    if (capped) { throw refusal(capped); }
    if (!got.ok) { throw refusal(`Error: git could not read the candidate record files (${got.message}).`); }
    const blobOf = new Map(listed.map((e) => [e.path, e.blob]));
    decide = (p) => answers.get(`${blobOf.get(p)}:${baseName(p)}`) || 'other';
  } else {
    // C5 (council round 1): compared exactly, not case-folded: on a case-sensitive volume a listed RUN.JSON must not hide an
    // ignored run.json beside it. On a case-insensitive one the probe then finds the listed file again (a harmless re-read).
    // Named mutant CASEHIDESPROBE: fold both sides to lower case again.
    const have = new Set(paths);
    const read = diskReader(locate, deps);
    const extra = [];
    // Council round 3 A2: EVERY folder above a listed file, up to (not including) the source root, is probed: an ignored
    // marker in `reviews/q3/` makes it a record folder even when only `reviews/q3/legs/a/out.md` is listed. Council round 4
    // C4: the root itself is always probed (its own rule: tree-records.js, rule 3), even when every listed file is nested
    // (an ignored root run.json takes the writers' `_scratch/` with it). One probe pair per distinct folder (the Set).
    // Named mutants: ANCESTORMARKERMISSED (add only each file's own folder again); ROOTMARKERUNPROBED (start the Set
    // empty and add '' only for a listed root file).
    const folders = new Set(['']);
    for (const p of paths) {
      if (!p.includes('/')) { continue; }
      for (let at = p.lastIndexOf('/'); at > 0; at = p.lastIndexOf('/', at - 1)) {
        const f = p.slice(0, at);
        if (folders.has(f)) { break; } // its ancestors were added with it
        folders.add(f);
      }
    }
    // Council round 4 C3, a stated limit: the probe looks for these exact names (no listing of the folder is available
    // here, and one readdir per folder is not added); on a case-sensitive filesystem an IGNORED marker spelled in another
    // case (`Run.json`) is not found. A LISTED one in any case is (tree-records.js :: detectRecords).
    for (const f of folders) { // a run.json / verdict.json that git ignores is not listed: look on disk, once per folder
      for (const n of ['run.json', 'verdict.json']) {
        const rel = f ? `${f}/${n}` : n;
        const abs = have.has(rel) ? null : locate(rel);
        let there = false;
        try { const st = abs === null ? null : fs.lstatSync(abs); there = st !== null && (st.isFile() || st.isSymbolicLink()); } // a folder named run.json is no candidate
         catch { there = false; }
        if (there) { extra.push(rel); }
      }
    }
    all = [...paths, ...extra];
    decide = (p) => decideContent(baseName(p), read(p));
  }
  const found = detectRecords(all, decide);
  return { recordDirs: found.dirs, recordFiles: found.files };
}

module.exports = { findRecords };
