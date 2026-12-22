// src/utils/pricing.js
'use strict';

/**
 * @module pricing
 * Token aggregation + cached-pricing lookup + layered cost resolution (WS-2 #2).
 * Cost is resolved in layers and ALWAYS tagged with its source so it can never
 * be mistaken for an authoritative figure it isn't:
 *   reported  — OpenCode billed cost (msg.info.cost > 0)
 *   estimated — tokens × cached catalog pricing
 *   unknown   — neither available (e.g. a direct provider with pricing:null)
 */

function emptyUsageTotals() {
  return { tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 }, costReported: 0 };
}

const SUMMED_KEYS = ['input', 'output', 'reasoning', 'cacheRead', 'cacheWrite'];

/**
 * A token COUNT is a positive integer: tokens are whole units, and this is the same test
 * `council/promoted.js :: reportedTokens` (and its pinned twin in utils/output-length.js) uses,
 * so the leg record and the prose about it never disagree. NaN, +/-Infinity, fractions,
 * negatives and non-numbers never count.
 */
const isCount = (n) => Number.isInteger(n) && n > 0;

/**
 * The five counts of one engine MESSAGE block (SDK `AssistantMessage.tokens`,
 * node_modules/@opencode-ai/sdk/dist/gen/types.gen.d.ts: input, output, reasoning,
 * cache.read, cache.write), keyed like a summed block. The ONE reader the per-message summer
 * and its predicate share, so what is judged observed is exactly what is summed.
 * @param {object|null|undefined} t
 */
function messageCounts(t) {
  const m = t && typeof t === 'object' ? t : {};
  return { input: m.input, output: m.output, reasoning: m.reasoning,
    cacheRead: m.cache && m.cache.read, cacheWrite: m.cache && m.cache.write };
}

/** Does an engine MESSAGE block show a count in a field the per-message summer reads? */
function hasPositiveMessageCount(t) {
  const c = messageCounts(t);
  return SUMMED_KEYS.some((k) => isCount(c[k]));
}

/**
 * Does a SUMMED block (flat input/output/reasoning/cacheRead/cacheWrite: a leg total, a wave
 * leg, a spend-ledger row) show a count in a field its summers read? Does NOT consult the
 * nested `cache.{read,write}` of a message block: no summed site sums it.
 */
function hasPositiveSummedCount(t) {
  return !!t && typeof t === 'object' && SUMMED_KEYS.some((k) => isCount(t[k]));
}

/**
 * Sum per-message usage. The poll loop re-reads ALL messages each poll, so the
 * caller stores the latest snapshot per message id in a Map; summing the Map's
 * values avoids double-counting streamed growth.
 *
 * `tokens` is `null` unless some message shows a POSITIVE count in some token field
 * (`hasPositiveMessageCount`): a model call that completed cannot have used zero input and zero
 * output, so the engine's all-zero placeholder block (and a provider that reports nothing)
 * is "not observed", never a measurement of zero. A leg with any positive count, cache-only
 * included, keeps its summed numbers. `costReported` is unchanged (0 when nothing was
 * billed); cost resolution already treats an all-zero total as unobserved (resolveLegCost).
 * @param {Map<string,{tokens?:object, cost?:number}>} map
 * @returns {{tokens: object|null, costReported: number}}
 */
function sumPerMessageUsage(map) {
  const totals = emptyUsageTotals();
  let observed = false;
  for (const v of map.values()) {
    if (v && hasPositiveMessageCount(v.tokens)) { observed = true; }
    const c = messageCounts(v && v.tokens);
    for (const k of SUMMED_KEYS) { totals.tokens[k] += c[k] || 0; }
    if (typeof v.cost === 'number') { totals.costReported += v.cost; }
  }
  if (!observed) { totals.tokens = null; }
  return totals;
}

/** Sync, non-refreshing cached-pricing lookup by full route id. @returns {{prompt,completion}|null} */
function lookupPricing(modelId) {
  if (!modelId) { return null; }
  let cache;
  try { cache = require('./model-catalog').readCache(); } catch { cache = null; }
  const rows = (cache && Array.isArray(cache.models)) ? cache.models : [];
  const row = rows.find(m => m && m.id === modelId);
  if (row && row.pricing) {
    const prompt = Number(row.pricing.prompt);
    const completion = Number(row.pricing.completion);
    if (Number.isFinite(prompt) && Number.isFinite(completion) && prompt >= 0 && completion >= 0) {
      return { prompt, completion };
    }
  }
  // v4.2 §4.5: local vendor with no catalog row → the provider's configured pricing (default zeros).
  try {
    const vendor = modelId.split('/')[0];
    const { isLocalProvider, getLocalProviders } = require('./local-providers');
    if (isLocalProvider(vendor)) {
      const entry = getLocalProviders()[vendor];
      const p = (entry && entry.pricing) || { prompt: 0, completion: 0 };
      return { prompt: Number(p.prompt) || 0, completion: Number(p.completion) || 0 };
    }
  } catch { /* fall through */ }
  return null;
}

/**
 * Did we actually OBSERVE tokens THIS MODULE'S ESTIMATE CAN PRICE? (v4.4 B2,
 * narrowed by v4.4.1 CA-7)
 *
 * This is the predicate that separates "the provider billed us for a $0 tier"
 * from "we never saw a usage payload at all" — a distinction the old
 * `pricing && tokens` guard could not make, because it only inspected the
 * PRICE. It reads the normalized totals shape (input/output, as produced by
 * sumPerMessageUsage) and OpenCode's raw per-message shape alike, because both
 * carry `input`/`output` at the top level.
 *
 * ⚠️ CA-7: deliberately narrower than "did we see any token count at all". The
 * estimate in resolveLegCost prices input/output ONLY, so accepting
 * cacheRead/cacheWrite — and `reasoning`, which this predicate also used to
 * accept and which the estimate likewise never prices — let a leg observed with
 * none of input/output pass the observation gate and resolve to `estimated $0`:
 * the same false-zero class the v4.4 observed-tokens fix exists to kill, in the
 * one corner its predicate did not cover. Such a leg is now `unknown`, which is
 * true, rather than free, which is not. Pricing cache or reasoning tokens
 * properly needs catalog fields that may not exist; when they do, widen this and
 * the estimate together, never one alone.
 *
 * Live-validated 2026-07-26: a real local leg reports `input: 25953, output: 3`,
 * so the shipped v4.2 free-local `$0` promise (a local seat costs nothing but
 * still reports real input/output) is untouched — tests/pricing-local.test.js
 * is the standing guard on that.
 * @param {object|null|undefined} tokens
 * @returns {boolean}
 */
function hasObservedTokens(tokens) {
  if (!tokens || typeof tokens !== 'object') { return false; }
  return (tokens.input || 0) > 0 || (tokens.output || 0) > 0;
}

/** @returns {{amount:number|null, currency:'USD', source:'reported'|'estimated'|'unknown'}} */
function resolveLegCost({ reportedCost, tokens, pricing }) {
  if (typeof reportedCost === 'number' && reportedCost > 0) {
    return { amount: reportedCost, currency: 'USD', source: 'reported' };
  }
  // v4.4 B2: an all-zero token total is an ABSENCE OF OBSERVATION, not a $0
  // bill. Pricing it as `0 × catalog = estimated $0` asserts "this seat was
  // free" — a claim we cannot support, and one that silently under-counted the
  // --max-cost ceiling on real paid runs (diagnosis §0: council-wsgate02 spent
  // $0.9859 against a $0.75 ceiling while spent() believed $0.3720).
  // The v4.2 §4.5 free-local-tier carve-out is DELIBERATELY preserved: a local
  // Ollama/LM Studio seat legitimately costs $0 but still reports tokens, so
  // hasObservedTokens() is true for it and it still resolves to `estimated $0`.
  // v4.4.1 CA-7: a leg with no input/output falls through to `unknown` even when
  // it reported cache or reasoning tokens — those are real observations, but not
  // ones THIS estimate can turn into a price, so calling the result $0 would be
  // the same fabrication one corner over. See hasObservedTokens above.
  if (pricing && hasObservedTokens(tokens)) {
    const est = (tokens.input || 0) * pricing.prompt + (tokens.output || 0) * pricing.completion;
    if (est >= 0) { return { amount: est, currency: 'USD', source: 'estimated' }; }
  }
  return { amount: null, currency: 'USD', source: 'unknown' };
}

/**
 * Resolve a single run/leg's final usage block from raw totals + the model id.
 *
 * @param {object} opts
 * @param {string} opts.model full route id
 * @param {object} opts.usageTotals sumPerMessageUsage output
 * @param {boolean} [opts.subtreeUnknown] v4.4 Task 2 — this leg made a SUBAGENT
 *   (`task`) tool call whose CHILD OpenCode session is billed separately, is NOT
 *   rolled into the parent session's cost, and could NOT be enumerated (or could
 *   only be walked in part). The leg's OWN cost may be perfectly `reported`; what
 *   is unknown is its SUBTREE. Kept as a distinct concept from an unpriced leg
 *   (which means "we observed no tokens at all") because they are different
 *   statements and a reader must be able to tell them apart. Set only when true
 *   so an ordinary leg's usage block stays byte-identical.
 * @param {{sessions: number, tokens: object, costReported: number}} [opts.subtree]
 *   v4.4.1 CA-1 — the child sessions that WERE enumerated and priced
 *   (src/sidecar/child-sessions.js). Attached beside the leg's own cost rather
 *   than folded into it: `cost` keeps meaning "this leg's own session", which is
 *   what every existing reader already assumes, and the subtree is a separate
 *   measurement that the wave rollup adds on top. Folding them together would
 *   also let a measured child amount launder an UNKNOWN parent into a
 *   `reported`-looking number — `council-wsgate02/wsgate02-s1-3` is exactly that
 *   shape (own cost unknown, child session $0.471046).
 */
function resolveUsage({ model, usageTotals, subtreeUnknown, subtree }) {
  const totals = usageTotals || emptyUsageTotals();
  const cost = resolveLegCost({ reportedCost: totals.costReported, tokens: totals.tokens, pricing: lookupPricing(model) });
  const usage = { tokens: totals.tokens, cost };
  if (subtree && subtree.sessions > 0) {
    const amount = subtree.costReported;
    usage.subtree = {
      sessions: subtree.sessions,
      // `null` (the walk priced children but none reported tokens) stays null; only a
      // subtree record with no `tokens` key at all gets the zero shape.
      tokens: subtree.tokens === undefined ? emptyUsageTotals().tokens : subtree.tokens,
      // A child session's price comes from OpenCode's own billing, never from a
      // catalog estimate (the SDK's Session record carries no model id, so an
      // estimate would be a guess). Children that exist but reported nothing are
      // `unknown` — the B2 rule one level down, and never a $0 claim.
      cost: amount > 0
        ? { amount, currency: 'USD', source: 'reported' }
        : { amount: null, currency: 'USD', source: 'unknown' },
    };
  }
  if (subtreeUnknown) { usage.subtreeUnknown = true; }
  return usage;
}

/**
 * A finished run's usage block (null when it has no usage): the one reading of a run result, shared
 * by a fanout leg, `start`, continue/resume and the MCP server's own start.
 *
 * v4.4 Task 2 (B4) + v4.4.1 CA-1: a SUBAGENT (`task`) call spends in a child session, billed apart
 * from the parent's. runHeadless WALKS those sessions (sidecar/child-sessions.js), so `subtreeUnknown`
 * means "the walk could not account for the subtree". The walk is authoritative when it ran, including
 * when it CLEARS the flag (CA-5: a tool merely NAMED `task` may spawn nothing); the tool-call count is
 * only the fallback for a run it could not walk. A run completed at the tool-settle ceiling still had
 * live tool calls, so its cost is a floor (headless.js B4) and must not count toward costExact.
 */
function usageFromResult(model, result) {
  if (!result || !result.usage) { return null; }
  const walked = result.subtree || undefined;
  const subtreeUnknown = (walked ? walked.unknown : result.subagentToolCalls > 0) || result.toolSettleTimedOut;
  return resolveUsage({ model, usageTotals: result.usage, subtreeUnknown, subtree: walked });
}

/**
 * Aggregate leg usage into a wave-level usage block. Legs without usage count as
 * unpriced; legs carrying `subtreeUnknown` are counted separately in
 * `subtreeUnknownLegs` — a fully-priced wave can still have an incomplete total.
 *
 * v4.4.1 CA-1: a leg's enumerated CHILD-session spend (`usage.subtree`) is added
 * to the wave total here, and reported separately as `subtreeCost` /
 * `subtreeSessions` so a reader can always see how much of the total came from
 * subagents. It is added INDEPENDENTLY of whether the leg's own cost resolved —
 * they are two different measurements, and dropping a measured child amount
 * because its parent is unknown would be a second under-report on top of the
 * one this whole change exists to close.
 */
function sumWaveUsage(legs) {
  const tokens = { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 };
  let amount = 0; let anyAmount = false;
  let reportedLegs = 0, estimatedLegs = 0, unpricedLegs = 0, subtreeUnknownLegs = 0;
  let subtreeCost = 0, subtreeSessions = 0;
  let anyTokens = false; // a wave whose legs observed no tokens sums to null, not to zeros
  for (const leg of legs) {
    const u = leg && leg.usage;
    if (u && u.subtreeUnknown) { subtreeUnknownLegs++; }
    const st = u && u.subtree;
    if (st && st.cost && typeof st.cost.amount === 'number') {
      amount += st.cost.amount; anyAmount = true;
      subtreeCost += st.cost.amount; subtreeSessions += st.sessions || 0;
    }
    if (!u || !u.cost) { unpricedLegs++; continue; }
    if (hasPositiveSummedCount(u.tokens)) { anyTokens = true; }
    for (const k of Object.keys(tokens)) { tokens[k] += (u.tokens && u.tokens[k]) || 0; }
    if (typeof u.cost.amount === 'number') { amount += u.cost.amount; anyAmount = true; }
    if (u.cost.source === 'reported') { reportedLegs++; }
    else if (u.cost.source === 'estimated') { estimatedLegs++; }
    else { unpricedLegs++; }
  }
  let source;
  if (reportedLegs > 0 && estimatedLegs === 0 && unpricedLegs === 0) { source = 'reported'; }
  else if (estimatedLegs > 0 && reportedLegs === 0 && unpricedLegs === 0) { source = 'estimated'; }
  else if (reportedLegs === 0 && estimatedLegs === 0) { source = 'unknown'; }
  else { source = 'mixed'; }
  return { tokens: anyTokens ? tokens : null, cost: { amount: anyAmount ? amount : null, currency: 'USD', source,
    reportedLegs, estimatedLegs, unpricedLegs, subtreeUnknownLegs, subtreeCost, subtreeSessions } };
}

/**
 * Render a resolved cost object for humans. Never invents precision: a null
 * amount is '—' (or '?' when the source is explicitly 'unknown'); estimated /
 * mixed costs are marked with '~' so they can't be read as authoritative.
 * @param {{amount:number|null, source:string}|null|undefined} cost
 * @returns {string}
 */
function formatCost(cost) {
  if (!cost || cost.amount === null || cost.amount === undefined) {
    return cost && cost.source === 'unknown' ? '?' : '—';
  }
  const dollars = cost.amount < 1 ? `$${cost.amount.toFixed(4)}` : `$${cost.amount.toFixed(2)}`;
  return (cost.source === 'estimated' || cost.source === 'mixed') ? `~${dollars}` : dollars;
}

module.exports = { emptyUsageTotals, sumPerMessageUsage, hasPositiveSummedCount, isCount, lookupPricing, hasObservedTokens,
  resolveLegCost, resolveUsage, usageFromResult, sumWaveUsage, formatCost };
