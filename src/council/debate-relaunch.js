/**
 * @module council/debate-relaunch
 * #307 step 4, Task 8 (fix round 1): which launch options and which prompt a debate leg gets when the judges read the
 * copy. `debateRound(ctx)` is the round's one record: it asks `judgesReadNow` at the first point a debate leg is about
 * to launch (once per round, so a round that launches nothing raises no lost-copy note), and remembers whether a
 * relaunch had to fall back to no tools. `retryLaunch` decides the one retry of a debate leg: a repair of text already
 * written never reads; a promoted leg is RELAUNCHED with its original brief or bundle and, on a reading round, asks
 * again whether the copy is still there (minutes may have passed), as run-stage2-judge.js does for a judge. A copy
 * gone by then gives the no-tools text and no role. `legOpts`, the options every debate leg shares, lives here too.
 * Impure only through `judgesReadNow` (a note, run.json); everything else is plain.
 */
'use strict';

const { judgesReadNow, judgeLaunchOpt } = require('./judge-tree');

/** Common launch options for every debate leg (judge-isolated `_scratch` cwd). */
function legOpts(ctx, waveId) {
  return { project: ctx.scratchDir, waveId, timeout: ctx.o.timeout, gateway: ctx.o.gateway,
    noValidateModel: ctx.o.noValidateModel, noCostGate: ctx.o.noCostGate,
    // v4.3 Task 3 (spec §7.2): attribution ids for every defense/re-vote leg.
    councilRunId: ctx.o.runId, councilName: ctx.o.councilName,
    tag: ctx.o.tag }; // v4.7 F8 D16: rides the same forward as councilRunId/councilName.
}

/**
 * The debate round's reading state.
 * @param {{o: object, degrade: {note: Function}}} ctx
 * @returns {{fellBack: boolean, reads: function(): boolean, launchOpt: function(): object, readThroughout: function(): boolean, forInput: function(object): object}}
 *   `reads()` is asked when a leg is about to launch: true while the round reads and no relaunch has fallen back.
 *   `readThroughout()` is false once any leg of the round ran without the tools. `forInput(input)` is the debated
 *   tally input: a round that did not read throughout drops `meta.judgesRead`, because a re-vote replaces a vote and a
 *   mark must not be lifted on votes made blind; anything else comes back as it is.
 */
function debateRound(ctx) {
  let asked = null;
  const round = {
    fellBack: false,
    reads() {
      if (asked === null) { asked = judgesReadNow(ctx, 'the debate round'); }
      return asked === true && !round.fellBack;
    },
    launchOpt() { return judgeLaunchOpt(ctx, round.reads()); }, // the judge role and the copy, or nothing
    readThroughout() { return asked !== false && !round.fellBack; },
    forInput(input) {
      // Named mutant "BLINDROUNDKEEPSREAD": `if (true || round.readThroughout() ...` for `if (round.readThroughout() ...` below; reddens tests/council/judge-tree-debate-relaunch.test.js "the copy is gone when the round starts: no judgesRead on the debated input, and a marked two-agree finding stays Unchecked".
      if (round.readThroughout() || !input.meta || !('judgesRead' in input.meta)) { return input; }
      const { judgesRead, ...meta } = input.meta; // eslint-disable-line no-unused-vars
      return { ...input, meta };
    },
  };
  return round;
}

/**
 * The prompt (and, when it reads, the judge role and copy folder) for a debate leg's one retry.
 * @param {object} ctx
 * @param {{promoted: boolean, reads: boolean, round: object, fresh: string, blind: function(): string, repair: function(): string}} args
 *   `promoted`: the first leg answered only in its reasoning channel, so the retry is a RELAUNCH. `reads`: the round's
 *   `round.reads()`. `fresh`: the brief or bundle already built for the round. `blind`: that brief or bundle without
 *   the tree wording. `repair`: the repair prompt. `blind` and `repair` are called only on their own path.
 * @returns {{prompt: string, role?: string, directory?: string}} to spread into the retry's `launchSolo` call
 */
function retryLaunch(ctx, { promoted, reads, round, fresh, blind, repair }) {
  // Named mutant "REPAIRREADS": `{ prompt: repair(), ...judgeLaunchOpt(ctx, reads) }` for `{ prompt: repair() }`; reddens tests/council/judge-tree-debate.test.js "a defence REPAIR (real prose that did not parse) carries neither the role nor the folder" and "a re-vote REPAIR carries neither the role nor the folder" (one edit serves both sites, so the first pass's DEFENSEREPAIRREADS and REVOTEREPAIRREADS are this one mutant).
  if (!promoted) { return { prompt: repair() }; } // a repair corrects text already written and never reads
  // Named mutant "FELLBACKIGNORED": `if (false) {` for `if (round.fellBack) {`; reddens tests/council/judge-tree-debate-relaunch.test.js "two promoted legs, the copy removed before the first relaunch: the second relaunch is no-tools too; one note in all".
  if (round.fellBack) { return { prompt: blind() }; } // a relaunch before this one found the copy gone: `fresh` still carries the tree wording
  if (reads !== true) { return { prompt: fresh }; }
  // Named mutant "DEBATERELAUNCHSTALEREADS": `if (true) {` for `if (judgesReadNow(ctx, 'a debate relaunch')) {`; reddens tests/council/judge-tree-debate-relaunch.test.js "the copy removed before a promoted defence relaunch: no role, no folder, the no-tools brief, one note".
  if (judgesReadNow(ctx, 'a debate relaunch')) { return { prompt: fresh, ...judgeLaunchOpt(ctx, true) }; }
  round.fellBack = true;
  return { prompt: blind() };
}

module.exports = { legOpts, debateRound, retryLaunch };
