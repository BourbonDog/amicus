/**
 * @module council/tree-records
 * #307 step 3a, fix round 2: which folders of a tree source are amicus's own records of earlier reviews, decided by
 * what they hold and not by what they are called (a record folder has any name: `--out-dir`, `--run-id`, the
 * second-opinion skill's `<stem>-council-2/`, a manual `reviews/q3/`).
 *
 * The rule:
 * 1. a file named `run.json` that parses as an amicus run record (`type` is `council-run` and `runId` is a string:
 *    two of the fields run-state.js always seeds), or a file named `verdict.json` that parses as an object with an
 *    own `overallVerdict` key, marks the folder that directly holds it as a record folder. Other JSON is not one.
 * 2. a folder named `...-council` or `...-council-<number>` that directly holds a `review-*.md` file is a record
 *    folder too (a manual-orchestration folder has no run.json yet).
 * 3. a record folder is withheld whole, except the SOURCE ROOT: only its record file(s) are withheld there.
 * Pure over a listing plus a reader, so the three sources (working tree, ref, prepared folder) share it.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const MAX_RECORD_BYTES = 8 * 1024 * 1024;
const MANUAL_FOLDER = /-council(-\d+)?$/;
const REVIEW_FILE = /^review-.*\.md$/;

/**
 * @param {string} name the file's own name, lower-case
 * @returns {boolean} true for a name worth reading
 */
function isCandidateName(name) { return name === 'run.json' || name === 'verdict.json'; }

/**
 * @param {string} name `run.json` or `verdict.json` (lower-case)
 * @param {Buffer|string|null} content
 * @returns {boolean} true when the content is an amicus record of that kind
 */
function isRecordContent(name, content) {
  if (content === null || content === undefined) { return false; }
  let doc;
  try { doc = JSON.parse(String(content)); } catch { return false; }
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) { return false; }
  if (name === 'run.json') { return doc.type === 'council-run' && typeof doc.runId === 'string'; }
  return Object.prototype.hasOwnProperty.call(doc, 'overallVerdict');
}

/**
 * @param {string[]} paths files of the source, posix, relative to its root
 * @param {function(string): (Buffer|string|null)} read the content of one candidate (null when unreadable or too big)
 * @returns {{dirs: Set<string>, files: Set<string>}} lower-case posix: folders withheld whole; record files at the root
 */
function detectRecords(paths, read) {
  const dirs = new Set();
  const files = new Set();
  for (const p of paths) {
    const parts = String(p).split('/');
    const name = parts[parts.length - 1].toLowerCase();
    const dir = parts.slice(0, -1).join('/').toLowerCase();
    if (REVIEW_FILE.test(name) && dir && MANUAL_FOLDER.test(parts[parts.length - 2].toLowerCase())) { dirs.add(dir); }
    if (!isCandidateName(name) || !isRecordContent(name, read(p))) { continue; }
    if (dir === '') { files.add(String(p).toLowerCase()); } else { dirs.add(dir); }
  }
  return { dirs, files };
}

/**
 * The regular files below `root` (posix, relative), no link followed; `.git` and `.opencode` are not entered.
 * @param {string} root @param {string} [rel] @param {string[]} [out]
 * @returns {string[]}
 */
function listFolderFiles(root, rel = '', out = []) {
  let entries = [];
  try { entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const child = rel ? `${rel}/${e.name}` : e.name;
    if (e.isFile()) { out.push(child); } else if (e.isDirectory() && !['.git', '.opencode'].includes(e.name.toLowerCase())) { listFolderFiles(root, child, out); }
  }
  return out;
}

/**
 * A reader of candidate record files of a folder on disk: the content of a regular file (never a link) of at most
 * MAX_RECORD_BYTES, else null.
 * @param {function(string): (string|null)} resolve the absolute path of a relative file, or null
 * @returns {function(string): (Buffer|null)}
 */
function diskReader(resolve) {
  return (rel) => {
    try {
      const abs = resolve(rel);
      if (abs === null) { return null; }
      const st = fs.lstatSync(abs);
      return st.isFile() && st.size <= MAX_RECORD_BYTES ? fs.readFileSync(abs) : null;
    } catch { return null; }
  };
}

module.exports = { listFolderFiles, diskReader, detectRecords, isRecordContent, isCandidateName, MANUAL_FOLDER, REVIEW_FILE, MAX_RECORD_BYTES };
