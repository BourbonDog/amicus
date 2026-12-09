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

const fs = require('fs');
const path = require('path');
const { collapseExcerpt } = require('../utils/text-sanitize');
const { TREE_WITH_AGENT, TREE_WITH_LOCAL_TOOL, TREE_NEEDS_REVIEW, TREE_SOURCE_UNKNOWN } = require('./tree-text');

/** The three sources a snapshot can have (tree-snapshot.js). */
const TREE_SOURCES = Object.freeze(['working-tree', 'ref', 'folder']);

/**
 * What a tree run's Stage-1 seats are told about their copy (never its path: the seat's folder IS the copy).
 * Worded per source from what each snapshot really leaves out (tree-snapshot*.js): only a working-tree copy
 * leaves out git-ignored files; a ref copy holds the files git stores at the ref (for a stash entry such as
 * stash^3 those can be untracked or ignored files, issue 327: never "committed files only"); a prepared folder is
 * copied as it is.
 */
/** What a ref copy holds, as a seat is told it. One constant, so the neutral sentence below cannot miss it. */
const REF_COPY_OF = 'the files git stores at the ref under review';
const TREE_SEAT_SENTENCES = Object.freeze({
  'working-tree': 'Your working folder is a copy of the project made for this review; you can read it with read, glob and grep. It leaves out secret files such as .env files, engine configuration files, instruction files (AGENTS.md, CLAUDE.md, CONTEXT.md), the .git folder, links, untracked files that git ignores (build output, installed dependencies), and the records amicus keeps of this and earlier reviews; so if something you need is not there, say you could not see it; do not conclude it does not exist. Before you rate a finding major or blocker, open the code it depends on; if you cannot open it, add the "unchecked" note naming what you could not open.',
  ref: `Your working folder is a copy of ${REF_COPY_OF}, made for this review; you can read it with read, glob and grep. It leaves out secret files such as .env files, engine configuration files, instruction files (AGENTS.md, CLAUDE.md, CONTEXT.md), the .git folder, links, and the records amicus keeps of this and earlier reviews; so if something you need is not there, say you could not see it; do not conclude it does not exist. Before you rate a finding major or blocker, open the code it depends on; if you cannot open it, add the "unchecked" note naming what you could not open.`,
  // The untyped default (scope 'tracked', owner ruling 2026-12-07): files git does not track are not in the copy.
  'working-tree-tracked': 'Your working folder is a copy of the files the project\'s git repository tracks, made for this review (their current content, uncommitted edits included); you can read it with read, glob and grep. It leaves out files git does not track (new files not yet added to git, and files git ignores such as build output and installed dependencies), secret files such as .env files, engine configuration files, instruction files (AGENTS.md, CLAUDE.md, CONTEXT.md), the .git folder, links, and the records amicus keeps of this and earlier reviews; so if something you need is not there, say you could not see it; do not conclude it does not exist. Before you rate a finding major or blocker, open the code it depends on; if you cannot open it, add the "unchecked" note naming what you could not open.',
  folder: 'Your working folder is a copy of a folder the user prepared for this review; you can read it with read, glob and grep. It leaves out secret files such as .env files, engine configuration files, instruction files (AGENTS.md, CLAUDE.md, CONTEXT.md), the .git folder, links, and the records amicus keeps of this and earlier reviews; so if something you need is not there, say you could not see it; do not conclude it does not exist. Before you rate a finding major or blocker, open the code it depends on; if you cannot open it, add the "unchecked" note naming what you could not open.',
});

/** The sentence for a source we cannot name: the ref wording with "the project" for what it copies, so it claims neither a ref nor ignore behaviour. */
const TREE_SEAT_SENTENCE_NEUTRAL = TREE_SEAT_SENTENCES.ref.replace(REF_COPY_OF, 'the project');

/** The seat sentence for a tree source; an unknown or missing one gets the neutral wording. @param {*} source @returns {string} */
function treeSeatSentence(source) { return Object.prototype.hasOwnProperty.call(TREE_SEAT_SENTENCES, source) ? TREE_SEAT_SENTENCES[source] : TREE_SEAT_SENTENCE_NEUTRAL; }

/**
 * The one place a launch site asks which source a run's seats are told about: undefined with no tree, else
 * the tree's source ('working-tree-tracked' for the tracked-only default copy), or 'unknown' when it has none (so a tree
 * run always tells its seats, never silently not).
 * @param {{tree?: {source?: *}}} o @returns {string|undefined}
 */
function treeSourceOf(o) {
  if (!o.tree) { return undefined; }
  // The default working-tree copy (scope 'tracked') has its own sentence key; a typed --tree (scope 'all' or none) keeps 'working-tree'.
  if (o.tree.source === 'working-tree' && o.tree.scope === 'tracked') { return 'working-tree-tracked'; }
  return o.tree.source || 'unknown';
}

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

/** A ref as recorded: sanitised, at most 200 characters (collapseExcerpt's ellipsis), undefined when nothing is left. */
function treeRef(ref) {
  if (typeof ref !== 'string') { return undefined; }
  const clean = collapseExcerpt(ref, 1000000);
  if (clean.length <= 200) { return clean || undefined; }
  // Cut on a code-point boundary: a high surrogate left at the cut would be a lone half character before the ellipsis.
  let cut = clean.slice(0, 199);
  const last = cut.charCodeAt(cut.length - 1);
  if (last >= 0xD800 && last <= 0xDBFF) { cut = cut.slice(0, -1); }
  return cut + String.fromCharCode(0x2026);
}

/**
 * The run.json record of a tree: no `dir` (the user's temp path), no `withheld` (but its `missing` count and its
 * `not-a-file` count as `notRegular`, each when non-zero), no `release`.
 * @param {{source: string, ref?: string, commit?: string, files: number, bytes: number, withheld?: object}} tree
 * @returns {{source: string, ref?: string, commit?: string, files: number, bytes: number, scope?: string, missing?: number, notRegular?: number}}
 */
function treeRecord(tree) {   // the ref is capped here so run.json, coverage and the read-back all carry one value
  return {
    source: tree.source,
    ...(treeRef(tree.ref) !== undefined ? { ref: treeRef(tree.ref) } : {}),
    ...(tree.commit !== undefined ? { commit: tree.commit } : {}),
    files: tree.files,
    bytes: tree.bytes,
    ...(tree.scope === 'tracked' || tree.scope === 'all' ? { scope: tree.scope } : {}), // owner ruling 2026-12-07
    ...(tree.withheld && Number.isSafeInteger(tree.withheld.missing) && tree.withheld.missing > 0 ? { missing: tree.withheld.missing } : {}), // C2
    // Council round 1 D4 on PR 326: files left out as not regular files (a link, a tracked file deleted from disk, over MCP a hard-linked file).
    // Named mutant NOTREGULARUNRECORDED: drop the next line.
    ...(tree.withheld && Number.isSafeInteger(tree.withheld['not-a-file']) && tree.withheld['not-a-file'] > 0 ? { notRegular: tree.withheld['not-a-file'] } : {}),
  };
}

/**
 * The tree run's placement rule: the run folder must not sit inside the copy (a seat reading the
 * copy would read the run's sibling sessions); the live project must not sit inside the copy (a copy
 * that is the project, or one of its ancestors, is the live folder); and the copy must not sit inside
 * the project or the run folder (a seat scoped to it would reach the live project or those sessions).
 * Lexical and physical paths are both compared, like the `--tools` placement rule in run-seat-tools.js.
 * @param {{tree: {dir: string}, runDir: string, project?: string}} o @returns {{sentence: string, reason: string}|null}
 */
function treePlacementRefusal(o) {
  const { isPathInside } = require('../project-root-allowlist');
  const { isPhysicallyInside } = require('./run-seat-tools-verify');
  const inside = (child, parent) => isPathInside(child, parent) || isPhysicallyInside(child, parent);
  const dir = o.tree.dir;
  if (inside(o.runDir, dir)) {
    return refusalOf(`the run folder ${o.runDir} sits inside the tree copy ${dir}; a seat that reads the copy must not be able to read the run's sibling sessions, so choose an --out-dir outside it`, 'the run folder sits inside the copy');
  }
  // Named mutant PROJECTINSIDETREE: dropping this lets a copy that holds the live project through.
  if (inside(o.project, dir)) {
    return refusalOf(`the project ${o.project} sits inside the tree copy ${dir}; a seat scoped to the copy would read the live project, so the copy must be a separate folder`, 'the project sits inside the copy');
  }
  if (inside(dir, o.project) || inside(dir, o.runDir)) {
    return refusalOf(`the tree copy ${dir} sits inside the project or the run folder; a seat scoped to the copy must not reach the live project or the run's sibling sessions, so the copy must sit outside both`, 'the copy sits inside the project or the run folder');
  }
  return null;
}

/**
 * The engine door's tree refusals: `{sentence, reason}` (the sentence has no leading `Error: `, the caller adds it;
 * `reason` is the short phrase a skipped default copy's notice names, council round 3 C3), or null when the run has
 * no tree or the tree run is allowed. `treeRefusal(o)` gives the sentence alone.
 * @param {{tree?: object, agent?: string, intent?: string, tools?: string[], runDir: string, project?: string}} o
 * @returns {{sentence: string, reason: string}|null}
 */
function treeRefusalOf(o) {
  if (!o.tree) { return null; }
  if (o.agent) { return refusalOf(TREE_WITH_AGENT, "the run names --agent, which runs every leg on the engine's own agent, not on a copy"); }
  if (o.intent === 'task') { return refusalOf(TREE_NEEDS_REVIEW, 'the run is a task run, and a copy is for review runs only'); }
  const { NON_LOCAL_TOOL_IDS } = require('./seat-tools');
  // Normalized the way seat-tools.js :: normalizeIds does, so `WebFetch` is not mistaken for a local id.
  const typed = (Array.isArray(o.tools) ? o.tools : []).map((s) => String(s).trim().toLowerCase()).filter(Boolean);
  const local = typed.filter((id) => !NON_LOCAL_TOOL_IDS.includes(id));
  if (local.length) { return refusalOf(TREE_WITH_LOCAL_TOOL(local), `the run asks for a local tool (${local.join(', ')}), which a copy cannot be combined with`); }
  return treeOwnRefusalOf(o);
}

/** The sentence of treeRefusalOf, or null. @returns {string|null} */
function treeRefusal(o) { const r = treeRefusalOf(o); return r ? r.sentence : null; }

/**
 * The refusals that come from the tree itself (not from what the caller combined it with): no usable folder, an
 * unknown source, the placement rule, a `.git` above the copy. An untyped default tree refused for one of these
 * falls back to a run with no tree (tree-fallback.js, council round 1 C4); a typed one is refused.
 * @param {{tree: object, runDir: string, project?: string}} o @returns {{sentence: string, reason: string}|null}
 */
function treeOwnRefusalOf(o) {
  if (!o.tree) { return null; }
  if (!usableTreeDir(o.tree)) { return refusalOf(TREE_DIR_UNUSABLE, 'the copy has no usable folder'); }
  // Named mutant TREESOURCEUNCHECKED: dropping this lets a tree with no known source through, to be briefed with the neutral sentence.
  if (!TREE_SOURCES.includes(o.tree.source)) { return refusalOf(TREE_SOURCE_UNKNOWN, 'the copy names no known source'); }
  const placed = treePlacementRefusal(o);
  if (placed) { return placed; }
  // C1 (measured): a `.git` at or above the copy makes the engine treat that whole repository as the seat's project.
  const { gitAncestorCheck, gitAboveReason } = require('./tree-git-above');
  const above = gitAncestorCheck(o.tree.dir);
  if (!above) { return null; }
  return refusalOf(`${gitAboveReason(above.dir, above.unsure)}; nothing was launched`, gitAboveReason(above.dir, above.unsure));
}

/** The sentence of treeOwnRefusalOf, or null. @returns {string|null} */
function treeOwnRefusal(o) { const r = treeOwnRefusalOf(o); return r ? r.sentence : null; }

/** Council round 3 C3: a refusal's sentence and the short reason the skipped notice names (never cut from the sentence). */
function refusalOf(sentence, reason) { return { sentence, reason }; }

/** The refusal when a tree has no usable folder (seat-dir.js :: usableTreeDir). */
const TREE_DIR_UNUSABLE = 'a tree run needs tree.dir to name an existing folder by an absolute path; without one the seats would be scoped to the run folder, so nothing was launched';

/**
 * True when `tree.dir` is a non-empty absolute string naming an existing folder. Without it,
 * seatDirectoryOpt would give no `directory` and run-launch.js would scope a tool-holding seat to the
 * run folder itself. Named mutant TREEDIRSHAPE: returning true unconditionally lets that through.
 * Council round 4 A3: lstat, not stat: a `tree.dir` that is itself a link is unusable whatever it points at (the
 * copy is always a real folder amicus made). Named mutant TREEDIRLINKFOLLOWED: use fs.statSync below again.
 * @param {*} tree @returns {boolean}
 */
function usableTreeDir(tree) {
  const dir = tree && typeof tree === 'object' ? tree.dir : undefined;
  if (typeof dir !== 'string' || !dir || !path.isAbsolute(dir)) { return false; }
  try { return fs.lstatSync(dir).isDirectory(); } catch { return false; }
}

/**
 * The refusal when a tree run's engine cannot list its tool ids (run-seat-tools.js's validation):
 * the seats were promised read access and cannot be shown to have it, so the run is not launched.
 * Named mutant TREETOOLSUNLISTED: dropping the call lets a tree run fall through to the quiet degrade.
 * `toolsUnlisted` marks it as a tree-specific refusal, so an untyped default tree falls back instead (tree-fallback.js).
 * @returns {{error: {code: string, message: string}, toolsUnlisted: true}}
 */
/** The phrase a skipped default copy's notice names for that refusal (council round 3 C3). */
const TOOLS_UNLISTED_REASON = "the run's engine did not list its tools, so the seats' read access to the copy could not be confirmed";
function treeToolsUnlisted() {
  return {
    toolsUnlisted: true,
    error: {
      code: 'BAD_ARGS',
      message: 'Error: a tree run gives its seats read, glob and grep on the copy, but the run\'s engine did not list '
        + 'its tools (no shared server, or the tool-ids endpoint failed), so that access could not be confirmed; nothing was launched',
      reason: TOOLS_UNLISTED_REASON,
    },
  };
}

module.exports = {
  TREE_SEAT_SENTENCE_NEUTRAL, treeSeatSentence, treeSourceOf, TREE_TOOL_IDS, seatDirectory, seatDirectoryOpt, seatDirectoryList, seatsReadLive, seatOptIn, treeRecord, treeRefusal,
  treeRefusalOf, treeOwnRefusal, treeToolsUnlisted, TOOLS_UNLISTED_REASON, usableTreeDir,
};
