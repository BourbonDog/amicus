/**
 * Built-in council benches (B23).
 *
 * `resolveCouncilMembers` (src/utils/config.js) consults this table ONLY when
 * the requested name is absent from user config (`config.councils`) — user
 * config always shadows a built-in of the same name. This preserves today's
 * behavior for the wizard-seeded `councils.free` (src/sidecar/setup.js
 * seedFreeCouncil): once seeded, the user's `free` list wins over the
 * built-in dynamic free bench below.
 *
 * Two shapes:
 *   - 'free' is DYNAMIC: resolved at use time from the live catalog via
 *     suggestFreeCouncil (one :free model per vendor), falling back to the
 *     offline PINNED_FREE_MODELS when the catalog has no free rows. This
 *     mirrors the wizard's own free-council derivation so the built-in and
 *     the wizard-seeded version pick the same kind of members.
 *   - 'budget' and 'frontier' are STATIC: three DEFAULT_ALIASES entries
 *     (src/utils/curated-models.js) each, chosen by catalog pricing at
 *     implementation time (see docs/CHANGELOG or the task report for the
 *     pricing evidence). Alias-based so `amicus models --check` drift
 *     tooling and normal alias resolution keep them healthy for free —
 *     no raw model ids are hardcoded here.
 */
'use strict';

const { suggestFreeCouncil, PINNED_FREE_MODELS } = require('./free-models');

/**
 * Budget bench: three cheapest DEFAULT_ALIASES entries, one per vendor
 * family, verified against the cached catalog (~/.config/amicus/model-catalog.json)
 * on 2026-07-02 (prices are $/token, prompt+completion):
 *   minimax     openrouter/minimax/minimax-m2.7      $0.00000018 / $0.00000072
 *   qwen-coder  openrouter/qwen/qwen3-coder-next     $0.00000011 / $0.0000008
 *   deepseek    openrouter/deepseek/deepseek-v4-pro  $0.000000435 / $0.00000087
 * These are the three lowest total (prompt+completion) prices in
 * DEFAULT_ALIASES, and each is a distinct vendor family (MiniMax / Qwen /
 * DeepSeek) — the qwen-flash entry (also cheap) was skipped to keep vendor
 * diversity across the bench.
 * Since 2026-12-11 `minimax` follows minimax-m4 (owner ruling, $0.80 / $3.10
 * per Mtok on OpenRouter). At that price it is no longer among the cheapest
 * defaults: 8th of 21 by total price on 2026-12-11. The bench was not re-picked.
 */
const BUDGET_ALIASES = ['minimax', 'qwen-coder', 'deepseek'];

/**
 * Frontier bench: three premium-flagship DEFAULT_ALIASES entries, one per
 * vendor family, verified against the same catalog snapshot:
 *   gpt-pro     openrouter/openai/gpt-6.1-sol-pro      $0.000002 / $0.00001
 *   opus        openrouter/anthropic/claude-opus-5.5   $0.000004 / $0.00002
 *   gemini-pro  openrouter/google/gemini-4-neon         $0.000003 / $0.000015  (since 2026-12-11)
 * Rule (owner ruling 2026-11-11): each vendor's FLAGSHIP GENERAL model, one
 * per vendor family (OpenAI / Anthropic / Google). One exception by owner
 * ruling 2026-12-11 (issue 323): `gemini-pro` follows Gemini 4 Neon, the tier
 * Google places between Hydrogen and Carbon, not Carbon, Google's strongest
 * reasoning model ($4 / $20 per Mtok). Price is not the rule:
 * - `codex` (gpt-5.3-codex, $1.75 / $14 per Mtok) out-prices gpt-pro on
 *   output, but it is a coding model, not OpenAI's general flagship.
 * - `fable` (claude-fable-5.2, $8 / $40) out-prices opus; the bench keeps
 *   opus as Anthropic's seat (owner ruling), and fable has not been compared
 *   with it on a council.
 * - `gpt`, `claude` and `sonnet` are their vendors' non-flagship tiers.
 * The bench is a static owner choice: re-pick it only on the owner's word.
 */
const FRONTIER_ALIASES = ['gpt-pro', 'opus', 'gemini-pro'];

/**
 * @param {Array} catalog live model-catalog rows (for the dynamic free bench)
 * @returns {string[]} council members (aliases or full ids), possibly empty
 */
function resolveFreeBench(catalog) {
  const picks = suggestFreeCouncil(Array.isArray(catalog) ? catalog : []);
  if (picks.length > 0) { return picks.map(p => p.id); }
  return [...PINNED_FREE_MODELS];
}

/**
 * @param {string} name
 * @param {Array} [catalog] live model-catalog rows, needed only for 'free'
 * @returns {string[]|null} resolved built-in members, or null if `name` is not a built-in
 */
function resolveBuiltinCouncil(name, catalog = []) {
  if (name === 'free') { return resolveFreeBench(catalog); }
  if (name === 'budget') { return [...BUDGET_ALIASES]; }
  if (name === 'frontier') { return [...FRONTIER_ALIASES]; }
  return null;
}

/** @returns {string[]} built-in bench names, in resolution-doc order */
function listBuiltinCouncilNames() {
  return ['free', 'budget', 'frontier'];
}

module.exports = {
  BUDGET_ALIASES,
  FRONTIER_ALIASES,
  resolveBuiltinCouncil,
  listBuiltinCouncilNames,
};
