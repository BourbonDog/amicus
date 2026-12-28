// tests/page-reader/engine-start.test.js
'use strict';
// Issue 377: which engine gets the page reader, and what its start adds. Harness as in tests/opencode-client-web-search.test.js.
jest.mock('../../src/utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } }));

const fs = require('fs');
const { fileURLToPath } = require('url');
const { startServer, buildServerOptions } = require('../../src/opencode-client');
const { readerVars } = require('../../src/page-reader/engine-start');
const { buildCouncilAgents } = require('../../src/council/seat-tools');

const NAMES = ['AMICUS_PAGE_READER', 'NO_PROXY', 'OPENCODE_ENABLE_PARALLEL'];
const ambient = Object.fromEntries(NAMES.map(n => [n, process.env[n]]));
const clear = () => { for (const n of NAMES) { delete process.env[n]; } };
const present = () => Object.fromEntries(NAMES.filter(n => process.env[n] !== undefined).map(n => [n, process.env[n]]));
const fetching = buildCouncilAgents({ tools: ['webfetch'] });
const searching = buildCouncilAgents({ tools: ['websearch'] });

/** One start. @returns {Promise<{env: object, whole: object, plugin: *, config: object}>} as the engine would be spawned */
async function start(options) {
  let at;
  await startServer({
    ...options, _hasOpencodeBinary: () => true, _prepareEngine: async () => {}, _createClient: () => ({}),
    _createOpencodeServer: async ({ config }) => {
      at = { env: present(), whole: { ...process.env }, plugin: config.plugin, config };
      return { url: 'http://127.0.0.1:4096', pid: process.pid, close: () => {} };
    },
  });
  return at;
}

beforeEach(clear);
afterAll(() => { clear(); for (const n of NAMES) { if (ambient[n] !== undefined) { process.env[n] = ambient[n]; } } });

test('seats that open pages: the plugin, its setting and the local address past any proxy, for the start only', async () => {
  process.env.NO_PROXY = 'corp.example';
  const { env, plugin } = await start({ agents: fetching, webSearchVars: { AMICUS_PAGE_READER: 'firecrawl', OPENCODE_ENABLE_PARALLEL: '1' } });
  // The search variables stay behind: these seats may not search.
  expect(env).toEqual({ AMICUS_PAGE_READER: 'firecrawl', NO_PROXY: 'corp.example,127.0.0.1' });
  expect(plugin).toHaveLength(1);
  expect(fs.existsSync(fileURLToPath(plugin[0]))).toBe(true);
  expect(present()).toEqual({ NO_PROXY: 'corp.example' });
});

test('seats that search and open pages get both', async () => {
  const { env } = await start({ agents: buildCouncilAgents({ tools: ['webfetch', 'websearch'] }), webSearchVars: { AMICUS_PAGE_READER: 'auto', OPENCODE_ENABLE_PARALLEL: '1' } });
  expect(env).toEqual({ AMICUS_PAGE_READER: 'auto', OPENCODE_ENABLE_PARALLEL: '1', NO_PROXY: '127.0.0.1' });
});

// Named mutant "READERANYAGENT": drop the `webfetch` test in engine-start.js; reddens the first row.
// Named mutant "READERVARKEPT": drop the `delete` in startServer; reddens the first row too.
test.each([
  ['seats that only search', { agents: searching, webSearchVars: { AMICUS_PAGE_READER: 'auto' } }, { agents: searching, webSearchVars: {} }],
  ['a run whose reader is off', { agents: fetching, webSearchVars: {} }, { agents: fetching }],
  ['no agents (chat, amicus start, fanout)', { webSearchVars: { AMICUS_PAGE_READER: 'auto' } }, {}],
])('%s: the config and environment of an engine without it', async (_name, options, plainOptions) => {
  const [got, plain] = [await start(options), await start(plainOptions)];
  expect(got).toEqual(plain);
  expect(got.config).not.toHaveProperty('plugin');
  expect(got.env).toEqual({});
});

test('the user\'s own AMICUS_PAGE_READER turns nothing on', async () => {
  process.env.AMICUS_PAGE_READER = 'auto';
  expect((await start({ agents: fetching })).plugin).toBeUndefined();
  expect(buildServerOptions({ agents: fetching }).config).not.toHaveProperty('plugin');
});

test.each([
  [{}, { NO_PROXY: '127.0.0.1' }],
  [{ NO_PROXY: '' }, { NO_PROXY: '127.0.0.1' }],
  [{ NO_PROXY: '*' }, { NO_PROXY: '*' }],
  [{ NO_PROXY: 'a.org, 127.0.0.1' }, { NO_PROXY: 'a.org, 127.0.0.1' }],
  [{ no_proxy: 'a.org' }, { no_proxy: 'a.org,127.0.0.1' }], // another variable outside Windows
  [{ no_proxy: 'a.org', NO_PROXY: '*' }, { no_proxy: 'a.org,127.0.0.1', NO_PROXY: '*' }],
])('NO_PROXY: %j becomes %j', (env, expected) => {
  expect(readerVars({ agents: fetching, webSearchVars: { AMICUS_PAGE_READER: 'auto' } }, env)).toEqual({ AMICUS_PAGE_READER: 'auto', ...expected });
});
