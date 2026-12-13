/**
 * @module council/tree-text
 * The sentences a tree run (`--tree`, `--tree-ref`, `--tree-from`) says to its caller: the four refusals
 * and the one notice. Here, not in a `cli-*` module, because the engine door (Task 5) says the same
 * words and `src/council/` must not import the CLI. Written like `seat-tools.js :: agentToolsConflict`:
 * no leading `Error: ` (the caller adds it), and each says what to drop. They name the CLI flags; the MCP
 * door rewrites `--tools` to `tools` the way it does for that sentence.
 */

'use strict';

const { collapseExcerpt, MAX_EXCERPT_CHARS } = require('../utils/text-sanitize');

const TREE_FLAGS = '--tree, --tree-ref or --tree-from';

const TREE_ONE_SOURCE = `${TREE_FLAGS} name one source for the seats to read; give at most one of them`;
const TREE_WITH_AGENT = `${TREE_FLAGS} cannot be combined with --agent: the override runs every leg on the engine's own agent with that agent's own tool set, not on the copy; drop one of them`;
const TREE_SOURCE_UNKNOWN = 'a tree run needs tree.source to be working-tree, ref or folder; without a known source the seats could not be told what their copy leaves out, so nothing was launched';
const TREE_NEEDS_REVIEW = `${TREE_FLAGS} apply to a review only: a task run cannot read a copy; drop --intent task or the tree flag`;

const TREE_BAD_VALUE = '--tree takes no value (or true, false): name a ref with --tree-ref <ref> or a folder with --tree-from <dir>';
const TREE_SPACED_VALUE = '--tree does not take a separate value: write --tree=false to turn it off, name a ref with --tree-ref <ref> or a folder with --tree-from <dir>';
const TREE_CONFLICT = '--tree was given both on and off; give it once';

/**
 * @param {string[]} ids the local tool ids the caller typed
 * @returns {string}
 */
function TREE_WITH_LOCAL_TOOL(ids) {
  return `a tree run already gives seats read, glob and grep on the copy, so --tools ${ids.join(',')} would also open the live project folder; drop it (webfetch, websearch and todowrite may stay)`;
}

/** @returns {string} the refusal for a partial clone read with a git older than 2.45 (no leading `Error: `) */
function treeOldGitPartialClone() {
  return 'this git is older than 2.45 and the repository is a partial clone, so amicus cannot stop git fetching from its remote (which would run commands from the repository\'s own config); use --tree-from <dir> on a prepared folder, or upgrade git to 2.45 or later';
}

const TREE_NO_TREE_CONTRADICTS = (flags) => `--no-tree (or --tree=false) turns the copy off while ${flags} asks for one: the two contradict; give one of them`;
const TREE_STRAY_WORD = (word) => `--tree takes no value, but '${typedText(word)}' follows it: name a ref with --tree-ref <ref> or a folder with --tree-from <dir>`;
const TREE_DEFAULT_ON = 'Notice: this review run is inside a git repository, so seats get a read-only copy of the files git tracks there by default (their current content, uncommitted edits included; more of the repository is sent to the model providers than the briefing alone). New files not yet added to git are not in the copy: pass --tree to include them, or --no-tree for a briefing-only run.';
/** The reason clause of TREE_NOT_A_REPO, which run.json records as `treeSkipped.reason` (one source: council round 1 A3 on PR 326). */
const NOT_A_REPO_REASON = 'this folder is not a git repository';
const TREE_NOT_A_REPO = `Notice: ${NOT_A_REPO_REASON}, so seats see the briefing only; pass --tree-from <dir> to give them a folder to read.`;
/** #307 step 4: judges were typed on (--tree-judges) but the run has no copy for them to read. No leading `Error: `. */
const TREE_JUDGES_NO_COPY = (reason) => `--tree-judges lets judges read the copy the seats read, but this run has no copy (${reason}); nothing was launched`;
/** #307 step 4: judges wanted by default could not be given the copy; the run goes ahead with judges that do not read. */
const TREE_JUDGES_SKIPPED = (reason) => `Notice: judges could not be given read access to the copy (${reason}), so this run they see the reviews and the briefing material only; the seats still read the copy. Pass --tree-judges to make judge read access a hard requirement, or --no-tree-judges to silence this notice.`;
/** Aliases (or ids) that did poorly as a tool-using seat when measured; the run goes ahead. */
// D5 (council round 1): a boundary after the name too, so `kimiko` is not matched. Named mutant KIMIPREFIX: drop the `(?![a-z0-9])`.
const TOOL_SEAT_CAUTION = [/(^|[/-])kimi(?![a-z0-9])/i];

/**
 * @param {string[]} aliases the seats as typed
 * @returns {string}
 */
function toolSeatCaution(aliases) {
  return `Notice: ${aliases.map(typedText).join(', ')} did poorly as a tool-using seat when measured (timeouts, lost seats, cost); consider another model for that seat, or --no-tree.`;
}

/** The categories of `tree.withheld`, in the order the notice names them. */
const WITHHELD_ORDER = [
  ['secret', (n) => `${n} secret`],
  ['engine-config', (n) => `${n} engine-config`],
  ['instructions', (n) => `${n} instruction`],
  ['git', (n) => `${n} git`],
  ['amicus-records', (n) => `${n} amicus ${n === 1 ? 'record' : 'records'}`],
  ['not-a-file', (n) => `${n} not regular files`],
  ['unreadable', (n) => `${n} unreadable`],
  ['unsafe-name', (n) => `${n} unsafe names`],
  // C2: committed files whose content this clone does not have (a partial clone); the run goes ahead without them.
  ['missing', (n) => `${n} missing from this clone (git has no content for ${n === 1 ? 'it' : 'them'} here)`],
];

/**
 * A typed ref or folder, safe to print on one terminal line.
 * @param {*} text @returns {string}
 */
function typedText(text) { return collapseExcerpt(text, MAX_EXCERPT_CHARS); }

/**
 * @param {{source: string, scope?: string, ref?: string, commit?: string, files: number, bytes: number, withheld: Record<string, number>}} tree
 * @param {string} [typedDir] the folder as the caller typed it (a folder tree's own `dir` is the temp copy)
 * @returns {string}
 */
function treeNotice(tree, typedDir) {
  let source = 'the working tree';
  if (tree.source === 'working-tree' && tree.scope === 'tracked') { source = 'the tracked files of the working tree'; }
  if (tree.source === 'working-tree' && tree.scope === 'all') { source = 'the working tree (untracked files included)'; }
  if (tree.source === 'ref') { source = `${typedText(tree.ref)} (${String(tree.commit || '').slice(0, 12)})`; }
  if (tree.source === 'folder') { source = `the folder ${typedText(typedDir)}`; }
  const parts = WITHHELD_ORDER.filter(([key]) => (tree.withheld[key] || 0) > 0).map(([key, say]) => say(tree.withheld[key]));
  const withheld = parts.length ? `withheld: ${parts.join(', ')}` : 'nothing withheld';
  return `Notice: seats can read a copy of ${source} (${tree.files} files, ${tree.bytes} bytes; ${withheld}) with read, glob and grep; it is removed when the run ends.`;
}

const TREE_JUDGES_CONFLICT = '--tree-judges and --no-tree-judges contradict each other; give one';
const TREE_JUDGES_ON_OFF = '--tree-judges was given both on and off; give it once';
const TREE_JUDGES_BAD_VALUE = '--tree-judges takes no value (or true, false): use --no-tree-judges to turn it off';
const TREE_JUDGES_SPACED_VALUE = '--tree-judges does not take a separate value: write --tree-judges=false or --no-tree-judges to turn it off';
const TREE_JUDGES_BOTH_OFF = (value) => `--tree-judges=${typedText(value)} and --no-tree-judges both turn judge reading off; give one of them`;
// The negated flags take no value or a true word; a false word is refused (cli-negated-flag.js).
const NO_TREE_BAD_VALUE = '--no-tree takes no value (or true): write --no-tree alone for a briefing-only run, or --tree to require the copy';
const NO_TREE_SPACED_VALUE = '--no-tree does not take a separate value: write --no-tree alone for a briefing-only run, or --tree to require the copy';
const NO_TREE_FALSE_VALUE = (value) => `--no-tree does not take a false value (--no-tree=${typedText(value)}): write --tree to require the copy, --no-tree alone to stay briefing-only, or drop --no-tree for the default`;
const NO_TREE_SENTENCES = { bad: NO_TREE_BAD_VALUE, spaced: NO_TREE_SPACED_VALUE, falseValue: NO_TREE_FALSE_VALUE };
const NO_TREE_JUDGES_BAD_VALUE = '--no-tree-judges takes no value (or true): write --no-tree-judges alone to turn judge reading off, or --tree-judges to require it';
const NO_TREE_JUDGES_SPACED_VALUE = '--no-tree-judges does not take a separate value: write --no-tree-judges alone to turn judge reading off, or --tree-judges to require it';
const NO_TREE_JUDGES_FALSE_VALUE = (value) => `--no-tree-judges does not take a false value (--no-tree-judges=${typedText(value)}): write --tree-judges to require judge reading, or drop --no-tree-judges for the default`;
/** The reasons a typed-on --tree-judges run makes no copy, for TREE_JUDGES_NO_COPY. */
const TREE_JUDGES_WHY = {
  noTree: '--no-tree was given',
  /** The same reason when the copy was turned off with a value on --tree, named as typed (`--tree=false`, ...). */
  treeOff: (value) => `--tree=${value} was given`,
  task: 'a task run makes no copy',
  local: (ids) => `a local tool (${ids.join(',')}) reads the live folder, not a copy`,
};

// #307 step 4 part 2, Task 14: `--agent` (MCP `agent`) is not available on a review run. The CLI (cli-council-run-tools.js), the MCP door (mcp-council-run.js) and the engine (council/run-early-refusal.js) all refuse it off this one predicate; the two doors say these sentences.
/**
 * @param {object} o `agent` as the door received it, `intent` as the door validated it
 * @returns {boolean} true when a review run carries any `agent` value (a bad value is refused here too)
 */
function agentOnReview(o) {
  return o.intent !== 'task' && o.agent !== undefined && o.agent !== null;
}

const CLI_AGENT_REVIEW_REFUSAL = 'Error: --agent is not available on a review run';
const CLI_AGENT_REVIEW_HINT = 'Review runs use the council agents. To let seats use more tools, pass --tools; judges read the copy by default (--no-tree-judges turns that off); for a run on the engine\'s own agent, use task mode (--intent task).';
const MCP_AGENT_REVIEW_REFUSAL = 'agent is not available on a review run. '
  + 'Review runs use the council agents. To let seats use more tools, pass tools; judges read the copy by default (treeJudges: false turns that off); for a run on the engine\'s own agent, use task mode (intent: "task").';

module.exports = { TREE_SOURCE_UNKNOWN, TREE_ONE_SOURCE, TREE_WITH_AGENT, TREE_WITH_LOCAL_TOOL, TREE_NEEDS_REVIEW, TREE_BAD_VALUE, TREE_SPACED_VALUE, TREE_CONFLICT, treeOldGitPartialClone, treeNotice, typedText,
  TREE_NO_TREE_CONTRADICTS, TREE_STRAY_WORD, TREE_DEFAULT_ON, TREE_NOT_A_REPO, NOT_A_REPO_REASON, TOOL_SEAT_CAUTION, toolSeatCaution,
  TREE_JUDGES_NO_COPY, TREE_JUDGES_SKIPPED, TREE_JUDGES_CONFLICT, TREE_JUDGES_ON_OFF, TREE_JUDGES_BAD_VALUE, TREE_JUDGES_SPACED_VALUE, TREE_JUDGES_WHY,
  TREE_JUDGES_BOTH_OFF, NO_TREE_BAD_VALUE, NO_TREE_SPACED_VALUE, NO_TREE_FALSE_VALUE, NO_TREE_SENTENCES,
  NO_TREE_JUDGES_BAD_VALUE, NO_TREE_JUDGES_SPACED_VALUE, NO_TREE_JUDGES_FALSE_VALUE,
  agentOnReview, CLI_AGENT_REVIEW_REFUSAL, CLI_AGENT_REVIEW_HINT, MCP_AGENT_REVIEW_REFUSAL };
