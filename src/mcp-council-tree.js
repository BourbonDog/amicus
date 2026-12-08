// src/mcp-council-tree.js
'use strict';

/**
 * @module mcp-council-tree
 * #307 step 3b: amicus_council_run's `tree` and `treeRef` inputs. resolveMcpTree turns them (with `intent` and
 * `agent`) into the tree flags of the `council run` child the handler starts (src/mcp-council-run.js), or into a
 * refusal that never echoes the caller's value. Every flag it returns is judged again by src/mcp-child-argv.js.
 *
 * A review run that names no tree gets the child's default copy, limited by `--tree-roots` to the folders the MCP
 * server reads from (mcp-path-door.js :: mcpReadRoots; council/tree-roots.js in the child). No prepared folder
 * (`--tree-from`) is reachable from here.
 */

const { mcpReadRoots } = require('./mcp-path-door');

const given = (v) => v !== undefined && v !== null; // null is the MCP house style for an unset input

/**
 * @param {object} input the tool input (`tree`, `treeRef`, `intent`, `agent` are read)
 * @param {{project: string, clientRoots: string[]}} ctx
 * @returns {{error: string}|{args: string[], requested: 'default'|'working'|'ref'|'none'}}
 */
function resolveMcpTree(input, ctx) {
  const tree = given(input.tree) ? input.tree : undefined;
  const ref = given(input.treeRef) ? input.treeRef : undefined;
  // The schema refuses any other value; a direct caller of the handler is refused the same way, never the value.
  // Named mutant TREEANYVALUE: drop this guard (an unknown tree value then runs as the default copy).
  if (tree !== undefined && tree !== 'working' && tree !== 'none') { return { error: 'tree must be "working" or "none".' }; }
  // Named mutant TREEBOTHGIVEN: drop this guard (treeRef then wins over a tree typed beside it).
  if (tree !== undefined && ref !== undefined) { return { error: 'Give tree or treeRef, not both.' }; }
  const wantsCopy = tree === 'working' || ref !== undefined;
  // Named mutant TREETASKCOPY: drop this guard (a task run then asks the child for a copy it refuses after the run folder is written).
  if (wantsCopy && input.intent === 'task') { return { error: 'A copy of the repository is for review runs; this is a task run (intent: "task").' }; }
  // Named mutant TREEAGENTCOPY: drop this guard (likewise with agent).
  if (wantsCopy && input.agent) { return { error: 'tree and treeRef cannot be combined with agent.' }; }
  if (tree === 'none') { return { args: ['--no-tree'], requested: 'none' }; }
  // Named mutant TREETASKROOTS: drop this line (a task run's command line then gains --tree-roots).
  if (input.intent === 'task') { return { args: [], requested: 'none' }; }
  const roots = ['--tree-roots', JSON.stringify(mcpReadRoots({ project: ctx.project, clientRoots: ctx.clientRoots || [] }))];
  if (tree === 'working') { return { args: ['--tree', ...roots], requested: 'working' }; }
  if (ref !== undefined) { return { args: ['--tree-ref', ref, ...roots], requested: 'ref' }; }
  return { args: roots, requested: 'default' };
}

/**
 * A child's sentence about the copy, as an MCP caller types it: `--tree-ref` as treeRef, `--no-tree` as
 * tree: "none", then a bare `--tree` as tree: "working" (`--tree-from`, `--tree-roots` and `--tree=` stay literal).
 * Named mutant TREEWORDINGGREEDY: drop the last lookahead (`--tree-from` would then read tree: "working"-from).
 * @param {string} s @returns {string}
 */
function mcpTreeWording(s) {
  return String(s).replace(/--tree-ref(?![\w-])/g, 'treeRef').replace(/--no-tree(?![\w-])/g, 'tree: "none"')
    .replace(/--tree(?![\w=-])/g, 'tree: "working"');
}

module.exports = { resolveMcpTree, mcpTreeWording };
