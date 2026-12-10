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
 * `judgesReadNow` is asked once before the judge wave, once before each fresh debate launch, and again before a promoted
 * relaunch whose first launch read; a copy gone by
 * then (a temp cleaner) is announced on `judge-tree-lost`, recorded in run.json, and the run goes on with judges that do
 * not read; a judge wave that already read stays on the record. `judgesReadAfter` asks once more after a wave that read
 * has returned (the judge wave, a reading relaunch, a debate round; #307 council r2), so a copy removed while that wave
 * ran is said too. Those two are the only functions here that write run.json or notes; the others at most set fields on `o`. `o.judgesRead` (set by run-stage2.js) means exactly: a judge wave was
 * launched with read tools on the copy. It is run state only and never reaches the tally input.
 */

const { TREE_TOOL_IDS, usableTreeDir } = require('./seat-dir');
const { TREE_JUDGES_NO_COPY } = require('./tree-text');

/** The shipped default for a run that did not type --tree-judges / --no-tree-judges: on, whenever the run holds a copy (#307 step 4; the owner's decision). */
const TREE_JUDGES_DEFAULT = true;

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
  // Named mutant "NOCOPYJUDGES": drop `!!o.tree &&` below; reddens tests/council/judge-tree-default-on.test.js "a run with no copy is today's, whatever the reason, with no extra notice" (all three rows).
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

/**
 * The note for a copy that was gone when a judge launch needed it. Typed on (--tree-judges), the run promised reading
 * judges and did not deliver them, so it degrades; otherwise the default was in play and it is a note.
 * @param {{typed: boolean, stage: string}} args `stage` is the words for what was starting ('judging', ...)
 * @returns {object} a degrade input for `ctx.degrade.note`
 */
function judgeTreeLostNote({ typed, stage, after = false }) {
  // #307 council r2 item 2: `after` is a copy found gone once a reading wave had returned; its legs ran while it went.
  const when = after ? 'ended' : 'started';
  return { kind: typed ? 'degrade' : 'info', channel: 'judge-tree-lost',
    what: 'judges could not read the copy',
    why: 'the copy of the project was no longer in its temporary folder when ' + stage + ' ' + when,
    effect: (after ? `some legs in ${stage} may not have been able to open files; after it, ` : `from ${stage} on, `)
      + 'judge and debate legs had no read tools and saw the reviews and the briefing material only; a raiser\'s unchecked mark is lifted only if the whole material was shown'
      + (typed ? '; will exit degraded (2)' : ''),
    remedy: 'run again; if a cleaner removes temporary files during long runs, exclude the amicus copy folder' };
}

/**
 * The lost-copy path, shared by the check before a launch (`judgesReadNow`) and the one after a reading wave
 * (`judgesReadAfter`): reading stops for the rest of the run, run.json is told, and one note is raised. `keep`: a wave
 * was launched with read tools, so the coverage record's judge tools and run.json's `treeJudges` stay.
 */
function loseJudgeTree(ctx, { stage, keep, after }) {
  const o = ctx.o;
  const typed = o.treeJudges === true;
  dropJudgeTree(o, 'the copy was gone when ' + stage + (after ? ' ended' : ' started'));
  if (!keep && o.coverage && o.coverage.tools) { o.coverage.tools.judges = []; }
  try {
    require('./run-state').checkpoint(o.runDir,
      { ...(keep ? {} : { treeJudges: undefined }), treeJudgesSkipped: o.treeJudgesSkipped, ...(o.coverage ? { coverage: o.coverage } : {}) });
  } catch { /* best effort, like tree-fallback.js: the note below still says it */ }
  // Named mutant "LOSTSILENT": delete the `ctx.degrade.note(...)` line below; reddens tests/council/judge-tree-stage2.test.js "not typed: one info note, no-tools preamble, no role, judgesRead unset, coverage judges emptied, run not degraded".
  ctx.degrade.note(judgeTreeLostNote({ typed, stage, after }));
}

/**
 * Do the judges about to launch read the copy? True only when the launch gate settled so (`o.judgeTree === true`)
 * AND the copy is still a usable folder (seat-dir.js :: usableTreeDir: absolute, existing, not a link). A copy gone
 * by now drops reading for the rest of the run, once: the note, `o.judgeTree = false` and `o.treeJudgesSkipped`,
 * with run.json told the same. What earlier legs already did stays on the record: when no judge wave was launched
 * with read tools yet (`o.judgesRead` unset), the coverage record's judge tools are emptied and run.json drops
 * `treeJudges`; after one was (`o.judgesRead === true`), both are kept beside `treeJudgesSkipped`, because what those
 * judges opened has already gone to their providers. A later call sees `judgeTree` false and says nothing.
 * @param {{o: object, degrade: {note: Function}}} ctx @param {string} [stage] what is starting, for the note's why
 * @returns {boolean}
 */
function judgesReadNow(ctx, stage = 'judging') {
  const o = ctx.o;
  // Named mutant "TASKGUARDDROPPED": `if (false && o.intent === 'task')`; reddens tests/council/judge-tree-relaunch.test.js "judgeTree true, intent task, a usable folder: judgesReadNow is false with no note, and the wave launches without a role".
  if (o.intent === 'task') { return false; }   // a task run holds no copy and its bundle ignores `tree`: guard the invariant
  if (o.judgeTree !== true) { return false; }
  if (usableTreeDir(o.tree)) { return true; }
  // Named mutant "LOSSERASESREAD": `const read = false;`; reddens tests/council/judge-tree-relaunch.test.js "the copy removed before a promoted judge's relaunch: the relaunch is no-tools, one note, the earlier reading kept on the record".
  const read = o.judgesRead === true;   // a judge wave was launched with read tools on the copy (run-stage2.js)
  loseJudgeTree(ctx, { stage, keep: read, after: false });
  return false;
}

/**
 * #307 council r2 item 2: after a wave launched with read tools returns (the Stage-2 judge wave, a promoted judge's
 * relaunch, a debate round), is the copy still a usable folder? Nothing checked after the last reading launch before,
 * so a copy a temp cleaner removed while that wave ran went unsaid. Gone: the lost-copy path, with the record kept
 * (that wave read, and what it opened has gone to its providers) and a note that says the copy was found gone after
 * the wave. Callers ask only after a wave that read; a run whose reading was already dropped (`o.judgeTree` false)
 * says nothing again. It runs inside the engine, before the CLI releases the copy at the end of the run, so the run's
 * own cleanup is never reported.
 * Named mutant "AFTERWAVESILENT": make this function `return true;` at its top; reddens
 * tests/council/judge-tree-after-wave.test.js "the copy gone when the judge wave returns, default run: one Note, the record kept, the relaunch blind".
 * @param {{o: object, degrade: {note: Function}}} ctx @param {string} stage the wave that just returned
 * @returns {boolean} true when the copy is still there (or reading was already off)
 */
function judgesReadAfter(ctx, stage) {
  const o = ctx.o;
  if (o.intent === 'task' || o.judgeTree !== true) { return true; }
  if (usableTreeDir(o.tree)) { return true; }
  loseJudgeTree(ctx, { stage, keep: true, after: true });
  return false;
}

/**
 * The launch options a judge launch adds when it reads: the judge role (launch-role.js runs it as council-judge)
 * and the copy as its tool folder. Nothing at all when it does not read, so that launch is today's.
 * @param {{o: {tree?: {dir: string}}}} ctx @param {boolean} reads from `judgesReadNow`
 * @returns {{role: string, directory: string}|{}}
 */
function judgeLaunchOpt(ctx, reads) {
  // Named mutant "READSALWAYS": `: { role: 'judge' }` for `: {}`; reddens tests/council/judge-tree-stage2.test.js "judgeTree unset: the launch options and prompt are today's exactly".
  return reads ? { role: 'judge', directory: ctx.o.tree.dir } : {};
}

module.exports = { TREE_JUDGES_DEFAULT, judgeTreeWanted, settleJudgeTree, judgeToolIds, dropJudgeTree,
  judgesReadNow, judgesReadAfter, judgeLaunchOpt, judgeTreeLostNote };
