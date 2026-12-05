// tests/route-launch-gateway-only.test.js
'use strict';

/**
 * resolveRouteForLaunch('gpt-pro') per key set, under the frozen b803a2a pins
 * (gpt-pro: gatewayOnly) and a synthetic catalog. The alias is the authored
 * `openrouter/...` literal, so the force-OpenRouter contract applies.
 * Before the fix the alias was a derived direct id no catalog holds: an OpenAI
 * key (alone or with an OpenRouter key) failed `model_not_found`.
 *
 * Named mutant OROFF (gateway-router.js, explicit-OpenRouter branch: `if
 * (!rq.keys.openrouter) {` becomes `if (rq.keys.openrouter) {`): MEASURED RED
 * (3, 2026-12-03) the "OpenRouter key only, auto", "both keys, auto" and
 * "OpenAI key only, auto" rows (the last now resolves); proves the
 * GREEN-at-base rows are not vacuous.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { useFrozenPins, frozenPinsDoc } = require('./helpers/frozen-pins');

const OR = frozenPinsDoc().pins['gpt-pro'].routes.openrouter;
const NO_KEYS = { openrouter: false, google: false, openai: false, anthropic: false, deepseek: false };

let tmp;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'route-gw-')); process.env.AMICUS_CONFIG_DIR = tmp; });
afterEach(() => {
  delete process.env.AMICUS_CONFIG_DIR; fs.rmSync(tmp, { recursive: true, force: true });
  for (const m of ['curated-pins', 'api-key-store', 'auth-json', 'model-catalog']) { jest.dontMock(path.resolve(__dirname, '../src/utils', m)); }
  jest.resetModules();
});

async function route(keys, gatewayMode) {
  jest.resetModules();
  useFrozenPins(jest);
  jest.doMock(path.resolve(__dirname, '../src/utils/api-key-store'), () => ({ readApiKeys: () => ({ ...NO_KEYS, ...keys }) }));
  jest.doMock(path.resolve(__dirname, '../src/utils/auth-json'), () => ({ readAuthJsonKeys: () => ({}) }));
  jest.doMock(path.resolve(__dirname, '../src/utils/model-catalog'), () => ({
    getCatalogInfo: async () => ({ models: [{ id: OR }, { id: 'openai/gpt-5.6-sol' }], lastRefreshError: null }),
  }));
  const { resolveRouteForLaunch } = require('../src/utils/route-launch');
  return resolveRouteForLaunch({ model: 'gpt-pro', gatewayMode, source: 'cli', allowSelection: false, validateModel: true });
}

const resolvedViaOpenRouter = { kind: 'resolved', gateway: 'openrouter', executableId: OR };

describe('gpt-pro (gatewayOnly) launch routing', () => {
  test('OpenRouter key only, auto: resolves through OpenRouter', async () => {
    expect(await route({ openrouter: true }, 'auto')).toMatchObject(resolvedViaOpenRouter);
  });
  test('both keys, auto: resolves through OpenRouter (was model_not_found on the derived direct id)', async () => {
    expect(await route({ openrouter: true, openai: true }, 'auto')).toMatchObject(resolvedViaOpenRouter);
  });
  test('OpenAI key only, auto: no_openrouter_key (was model_not_found)', async () => {
    expect(await route({ openai: true }, 'auto')).toMatchObject({ kind: 'error', reason: 'no_openrouter_key' });
  });
  test.each([
    ['OpenRouter key only', { openrouter: true }],
    ['OpenAI key only', { openai: true }],
    ['both keys', { openrouter: true, openai: true }],
  ])('%s, --gateway direct: gateway_conflict (was model_not_found or no_direct_key)', async (_label, keys) => {
    expect(await route(keys, 'direct')).toMatchObject({ kind: 'error', reason: 'gateway_conflict' });
  });
});
