// tests/frontier-bench-gateway-only.test.js
'use strict';

/**
 * Regression pin for the frontier `gpt-pro` seat drop. The built-in `frontier`
 * bench resolves its aliases through the default alias table, whose `gpt-pro`
 * used to be a DERIVED direct id (`openai/gpt-…-sol-pro`) that no catalog holds,
 * so `config.js :: classifyCouncilMembers` dropped the seat for every key set.
 * Frozen b803a2a pins (gpt-pro: gatewayOnly) and a SYNTHETIC catalog; never the
 * live pins file.
 *
 * Still true after the fix, and pinned here on purpose: an OpenRouter-only
 * catalog has no direct `google/…` row, so `gemini-pro` is dropped (the bench
 * seats two of three). That is the owner's call (route-aware classification),
 * not changed here.
 *
 * Named mutant NOGATE (config.js :: classifyCouncilMembers: the catalog test
 * `known.size > 0 && !known.has(id)` replaced by `false`): RED "a delisted
 * gpt-pro row still drops the seat" and "seats gpt-pro and opus ...".
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { useFrozenPins, frozenPinsDoc } = require('./helpers/frozen-pins');

const REASON = 'resolved id is not present in the cached model catalog';
const rows = (ids) => ids.map((id) => ({ id }));

let tmp;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'frontier-gw-')); process.env.AMICUS_CONFIG_DIR = tmp; });
afterEach(() => { delete process.env.AMICUS_CONFIG_DIR; fs.rmSync(tmp, { recursive: true, force: true }); jest.dontMock(path.resolve(__dirname, '../src/utils/curated-pins')); jest.resetModules(); });

function load() {
  jest.resetModules();
  useFrozenPins(jest);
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
  test('seats gpt-pro and opus; the only drop is gemini-pro, with its reason', () => {
    const cfg = load();
    expect(cfg.resolveCouncilMembers('frontier', openRouterOnly())).toEqual({
      models: ['gpt-pro', 'opus'],
      dropped: ['gemini-pro'],
      droppedMembers: [{ member: 'gemini-pro', reason: REASON }],
    });
  });

  test('with the direct google row as well (a Google key), all three seats resolve', () => {
    const cfg = load();
    const gemini = cfg.getEffectiveAliases()['gemini-pro'];
    expect(cfg.resolveCouncilMembers('frontier', rows([...openRouterOnly().map((r) => r.id), gemini])))
      .toEqual({ models: ['gpt-pro', 'opus', 'gemini-pro'], dropped: [], droppedMembers: [] });
  });

  test('a delisted gpt-pro row still drops the seat: the catalog gate still means "delisted"', () => {
    const cfg = load();
    const without = openRouterOnly().filter((r) => r.id !== pins['gpt-pro'].routes.openrouter);
    const out = cfg.classifyCouncilMembers(['gpt-pro', 'opus', 'gemini-pro'], without);
    expect(out.droppedMembers).toContainEqual({ member: 'gpt-pro', reason: REASON });
    expect(out.models).toEqual(['opus']);
  });

  test('the default alias for gpt-pro is the authored gateway id', () => {
    const cfg = load();
    expect(cfg.getEffectiveAliases()['gpt-pro']).toBe(pins['gpt-pro'].routes.openrouter);
  });
});
