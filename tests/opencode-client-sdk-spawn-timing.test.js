'use strict';

/**
 * #218 PR 2 — council #231 round 2, finding D1.
 *
 * The above-32000 direction of `outputBudget` rests on ONE fact about the
 * pinned @opencode-ai/sdk: createOpencodeServer spreads process.env into the
 * engine spawn synchronously, before its first await, so withOutputTokenFlag's
 * set / call / restore window covers the spawn. Every other pin either mocks
 * the SDK (tests/opencode-client-output-flag.test.js) or bypasses the wrapper
 * (the probe sets the flag per case in its own env), so an SDK bump that moved
 * the spread behind an await would silently revert every budget above 32000
 * to the engine default with all tests green.
 *
 * This test drives the REAL SDK through the REAL startServer against a fake
 * engine on PATH (tests/fixtures/fake-engine) that records the env it was
 * spawned with. No real engine, no network, no config or credential outside a temp dir (the child env is built with the keyless rail's buildKeylessEnv). It
 * runs in a child node process because the SDK is ESM behind a dynamic
 * import() that jest cannot load. Named mutant "SPREADAFTERAWAIT": edit
 * node_modules/@opencode-ai/sdk/dist/server.js to `await` anything before the
 * launch() call — the first test then sees flag null.
 */

const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { buildKeylessEnv } = require('../scripts/run-integration-keyless');

const CHILD = path.join(__dirname, 'helpers', 'sdk-spawn-timing-child.js');

/** @param {object|string} config written to a temp config.json, a string as it is @param {{keys: string, options: object, env?: object}} [start] .env text, startServer options, exported variables @returns {{flag:?string,args:string[],configContent:string}} */
function runChild(config, start) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sdk-spawn-timing-'));
  const out = path.join(dir, 'seen.json');
  fs.writeFileSync(path.join(dir, 'config.json'), typeof config === 'string' ? config : JSON.stringify(config));
  if (start) { fs.writeFileSync(path.join(dir, '.env'), start.keys); }
  // The same scrub the keyless integration rail uses: no provider key, no
  // OPENCODE_* credential channel and no real HOME reaches the child or the
  // fake engine it spawns. The three amicus dirs then point at the temp dir.
  const env = buildKeylessEnv(process.env, dir);
  env.AMICUS_CONFIG_DIR = dir;
  env.AMICUS_ENV_DIR = dir;
  env.FAKE_ENGINE_OUT = out;
  for (const n of Object.keys(env)) { if (/^OPENCODE_(ENABLE|EXPERIMENTAL|WEBSEARCH)/.test(n)) { delete env[n]; } } // the developer's own search setting
  if (start) { Object.assign(env, start.env, { CHILD_START_OPTIONS: JSON.stringify(start.options) }); }
  delete env.ANTHROPIC_BASE_URL; // keeps the host-form notice out of the test output
  try {
    const stdout = execFileSync(process.execPath, [CHILD], { env, encoding: 'utf8', timeout: 60000 });
    return JSON.parse(stdout);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe('the real SDK spawn sees the flag withOutputTokenFlag sets around it', () => {
  test('a configured budget is in the engine\'s env at spawn — the SDK spreads process.env before its first await', () => {
    const seen = runChild({ outputBudget: 40000 });
    expect(seen.flag).toBe('40000');
    expect(seen.args[0]).toBe('serve');
    expect(seen.configContent).toBe('present');
    expect(seen.hasProviderKey).toBe(false);
  });

  test('with no budget configured the engine\'s env carries no flag', () => {
    expect(runChild({}).flag).toBeNull();
  });

  // Issue 377, the whole path: config, load, engine start for seats that may search.
  // Named mutant "HELDATSPAWN" (opencode-client.js): the engine would send the provider's key to Parallel with each search.
  test('a local provider\'s key kept under PARALLEL_API_KEY: search is on, and the engine has the key only under the provider\'s own reference', () => {
    const { buildCouncilAgents } = require('../src/council/seat-tools');
    const seen = runChild({ providers: { lab: { type: 'openai-compatible', baseURL: 'http://127.0.0.1:1/v1', apiKeyEnv: 'PARALLEL_API_KEY' } } },
      { keys: 'PARALLEL_API_KEY=fake-lab-token\n', options: { model: 'lab/m', agents: buildCouncilAgents({ tools: ['webfetch', 'websearch'] }) } });
    expect(seen.search).toEqual({ OPENCODE_ENABLE_PARALLEL: '1', PARALLEL_API_KEY: null, EXA_API_KEY: null, AMICUS_ENGINE_PARALLEL_API_KEY: 'fake-lab-token' });
    expect(seen.localApiKey).toBe('{env:AMICUS_ENGINE_PARALLEL_API_KEY}');
    expect(seen.parentEnvChanged).toEqual([]);
  });

  // The same with one stray brace: no provider can be found, so nothing can tell whose key it is.
  // Named mutant "SPAWNUNKNOWN" (web-search.js :: heldKeyVars): take a config problem for "no provider".
  test('a config that cannot be parsed: neither search key reaches the engine, not even one the shell exports', () => {
    const broken = JSON.stringify({ providers: { lab: { type: 'openai-compatible', baseURL: 'http://127.0.0.1:1/v1', apiKeyEnv: 'PARALLEL_API_KEY' } } }) + '}';
    for (const exported of [{}, { PARALLEL_API_KEY: 'fake-exported', EXA_API_KEY: 'fake-exported' }]) {
      const seen = runChild(broken, { keys: 'PARALLEL_API_KEY=LocalToken-Fake-123456\n', options: {}, env: { OPENCODE_ENABLE_PARALLEL: '1', ...exported } });
      expect(seen.search).toEqual({ OPENCODE_ENABLE_PARALLEL: '1', PARALLEL_API_KEY: null, EXA_API_KEY: null, AMICUS_ENGINE_PARALLEL_API_KEY: null });
      expect(seen.parentEnvChanged).toEqual([]);
    }
  });

  // Issue 364 step 1, council PR 365 round 2 (D3): the engine's own database file rests on the same SDK fact. The
  // engine side (the engine honours the variable) is the probe's job: tests/probe-engine-db-canary.integration.test.js.
  // Named mutant "SPREADAFTERAWAIT" (above) also reds this one.
  test('OPENCODE_DB=amicus.db is in the engine\'s env at spawn, and gone from the caller\'s env once startServer returns', () => {
    const seen = runChild({});
    expect(seen.opencodeDb).toBe('amicus.db');
    expect(seen.parentOpencodeDbAfter).toBeNull();
  });
});
