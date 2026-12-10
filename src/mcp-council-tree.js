/**
 * @module mcp-council-tree
 * #307 step 3b: amicus_council_run's `tree` and `treeRef` inputs. resolveMcpTree turns them (with `intent` and
 * `agent`) into the tree flags of the `council run` child the handler starts (src/mcp-council-run.js), or into a
 * refusal that never echoes the caller's value. Every flag it returns is judged again by src/mcp-child-argv.js.
 *
 * A review run that names no tree gets the child's default copy, limited by `--tree-roots` to the folders the MCP
 * server reads from (mcp-path-door.js :: mcpReadRoots; council/tree-roots.js in the child). No prepared folder
 * (`--tree-from`) is reachable from here, so mcpTreeWording drops every clause that offers one.
 */
'use strict';

const os = require('os');
const { mcpReadRoots, holdsHome } = require('./mcp-path-door');
const text = require('./council/tree-text');

const given = (v) => v !== undefined && v !== null; // null is the MCP house style for an unset input

/**
 * The folders sent as `--tree-roots`: mcpReadRoots, without the temp folder when it is or holds the home folder (then
 * every repository under home would pass the limit). mcpReadRoots itself and the file-read door keep it (final wave F5).
 * @param {{project: string, clientRoots: string[]}} ctx @returns {string[]}
 */
function treeRoots(ctx) {
  const tmp = os.tmpdir();
  // Named mutant TEMPHOLDSHOME: drop this filter (a temp folder that holds home then counts as a root).
  return mcpReadRoots({ project: ctx.project, clientRoots: ctx.clientRoots || [] }).filter((r) => r !== tmp || !holdsHome(r));
}

/**
 * Rows, in order: both given, typed with task, typed with agent (refusals); tree: "none"; task; agent; working; ref; default.
 * @param {object} input the tool input (`tree`, `treeRef`, `intent`, `agent` are read)
 * @param {{project: string, clientRoots: string[]}} ctx
 * @returns {{error: string}|{args: string[], requested: 'default'|'working'|'ref'|'none'}}
 */
function resolveTreeOnly(input, ctx) {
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
  // An agent run's seats use the engine's own agent on the live project folder, never a copy: it is started with no copy,
  // as before this step (final wave F4). Named mutant AGENTDEFAULTCOPY: drop this line (requested is then 'default').
  if (input.agent) { return { args: ['--no-tree'], requested: 'none' }; }
  const roots = ['--tree-roots', JSON.stringify(treeRoots(ctx))];
  if (tree === 'working') { return { args: ['--tree', ...roots], requested: 'working' }; }
  if (ref !== undefined) { return { args: ['--tree-ref', ref, ...roots], requested: 'ref' }; }
  return { args: roots, requested: 'default' };
}

/**
 * resolveTreeOnly's answer plus the `treeJudges` input (#307 step 4): true asks `--tree-judges`, refused here, with the CLI's
 * sentence in MCP wording, where the run makes no copy (tree "none", a task run; checked in the CLI's order); false asks
 * `--no-tree-judges` and is never refused; anything else asks nothing. The conflicts of resolveTreeOnly come first.
 * Named mutant "JUDGESFALSEREFUSED": replace the condition of the `input.treeJudges === false` early return with `false`; reddens tests/mcp-council-judges.test.js "treeJudges: false is never refused (no copy, agent, task, local)".
 * @param {object} input @param {{project: string, clientRoots: string[]}} ctx
 * @returns {{error: string}|{args: string[], requested: string, treeJudges?: boolean}}
 */
function resolveMcpTree(input, ctx) {
  const r = resolveTreeOnly(input, ctx);
  if (r.error || (input.treeJudges !== true && input.treeJudges !== false)) { return r; }
  if (input.treeJudges === false) { return { args: [...r.args, '--no-tree-judges'], requested: r.requested, treeJudges: false }; }
  // No `agent` reason: a review run with `agent` is refused before this runs (mcp-council-run.js :: agentOnReview), and a
  // task run is answered by the task reason.
  const why = input.tree === 'none' ? text.TREE_JUDGES_WHY.noTree : input.intent === 'task' ? text.TREE_JUDGES_WHY.task : null;
  if (why) { return { error: mcpTreeWording(text.TREE_JUDGES_NO_COPY(why)) }; }
  return { args: [...r.args, '--tree-judges'], requested: r.requested, treeJudges: true };
}

/**
 * The clauses of the child's sentences that offer `--tree-from` (a prepared folder, which MCP does not offer), each
 * dropped so a whole sentence remains (final wave F3). One row per product sentence shape; every `--tree-from` in
 * src/ is listed in tests/mcp-council-tree.test.js, which fails when a new one has no row there.
 */
const NO_TREE_FROM = [
  [/, --tree-ref or --tree-from(?![\w-])/g, ' or --tree-ref'], // council/tree-text.js :: TREE_FLAGS
  [/, name a ref with --tree-ref <ref> or a folder with --tree-from <dir>/g, ' or name a ref with --tree-ref <ref>'], // TREE_SPACED_VALUE
  [/ or a folder with --tree-from <dir>/g, ''], // TREE_BAD_VALUE, TREE_STRAY_WORD
  [/, or use --tree-from <folder>/g, ''], // council/tree-git.js :: resolveGit (git not found)
  [/ Use --tree-from <folder> to review a prepared folder instead\./g, ''], // council/tree-git.js :: gitTopLevel
  [/use --tree-from <dir> on a prepared folder, or /g, ''], // council/tree-text.js :: treeOldGitPartialClone
  [/; pass --tree-from <dir> to give them a folder to read\./g, '.'], // council/tree-text.js :: TREE_NOT_A_REPO
];

/** Each NO_TREE_FROM clause as plain text (its source without the escapes and the trailing lookahead). */
const CLAUSES = NO_TREE_FROM.map(([re]) => re.source.replace(/\(\?![^)]*\)$/, '').replace(/\\(.)/g, '$1'));
const CUT = '…'; // the mark utils/text-sanitize.js :: collapseExcerpt ends a cut text with

/**
 * A recorded reason is cut (tree-outcome.js: 400 or 600 characters, ending in the cut mark), so a long path can leave a
 * remedy clause cut off at the end, which no NO_TREE_FROM row matches. A cut text that ends inside such a clause, at or
 * after the start of its prepared-folder flag, loses that clause's start (wave 2). Named mutant CUTREMEDYKEPT: return `s`.
 * @param {string} s @returns {string}
 */
function cutRemedy(s) {
  if (!s.endsWith(CUT)) { return s; }
  const body = s.slice(0, -CUT.length);
  for (const c of CLAUSES) {
    for (let k = c.length; k > c.indexOf('--tree-from'); k -= 1) {
      if (body.endsWith(c.slice(0, k))) { return `${body.slice(0, -k)}${CUT}`; }
    }
  }
  return s;
}

// A flag stands as a token: not after a word character, a slash or a backslash (a folder name such as `my--tree`), and
// followed by a space, `=`, punctuation or the end. A bare `--tree` followed by `=` stays literal: `--tree=false` is
// not tree: "working". Named mutant TREEWORDINGINPATH: drop BEFORE (`/work/my--tree/x` then reads my tree: "working"/x).
const BEFORE = '(?<![\\w/\\\\])';
const AFTER = "(?=$|[\\s=.,;:!?)\\]'\"`])";
const AFTER_BARE = "(?=$|[\\s.,;:!?)\\]'\"`])"; // AFTER without `=`
const flag = (name, after) => new RegExp(`${BEFORE}${name}${after}`, 'g');
const JUDGES_OFF = flag('--no-tree-judges', AFTER_BARE);
const JUDGES_ON = flag('--tree-judges', AFTER_BARE);
const TREE_REF = flag('--tree-ref', AFTER);
const NO_TREE = flag('--no-tree', AFTER);
const BARE_TREE = flag('--tree', AFTER_BARE);

/**
 * A child's sentence about the copy, as an MCP caller types it: every clause offering `--tree-from` dropped, then
 * `--tree-ref` as treeRef, `--no-tree` as tree: "none", `--tree-judges` as treeJudges: true, `--no-tree-judges` as treeJudges: false, and a bare `--tree` as tree: "working" (`--tree-roots` and
 * `--tree=` stay literal). Named mutant TREEWORDINGGREEDY: let the bare `--tree` match before `-` (`--tree-roots` would
 * then read tree: "working"-roots).
 * @param {string} s @returns {string}
 */
function mcpTreeWording(s) {
  let out = cutRemedy(String(s));
  for (const [re, to] of NO_TREE_FROM) { out = out.replace(re, to); }
  // Named mutant "JUDGESOFFUNREWRITTEN": drop `.replace(JUDGES_OFF, 'treeJudges: false')` below; reddens tests/mcp-council-judges.test.js "each judge flag is its own input name".
  // The longer names first (`--no-tree-judges`, `--tree-judges`), then the tree names; their lookaheads already stop `--no-tree` and `--tree` short of `-judges`.
  return out.replace(JUDGES_OFF, 'treeJudges: false').replace(JUDGES_ON, 'treeJudges: true').replace(TREE_REF, 'treeRef').replace(NO_TREE, 'tree: "none"').replace(BARE_TREE, 'tree: "working"');
}

module.exports = { resolveMcpTree, mcpTreeWording };
