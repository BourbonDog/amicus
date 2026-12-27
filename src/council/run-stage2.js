// src/council/run-stage2.js
'use strict';

/**
 * @module council/run-stage2
 * Stage-2 (anonymized cross-review) loop for the headless council engine —
 * shared bundle, judge wave (sessions in _scratch), parse + bounded repair. Lifted
 * verbatim out of ./run-stages.js for the 300-line gate (v4.4.1 Task 2),
 * mirroring the briefings.js → briefings-stage2.js split. Stage 1 and the
 * shared helpers (slug, roleFor) stay in ./run-stages.js, which re-exports
 * runStage2 so callers keep one import surface. This module imports NOTHING
 * from its parent: isAbortExit comes from run-launch.js, where the exit codes
 * are produced, which is what dissolved the old cycle (v4.4.1 review F5).
 *
 * #257 R-X37: what is left here is the SHELL — bindStage2Seats, the bundle, the
 * wave launch and the leg loop. One judge's whole adjudication (artifact, parse,
 * relaunch/repair, notes, result row) moved VERBATIM to ./run-stage2-judge.js,
 * which this file stood at 298 of the 300-line gate to make room for.
 *
 * Headless adaptation (vs SKILL.md): a judge still malformed after 2 repairs is
 * dropped from rankings and adjudications (ok:false) and recorded conformance
 * 'unstructured' (spec §5).
 */

const fs = require('fs');
const path = require('path');
const stage2 = require('./briefings-stage2');
const { judgeMaterial } = require('./briefing-fence');
const { judgeMaterialCutNote } = require('./judge-material-note');
const { isAbortExit } = require('./run-launch');
const runState = require('./run-state');
const { orphanLegNote, bindPaddedWave } = require('./stage1-bind');
// #257 R-X37: the leg loop's BODY, moved out whole for the 300-line gate.
const { adjudicateJudgeLeg } = require('./run-stage2-judge');
const { judgesReadNow, judgesReadAfter, judgeLaunchOpt } = require('./judge-tree');
const { judgeSourcesSection } = require('./seat-sources');

/**
 * Bind the -s2 wave's legs to the seats `reviews[]` holds and note the two
 * unbindable shapes (orphan legs, unbound seats) on ctx.degrade. Lifted
 * verbatim out of `runStage2` below (v4.9 W2, the SI-16 function-length
 * split); the caller reads back only `judgeSeatOf` — `s2WaveId` rides along
 * in the return for the seam's shape, nothing downstream consumes it.
 * @param {object} ctx
 * @param {{reviews: Array, judges: Array<string>, s2Legs: Array<object>,
 *   runId: string}} args — `s2Legs` arrives pre-guarded
 *   (`(wave && wave.legs) || []`): the wave-null guard stays at the call
 *   site, beside the leg loop that shares it.
 * @returns {{s2WaveId: string, judgeSeatOf: Map<object, object>}}
 */
function bindStage2Seats(ctx, { reviews, judges, s2Legs, runId }) {
  // v4.8 PR3 Task 4: bind the -s2 wave's legs to the SAME seats reviews[] holds,
  // in `reviews` order — judges is built from that same array by the same
  // `.map`, and real fanout stamps `${waveId}-${i+1}` off that same index
  // (sidecar/leg-ids.js), so this holds even after an SL-2 heal (recovered legs
  // are appended, run-stages.js:141, so `reviews` order is no longer seat order
  // — both arrays still derive from the same `reviews`).
  // §3.4's padding pattern now lives in `stage1-bind.js :: bindPaddedWave`
  // (v4.8 SI-27) — why the roster is padded rather than filtered, and why
  // placeholders are tracked by IDENTITY rather than an id-name prefix test,
  // are in that function's docblock. Only this site's TAIL stays here.
  const s2WaveId = `${runId}-s2`;
  const { seatOf: judgeSeatOf, bindRes, placeholders } =
    bindPaddedWave(s2WaveId, reviews.map(r => r.seat), i => judges[i], s2Legs);
  // An orphan leg (a judge DID land, but no roster slot claims it) gets the
  // same shape as Stage 1's orphanLegNote — `data.legId` present.
  for (const leg of bindRes.orphanLegs) { ctx.degrade.note(orphanLegNote(s2WaveId, leg)); }
  // review F(important): mirrors stage1-bind.js:40's suppression rule
  // verbatim. A wave that returned ZERO legs is already announced on a louder
  // channel (thin-cross-review, or this refusal itself) — there is no
  // "missing seat" fact this adds. An orphan leg means a judge DID land for
  // SOME seat we could not name — reporting the roster's other unbound seats
  // as "missing" would double-count that one failure as two, on a channel
  // whose whole contract is "nothing was guessed": the stray leg might BE the
  // seat this loop would otherwise call missing.
  if (s2Legs.length > 0 && bindRes.orphanLegs.length === 0) {
    for (const seat of bindRes.unbound) {
      if (placeholders.has(seat)) { continue; }
      ctx.degrade.note({
        channel: 'seat-unbound',
        what: `leg for seat ${seat.alias} in wave ${s2WaveId} never returned`,
        // R27-5: `reviews.length` IS the padded roster's length — bindPaddedWave
        // maps 1:1 over the source array, and `Array.prototype.map` preserves
        // length. Pinned (`ROSTERLEN`) in run-stages.test.js, because a
        // substitution into unpinned prose is how a true sentence goes quietly false.
        why: `the wave returned fewer judge legs than its roster of ${reviews.length}`,
        effect: 'That seat did not judge; nothing was guessed and nothing was dropped',
        data: { waveId: s2WaveId, seat: seat.alias },
      });
    }
  }
  return { s2WaveId, judgeSeatOf };
}

/**
 * Stage 2: shared anonymized bundle → judge wave (sessions in _scratch) → parse + repair.
 * @param {object} ctx
 * @param {{reviews: Array, labels: {entries, labelMap}, globalFindings: Array,
 *   extraLabeled?: Array<{label: string, text: string}>}} args
 *   `extraLabeled` (v4.1 §4.4) are labeled reviews sourced from a FILE rather than
 *   a leg (the Claude review): they join the judged BUNDLE, never the judge ROSTER.
 * @returns {Promise<{aborted: number|null, judgeResults: Array, extraRows: Array}>}
 *   `extraRows` (v4.7 D2, mirroring runStage1's channel) is one row per `-q<N>`
 *   judge follow-up solo (error status when that solo itself failed), `role:'repair'`
 *   — or, since #257 R-X45, `role:'relaunch'` when the solo was attempt 1 of a
 *   PROMOTED judge, which is a fresh ask carrying the original bundle rather than a
 *   correction of anything — the judge's own judgeResults entry keeps attributing its ORIGINAL
 *   Stage-2 wave leg throughout (the #83 comment below), so a repair never
 *   overwrites the primary judge row; it only adds this separate one.
 */
async function runStage2(ctx, { reviews, labels, globalFindings, extraLabeled = [] }) {
  const { o } = ctx;
  fs.mkdirSync(ctx.scratchDir, { recursive: true, mode: 0o700 });

  // Zip off `reviews` (never off `labels.entries`, which may be one longer than
  // reviews when a file-sourced review is present) and append the extras.
  const labeled = reviews
    .map((r, i) => ({ label: labels.entries[i].label, text: r.text }))
    .concat(extraLabeled);
  // v4.9 W7: one dispatch, both intents (briefings-stage2.js :: judgeBundleFor —
  // 'task' | absent, fail-closed). `briefing` is the EXTRA argument the task
  // bundle needs and the review bundle ignores: task judges rank "which response
  // best does the work the briefing asked for", which is unanswerable without the
  // ask (spec §5.4). It rides `o.briefing` — the same field the Stage-1
  // dispatchers compose from — so the text is never re-read off disk.
  // #307 step 4: do the judges read the copy? Asked once, before the bundle; a copy gone by now is announced there.
  const reads = judgesReadNow(ctx);
  // Named mutant "SOURCESNOTINBLIND": pass `sources` to the first bundle only; reddens tests/council/seat-sources.test.js "a promoted judge relaunched after the copy is gone still gets the section".
  const bundleArgs = { reviews: labeled, findings: globalFindings, date: o.date, briefing: o.briefing,
    // A review from a file has no record, so it alone would have no line, and the judges could tell which one it is.
    // Named mutant "SOURCESMARKFILEREVIEW": drop the test; reddens tests/council/seat-sources.test.js "with a review from a file the judges get no section, because it alone would have no line; the records keep the rows".
    sources: extraLabeled.length ? '' : judgeSourcesSection(o.sources, labels) };
  const bundle = stage2.judgeBundleFor(o.intent, { ...bundleArgs, tree: reads });
  // Owner ruling 2026-12-06: a review bundle caps the material (briefing-fence.js :: judgeMaterial, the same decision
  // the bundle was built from); say so once. Task mode's bundle carries the briefing whole, so it has nothing to say.
  const material = judgeMaterial(o.briefing);
  if (o.intent !== 'task' && material.cut) { ctx.degrade.note(judgeMaterialCutNote(material)); }
  require('../utils/run-file-write').writeRunFile(path.join(o.runDir, 'bundle-stage2.md'), bundle, { mode: 0o600 });

  // ROSTER, not bundle: derived ONLY from legs that actually ran, so a file-sourced
  // review is judged but never judges (v4.1 §4.4). Do not widen with extraLabeled.
  const judges = reviews.map(r => r.modelInput);
  const parseCtx = {
    labels: labels.entries.map(e => e.label),
    findingIds: globalFindings.map(f => f.id),
  };
  runState.appendStageWave(o.runDir, 'stage2', `${o.runId}-s2`);
  const { wave, exitCode } = await ctx.launchers.launchWave({
    models: judges, prompt: bundle, project: ctx.scratchDir, waveId: `${o.runId}-s2`,
    timeout: o.timeout, gateway: o.gateway, noValidateModel: o.noValidateModel,
    noCostGate: o.noCostGate,
    councilRunId: o.runId, councilName: o.councilName,
    tag: o.tag, // v4.7 F8 D16: rides the same forward as councilRunId/councilName.
    fallback: o.fallback, catalog: o.catalog,
    ...judgeLaunchOpt(ctx, reads), // #307 step 4: role 'judge' + the copy, only when reading (owner decision 10 pending: option A)
  });
  ctx.addWave(wave);
  if (isAbortExit(exitCode)) { return { aborted: exitCode, judgeResults: [], extraRows: [] }; }
  // Named mutant "READSWITHOUTWAVE": `if (reads) {` (drop `&& wave`); reddens tests/council/judge-tree-stage2.test.js "the wave comes back null (a budget refusal): judgesRead is not set".
  if (reads && wave) { o.judgesRead = true; judgesReadAfter(ctx, 'the judge wave'); } // #307 r2: a copy gone while the wave read is said (judge-tree.js)

  // Seat binding (v4.8 PR3 Task 4) lives in bindStage2Seats above (v4.9 W2).
  // review F(critical): `wave` is legitimately null — a budget/args refusal
  // (run-budget.js failPre) returns `{wave: null, exitCode: 1}`, which
  // isAbortExit does NOT catch (only 130/143), so execution reaches here.
  // Guarded exactly like the leg loop below (`(wave && wave.legs) || []`) —
  // this is the only OTHER dereference of wave.legs in the file.
  const s2Legs = (wave && wave.legs) || [];
  const { judgeSeatOf } = bindStage2Seats(ctx, { reviews, judges, s2Legs, runId: o.runId });

  const judgeResults = [];
  // v4.7 D2: every judge-repair launch is a billed leg of its own, distinct from
  // the judge's original Stage-2 wave leg it is trying to fix — it gets its own
  // row so its cost is never folded into, or lost from, the judge's row (mirrors
  // runStage1's -p<N> extraRows, run-stages.js :: runStage1). ⚠️ Cited by LINE until the v4.9 W9
  // fix round re-opened it: run-stages.js@5830ece3:117-120 was the skipped-wave note's `what`
  // arm, not extraRows at all, and it has since moved to run-retry-notes.js :: skippedWaveNote.
  // Anchored by symbol now, per the anti-rot rule.
  const extraRows = [];
  // #257 R-X37: the loop BODY is `run-stage2-judge.js :: adjudicateJudgeLeg`,
  // moved there VERBATIM because this file stood at 298 of the 300-line gate.
  // `env` is the scope that body used to read from; `repairSeq` rides inside it
  // because the `-q<N>` ids are sequential across the WHOLE wave rather than per
  // judge, and the helper advances the counter it finds there.
  const env = { bundle, judges, labels, parseCtx, judgeSeatOf, judgeResults,
    extraRows, repairSeq: 0, reads,
    // #307 step 4 fix 1: the no-tools bundle, built only for a relaunch that finds the copy gone (run-stage2-judge.js).
    blindBundle: () => stage2.judgeBundleFor(o.intent, { ...bundleArgs, tree: false }) };
  for (const leg of (wave && wave.legs) || []) {
    // The abort return is the helper's own, already in this function's shape
    // (`{ aborted, judgeResults, extraRows }`) — returned as it stands.
    const abort = await adjudicateJudgeLeg(ctx, o, leg, env);
    if (abort) { return abort; }
  }
  return { aborted: null, judgeResults, extraRows };
}

module.exports = { runStage2 };
