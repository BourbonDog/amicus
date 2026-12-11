/**
 * @module council/tree-default-text
 * #307 step 3a, fix round 1: the notices of the DEFAULT working-tree copy (the one nobody typed a flag for)
 * that tree-text.js does not hold: which repository was copied, and why the default was skipped.
 */
'use strict';

const text = require('./tree-text');
const { collapseExcerpt } = require('../utils/text-sanitize');

const HOME_REASON = "the repository's top folder is your home folder or contains it";
/** Council round 4 A4: the home folder could not be determined (os.homedir() threw or was empty). */
const UNKNOWN_HOME_REASON = 'amicus could not determine your home folder, so it cannot rule out that this repository contains it';

/**
 * @param {string} top the repository top that was copied (typed by nobody; printed sanitised)
 * @param {number} files files in the copy
 * @returns {string}
 */
function treeDefaultOn(top, files) {
  return `${text.TREE_DEFAULT_ON} Copied: ${text.typedText(top)} (${files} files).`;
}

/**
 * @param {string} reason one plain reason (a builder refusal is cleaned: its `Error: ` lead and escape sequences go)
 * @param {string} [remedy] what the user can do instead of passing --tree (which would only refuse); replaces that tail.
 *   REMEDY_IN_REASON: the reason already says what to do, so the tail offers --no-tree alone.
 * @returns {string}
 */
function treeDefaultSkipped(reason, remedy) {
  const why = collapseExcerpt(String(reason).replace(/^Error:\s*/, ''), 400);
  const head = `Notice: the working-tree copy a review run makes by default was skipped (${why}), so the seats have no read access this run and see the briefing only; `;
  if (remedy === REMEDY_IN_REASON) { return `${head}pass --no-tree to silence this notice.`; }
  if (remedy) { return `${head}${collapseExcerpt(String(remedy), 200)}, or pass --no-tree to silence this notice.`; }
  return `${head}pass --tree to make the copy a hard requirement, or --no-tree to silence this notice.`;
}

/**
 * Council round 4 D4: a review run inside a git repository whose seats use local tools on the live project (a local
 * `--tools` id, or `--agent`) gets no default copy; this says so, once.
 * @param {string} what the flag as given, e.g. `--tools read` or `--agent Build` (printed sanitised)
 * @returns {string}
 */
function localToolsSkipped(what) {
  return `Notice: no read-only copy of this git repository was made for the seats: ${localToolsReason(what)}; pass --no-tree to silence this notice.`;
}

/** The reason clause of that notice, which the run records as `treeSkipped.reason` (council/tree-outcome.js). */
function localToolsReason(what) {
  return `this run's seats use local tools on the live project folder (${text.typedText(what)}), and the two cannot be combined`;
}

/**
 * #307 follow-ups: the remedy of a skipped default whose reason already says what to do (git older than 2.45 on a partial
 * clone: the refusal names --tree-from and git 2.45, and --tree is refused the same way), so the notice says it once.
 */
const REMEDY_IN_REASON = '';

const EMPTY_REASON = 'the copy would hold no files';
/** @param {string} own the flag (or 'the run folder') that holds the source @returns {string} */
const collision = (own) => `${own} holds the whole folder the seats would read`;
/** @returns {string} the typed refusal, no leading `Error: ` (the caller adds it) */
const collisionRefusal = (own, src) => `${own} names a folder that holds all of what ${src} would copy, so the copy would have no files; point ${own} outside it, or give ${src} a folder of its own`;
/** @returns {string} */
const emptyRefusal = (src) => `${src} would give the seats a copy with no files to read; name a source that holds files`;

module.exports = { treeDefaultOn, treeDefaultSkipped, localToolsSkipped, localToolsReason, HOME_REASON, UNKNOWN_HOME_REASON, EMPTY_REASON, REMEDY_IN_REASON, collision, collisionRefusal, emptyRefusal };
