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

const { judgesReadNow, judgesReadAfter, judgeLaunchOpt } = require('./judge-tree');

/** Common launch options for every debate leg (session records in `_scratch`; a reading leg's tool folder is the copy). */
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
 * @returns {{ask: function(string): boolean, launchOpt: function(boolean): object, ran: function(boolean, object|null): (object|null), end: function(): void}}
 *   `ask(stage)` is called once by each fresh launch, into a local that launch uses for its text and its options: true
 *   while the copy is usable (a `true` is never cached; a lost copy stays lost because `judgesReadNow` turned `o.judgeTree` off).
 *   `launchOpt(reads)` is the judge role and the copy for a reading launch, nothing otherwise. `ran(reads, wave)` is
 *   called with each fresh launch's answer and returned wave, and returns that wave.
 */
function debateRound(ctx) {
  let read = false;   // some launch of this round read and came back with a wave (a relaunch reads only after its first launch did)
  return {
    ask(stage) {
      // Named mutant "ROUNDMEMOISED": `ask` caches a true answer for the round (`if (this.cached) { return true; }` before the call, `this.cached = true` on a true); reddens tests/council/judge-tree-debate-relaunch.test.js "the copy removed after the defence solo and before the re-vote wave: the wave is no-tools, one note".
      return judgesReadNow(ctx, stage);
    },
    launchOpt(reads) { return judgeLaunchOpt(ctx, reads); },
    // #307 council r3 item 2: a reading launch that came back with no wave (a budget refusal) ran no leg, as run-stage2.js's
    // `if (reads && wave)`. Named mutant "ROUNDREADWITHOUTWAVE": `if (reads === true) {`; reddens
    // tests/council/judge-tree-debate-relaunch.test.js "the round's only reading launch came back with no wave, copy gone: no line, treeJudgesSkipped unset".
    ran(reads, wave) { if (reads === true && wave) { read = true; } return wave; },
    // #307 council r2 item 2: once the round's last wave has returned, a round that read checks the copy again
    // (judge-tree.js :: judgesReadAfter). Named mutant "ROUNDENDSILENT": make `end` a no-op; reddens
    // tests/council/judge-tree-debate-relaunch.test.js "the copy gone when the round's last wave returns: one Note, the record kept".
    end() { if (read) { judgesReadAfter(ctx, 'the debate round'); } },
  };
}

/**
 * The prompt (and, when it reads, the judge role and copy folder) for a debate leg's one retry.
 * @param {object} ctx
 * @param {{promoted: boolean, reads: boolean, fresh: string, blind: function(): string, repair: function(): string}} args
 *   `promoted`: the first leg answered only in its reasoning channel, so the retry is a RELAUNCH. `reads`: the answer
 *   of this leg's own first launch. `fresh`: the brief or bundle already built for the round. `blind`: that brief or bundle without
 *   the tree wording. `repair`: the repair prompt. `blind` and `repair` are called only on their own path.
 * @returns {{prompt: string, role?: string, directory?: string}} to spread into the retry's `launchSolo` call
 */
function retryLaunch(ctx, { promoted, reads, fresh, blind, repair }) {
  // Named mutant "REPAIRREADS": `{ prompt: repair(), ...judgeLaunchOpt(ctx, reads) }` for `{ prompt: repair() }`; reddens tests/council/judge-tree-debate.test.js "a defence REPAIR (real prose that did not parse) carries neither the role nor the folder" and "a re-vote REPAIR carries neither the role nor the folder".
  if (!promoted) { return { prompt: repair() }; } // a repair corrects text already written and never reads
  // Once one relaunch found the copy gone, `judgesReadNow` answers false to every later ask, so a later relaunch falls through to the blind path below (the "two promoted legs" test keeps the behaviour).
  if (reads !== true) { return { prompt: fresh }; }
  // Named mutant "DEBATERELAUNCHSTALEREADS": `if (true) {` for `if (judgesReadNow(ctx, 'a debate relaunch')) {`; reddens tests/council/judge-tree-debate-relaunch.test.js "the copy removed before a promoted defence relaunch: no role, no folder, the no-tools brief, one note".
  if (judgesReadNow(ctx, 'a debate relaunch')) { return { prompt: fresh, ...judgeLaunchOpt(ctx, true) }; }
  return { prompt: blind() };
}

module.exports = { legOpts, debateRound, retryLaunch };
