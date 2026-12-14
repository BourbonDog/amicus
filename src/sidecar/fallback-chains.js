// src/sidecar/fallback-chains.js
'use strict';

/**
 * @module fallback-chains
 * Opt-in cheaper-model fallback chains (spec 6.2, resolved Q2). Default OFF;
 * per-run --fallback/--no-fallback overrides config. An explicit chain wins and
 * is used in the order the user set it (it is not checked for price). Otherwise
 * a default chain is DERIVED from model-tiers by walking DOWN the failed
 * model's vendor tiers (frontier -> balanced -> economy), keeping only entries
 * CHEAPER than the failed model. A model whose id names no single tier gets no
 * derived chain, and neither do unknown vendors: the leg fails as it would
 * without --fallback. That covers a Google variant (-customtools, :batch,
 * -tts), a bare deepseek id (it names two tiers), and a non-flagship model of
 * a gateway-only vendor. Chain entries may be aliases or full ids, including
 * openrouter/... (so "same model, other gateway" is expressible).
 */

const { resolveTier, tierOf, inTier, TIER_ORDER } = require('../utils/model-tiers');
const { splitVendorId } = require('../utils/provider-registry');

const DEFAULT_MAX_SUBSTITUTIONS = 2;

/** Merge user config `fallbacks` with the per-run flag (flag wins). */
function resolveFallbackConfig({ flagFallback, config } = {}) {
  const fb = (config && config.fallbacks) || {};
  let enabled = fb.enabled === true;
  if (flagFallback === true) { enabled = true; }
  if (flagFallback === false) { enabled = false; }
  return {
    enabled,
    maxSubstitutions: Number.isInteger(fb.maxSubstitutions) ? fb.maxSubstitutions : DEFAULT_MAX_SUBSTITUTIONS,
    chains: fb.chains || {},
  };
}

/** Vendor segment for tier lookup; a bare alias returns itself (config key). */
function vendorOf(model) {
  const { vendor, rest } = splitVendorId(String(model || ''));
  return vendor || rest;
}

/** Explicit chain as set, else the tier-walk default (cheaper tiers only, or none). */
function deriveChain(model, { config, catalog } = {}) {
  const chains = (config && config.chains) || {};
  // explicit chain keyed by the bare alias OR the vendor
  const key = chains[model] ? model : (chains[vendorOf(model)] ? vendorOf(model) : null);
  if (key) { return chains[key].slice(); }

  // tier-walk default: frontier -> balanced -> economy (most -> least capable)
  const vendor = vendorOf(model);
  const ordered = [];
  for (const tier of [...TIER_ORDER].reverse()) {
    const id = resolveTier(vendor, tier, catalog || []);
    if (id && !ordered.includes(id)) { ordered.push(id); } // do NOT drop the failed model here
  }
  // A substitute must be cheaper (spec 6.2). When the failed model's id names a
  // tier (a current pick or an older id alike), offer only the current picks of
  // strictly cheaper tiers, each kept only when it is in that tier itself
  // (inTier): resolveTier borrows another tier's model when a tier has no
  // catalog match, which could be the failed model's own tier or a dearer one
  // (R-F2b), so the ladder's position is not trusted for a model that names a
  // tier. A current pick that names no single tier keeps the ladder slice below
  // its position. Any other id (it names no tier, or two tiers) gets no derived
  // chain: its price is unknown, so no substitute can be shown to be cheaper.
  const named = tierOf(vendor, model);
  if (named) {
    const cheaper = TIER_ORDER.slice(0, TIER_ORDER.indexOf(named));
    const picks = [...cheaper].reverse().map((t) => {
      const id = resolveTier(vendor, t, catalog || []);
      return inTier(vendor, t, id) ? id : null;
    });
    return picks.filter((id, i) => id && id !== model && picks.indexOf(id) === i);
  }
  const failedIdx = ordered.indexOf(model);
  if (failedIdx !== -1) { return ordered.slice(failedIdx + 1); }
  return [];
}

module.exports = { resolveFallbackConfig, deriveChain, vendorOf, DEFAULT_MAX_SUBSTITUTIONS };
