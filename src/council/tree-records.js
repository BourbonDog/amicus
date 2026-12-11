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
 *    folder too (a manual-orchestration folder has no run.json yet); so is a folder named `council-<8 hex>` (the name
 *    amicus gives a run folder) that directly holds any other file the council writers put there (ROOT_SIBLING_*).
 *    The name alone withholds nothing (council round 2 C2): an empty `council-deadbeef/` or one holding notes is copied.
 * 3. a record folder is withheld whole, except the SOURCE ROOT: there the record file(s) are withheld, and, when one is
 *    CONFIRMED, the other files the council writers put beside it (ROOT_SIBLING_*), and nothing else.
 * 4. a candidate that exists but cannot be judged (a link, unreadable, over MAX_RECORD_BYTES) counts as a record
 *    (at the root it withholds itself only, until a confirmed record is also there).
 * Pure over a listing plus a reader, so the three sources (working tree, ref, prepared folder) share it.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const MAX_RECORD_BYTES = 8 * 1024 * 1024;
const MANUAL_FOLDER = /-council(-\d+)?$/;
const REVIEW_FILE = /^review-.*\.md$/;
const { RUN_FOLDER } = require('./tree-withheld');
const { readSourceFile } = require('./tree-source-read');

/**
 * @param {string} name the file's own name, lower-case
 * @returns {boolean} true for a name worth reading
 */
function isCandidateName(name) { return name === 'run.json' || name === 'verdict.json'; }

/** Returned by a reader for a candidate that exists but cannot be judged (a link, unreadable, over the limit). */
const UNDECIDABLE = Symbol('undecidable');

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
  const has = (k) => Object.prototype.hasOwnProperty.call(doc, k);
  if (has('overallVerdict')) { return true; } // every verdict since v4.0.0
  // The verdict of v1.2 to v3.x (no overallVerdict): the writer's own field set, found in the first commit of buildVerdict.
  return typeof doc.schemaVersion === 'number' && typeof doc.runId === 'string' && Array.isArray(doc.findings) && Array.isArray(doc.streetCred);
}

/**
 * @param {string} name lower-case file name
 * @param {Buffer|string|null|symbol} content what a reader returned (null: absent; UNDECIDABLE)
 * @returns {'record'|'other'|'undecidable'}
 */
function decideContent(name, content) {
  if (content === UNDECIDABLE) { return 'undecidable'; }
  return isRecordContent(name, content) ? 'record' : 'other';
}

/** The names the council writers put beside a record in a run folder (run.js, run-launch.js, run-stage2*.js, run-assemble.js,
 *  run-debate*.js, run-verdict-files.js, run-state.js, mcp-council-run.js, cli-handlers-council.js `council verdict --render`). */
const ROOT_SIBLING_FILES = new Set(['run.json', 'verdict.json', 'spawn.pid', 'briefing.md', 'briefing-stage1.md', 'coverage.json', 'bundle-stage2.md',
  'chair-packet.md', 'chair-output.md', 'tally-input.json', 'tally.json', 'tally-provisional.json', 'debate.json', 'revote-bundle.md', 'report.html', 'debug.log',
  'events.jsonl', // observe/events.js, on every council run
  // the second-opinion skill's own run-folder files (skills/second-opinion/SKILL.md, COUNCIL-DESIGN.md, MANUAL-ORCHESTRATION.md)
  'decisions.json', 'report.md', 'answer.md', 'crossreview-matrix.md', 'verdict.md']);
/** `<prefix>-<seat>.md`, the artifact of a stage leg (seats.js :: artifactName). */
const ROOT_SIBLING_PATTERN = /^(review|judge|rebuttal|revote)-.*\.md$|^_tmp-.*\.md$/;
/** The writers' leftovers: run-state.js's `run.json.corrupt-<id>` and atomic-write.js's `.<name>.<pid>.<12 hex>.tmp`. */
const ROOT_LEFTOVER_PATTERN = /^run\.json\.corrupt-|^\.[^/]+\.\d+\.[0-9a-f]{12}\.tmp$/;
/** True for a name the council writers put in a run folder (ROOT_SIBLING_*, the writers' leftovers). @param {string} lower */
function isWriterFile(lower) { return ROOT_SIBLING_FILES.has(lower) || ROOT_SIBLING_PATTERN.test(lower) || ROOT_LEFTOVER_PATTERN.test(lower); }
/** The folder the support legs run in (run-seat-tools-verify.js). */
const ROOT_SIBLING_DIR = '_scratch';

/**
 * @param {string[]} paths files of the source, posix, relative to its root
 * @param {function(string): ('record'|'other'|'undecidable')} decide the verdict on one candidate file
 * @returns {{dirs: Set<string>, files: Set<string>}} lower-case posix: folders withheld whole; files withheld alone (at the root)
 */
function detectRecords(paths, decide) {
  const dirs = new Set();
  const files = new Set();
  let rootRecord = false;
  for (const p of paths) {
    const parts = String(p).split('/');
    // Council round 4 C3: names from a listing are matched case-insensitively (`Run.json`, `VERDICT.JSON`), on every
    // platform. Named mutant RECORDNAMECASE: drop the toLowerCase() on the next line.
    const name = parts[parts.length - 1].toLowerCase();
    const dir = parts.slice(0, -1).join('/').toLowerCase();
    if (REVIEW_FILE.test(name) && dir && MANUAL_FOLDER.test(parts[parts.length - 2].toLowerCase())) { dirs.add(dir); }
    // Council round 2 C2: a folder named as amicus names a run folder (council-<8 hex>) is a record folder only when it
    // directly holds one of the council writers' files (run.json / verdict.json still need record content, below).
    // Named mutant RUNFOLDERBYNAME: make the next condition `dir && RUN_FOLDER.test(parts[parts.length - 2].toLowerCase())`.
    if (dir && RUN_FOLDER.test(parts[parts.length - 2].toLowerCase()) && !isCandidateName(name) && isWriterFile(name)) { dirs.add(dir); }
    if (!isCandidateName(name)) { continue; }
    const d = decide(p); // an undecidable candidate (a link, unreadable, too big) is treated as a record
    if (d === 'other') { continue; }
    if (dir !== '') { dirs.add(dir); continue; }
    files.add(String(p).toLowerCase());
    if (d === 'record') { rootRecord = true; }
  }
  if (rootRecord) { // a confirmed record at the root: the writers' other files beside it go with it, nothing else
    for (const p of paths) {
      const lower = String(p).toLowerCase();
      if (!lower.includes('/') && isWriterFile(lower)) { files.add(lower); }
      if (lower.startsWith(`${ROOT_SIBLING_DIR}/`)) { dirs.add(ROOT_SIBLING_DIR); }
    }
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
    if (e.isFile() || (e.isSymbolicLink() && isCandidateName(e.name.toLowerCase()))) { out.push(child); } else if (e.isDirectory() && !['.git', '.opencode'].includes(e.name.toLowerCase())) { listFolderFiles(root, child, out); }
  }
  return out;
}

/**
 * A reader of candidate record files on disk: the content of a regular file of at most MAX_RECORD_BYTES;
 * null when the file is absent; UNDECIDABLE when it exists as a link or other non-file, is unreadable or is too big.
 * The file is read by its identity (tree-source-read.js), so one swapped between its check and its read is UNDECIDABLE.
 * @param {function(string): (string|null)} resolve the absolute path of a relative file, or null (a parent is a link or missing)
 * @param {{readFile?: function, io?: object}} [deps] tests only
 * @returns {function(string): (Buffer|null|symbol)}
 */
function diskReader(resolve, deps = {}) {
  return (rel) => {
    let abs;
    try { abs = resolve(rel); } catch (err) { return err && err.code === 'ENOENT' ? null : UNDECIDABLE; }
    if (abs === null) { return UNDECIDABLE; }
    const r = readSourceFile(abs, MAX_RECORD_BYTES, deps);
    if (r.ok) { return r.data; }
    return r.reason === 'missing' ? null : UNDECIDABLE;
  };
}

module.exports = { UNDECIDABLE, decideContent, listFolderFiles, diskReader, detectRecords, isRecordContent, isCandidateName, isWriterFile, MAX_RECORD_BYTES, MANUAL_FOLDER, REVIEW_FILE };
