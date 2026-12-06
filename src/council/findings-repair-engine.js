// src/council/findings-repair-engine.js
'use strict';

/**
 * @module council/findings-repair-engine
 * BACKLOG B-CL-22: where the findings repairs of a seat the #309 length pass healed run.
 *
 * Such a seat's review came from a launch at the pass's doubled budget, on an engine the council
 * started and verified (`run-retry-length-engine.js`). Its `-p<N>` repairs, launched by
 * `run-stages.js :: runStage1`, used to ride the run's shared engine at the ORIGINAL budget, so
 * they tended to die of the same `OUTPUT_LENGTH` the seat had (the live run in B-CL-22: both
 * repairs ended `length` at 600 after the seat healed at 1200). They now run at that doubled budget
 * (`retry.lengthRecovered.budget`), on an engine from the same factory (`ctx.lengthEngine(budget)`),
 * with the same two launch keys the length pass sends (`run-retry-length.js :: withBudget`):
 * `outputBudget` (also what the pre-launch cost estimate reads) and `engine` (whose handle's
 * `outputBudget` the spend-ledger row records, `fanout-leg-fallback.js`).
 *
 * The rulings:
 * - LAZY: acquired only when a length-healed seat is about to launch a repair, which the loop does
 *   only past its `ctx.overBudget()` check; a run whose healed reviews validate starts nothing. It
 *   is acquired BEFORE that launch's own pre-launch cost estimate, so when the estimate is refused
 *   the engine was started (and is closed by the caller's `finally`) with nothing launched on it
 *   and nothing billed.
 * - NO BUDGET FALLBACK: the estimate and reservation use the doubled budget, and a repair that
 *   `--max-cost` refuses at it is not retried at the original budget: it is announced as refused
 *   before launch, with the `raise --max-cost` remedy (`findings-lost-note.js`, B-CL-29). Under a
 *   tight `--max-cost` such a repair may be refused where the original-budget repair would have run.
 * - ONE per run's repair loop: the first acquisition is remembered, granted or refused, and every
 *   later length-healed seat reuses it (a refusal is not asked again: it would refuse again and
 *   log again). The length pass's own engine is already released by then (its `finally`), so this
 *   is a second engine at the same budget, verified the same way.
 * - RELEASED by the caller's `finally` (normal end, the abort return, a throw); idempotent.
 * - A seat NOT healed by the length pass gets `{}`: its launch options are unchanged, byte for byte.
 * - FALLBACK: a refusal (`engine-failed` / `engine-unverified`, already logged by the factory) or a
 *   ctx with no `lengthEngine` (`no-engine`: injected launchers, which never reach a length heal in
 *   a `runCouncil` run) launches as before; `placeOf` tells `findings-lost-note.js` which, so the
 *   note says where the repairs ran.
 */

/**
 * @param {object} ctx run-stages.js's ctx (`lengthEngine` optional)
 * @param {object} retry retryStage1WithLength's result (`lengthRecovered` optional)
 * @returns {{optsFor: function(object): Promise<object>, placeOf: function(object): ?object,
 *   release: function(): Promise<void>}}
 */
function repairEngineFor(ctx, retry) {
  const lr = retry && retry.lengthRecovered;
  const healed = new Set(lr && Array.isArray(lr.legs) ? lr.legs : []);
  let got = null;      // {engine, release} once granted
  let fallback = null; // {refused, detail} once refused or unavailable
  async function acquire() {
    if (got || fallback) { return; } // named mutants "REPAIRENGINEPERSEAT" / "REPAIRREFUSALRETRIED"
    if (typeof ctx.lengthEngine !== 'function') { fallback = { refused: 'no-engine', detail: null }; return; }
    // Named mutant "REPAIRPURPOSEDROPPED": drop the purpose (the factory's log would claim a retry was skipped).
    const r = await ctx.lengthEngine(lr.budget, { purpose: 'repair' });
    if (r && r.engine && !r.refused) { got = r; return; }
    fallback = { refused: (r && r.refused) || 'engine-failed', detail: (r && r.detail) || null };
  }
  return {
    /** The extra launch keys for one repair of seat `m` (call only when the repair will launch). */
    async optsFor(m) {
      if (!healed.has(m.leg)) { return {}; } // named mutant "REPAIRHEALBLIND"
      await acquire();
      return got ? { outputBudget: lr.budget, engine: got.engine } : {}; // named mutant "REPAIRNOBUDGET": always `{}`
    },
    /**
     * Where seat `m`'s repairs ran: null when it is not length-healed or none was launched yet,
     * `{budget}` on the repair engine, `{refused, detail}` on the run's own.
     */
    placeOf(m) {
      if (!healed.has(m.leg)) { return null; }
      if (got) { return { budget: lr.budget }; }
      return fallback ? { ...fallback } : null;
    },
    async release() { if (got) { await got.release(); } },
  };
}

module.exports = { repairEngineFor };
