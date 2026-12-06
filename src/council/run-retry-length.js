/**
 * @module council/run-retry-length
 * #309: which held OUTPUT_LENGTH seats can retry once at DOUBLE the output budget their first
 * attempt ran at (`run-retry-gate.js` holds the same-budget relaunch forbidden). The decisions are
 * pure; `retryStage1WithLength` wires them into the retry. #309 owner ruling 2026-12-05: the pass
 * runs on ONE engine, started and verified by `run-retry-length-engine.js` (`ctx.lengthEngine`) and
 * injected into every launch of the pass (run-launch.js's `opts.engine`); before that ruling each
 * budgeted launch started its own, unverified, engine inside fanout. That fanout-owned path is
 * reachable now only by a hand-built ctx in a unit test (no `lengthEngine`): a `runCouncil` run with
 * injected launchers has no engine handle, so it plans `budget-unknown` and relaunches nothing.
 */
'use strict';

const { ENGINE_DEFAULT_OUTPUT_TOKENS, PLAIN_OUTPUT_TOKEN_FLAG } = require('../utils/engine-output-flag');
const { buildLimitLookup, positiveCount } = require('../utils/model-output-limit');
const { readCache } = require('../utils/model-catalog');
const { isOutputLengthLoss } = require('./run-retry-gate');
const { boundReason } = require('./run-retry-notes');
const runRetry = require('./run-retry'); // the module object, not a destructure: a test counts the passes

/**
 * The output budget an engine was started with, or null when there is no handle.
 * Named mutant "AMBIENTRAW": use the ambient string without the plain-integer test.
 * @param {?{outputBudget: ?number, ambientOutputTokenFlag: ?string}} server engine handle
 * @returns {?number}
 */
function budgetInForce(server) {
  if (!server) { return null; }
  if (Number.isInteger(server.outputBudget) && server.outputBudget > 0) { return server.outputBudget; }
  const flag = server.ambientOutputTokenFlag;
  if (typeof flag === 'string' && PLAIN_OUTPUT_TOKEN_FLAG.test(flag)) { return Number(flag); }
  return ENGINE_DEFAULT_OUTPUT_TOKENS;
}

/**
 * Split the held legs into those a doubled budget can help and those it cannot. #309 owner ruling
 * 2026-12-05: a KNOWN ceiling must be at least double the budget in force (else the engine would
 * clamp the doubled request to a near-same-budget retry); an UNKNOWN ceiling stays eligible. Held
 * reasons: 'budget-unknown', 'at-ceiling' (ceiling <= inForce), 'no-headroom' (inForce < ceiling < 2x).
 * Named mutant "CEILINGGTE": `<` in place of `<=` at the reason test (a leg AT its ceiling is
 * reported 'no-headroom'). Named mutant "HEADROOMGT": `>` in place of `>=` at the double test (a
 * ceiling of exactly 2x is held).
 * @param {{heldLegs: object[], inForce: ?number, ceilingOf: function(object): ?number}} p
 * @returns {{budget: ?number, eligible: object[], held: Map<object, string>}}
 */
function planLengthRetry({ heldLegs, inForce, ceilingOf }) {
  const eligible = [];
  const held = new Map();
  for (const leg of heldLegs) {
    if (inForce === null) { held.set(leg, 'budget-unknown'); continue; }
    const ceiling = ceilingOf(leg);
    // Named mutant "HEADROOMGT" guards the `>=` below; "CEILINGGTE" guards the `<=` on the next line.
    if (ceiling === null || ceiling >= 2 * inForce) { eligible.push(leg); }
    else { held.set(leg, ceiling <= inForce ? 'at-ceiling' : 'no-headroom'); }
  }
  return { budget: inForce === null ? null : 2 * inForce, eligible, held };
}

/**
 * A leg-to-ceiling function over the model catalog, read once. Any read failure, or a model the
 * catalog does not know, yields null.
 * @returns {function(object): ?number}
 */
function ceilingLookup() {
  let limits = new Map();
  try {
    const cache = readCache();
    limits = buildLimitLookup(cache && cache.models);
  } catch { /* an unreadable catalog knows no ceiling */ }
  return (leg) => {
    const row = leg && typeof leg.model === 'string' ? limits.get(leg.model) : null;
    return row ? positiveCount(row.maxOutputTokens) : null;
  };
}

/**
 * The Stage-1 retry, then ONE length pass over the OUTPUT_LENGTH legs the first pass held. Same
 * `args` and return shape as `run-retry.js :: retryStage1Losses`, plus `lengthHeld` (leg -> why it
 * was not relaunched; a held leg it does not name was skipped by the cost gate) and, when the pass
 * ran, `lengthRecovered` ({budget, legs}: the legs it healed). The length pass
 * runs on a derived ctx whose `o.lengthRetry` puts its units on `o1` waves and whose launchers
 * send `plan.budget` (run-launch.js's `opts.outputBudget`) and, when `ctx.lengthEngine` is set, the
 * ONE verified engine acquired for the whole pass (`opts.engine`), released in a `finally` (on success,
 * on a throw, and when the pass reports `aborted`). A refused engine launches nothing: every eligible
 * leg is held under the refusal's key, and `lengthEngineNote` carries the refusal's detail for the
 * caller to emit (this module, like run-retry.js, never notes a degrade itself).
 * @param {object} ctx run-stages.js's ctx; `ctx.engineServer()` is the run's engine handle;
 *   `ctx.lengthEngine` (optional) is run-retry-length-engine.js :: makeLengthEngine's function
 * @param {object} args retryStage1Losses's args
 * @returns {Promise<object>}
 */
async function retryStage1WithLength(ctx, args = {}) {
  const first = await runRetry.retryStage1Losses(ctx, args);
  if (first.aborted) { return { ...first, lengthHeld: new Map() }; }
  const heldLegs = first.skippedDeadLegs.filter(isOutputLengthLoss);
  // Named mutant "ALWAYSSECOND": delete the line below (the engine handle is read on every run).
  if (heldLegs.length === 0) { return { ...first, lengthHeld: new Map() }; }
  // Named mutant "NOHANDLEGUARD": call `ctx.engineServer()` unguarded (a ctx without it throws).
  const plan = planLengthRetry({ heldLegs,
    inForce: budgetInForce(ctx.engineServer ? ctx.engineServer() : null), ceilingOf: ceilingLookup() });
  if (plan.eligible.length === 0) { return { ...first, lengthHeld: plan.held }; }
  // Named mutant "ENGINEBEFOREBUDGET": delete this line (the engine is acquired, and closed unused, for a run already over --max-cost).
  if (ctx.overBudget()) { return { ...first, lengthHeld: plan.held }; }
  // #309 owner ruling 2026-12-05: ONE verified engine for the whole pass, acquired before any launch.
  // Named mutant "ENGINEPERUNIT": acquire inside the derived launchers (one engine per launch).
  const got = typeof ctx.lengthEngine === 'function' ? await ctx.lengthEngine(plan.budget) : null;
  // Named mutant "REFUSEDLAUNCHES": fall through to the second pass after a refusal.
  if (got && got.refused) { return refusedPass(first, plan, got, args.seatOf); }
  // Named mutant "SOLONOBUDGET": `launchSolo: ctx.launchers.launchSolo` (a critic or lens retry rides the run's engine).
  const withBudget = (opts) => ({ ...opts, outputBudget: plan.budget, ...(got ? { engine: got.engine } : {}) });
  const derived = { ...ctx, o: { ...ctx.o, lengthRetry: { budget: plan.budget } }, launchers: { ...ctx.launchers,
    launchWave: (opts) => ctx.launchers.launchWave(withBudget(opts)),
    launchSolo: (opts) => ctx.launchers.launchSolo(withBudget(opts)) } };
  // ONE pass, never a loop: a seat the length retry loses is final (one retry per seat).
  // Named mutant "LENGTHLOOP": feed this pass's dead legs into another pass (its stillDeadRetryLegs:
  // a third launch; its skippedDeadLegs: a second cost-gate consultation).
  let second;
  try {
    second = await runRetry.retryStage1Losses(derived,
      { deadWaves: [], deadLegs: plan.eligible, seatOf: args.seatOf, counts: args.counts });
  } finally {
    // Named mutant "NORELEASE": drop this release (the pass's engine outlives it).
    if (got) { await got.release(); }
  }
  // Named mutant "ELIGIBLESTILLSKIPPED": keep first.skippedDeadLegs whole (a healed seat is also announced lost).
  const relaunched = new Set(plan.eligible);
  return {
    aborted: second.aborted,
    skippedDeadLegs: [...first.skippedDeadLegs.filter((l) => !relaunched.has(l)), ...second.skippedDeadLegs],
    skippedDeadWaves: first.skippedDeadWaves, stillDeadWaves: first.stillDeadWaves,
    recoveredLegs: [...first.recoveredLegs, ...second.recoveredLegs],
    stillDeadNotes: [...first.stillDeadNotes, ...second.stillDeadNotes],
    stillDeadLegs: [...first.stillDeadLegs, ...second.stillDeadLegs],
    stillDeadRetryLegs: [...first.stillDeadRetryLegs, ...second.stillDeadRetryLegs],
    orphanLegs: [...first.orphanLegs, ...second.orphanLegs],
    seatOf: new Map([...first.seatOf, ...second.seatOf]),
    attemptedSeats: new Set([...first.attemptedSeats, ...second.attemptedSeats]),
    twins: first.twins,
    lengthHeld: plan.held,
    lengthEngineNote: null,
    // #309 r2: which recovered legs THIS pass healed, and at what budget — read by findings-lost-note.js and (B-CL-22) findings-repair-engine.js,
    // whose correction of a heal line names it. Absent on every other return (nothing healed at length).
    lengthRecovered: { budget: plan.budget, legs: second.recoveredLegs },
  };
}

/**
 * The pass's result when its engine was refused: nothing was launched, so it is the first pass's,
 * with every eligible leg held under the refusal key (the plan's own holds kept), and ONE note
 * carrying the refusal's detail, which a skipped seat's clause cannot (the caller emits it).
 * Its channel is the Stage-1 retry's own (`stage1-retry`, kind 'degrade'); it never names a seat
 * as lost — each seat's own `dead-leg` note does that, with the engine clause.
 * @param {object} first the first pass's result
 * @param {{budget: number, eligible: object[], held: Map<object, string>}} plan
 * @param {{refused: string, detail: string}} got the refusal
 * @param {Map<object, object>} [seatOf] leg -> seat
 * @returns {object}
 */
function refusedPass(first, plan, got, seatOf) {
  const lengthHeld = new Map(plan.held);
  for (const leg of plan.eligible) { lengthHeld.set(leg, got.refused); }
  const seats = plan.eligible.map((l) => ((seatOf && seatOf.get(l)) || {}).id || l.modelInput || l.model);
  // Named mutant "DETAILUNBOUNDED": interpolate `got.detail` raw (engine text, unbounded, on stderr/run.json/the report).
  const detailProse = typeof got.detail === 'string' && got.detail ? boundReason(got.detail) : 'no detail was given';
  const engineWhy = got.refused === 'engine-failed' ? 'did not start' : 'could not be verified';
  return { ...first, lengthHeld, lengthEngineNote: {
    channel: 'stage1-retry', kind: 'degrade',
    what: `the retry at ${plan.budget} output tokens did not run for seat${seats.length === 1 ? '' : 's'} ${seats.join(', ')}`,
    why: `the retry's engine ${engineWhy}: ${detailProse}`,
    effect: 'nothing was launched on it; each seat it would have retried stays lost, and the run will exit degraded (2)',
    data: { reason: got.refused, detail: got.detail || null, outputBudget: plan.budget, seats },
  } };
}

module.exports = { budgetInForce, planLengthRetry, ceilingLookup, retryStage1WithLength };
