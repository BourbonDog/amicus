/**
 * @module council/run-retry-gate
 * The once-only Stage-1 retry's death-class gate (D-06): an OUTPUT_LENGTH death is held out of the same-budget retry, then relaunched once at double the budget (#309).
 *
 * An OUTPUT_LENGTH death (`utils/output-length.js :: isOutputLengthDeath`) is a leg whose
 * provider stopped at the max_tokens reservation before any answer text. Its retry would run on
 * an engine started from the same config.json (the run's shared engine, or a per-wave one:
 * `run-server.js :: acquireRunServer`), whose output budget is read once at that engine's spawn
 * (`opencode-client.js :: startServer`), so a SAME-budget relaunch would reserve that budget again.
 * The lever for this death is `outputBudget`, ONE top-level key in config.json
 * (`utils/config.js :: getOutputBudget`; amicus has no per-alias budget), and the leg's own reason
 * already names the value in force and the fix.
 *
 * MEASURED before the ruling, across every CI council run since 4.9.4: two first attempts died
 * OUTPUT_LENGTH, both were retried at the same budget, and neither retry delivered a review. Run
 * 34376584500's glm retry died OUTPUT_LENGTH again and billed $0.2224 a second time; run
 * 35514703539's deepseek retry stopped early, and its only "heal" was promoted reasoning.
 *
 * Keyed on the reason's PREFIX (`utils/output-length.js :: OUTPUT_LENGTH_PREFIX`, exported for
 * exactly this), never on `finish` or a token count: an error the engine itself put on the
 * message wins the leg's reason (`headless.js :: runHeadless`), and that leg is not the named
 * death. The one require is that module, whose closure holds src/utils modules only; nothing
 * under src/utils requires council/, so no cycle can form.
 *
 * Downstream, "held" is read as "skipped by the retry, and of this class": by run-stages.js's
 * skipped-leg clause, `run-stage1-superseded.js :: supersededRows` and
 * `run-stage1-rows.js :: pushDeadSeatRows`. Until #309 that was exact because `groupStage1Losses`
 * held EVERY leg this names (run-retry.test.js's D-06 describe still pins the first pass's routing).
 *
 * #309: a relaunch at the SAME budget stays forbidden; a relaunch at DOUBLE the budget, on an engine
 * started at that budget, is the rule. `run-retry-length.js` owns it.
 * #309 owner ruling 2026-12-05: a KNOWN output ceiling must be at least double the budget in force,
 * so a retry Amicus's OWN catalog says would be clamped never launches; an unknown ceiling stays
 * eligible. Not a guarantee against clamping (#309 round 2, D1): the engine also clamps to its own
 * per-model ceiling, from its own models.dev copy (probes K10/L5, `scripts/probe-max-tokens.js`; the
 * cold/warm ceilings in `.github/amicus-ci-aliases.json`'s `$comment`), which can sit below
 * Amicus's, so a retry this rule passes can still be reserved below double. The notes and the
 * ledger name the budget REQUESTED. The real fix (read the retry engine's own limits) is BACKLOG.
 * #309 owner ruling 2026-12-05: the retry's engine is verified like the run's own (ONE engine per
 * length pass, `run-retry-length-engine.js`); an engine that fails the check, or does not start,
 * launches nothing, and its held legs carry the `engine-unverified` / `engine-failed` clause.
 * #309 owner ruling 2026-12-05: on CI the retry is accepted as-is. Runners have no model catalog, so
 * every ceiling is unknown there and the headroom rule cannot apply; a seat whose provider clamps
 * the doubled request close to the budget in force may get one wasted, billed retry.
 *
 * THE INVARIANT SINCE #309 (the one statement of it; the two row modules point here). The length
 * pass relaunches the eligible held legs, so the grouper no longer holds every leg of this class
 * and "held" no longer means "never relaunched" by routing alone. The row logic is still exact,
 * for four reasons, each read off the code (#309 final review, BACKLOG B-CL-17; (d) since the #309 follow-up):
 *  (a) both row modules test `isHeld` as "in `retry.skippedDeadLegs` AND of this class", never the
 *      class alone, so a relaunched leg is held only if it is still in that list;
 *  (b) `run-retry-length.js :: retryStage1WithLength`'s merge drops every relaunched leg from the
 *      first pass's `skippedDeadLegs` and adds back only what the second pass skipped (named mutant
 *      ELIGIBLESTILLSKIPPED), so `skippedDeadLegs` lists exactly the legs no retry replaced;
 *  (c) the T-A5 twin argument (`run-stage1-superseded.js :: supersededRows`) now spans two passes:
 *      an unbound non-class twin the first pass SKIPPED must not have its alias superseded by a
 *      class twin the second pass relaunched. Both resolve to the same unit (`lensIndexOf` is
 *      first-match on the alias), so the unmappable and out-of-range skips repeat, and the cost
 *      skip repeats because `run-budget.js :: overBudget` is monotonic within a run (known spend
 *      only grows: `addWave` only appends legs, and the ceiling is fixed).
 *  (d) a length unit the reserve gate refused (`lengthRetryRefused`) launched nothing and is
 *      routed to `skippedDeadLegs` like the D7 arm, so (b)'s "no retry replaced it" still holds.
 * The 22,083-cell matrix probe that measured the D-06 exemption predates the length pass and was
 * not re-run; (a)-(d) are a reading of the code, not a measurement.
 */
'use strict';

const { OUTPUT_LENGTH_PREFIX } = require('../utils/output-length');

/**
 * Did this Stage-1 loss die OUTPUT_LENGTH? On the first (same-budget) pass
 * `run-retry-group.js :: groupStage1Losses` holds such a leg out of every retry unit; the #309 length
 * pass groups it as an ordinary loss. Named mutant "PREFIXANYWHERE": `includes` for `startsWith`.
 * @param {?object} leg a Stage-1 leg document that produced no usable review
 * @returns {boolean}
 */
function isOutputLengthLoss(leg) {
  return !!leg && typeof leg.error === 'string' && leg.error.startsWith(OUTPUT_LENGTH_PREFIX);
}

/** The words a held leg's skipped-leg note ends with, by why it was not retried at a larger budget. */
const LENGTH_RETRY_SKIP = {
  'budget-unknown': '; its retry at a larger output budget was skipped: the budget its first attempt ran at is not known',
  'at-ceiling': '; its retry at a larger output budget was skipped: the budget in force is already at or above this model\'s output ceiling',
  'no-headroom': '; its retry at a larger output budget was skipped: this model\'s output ceiling is less than double the budget in force',
  'over-budget': '; its retry at a larger output budget was skipped: --max-cost has no room left for it',
  'engine-failed': '; its retry at a larger output budget was skipped: the retry\'s engine did not start',
  'engine-unverified': '; its retry at a larger output budget was skipped: the retry\'s engine could not be verified',
};

/**
 * The closing clause for run-stages.js's skipped-leg `why`: the clause for a held OUTPUT_LENGTH
 * leg, and the EMPTY string for every other leg, so every other note stays byte-identical (the
 * `promoted.js :: reasoningOnlyClause` idiom). A leg `held` does not name was held by the cost
 * gate. Named mutants "CLAUSEEVERYLEG" (return a clause unconditionally), "HELDIGNORED" (always
 * the over-budget clause) and "HELDREQUIRED" (no default for a missing `held`).
 * @param {?object} leg a Stage-1 leg document on the skipped path
 * @param {Map<object, string>} [held] leg -> reason key from run-retry-length.js :: planLengthRetry
 * @returns {string}
 */
function outputLengthSkipClause(leg, held = new Map()) {
  if (!isOutputLengthLoss(leg)) { return ''; }
  return LENGTH_RETRY_SKIP[held.get(leg)] || LENGTH_RETRY_SKIP['over-budget'];
}

/**
 * The note a retried seat's outcome carries: the budget its retry REQUESTED (the engine may clamp it: see the ruling above), or '' when it had none.
 * @param {?{lengthRetry: ?{budget: number}}} o a retry outcome
 * @returns {string}
 */
function lengthRetryClause(o) {
  return o && o.lengthRetry ? ` at ${o.lengthRetry.budget} output tokens` : '';
}

/**
 * #309 follow-up (owner ruling 2026-12-05): did the pre-launch reserve gate refuse a LENGTH-retry
 * launch? The launcher's own return says so: `run-launch.js :: createLaunchers` hands back the
 * transport's `errorDoc`, whose `BUDGET_EXCEEDED` code `sidecar/fanout.js` mints only from
 * `sidecar/fanout-budget.js :: preflightBudget` (the code `run-stage1-launch.js` already tests).
 * `o.lengthRetry` is set on the length pass's derived ctx alone, so an ordinary (`r1`) refusal is
 * untouched. `run-retry.js :: retryStage1Losses` skips such a unit like its D7 cost arm: it was
 * never relaunched, so its seat ends `LENGTH_RETRY_SKIP['over-budget']` and the invariant above
 * holds (a skipped leg of this class was never relaunched). Named mutant "REFUSALEVERYPASS": drop
 * the `o.lengthRetry` test (an ordinary refusal is skipped too).
 * `BUDGET_EXCEEDED` is also the per-$/Mtok cap's code, which cannot newly trip here: the same models at the same prices passed it at Stage 1 (only a mid-run config or catalog change could).
 * @param {object} o the pass's options
 * @param {?{errorDoc: ?{code: string}}} res the launcher's return
 * @returns {boolean}
 */
function lengthRetryRefused(o, res) {
  return !!(o && o.lengthRetry) && !!(res && res.errorDoc) && res.errorDoc.code === 'BUDGET_EXCEEDED';
}

module.exports = { isOutputLengthLoss, outputLengthSkipClause, lengthRetryClause, lengthRetryRefused, LENGTH_RETRY_SKIP };
