'use strict';

/**
 * #376: startServer hands the engine's search variables to the spawn of an engine whose seats may
 * search, and to nothing else. Harness as in tests/opencode-client-output-flag.test.js; the engine
 * side is tests/probe-web-search-canary.integration.test.js.
 */

const NAMES = ['OPENCODE_ENABLE_PARALLEL', 'OPENCODE_EXPERIMENTAL_PARALLEL', 'OPENCODE_ENABLE_EXA',
  'OPENCODE_EXPERIMENTAL_EXA', 'OPENCODE_EXPERIMENTAL', 'OPENCODE_WEBSEARCH_PROVIDER'];
const present = () => Object.fromEntries(NAMES.filter((n) => process.env[n] !== undefined).map((n) => [n, process.env[n]]));

const seen = [];
let reject = false;
const mockCreateOpencodeClient = jest.fn(() => ({ session: {} }));
const mockCreateOpencodeServer = jest.fn(async () => {
  seen.push(present());
  if (reject) { throw new Error('spawn refused'); }
  return { url: 'http://127.0.0.1:4096', close: jest.fn() };
});

jest.mock('@opencode-ai/sdk', () => ({
  createOpencodeClient: mockCreateOpencodeClient,
  createOpencodeServer: mockCreateOpencodeServer,
}), { virtual: true });

jest.mock('../src/utils/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

const fs = require('fs');
const path = require('path');
const { getConfigPath } = require('../src/utils/config');
const { startServer } = require('../src/opencode-client');
const { buildCouncilAgents } = require('../src/council/seat-tools');

const searching = () => buildCouncilAgents({ tools: ['webfetch', 'websearch'] });
const start = (agents, extra = {}) => startServer({
  agents,
  _hasOpencodeBinary: () => true,
  _prepareEngine: async () => {},
  _createOpencodeServer: mockCreateOpencodeServer,
  ...extra,
  _createClient: mockCreateOpencodeClient,
});
const writeConfig = (value) => {
  fs.mkdirSync(path.dirname(getConfigPath()), { recursive: true });
  fs.writeFileSync(getConfigPath(), JSON.stringify({ webSearch: value }));
};

describe('startServer sets the engine search variables around the synchronous spawn', () => {
  const ambient = present();
  const clear = () => { for (const n of NAMES) { delete process.env[n]; } };

  beforeEach(() => {
    seen.length = 0;
    reject = false;
    clear();
    fs.rmSync(getConfigPath(), { force: true });
  });
  afterAll(() => { clear(); Object.assign(process.env, ambient); });

  // Named mutant "NOSEARCHVARS": drop the withWebSearchVars wrapper; this goes red.
  it('seats that may search, nothing set: Parallel is on at the call and absent after', async () => {
    await start(searching());
    expect(seen).toStrictEqual([{ OPENCODE_ENABLE_PARALLEL: '1' }]);
    expect(present()).toStrictEqual({});
  });

  // Issue 377. The SDK spreads process.env into the spawn at this call (tests/opencode-client-sdk-spawn-timing.test.js).
  // Named mutant "SERVICEKEYNOTLOADED": env-loader.js :: fillUnset without the service names; this goes red.
  it('a Parallel key saved by one process is in the environment the next one spawns the engine with', async () => {
    const before = process.env.PARALLEL_API_KEY;
    let atSpawn;
    jest.doMock('../src/utils/auth-json', () => ({ readAuthJsonKeys: () => ({}) })); // never the real auth.json
    try {
      const store = require('../src/utils/service-keys');
      expect(path.dirname(require('../src/utils/api-key-store').getEnvPath())).toBe(process.env.AMICUS_ENV_DIR);
      store.saveServiceKey('parallel', 'fake-saved');
      delete process.env.PARALLEL_API_KEY; // the next process starts without it
      require('../src/utils/env-loader').loadCredentials();
      await start(searching(), { _createOpencodeServer: () => { atSpawn = process.env.PARALLEL_API_KEY; return mockCreateOpencodeServer(); } });
      store.removeServiceKey('parallel');
    } finally {
      jest.dontMock('../src/utils/auth-json');
      if (before === undefined) { delete process.env.PARALLEL_API_KEY; } else { process.env.PARALLEL_API_KEY = before; }
    }
    expect(atSpawn).toBe('fake-saved');
  });

  // Issue 377, review F1: `amicus start` has no council setting, so a search variable of the user's own turns the engine's search on.
  // Named mutant "HELDATSPAWN": drop heldKeyVars from startServer; this goes red.
  it('a local provider\'s key in PARALLEL_API_KEY reaches the engine under another name, whoever turned search on', async () => {
    const before = process.env.PARALLEL_API_KEY;
    process.env.PARALLEL_API_KEY = 'fake-lab-token';
    process.env.OPENCODE_ENABLE_PARALLEL = '1';
    fs.writeFileSync(getConfigPath(), JSON.stringify({ providers: { lab: { type: 'openai-compatible', baseURL: 'http://127.0.0.1:1/v1', apiKeyEnv: 'PARALLEL_API_KEY' } } }));
    let at;
    try {
      await start(undefined, { model: 'lab/m', _createOpencodeServer: (o) => {
        at = { search: process.env.PARALLEL_API_KEY, moved: process.env.AMICUS_ENGINE_PARALLEL_API_KEY, apiKey: o.config.provider.lab.options.apiKey };
        return mockCreateOpencodeServer();
      } });
      expect([process.env.PARALLEL_API_KEY, process.env.AMICUS_ENGINE_PARALLEL_API_KEY]).toEqual(['fake-lab-token', undefined]);
    } finally {
      if (before === undefined) { delete process.env.PARALLEL_API_KEY; } else { process.env.PARALLEL_API_KEY = before; }
    }
    expect(at).toEqual({ search: undefined, moved: 'fake-lab-token', apiKey: '{env:AMICUS_ENGINE_PARALLEL_API_KEY}' });
  });

  // Named mutant "ALWAYSSEARCH": drop the agentsMaySearch condition; both rows go red.
  it.each([
    ['seats without websearch', buildCouncilAgents({ tools: ['webfetch'] })],
    ['no agents at all', undefined],
  ])('%s: no search variable at the call', async (_label, agents) => {
    await start(agents);
    expect(seen).toStrictEqual([{}]);
  });

  it('an exported OPENCODE_ENABLE_EXA is left as it is, and Parallel is not set', async () => {
    process.env.OPENCODE_ENABLE_EXA = '1';
    await start(searching());
    expect(seen).toStrictEqual([{ OPENCODE_ENABLE_EXA: '1' }]);
    expect(present()).toStrictEqual({ OPENCODE_ENABLE_EXA: '1' });
  });

  it('config "off": nothing is set', async () => {
    writeConfig('off');
    await start(searching());
    expect(seen).toStrictEqual([{}]);
  });

  it('config "exa": both Exa variables are set for the call only', async () => {
    writeConfig('exa');
    await start(searching());
    expect(seen).toStrictEqual([{ OPENCODE_ENABLE_EXA: '1', OPENCODE_WEBSEARCH_PROVIDER: 'exa' }]);
    expect(present()).toStrictEqual({});
  });

  // Named mutant "GIVENVARSIGNORED": drop `options.webSearchVars ||`; both rows go red.
  it.each([
    ['Parallel, though the setting now says off', { OPENCODE_ENABLE_PARALLEL: '1' }, 'off'],
    ['none, though the setting now says exa', {}, 'exa'],
  ])('variables the caller settled win over a second read: %s', async (_label, webSearchVars, now) => {
    writeConfig(now);
    await start(searching(), { webSearchVars });
    expect(seen).toStrictEqual([webSearchVars]);
    expect(present()).toStrictEqual({});
  });

  it('given variables never reach an engine whose seats may not search', async () => {
    await start(buildCouncilAgents({ tools: ['webfetch'] }), { webSearchVars: { OPENCODE_ENABLE_PARALLEL: '1' } });
    expect(seen).toStrictEqual([{}]);
  });

  it('a rejected start still restores', async () => {
    reject = true;
    await expect(start(searching())).rejects.toThrow('spawn refused');
    expect(seen).toStrictEqual([{ OPENCODE_ENABLE_PARALLEL: '1' }]);
    expect(present()).toStrictEqual({});
  });
});
