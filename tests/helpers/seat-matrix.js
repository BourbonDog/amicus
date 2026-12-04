// tests/helpers/seat-matrix.js
'use strict';

/**
 * The data behind tests/route-launch-sync.test.js and
 * tests/council-seat-route-matrix.test.js: key sets, member kinds, and the
 * catalog a fetch would return for a key set. Pure; the test supplies the
 * (frozen) curated routes. A key set's catalog has the shape
 * `model-fetcher.js :: providersToFetch` produces: every `openrouter/*` row (the
 * endpoint is keyless), the hardcoded Anthropic floor (non-authoritative unless
 * an Anthropic key is present), and one direct row per keyed provider.
 */

/** key presence per provider, as `route-launch.js :: buildLaunchKeys` returns it */
const NO_KEYS = { openrouter: false, google: false, openai: false, anthropic: false, deepseek: false };

const KEYSETS = {
  'OpenRouter only': { openrouter: true },
  'OpenRouter + OpenAI': { openrouter: true, openai: true },
  'OpenRouter + Google': { openrouter: true, google: true },
  'all keys': { openrouter: true, openai: true, google: true, anthropic: true, deepseek: true },
  'no keys': {},
  'OpenAI only, no OpenRouter key': { openai: true },
};

const FREE_IDS = [
  'openrouter/google/gemma-4-31b-it:free',
  'openrouter/qwen/qwen3-coder:free',
  'openrouter/deepseek/deepseek-r1:free',
];

/** user aliases written to config.json (frozen b803a2a pin spellings) */
const USER_ALIASES = {
  oldpro: 'openai/gpt-5.6-sol-pro', // a hand-pinned direct spelling of gpt-pro (its OpenRouter twin exists)
  ormirror: 'openrouter/google/gemini-3.1-pro-preview', // already in openrouter/ form
};

const LOCAL_MEMBER = 'lmstudio/qwen2.5-coder-7b-instruct';

/** [label, member as configured] */
const MEMBERS = [
  ['opus (authored direct + gateway)', 'opus'],
  ['gemini-pro (derived direct)', 'gemini-pro'],
  ['gpt-pro (gatewayOnly)', 'gpt-pro'],
  ['oldpro (user alias, direct id, OpenRouter twin listed)', 'oldpro'],
  ['ormirror (user alias, openrouter/ form)', 'ormirror'],
  ['local provider member', LOCAL_MEMBER],
  ['a :free id', FREE_IDS[0]],
  ['an id in neither form', 'openai/gpt-nonexistent'],
  ['a full direct id (google/…)', 'google/gemini-3.1-pro-preview'],
];

/**
 * @param {Object<string,boolean>} keys
 * @param {Object<string,{openrouter:string, direct?:string}>} routes `toGatewayRoutes()` of the frozen pins
 * @param {string} anthropicDirectId the direct opus id (the floor row)
 * @returns {Array<{id:string, authoritative?:boolean}>}
 */
function catalogFor(keys, routes, anthropicDirectId) {
  const rows = [];
  for (const r of Object.values(routes)) {
    rows.push({ id: r.openrouter });
    if (r.direct && keys[r.direct.split('/')[0]]) { rows.push({ id: r.direct }); }
  }
  for (const id of FREE_IDS) { rows.push({ id }); }
  if (!keys.anthropic) { rows.push({ id: anthropicDirectId, authoritative: false }); }
  return rows;
}

module.exports = { NO_KEYS, KEYSETS, FREE_IDS, USER_ALIASES, LOCAL_MEMBER, MEMBERS, catalogFor };
