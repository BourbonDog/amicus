/**
 * @module council/tree-default-text
 * #307 step 3a, fix round 1: the notices of the DEFAULT working-tree copy (the one nobody typed a flag for)
 * that tree-text.js does not hold: which repository was copied, and why the default was skipped.
 */
'use strict';

const text = require('./tree-text');
const { collapseExcerpt } = require('../utils/text-sanitize');

const HOME_REASON = "the repository's top folder is your home folder or contains it";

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
 * @returns {string}
 */
function treeDefaultSkipped(reason) {
  const why = collapseExcerpt(String(reason).replace(/^Error:\s*/, ''), 400);
  return `Notice: the working-tree copy a review run makes by default was skipped (${why}), so the seats have no read access this run and see the briefing only; pass --tree to make the copy a hard requirement, or --no-tree to silence this notice.`;
}

module.exports = { treeDefaultOn, treeDefaultSkipped, HOME_REASON };
