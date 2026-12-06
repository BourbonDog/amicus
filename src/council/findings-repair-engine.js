// src/council/findings-repair-engine.js
'use strict';

const { budgetInForce } = require('./run-retry-length');
const { boundReason } = require('./run-retry-notes');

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
 *   the engine was started with nothing launched on it and nothing billed (it stays open for later
 *   healed seats and is closed by the caller's `finally`). Skipping the start for a refusal that is
 *   coming would need the gate's estimate run ahead of it (`sidecar/fanout-budget.js ::
 *   preflightBudget`, which needs the routed legs), a second copy of the gate's logic: not done.
 * - COST FALLBACK (owner ruling 2026-12-06, council round on PR #314, REVERSING the 2026-12-06
 *   "no budget fallback" ruling of the first B-CL-22 fix): a repair whose doubled estimate
 *   `--max-cost` refuses (`BUDGET_EXCEEDED`, no leg: nothing ran, nothing was billed) is launched
 *   once more, as the SAME attempt under the SAME waveId, with exactly the options a non-healed
 *   seat's repair gets (the run's own engine and budget). The same waveId because the refused launch
 *   left nothing behind but that id in `stage1.waveIds` (`runState.appendStageWave`, already
 *   written; fanout refuses before its wave record, `addWave(null)` is a no-op, no ledger row): the
 *   fallback fills it, so run.json lists no orphan id and the runStats row is the fallback's. The
 *   doubled refusal is NOT handed to the run's `onBudgetRefusal` (a `budget-refusal` DEGRADE that
 *   says the seat is missing, and exits 2); it is announced here as kind 'info' on the same channel,
 *   saying where the repair ran instead. A refused fallback reaches the run's announcement as any
 *   refused repair does, and the attempt is a cost skip (B-CL-29). The seat's later attempts go
 *   straight to the run's budget: the estimate is deterministic for one model at one budget and
 *   spend only grows, so asking again at the doubled budget would only be refused again. Per SEAT,
 *   not per run: another seat's model has its own price.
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
 * @returns {{launchSolo: function(object, object): Promise<object>, optsFor: function(object): Promise<object>, placeOf: function(object): ?object,
 *   release: function(): Promise<void>}}
 */
function repairEngineFor(ctx, retry) {
  const lr = retry && retry.lengthRecovered;
  const healed = new Set(lr && Array.isArray(lr.legs) ? lr.legs : []);
  const costFellBack = new Set();   // seats (by review leg) whose doubled estimate was refused
  const costFallback = new Map();   // seat leg -> {waveId: 'here' | 'earlier'} of its cost-fallback launches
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
  const api = {
    /**
     * Launch one repair of seat `m`: `opts` are the options a non-healed seat's repair gets. A
     * length-healed seat's goes at the doubled budget, then (once) at the run's own on a cost refusal.
     */
    async launchSolo(m, opts) {
      const mark = (waveId, how) => costFallback.set(m.leg, { ...(costFallback.get(m.leg) || {}), [waveId]: how });
      // A seat whose doubled estimate was refused goes straight to the run's budget. Named mutant
      // "COSTNOTSTICKY": delete this line. (costFellBack holds length-healed seats only.)
      if (costFellBack.has(m.leg)) { mark(opts.waveId, 'earlier'); return ctx.launchers.launchSolo(opts); }
      const extra = await api.optsFor(m); // `{}` for a seat the length pass did not heal
      if (!extra.engine) { return ctx.launchers.launchSolo(opts); }
      let refusal = null;
      // Named mutant "REFUSALANNOUNCED": drop this override (the run's budget-refusal degrade fires).
      const solo = await ctx.launchers.launchSolo({ ...opts, ...extra, onBudgetRefusal: (info) => { refusal = info || {}; } });
      // Only a cost refusal before launch (no leg: nothing ran, nothing billed) falls back. Named mutants
      // "FALLBACKWITHLEG" (drop `!solo.leg &&`) and "FALLBACKANYERROR" (drop the code conjunct).
      const refused = !solo.leg && !!solo.errorDoc && solo.errorDoc.code === 'BUDGET_EXCEEDED';
      if (!refused) { return solo; } // named mutant "NOCOSTFALLBACK": return here unconditionally
      costFellBack.add(m.leg); mark(opts.waveId, 'here');
      // Named mutant "FALLBACKOWNWAVEID": launch with `waveId: opts.waveId + 'f'` (an orphan id in run.json).
      const fb = await ctx.launchers.launchSolo(opts);
      // The fallback's outcome, for the note. Named mutant "ABORTREADSRAN": drop the abort arm.
      const outcome = require('./run-launch').isAbortExit(fb.exitCode) ? 'aborted'
        : (!fb.leg && fb.errorDoc && fb.errorDoc.code === 'BUDGET_EXCEEDED') ? 'refused' : 'ran';
      // Named mutant "FALLBACKSILENT": drop this note.
      ctx.degrade.note(fallbackNote({ m, waveId: opts.waveId, budget: lr.budget, outcome,
        message: (refusal && refusal.message) || solo.errorDoc.message || null, inForce: budgetInForce(engineHandle(ctx)) }));
      return fb;
    },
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
      const cf = costFallback.has(m.leg) ? { costFallback: { ...costFallback.get(m.leg) } } : {};
      if (got) { return { budget: lr.budget, ...cf }; }
      return fallback ? { ...fallback } : null;
    },
    async release() { if (got) { await got.release(); } },
  };
  return api;
}

const engineHandle = (ctx) => (typeof ctx.engineServer === 'function' ? ctx.engineServer() : null);

/**
 * The kind-'info' record of a doubled estimate refused and its fallback launch: on the run's
 * `budget-refusal` channel (the ceiling refused a launch), never a degrade by itself.
 */
function fallbackNote({ m, waveId, budget, outcome, message, inForce }) {
  const seat = (m.seat && m.seat.id) || m.modelInput;
  const where = `on the run's own engine${inForce === null ? '' : `, started at ${inForce}`}`;
  const what = {
    ran: `seat ${seat}'s findings repair ${waveId} ran at the run's own budget, not at ${budget} output tokens`,
    aborted: `seat ${seat}'s findings repair ${waveId} was relaunched at the run's own budget, not at ${budget} output tokens`,
    refused: `seat ${seat}'s findings repair ${waveId} did not run at ${budget} output tokens or at the run's own budget`,
  }[outcome];
  const effect = {
    ran: `it was relaunched once, ${where}; nothing was launched or billed at ${budget}`,
    aborted: `it was relaunched once, ${where}, and the run was interrupted; nothing was launched or billed at ${budget}`,
    refused: "it was relaunched once at the run's own budget and --max-cost refused that too; nothing ran or was billed for it",
  }[outcome];
  return { channel: 'budget-refusal', kind: 'info', what,
    why: `--max-cost had no room for its estimate at ${budget} output tokens${message ? `: ${boundReason(message)}` : ''}`,
    effect, data: { seat, waveId, outputBudget: budget, fallbackOutputBudget: inForce, fallback: outcome } };
}

module.exports = { repairEngineFor };
