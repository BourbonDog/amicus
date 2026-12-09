/**
 * @module council/debate-relaunch
 * Which prompt and launch options a debate leg gets when the judges read the copy (#307 step 4, Task 8).
 * Every FRESH debate launch (each defence solo, the re-vote wave) asks `round.ask` at its own launch and uses that one
 * answer for both its text and its options, so a copy lost between two launches is noticed at the next one;
 * `judgesReadNow` raises its one lost-copy note and answers false to every later ask. `retryLaunch` decides the one
 * retry of a debate leg: a repair of text already written never reads and never asks; a promoted leg is RELAUNCHED with
 * its original brief or bundle and, when its first launch read, asks again (minutes may have passed), as
 * run-stage2-judge.js does for a judge. A copy gone by then gives the no-tools text and no role. `legOpts`, the options
 * every debate leg shares, lives here too. Impure only through `judgesReadNow` (a note, run.json).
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
 * @returns {{fellBack: boolean, ask: function(string): boolean, launchOpt: function(boolean): object, readThroughout: function(): boolean, forInput: function(object): object}}
 *   `ask(stage)` is called once by each fresh launch, into a local that launch uses for its text and its options: true
 *   while the copy is usable and no relaunch has fallen back (a `true` is never cached; a `false` is remembered).
 *   `launchOpt(reads)` is the judge role and the copy for a reading launch, nothing otherwise. `readThroughout()` is
 *   false once any fresh launch got false or a relaunch fell back. `forInput(input)` is the debated tally input: a
 *   round that did not read throughout drops `meta.judgesRead`, because a re-vote replaces a vote and a mark must not be
 *   lifted on votes made blind; anything else comes back as the very same object.
 */
function debateRound(ctx) {
  let sawBlind = false;
  const round = {
    fellBack: false,
    ask(stage) {
      // Named mutant "ROUNDMEMOISED": `ask` caches a true answer for the round (`if (round.cached) { return true; }` before the call, `round.cached = true` on a true); reddens tests/council/judge-tree-debate-relaunch.test.js "the copy removed after the defence solo and before the re-vote wave: the wave is no-tools, one note, no judgesRead".
      const reads = judgesReadNow(ctx, stage) && !round.fellBack;
      if (!reads) { sawBlind = true; }
      return reads;
    },
    launchOpt(reads) { return judgeLaunchOpt(ctx, reads); },
    readThroughout() { return !sawBlind && !round.fellBack; },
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
 *   `promoted`: the first leg answered only in its reasoning channel, so the retry is a RELAUNCH. `reads`: the answer
 *   of this leg's own first launch. `fresh`: the brief or bundle already built for the round. `blind`: that brief or bundle without
 *   the tree wording. `repair`: the repair prompt. `blind` and `repair` are called only on their own path.
 * @returns {{prompt: string, role?: string, directory?: string}} to spread into the retry's `launchSolo` call
 */
function retryLaunch(ctx, { promoted, reads, round, fresh, blind, repair }) {
  // Named mutant "REPAIRREADS": `{ prompt: repair(), ...judgeLaunchOpt(ctx, reads) }` for `{ prompt: repair() }`; reddens tests/council/judge-tree-debate.test.js "a defence REPAIR (real prose that did not parse) carries neither the role nor the folder" and "a re-vote REPAIR carries neither the role nor the folder".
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
