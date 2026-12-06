/**
 * @module council/run-retry-length
 * #309: which held OUTPUT_LENGTH seats can retry once at DOUBLE the output budget their first
 * attempt ran at (`run-retry-gate.js` holds the same-budget relaunch forbidden). The decisions are
 * pure; `retryStage1WithLength` wires them into the retry, and the engine start is run-launch.js's.
 */
'use strict';

const { ENGINE_DEFAULT_OUTPUT_TOKENS, PLAIN_OUTPUT_TOKEN_FLAG } = require('../utils/engine-output-flag');
const { buildLimitLookup, positiveCount } = require('../utils/model-output-limit');
const { readCache } = require('../utils/model-catalog');
const { isOutputLengthLoss } = require('./run-retry-gate');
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
 * Split the held legs into those a larger budget can help and those it cannot.
 * Named mutant "CEILINGGTE": `>=` in place of `>` (a leg AT its ceiling is not helped).
 * @param {{heldLegs: object[], inForce: ?number, ceilingOf: function(object): ?number}} p
 * @returns {{budget: ?number, eligible: object[], held: Map<object, string>}}
 */
function planLengthRetry({ heldLegs, inForce, ceilingOf }) {
  const eligible = [];
  const held = new Map();
  for (const leg of heldLegs) {
    if (inForce === null) { held.set(leg, 'budget-unknown'); continue; }
    const ceiling = ceilingOf(leg);
    if (ceiling === null || ceiling > inForce) { eligible.push(leg); } else { held.set(leg, 'at-ceiling'); }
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
 * was not relaunched; a held leg it does not name was skipped by the cost gate). The length pass
 * runs on a derived ctx whose `o.lengthRetry` puts its units on `o1` waves and whose launchers
 * start each launch on its own engine at `plan.budget` (run-launch.js's `opts.outputBudget`).
 * @param {object} ctx run-stages.js's ctx; `ctx.engineServer()` is the run's engine handle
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
  // Named mutant "SOLONOBUDGET": `launchSolo: ctx.launchers.launchSolo` (a critic or lens retry rides the run's engine).
  const withBudget = (opts) => ({ ...opts, outputBudget: plan.budget });
  const derived = { ...ctx, o: { ...ctx.o, lengthRetry: { budget: plan.budget } }, launchers: { ...ctx.launchers,
    launchWave: (opts) => ctx.launchers.launchWave(withBudget(opts)),
    launchSolo: (opts) => ctx.launchers.launchSolo(withBudget(opts)) } };
  // ONE pass, never a loop: a seat the length retry loses is final (one retry per seat).
  // Named mutant "LENGTHLOOP": feed this pass's dead legs into another pass (its stillDeadRetryLegs:
  // a third launch; its skippedDeadLegs: a second cost-gate consultation).
  const second = await runRetry.retryStage1Losses(derived,
    { deadWaves: [], deadLegs: plan.eligible, seatOf: args.seatOf, counts: args.counts });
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
  };
}

module.exports = { budgetInForce, planLengthRetry, ceilingLookup, retryStage1WithLength };
