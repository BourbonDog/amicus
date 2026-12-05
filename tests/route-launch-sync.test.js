// tests/route-launch-sync.test.js
'use strict';

/**
 * `route-launch.js :: resolveRouteSync` is the synchronous, I/O-free core of
 * `resolveRouteForLaunch`. A council seat check (council-seat-route.js) asks it,
 * so the check and a launch must return the same route: this test runs both over
 * every key set x non-local member kind x gateway mode, frozen pins, synthetic
 * catalogs, stubbed keys (the repo's tests/setup hermetic config dir does not
 * cover OpenCode's auth.json, so keys are stubbed explicitly).
 *
 * Named mutant SYNCDIV (route-launch.js :: resolveRouteSync passes
 * `validateModel: false` instead of `true`): RED the parity rows whose launch
 * answers model_not_found ("an id in neither form" under a key set that has a key).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { useFrozenPins, frozenPinsDoc } = require('./helpers/frozen-pins');
const { NO_KEYS, KEYSETS, USER_ALIASES, LOCAL_MEMBER, MEMBERS, catalogFor } = require('./helpers/seat-matrix');

const U = (m) => path.resolve(__dirname, '../src/utils', m);
let tmp; let state;

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'route-sync-'));
  process.env.AMICUS_CONFIG_DIR = tmp;
  fs.writeFileSync(path.join(tmp, 'config.json'), JSON.stringify({ aliases: USER_ALIASES }));
  state = { keys: {}, catalog: [] };
});
afterEach(() => {
  delete process.env.AMICUS_CONFIG_DIR; fs.rmSync(tmp, { recursive: true, force: true });
  for (const m of ['curated-pins', 'api-key-store', 'auth-json', 'model-catalog']) { jest.dontMock(U(m)); }
  jest.resetModules();
});

function load() {
  jest.resetModules();
  useFrozenPins(jest);
  jest.doMock(U('api-key-store'), () => ({ readApiKeys: () => ({ ...NO_KEYS, ...state.keys }) }));
  jest.doMock(U('auth-json'), () => ({ readAuthJsonKeys: () => ({}) }));
  jest.doMock(U('model-catalog'), () => ({ getCatalogInfo: async () => ({ models: state.catalog, lastRefreshError: null }) }));
  return { rl: require('../src/utils/route-launch'), cm: require('../src/utils/curated-models') };
}

const pick = (r) => (r.kind === 'resolved' ? [r.kind, r.gateway, r.executableId] : [r.kind, r.reason]);
const members = MEMBERS.map(([, m]) => m).filter((m) => m !== LOCAL_MEMBER);

describe('resolveRouteSync agrees with resolveRouteForLaunch', () => {
  for (const [name, keys] of Object.entries(KEYSETS)) {
    for (const mode of ['auto', 'openrouter', 'direct']) {
      test(`${name}, --gateway ${mode}: every member kind routes the same`, async () => {
        const { rl, cm } = load();
        state.keys = keys;
        state.catalog = catalogFor(keys, cm.toGatewayRoutes(), frozenPinsDoc().pins.opus.routes.anthropic);
        const sync = []; const launch = [];
        for (const member of members) {
          sync.push([member, pick(rl.resolveRouteSync({ model: member, gatewayMode: mode, keys: { ...NO_KEYS, ...keys }, catalogInfo: { models: state.catalog, lastRefreshError: null } }))]);
          launch.push([member, pick(await rl.resolveRouteForLaunch({ model: member, gatewayMode: mode, source: 'cli', allowSelection: false, validateModel: true }))]);
        }
        expect(sync).toEqual(launch);
      });
    }
  }

  test('resolveRouteSync performs no I/O: it never reads the key store or the catalog itself', () => {
    const { rl, cm } = load();
    const reads = [];
    jest.resetModules();
    jest.doMock(U('api-key-store'), () => ({ readApiKeys: () => { reads.push('keys'); return NO_KEYS; } }));
    jest.doMock(U('auth-json'), () => ({ readAuthJsonKeys: () => { reads.push('auth'); return {}; } }));
    jest.doMock(U('model-catalog'), () => ({ getCatalogInfo: async () => { reads.push('catalog'); return { models: [] }; } }));
    useFrozenPins(jest);
    const fresh = require('../src/utils/route-launch');
    const routes = require('../src/utils/curated-models').toGatewayRoutes();
    const catalog = catalogFor({ openrouter: true }, routes, frozenPinsDoc().pins.opus.routes.anthropic);
    const out = fresh.resolveRouteSync({ model: 'gemini-pro', gatewayMode: 'auto', keys: { ...NO_KEYS, openrouter: true }, catalogInfo: { models: catalog, lastRefreshError: null } });
    expect(out.kind).toBe('resolved');
    expect(reads).toEqual([]);
    void rl; void cm;
  });
});
