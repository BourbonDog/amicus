/**
 * @module council/run-retry-length
 * #309: which held OUTPUT_LENGTH seats can retry once at DOUBLE the output budget their first
 * attempt ran at (`run-retry-gate.js` holds the same-budget relaunch forbidden). Pure decisions
 * only: the engine start and the relaunch belong to the caller.
 */
'use strict';

const { ENGINE_DEFAULT_OUTPUT_TOKENS, PLAIN_OUTPUT_TOKEN_FLAG } = require('../utils/engine-output-flag');
const { buildLimitLookup, positiveCount } = require('../utils/model-output-limit');
const { readCache } = require('../utils/model-catalog');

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

module.exports = { budgetInForce, planLengthRetry, ceilingLookup };
