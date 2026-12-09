// src/council/judge-tree.js
'use strict';

/**
 * @module council/judge-tree
 * #307 step 4, Task 4: whether a council run's judges read the copy the seats read.
 *
 * `o.treeJudges` is the typed setting (`true` / `false`; anything else is untyped and takes the default). A run reads
 * with its judges only when that is wanted AND the run holds a copy (`o.tree`). The decision is settled at the start of
 * every attempt of tree-fallback.js :: seatToolsGate, so a run whose default copy was dropped re-settles with no copy:
 * a typed-on run is then refused (TREE_JUDGES_NO_COPY), an untyped one goes on with judges that do not read.
 * A judge agent the launch check refuses is dropped only when nobody typed the setting (tree-fallback.js); the drop
 * is kept on `o.treeJudgesSkipped`, which also keeps every later settle of the same run off.
 * Pure: nothing here talks to the engine or writes a file.
 */

const { TREE_TOOL_IDS } = require('./seat-dir');
const { TREE_JUDGES_NO_COPY } = require('./tree-text');

/** The shipped default for a run that did not type --tree-judges / --no-tree-judges. */
const TREE_JUDGES_DEFAULT = false;

/** The phrase named when a typed-on run has no copy and nothing recorded why. */
const NO_COPY_REASON = 'the run was given no copy';

/**
 * @param {{treeJudges?: *}} o @param {boolean} [dflt]
 * @returns {{wanted: boolean, typed: boolean}}
 */
function judgeTreeWanted(o, dflt = TREE_JUDGES_DEFAULT) {
  if (o.treeJudges === true) { return { wanted: true, typed: true }; }
  if (o.treeJudges === false) { return { wanted: false, typed: true }; }
  return { wanted: dflt === true, typed: false };
}

/**
 * Set `o.judgeTree` for the attempt in hand, or refuse a typed-on run that has no copy.
 * @param {object} o runCouncil's options (mutated: `judgeTree`)
 * @param {boolean} [dflt] the default for an untyped run
 * @param {string} [skipReason] why the copy was dropped this run, when the caller knows (the default-copy fallback)
 * @returns {null|{sentence: string, reason: string}} the refusal (no leading `Error: `)
 */
function settleJudgeTree(o, dflt, skipReason) {
  const { wanted, typed } = judgeTreeWanted(o, dflt);
  if (wanted && typed && !o.tree) {
    const why = skipReason || (o.treeSkipped && typeof o.treeSkipped.reason === 'string' && o.treeSkipped.reason) || NO_COPY_REASON;
    return { sentence: TREE_JUDGES_NO_COPY(why), reason: 'judges were asked to read a copy, but the run has no copy' };
  }
  o.judgeTree = wanted && !!o.tree && !o.treeJudgesSkipped;
  return null;
}

/** @returns {string[]} the judge agent's tools: the tree tools the seats get (a fresh array) */
function judgeToolIds() { return [...TREE_TOOL_IDS]; }

/**
 * Judges stop reading the copy for the rest of the run, and the reason is kept for the notice and run.json.
 * @param {object} o @param {string} reason
 */
function dropJudgeTree(o, reason) {
  o.judgeTree = false;
  o.treeJudgesSkipped = { reason };
}

module.exports = { TREE_JUDGES_DEFAULT, judgeTreeWanted, settleJudgeTree, judgeToolIds, dropJudgeTree };
