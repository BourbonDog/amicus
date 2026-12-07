/**
 * @module council/seat-dir
 * The one place the engine reads which folder a Stage-1 seat is pointed at (#307 step 3a, Task 5).
 *
 * A seat runs with `directory` set only when it has local tools: on a tree run (`o.tree`, the clean
 * copy the CLI built) that folder is the copy, `o.tree.dir`; on a `--tools read,...` run it is the live
 * project, `o.project`; otherwise none. Every site that used to write `o.seatToolsLocal ? o.project`
 * (the Stage-1 launch, the retry launch, the tool-ids query, the agent check's folder list) asks here
 * instead, so a tree run can never point a seat at the live project by one site being missed.
 *
 * The engine door also refuses here what the CLI door already refuses (it does not trust the CLI):
 * a tree with `agent`, with a task intent, or with a caller-typed local tool, using the sentences in
 * tree-text.js; and the tree run's own placement rule, which replaces the "run folder outside the
 * project" rule (that rule exists because a seat reads the live project; a tree seat does not).
 */

'use strict';

const { TREE_WITH_AGENT, TREE_WITH_LOCAL_TOOL, TREE_NEEDS_REVIEW } = require('./tree-text');

/** The local tools every seat gets on a tree run, scoped to the copy. */
const TREE_TOOL_IDS = Object.freeze(['glob', 'grep', 'read']);

/**
 * @param {{tree?: {dir: string}, seatToolsLocal?: boolean, project?: string}} o
 * @returns {string|undefined}
 */
function seatDirectory(o) {
  if (o.tree) { return o.tree.dir; }
  if (o.seatToolsLocal) { return o.project; }
  return undefined;
}

/**
 * The launch-options spread: `{directory}` when a seat has a folder, else nothing at all.
 * @param {object} o @returns {{directory?: string}}
 */
function seatDirectoryOpt(o) {
  const directory = seatDirectory(o);
  return directory === undefined ? {} : { directory };
}

/**
 * The folders the agent check asks about beyond the run folder and `_scratch`.
 * @param {object} o @returns {string[]}
 */
function seatDirectoryList(o) {
  const directory = seatDirectory(o);
  return directory === undefined ? [] : [directory];
}

/**
 * True when seats read the LIVE project folder (a `--tools` local run, never a tree run).
 * @param {{seatToolsLocal?: boolean, tree?: object}} o @returns {boolean}
 */
function seatsReadLive(o) { return !!o.seatToolsLocal && !o.tree; }

/**
 * The tool ids a run asks for: on a tree run the caller's ids plus TREE_TOOL_IDS, sorted; otherwise
 * `ids` exactly as the caller site passed them (so a run with no tree is unchanged byte for byte).
 * @param {{tree?: object}} o @param {*} ids @returns {*}
 */
function seatOptIn(o, ids) {
  if (!o.tree) { return ids; }
  return [...new Set([...TREE_TOOL_IDS, ...(Array.isArray(ids) ? ids : [])])].sort();
}

/**
 * The run.json record of a tree: no `dir` (the user's temp path), no `withheld`, no `release`.
 * @param {{source: string, ref?: string, commit?: string, files: number, bytes: number}} tree
 * @returns {{source: string, ref?: string, commit?: string, files: number, bytes: number}}
 */
function treeRecord(tree) {
  return {
    source: tree.source,
    ...(tree.ref !== undefined ? { ref: tree.ref } : {}),
    ...(tree.commit !== undefined ? { commit: tree.commit } : {}),
    files: tree.files,
    bytes: tree.bytes,
  };
}

/**
 * The tree run's placement rule: the run folder must not sit inside the copy (a seat reading the
 * copy would read the run's sibling sessions), and the copy must not sit inside the project or the
 * run folder (a seat scoped to it would reach the live project or those sessions). Lexical and
 * physical paths are both compared, like the `--tools` placement rule in run-seat-tools.js.
 * @param {{tree: {dir: string}, runDir: string, project?: string}} o @returns {string|null}
 */
function treePlacementRefusal(o) {
  const { isPathInside } = require('../project-root-allowlist');
  const { isPhysicallyInside } = require('./run-seat-tools-verify');
  const inside = (child, parent) => isPathInside(child, parent) || isPhysicallyInside(child, parent);
  const dir = o.tree.dir;
  if (inside(o.runDir, dir)) {
    return `the run folder ${o.runDir} sits inside the tree copy ${dir}; a seat that reads the copy must not be able to read the run's sibling sessions, so choose an --out-dir outside it`;
  }
  if (inside(dir, o.project) || inside(dir, o.runDir)) {
    return `the tree copy ${dir} sits inside the project or the run folder; a seat scoped to the copy must not reach the live project or the run's sibling sessions, so the copy must sit outside both`;
  }
  return null;
}

/**
 * The engine door's tree refusals, as a sentence with no leading `Error: ` (the caller adds it), or
 * null when the run has no tree or the tree run is allowed.
 * @param {{tree?: object, agent?: string, intent?: string, tools?: string[], runDir: string, project?: string}} o
 * @returns {string|null}
 */
function treeRefusal(o) {
  if (!o.tree) { return null; }
  if (o.agent) { return TREE_WITH_AGENT; }
  if (o.intent === 'task') { return TREE_NEEDS_REVIEW; }
  const { NON_LOCAL_TOOL_IDS } = require('./seat-tools');
  // Normalized the way seat-tools.js :: normalizeIds does, so `WebFetch` is not mistaken for a local id.
  const typed = (Array.isArray(o.tools) ? o.tools : []).map((s) => String(s).trim().toLowerCase()).filter(Boolean);
  const local = typed.filter((id) => !NON_LOCAL_TOOL_IDS.includes(id));
  if (local.length) { return TREE_WITH_LOCAL_TOOL(local); }
  return treePlacementRefusal(o);
}

module.exports = {
  TREE_TOOL_IDS, seatDirectory, seatDirectoryOpt, seatDirectoryList, seatsReadLive, seatOptIn, treeRecord, treeRefusal,
};
