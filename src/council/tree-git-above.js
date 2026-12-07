/**
 * @module council/tree-git-above
 * #307 step 3a, final wave (C1): a tree copy must not sit inside a git repository.
 *
 * The engine (opencode 1.18.15) walks UP from a session's folder for `.git`, takes the repository it
 * finds as the session's worktree, and treats every path inside that worktree as inside the project:
 * the seat's `external_directory` deny never fires there. MEASURED 2026-12-07 with
 * scripts/probe-seat-layouts.js (zero spend): with S under a folder P holding a real `git init`, a seat
 * scoped to S read P's file and a sibling folder's file, and glob/grep at P returned both; with S under
 * the real temp root and no `.git` above it, every outside call was refused by the permission rule.
 * So the copy's folder, and every folder above it, must hold no `.git` entry (folder, file or link).
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { typedText } = require('./tree-text');

/**
 * The nearest folder, from `dir` itself up to the filesystem root, that holds an entry named `.git`;
 * null when none does. Both the spelling given and its physical spelling are walked. A `.git` entry
 * that cannot be checked (any error but "not there") counts as present, so the check fails closed.
 * @param {string} dir an absolute folder
 * @param {{lstat?: function, realpath?: function}} [deps] tests only
 * @returns {{dir: string, unsure: boolean}|null} unsure: the folder could not be read, nothing says it holds a .git
 */
function gitAncestorCheck(dir, deps = {}) {
  // looked up at call time, so the observing fence tests see every read (tests/fence-fs-forms.test.js)
  const lstat = deps.lstat || ((p) => fs.lstatSync(p));
  const realpath = deps.realpath || ((p) => fs.realpathSync.native(p));
  const starts = [path.resolve(dir)];
  try { const phys = realpath(dir); if (phys !== starts[0]) { starts.push(phys); } } catch { /* the given spelling is walked */ }
  for (const start of starts) {
    // Named mutant GITABOVECOPY: make this function return null at once (the ancestor check is dropped).
    for (let d = start; ; d = path.dirname(d)) {
      try { lstat(path.join(d, '.git')); return { dir: d, unsure: false }; } catch (err) {
        if (!err || (err.code !== 'ENOENT' && err.code !== 'ENOTDIR')) { return { dir: d, unsure: true }; }
      }
      if (path.dirname(d) === d) { break; }
    }
  }
  return null;
}

/** @param {string} dir an absolute folder @param {object} [deps] tests only @returns {string|null} the nearest folder with a .git, or that could not be checked */
function gitAncestorOf(dir, deps) {
  const found = gitAncestorCheck(dir, deps);
  return found ? found.dir : null;
}

/** @param {string} ancestor @param {boolean} [unsure] the folder could not be read @returns {string} why a copy under `ancestor` is refused (no `Error: `, no hint) */
function gitAboveReason(ancestor, unsure = false) {
  if (unsure) {
    return `the folder for the copy sits under a folder amicus could not check for a .git (${typedText(ancestor)}), `
      + 'so it cannot show that the seats would be confined to the copy';
  }
  return `the folder for the copy sits inside a git repository (${typedText(ancestor)} holds .git); `
    + 'the engine would treat that whole repository as the seats\' project, so the seats would not be confined to the copy';
}

/** What the user can do about it (the CLI's refusal hint). */
const GIT_ABOVE_HINT = 'for this run, set TMP and TEMP (Windows) or TMPDIR to a folder that is not inside any git repository';

module.exports = { gitAncestorCheck, gitAncestorOf, gitAboveReason, GIT_ABOVE_HINT };
