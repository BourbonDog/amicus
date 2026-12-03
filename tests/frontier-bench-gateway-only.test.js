// tests/frontier-bench-gateway-only.test.js
'use strict';

/**
 * Regression pin for the frontier `gpt-pro` seat drop (lane fr) and, since the
 * route-aware seat check, for the OpenRouter-only bench. The built-in `frontier`
 * bench resolves its aliases through the default alias table; `gpt-pro` is a
 * gatewayOnly pin whose default is the authored `openrouter/...` id. Frozen
 * b803a2a pins and a SYNTHETIC catalog; never the live pins file. Keys are
 * stubbed: `config.js :: classifyCouncilMembers` now consults the router for a
 * member whose own id is absent, and the router reads the launch keys.
 *
 * The full per-key-set matrix lives in tests/council-seat-route-matrix.test.js.
 *
 * Named mutant NOGATE (config.js :: classifyCouncilMembers: the catalog test
 * `known.size > 0 && !known.has(id)` replaced by `false`): RED "a delisted
 * gpt-pro row still drops the seat" and "no OpenRouter key: ...".
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { useFrozenPins, frozenPinsDoc } = require('./helpers/frozen-pins');
const { NO_KEYS } = require('./helpers/seat-matrix');

const REASON = 'resolved id is not present in the cached model catalog';
const rows = (ids) => ids.map((id) => ({ id }));
const U = (m) => path.resolve(__dirname, '../src/utils', m);

let tmp;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'frontier-gw-')); process.env.AMICUS_CONFIG_DIR = tmp; });
afterEach(() => {
  delete process.env.AMICUS_CONFIG_DIR; fs.rmSync(tmp, { recursive: true, force: true });
  for (const m of ['curated-pins', 'api-key-store', 'auth-json']) { jest.dontMock(U(m)); }
  jest.resetModules();
});

function load(keys) {
  jest.resetModules();
  useFrozenPins(jest);
  jest.doMock(U('api-key-store'), () => ({ readApiKeys: () => ({ ...NO_KEYS, ...keys }) }));
  jest.doMock(U('auth-json'), () => ({ readAuthJsonKeys: () => ({}) }));
  return require('../src/utils/config');
}

const pins = frozenPinsDoc().pins;
// An OpenRouter-only user's catalog: every openrouter/* row, plus the anthropic rows the fetcher always adds.
const openRouterOnly = () => rows([
  pins['gpt-pro'].routes.openrouter,
  pins.opus.routes.openrouter, pins.opus.routes.anthropic,
  pins['gemini-pro'].routes.openrouter,
]);

describe('built-in frontier bench over an OpenRouter-only catalog (frozen gatewayOnly pin)', () => {
  test('OpenRouter key: all three seats resolve, gemini-pro through OpenRouter', () => {
    const cfg = load({ openrouter: true });
    expect(cfg.resolveCouncilMembers('frontier', openRouterOnly()))
      .toEqual({ models: ['gpt-pro', 'opus', 'gemini-pro'], dropped: [], droppedMembers: [] });
  });

  test('no OpenRouter key (an OpenAI key only): gpt-pro and opus seat; gemini-pro is the only drop, with its reason', () => {
    const cfg = load({ openai: true });
    expect(cfg.resolveCouncilMembers('frontier', openRouterOnly())).toEqual({
      models: ['gpt-pro', 'opus'],
      dropped: ['gemini-pro'],
      droppedMembers: [{ member: 'gemini-pro', reason: REASON }],
    });
  });

  test('with the direct google row as well (a Google key), all three seats resolve', () => {
    const cfg = load({ openrouter: true, google: true });
    const gemini = cfg.getEffectiveAliases()['gemini-pro'];
    expect(cfg.resolveCouncilMembers('frontier', rows([...openRouterOnly().map((r) => r.id), gemini])))
      .toEqual({ models: ['gpt-pro', 'opus', 'gemini-pro'], dropped: [], droppedMembers: [] });
  });

  test('a delisted gpt-pro row still drops the seat: the catalog gate still means "delisted"', () => {
    const cfg = load({ openrouter: true });
    const without = openRouterOnly().filter((r) => r.id !== pins['gpt-pro'].routes.openrouter);
    const out = cfg.classifyCouncilMembers(['gpt-pro', 'opus', 'gemini-pro'], without);
    expect(out.droppedMembers).toContainEqual({ member: 'gpt-pro', reason: REASON });
    expect(out.models).toEqual(['opus', 'gemini-pro']);
  });

  test('the default alias for gpt-pro is the authored gateway id', () => {
    const cfg = load({});
    expect(cfg.getEffectiveAliases()['gpt-pro']).toBe(pins['gpt-pro'].routes.openrouter);
  });
});
