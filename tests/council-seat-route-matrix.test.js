// tests/council-seat-route-matrix.test.js
'use strict';

/**
 * The per-cell pin for the route-aware council seat check: key sets x member
 * kinds x every built-in preset, plus the empty-catalog rule and four edge
 * cells. Frozen b803a2a pins, SYNTHETIC catalogs shaped like the fetcher's
 * (tests/helpers/seat-matrix.js), keys stubbed (never this machine's keys).
 *
 * The invariant every member cell also asserts, against the REAL launch route
 * (route-launch.js :: resolveRouteForLaunch): a member seated through its
 * OpenRouter twin launches through a listed row, and a dropped member is never
 * launchable. A member whose OWN id is listed is seated without a key check
 * (unchanged; see the plan's "Left for the owner").
 *
 * Named mutants (council-seat-route.js and config.js; RED sets measured on this file):
 *  NOSIBLING — `if (!(via && known.has(via))) {` -> `if (true) {`: RED (15) every
 *              member cell the twin seats (gemini-pro, oldpro, the full google id
 *              under OpenRouter only / + OpenAI; oldpro under + Google / all keys),
 *              the presets that gain a member (frontier and budget for OpenRouter
 *              only / + OpenAI, budget for + Google), the prefer-openrouter edge
 *              cell and the OpenRouter-only show case.
 *  NOKEYS    — the leaf passes every key as present: RED (12) the oldpro cell of
 *              the two no-OpenRouter-key sets (it would seat), and, because every
 *              direct key then wins in auto mode, the OpenRouter only / + OpenAI
 *              gemini-pro, full google id, frontier and budget cells, budget for
 *              + Google, and the OpenRouter-only show case (they would drop).
 *  ORKEY     — the leaf adds an OpenRouter key to the launch keys
 *              (`{ ...buildLaunchKeys(), openrouter: true }`): RED (11) every
 *              twin-seated cell of the two no-OpenRouter-key sets (gemini-pro,
 *              oldpro, the full google id, frontier, budget) and the OpenAI-only
 *              show case: the "direct key only, no OpenRouter key" cells.
 *  NOEXIST   — `via && known.has(via)` -> `via`: RED (3) the edge cells "the
 *              sibling's own namespace has no rows", "OpenRouter + Google keys,
 *              Google rows absent" and "a Google key only".
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { useFrozenPins, frozenPinsDoc } = require('./helpers/frozen-pins');
const { NO_KEYS, KEYSETS, FREE_IDS, USER_ALIASES, LOCAL_MEMBER, MEMBERS, catalogFor } = require('./helpers/seat-matrix');

const REASON = 'resolved id is not present in the cached model catalog';
const U = (m) => path.resolve(__dirname, '../src/utils', m);
const pins = frozenPinsDoc().pins;
const GEMINI_OR = pins['gemini-pro'].routes.openrouter;

const WITH_OR = ['OpenRouter only', 'OpenRouter + OpenAI', 'OpenRouter + Google', 'all keys'];
const SEATED_WITH_OR = ['opus', 'gemini-pro', 'gpt-pro', 'oldpro', 'ormirror', LOCAL_MEMBER, FREE_IDS[0], 'google/gemini-3.1-pro-preview'];
const SEATED_WITHOUT_OR = ['opus', 'gpt-pro', 'ormirror', LOCAL_MEMBER, FREE_IDS[0]];
const FREE_BENCH = [...FREE_IDS].sort();
const PRESETS = {
  withOR: { frontier: ['gpt-pro', 'opus', 'gemini-pro'], budget: ['minimax', 'qwen-coder', 'deepseek'] },
  withoutOR: { frontier: ['gpt-pro', 'opus'], budget: ['minimax', 'qwen-coder'] },
};
const DROPPED_WITHOUT_OR = { frontier: ['gemini-pro'], budget: ['deepseek'] };

let tmp; let state;
const PINNED_CONFIG_DIR = process.env.AMICUS_CONFIG_DIR; // the hermetic pin (tests/setup/hermetic-config-dir.js), restored after each test
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'seat-matrix-')); process.env.AMICUS_CONFIG_DIR = tmp; });
afterEach(() => {
  process.env.AMICUS_CONFIG_DIR = PINNED_CONFIG_DIR; fs.rmSync(tmp, { recursive: true, force: true });
  for (const m of ['curated-pins', 'api-key-store', 'auth-json', 'model-catalog']) { jest.dontMock(U(m)); }
  jest.resetModules();
});

/** fresh modules over frozen pins, stubbed keys, a written config; returns what a test needs */
function load(keys, configExtra = {}) {
  jest.resetModules();
  state = { keys };
  fs.writeFileSync(path.join(tmp, 'config.json'), JSON.stringify({
    aliases: USER_ALIASES,
    providers: { lmstudio: { type: 'openai-compatible', baseURL: 'http://127.0.0.1:1234/v1', flavor: 'lmstudio' } },
    ...configExtra,
  }));
  useFrozenPins(jest);
  jest.doMock(U('api-key-store'), () => ({ readApiKeys: () => ({ ...NO_KEYS, ...state.keys }) }));
  jest.doMock(U('auth-json'), () => ({ readAuthJsonKeys: () => ({}) }));
  const cm = require('../src/utils/curated-models');
  const catalog = catalogFor(keys, cm.toGatewayRoutes(), pins.opus.routes.anthropic);
  jest.doMock(U('model-catalog'), () => ({
    getCatalogInfo: async () => ({ models: catalog, lastRefreshError: null }),
    readCache: () => ({ models: catalog }),
  }));
  return { cfg: require('../src/utils/config'), rl: require('../src/utils/route-launch'), catalog, ids: new Set(catalog.map((r) => r.id)) };
}

test('fixture preconditions: the helper spellings are the frozen pins', () => {
  expect(USER_ALIASES.oldpro).toBe(pins['gpt-pro'].routes.openrouter.replace(/^openrouter\//, ''));
  expect(USER_ALIASES.ormirror).toBe(GEMINI_OR);
  expect(pins['gpt-pro'].gatewayOnly).toBe(true);
  expect(pins.opus.routes.anthropic).toBeDefined();
});

describe.each(Object.entries(KEYSETS))('key set: %s', (name, keys) => {
  const hasOR = WITH_OR.includes(name);
  let env;
  beforeEach(() => { env = load(keys); });

  test.each(MEMBERS)('member %s', async (_label, member) => {
    const seated = env.cfg.classifyCouncilMembers([member], env.catalog).models.length === 1;
    expect(seated).toBe((hasOR ? SEATED_WITH_OR : SEATED_WITHOUT_OR).includes(member));
    if (member === LOCAL_MEMBER) { return; }
    const r = await env.rl.resolveRouteForLaunch({ model: member, gatewayMode: 'auto', source: 'cli', allowSelection: false, validateModel: true });
    const launchable = r.kind === 'resolved' && env.ids.has(r.executableId);
    const ownIdListed = env.ids.has(member.includes('/') ? member : env.cfg.getEffectiveAliases()[member]);
    if (!seated) { expect(launchable).toBe(false); }
    if (seated && !ownIdListed) { expect(launchable).toBe(true); }
  });

  test.each(['frontier', 'budget'])('built-in preset %s', (preset) => {
    const out = env.cfg.resolveCouncilMembers(preset, env.catalog);
    expect(out.models).toEqual((hasOR ? PRESETS.withOR : PRESETS.withoutOR)[preset]);
    expect(out.dropped).toEqual(hasOR ? [] : DROPPED_WITHOUT_OR[preset]);
    for (const dm of out.droppedMembers) { expect(dm.reason).toBe(REASON); }
  });

  test('built-in preset free: unchanged, the three :free rows', () => {
    const out = env.cfg.resolveCouncilMembers('free', env.catalog);
    expect(out.models).toEqual(FREE_BENCH);
    expect(out.dropped).toEqual([]);
  });

  test('an empty catalog never blocks: frontier seats all three', () => {
    expect(env.cfg.resolveCouncilMembers('frontier', []).models).toEqual(['gpt-pro', 'opus', 'gemini-pro']);
  });
});

describe('a member listed in neither form keeps its reason', () => {
  test('with an OpenRouter key: dropped, reason unchanged', () => {
    const env = load(KEYSETS['OpenRouter only']);
    expect(env.cfg.classifyCouncilMembers(['openai/gpt-nonexistent'], env.catalog).droppedMembers)
      .toEqual([{ member: 'openai/gpt-nonexistent', reason: REASON }]);
  });
});

describe('edge cells (member gemini-pro)', () => {
  const rows = (ids) => ids.map((id) => ({ id }));

  test("the sibling's own namespace has no rows: dropped (the router says unknown, but the id is not a catalog row)", () => {
    const { cfg } = load({ openrouter: true });
    const catalog = rows([pins['gpt-pro'].routes.openrouter]); // no openrouter/google/* rows at all
    expect(cfg.classifyCouncilMembers(['gemini-pro'], catalog).droppedMembers).toEqual([{ member: 'gemini-pro', reason: REASON }]);
  });

  test('OpenRouter + Google keys, Google rows absent, default mode: dropped (the router would go direct, unverified; unchanged)', () => {
    const { cfg } = load({ openrouter: true, google: true });
    expect(cfg.classifyCouncilMembers(['gemini-pro'], rows([GEMINI_OR])).models).toEqual([]);
  });

  test('the same keys with routing.prefer = openrouter: seated through OpenRouter', () => {
    const { cfg } = load({ openrouter: true, google: true }, { routing: { prefer: 'openrouter' } });
    expect(cfg.classifyCouncilMembers(['gemini-pro'], rows([GEMINI_OR])).models).toEqual(['gemini-pro']);
  });

  test('a Google key only (no OpenRouter key), OpenRouter row listed: dropped', () => {
    const { cfg } = load({ google: true });
    expect(cfg.classifyCouncilMembers(['gemini-pro'], rows([GEMINI_OR])).models).toEqual([]);
  });
});

describe('council show agrees with council run', () => {
  function show(keys) {
    const env = load(keys);
    const { runShow } = require('../src/council/presets-cli');
    const chunks = [];
    const spy = jest.spyOn(process.stdout, 'write').mockImplementation((s) => { chunks.push(String(s)); return true; });
    try { runShow('frontier', true); } finally { spy.mockRestore(); }
    return { doc: JSON.parse(chunks.join('')), run: env.cfg.resolveCouncilMembers('frontier', env.catalog) };
  }

  test('OpenRouter only: show resolves all three and drops none; run seats the same', () => {
    const { doc, run } = show(KEYSETS['OpenRouter only']);
    expect(doc.resolved).toEqual(['gpt-pro', 'opus', 'gemini-pro']);
    expect(doc.dropped).toEqual([]);
    expect(run.models).toEqual(doc.resolved);
  });

  test('OpenAI key only: show drops gemini-pro with the reason; run seats the same two', () => {
    const { doc, run } = show(KEYSETS['OpenAI only, no OpenRouter key']);
    expect(doc.resolved).toEqual(['gpt-pro', 'opus']);
    expect(doc.droppedMembers).toEqual([{ member: 'gemini-pro', reason: REASON }]);
    expect(run.models).toEqual(doc.resolved);
  });
});
