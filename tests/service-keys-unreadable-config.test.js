'use strict';

/**
 * Issue 377, final review: a config.json that is there but gives no object cannot say whether a local provider keeps its key
 * under PARALLEL_API_KEY. Nothing is then tested, saved, removed, shown or loaded under that name. The real command, store,
 * loader and key test, in a temp folder; only https.request is a mock. Every key here is made up.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');

const VAR = 'PARALLEL_API_KEY';
const TOKEN = 'LocalToken-Fake-123456';
const entry = { type: 'openai-compatible', baseURL: 'http://127.0.0.1:1/v1', apiKeyEnv: VAR };
const text = (id) => JSON.stringify({ providers: { [id]: entry } });
const STRAY = '}'; // the reviewer's case: one stray brace

let tmp;
let realEnv;
let out;
let request;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'unreadable-config-'));
  realEnv = process.env;
  process.env = { ...realEnv, AMICUS_ENV_DIR: tmp, AMICUS_CONFIG_DIR: tmp };
  for (const name of [VAR, 'EXA_API_KEY']) { delete process.env[name]; }
  jest.resetModules();
  jest.doMock('../src/utils/auth-json', () => ({ readAuthJsonKeys: () => ({}) })); // never the real auth.json
  expect(require('../src/utils/api-key-store').getEnvPath()).toBe(path.join(tmp, '.env'));
  expect(require('../src/utils/config').getConfigPath()).toBe(path.join(tmp, 'config.json'));
  fs.writeFileSync(path.join(tmp, '.env'), `${VAR}=${TOKEN}\n`);
  out = [];
  for (const m of ['log', 'warn', 'error']) { jest.spyOn(console, m).mockImplementation((l) => { out.push(l); }); }
  jest.spyOn(process, 'exit').mockImplementation((code) => { throw new Error(`exit ${code}`); });
  request = jest.spyOn(https, 'request').mockImplementation(() => { throw new Error('no network'); });
});
afterEach(() => {
  const sent = request.mock.calls.length;
  jest.restoreAllMocks();
  jest.dontMock('../src/utils/auth-json');
  jest.resetModules();
  process.env = realEnv;
  fs.rmSync(tmp, { recursive: true, force: true });
  expect(sent).toBe(0); // in no case of this file
});
const config = (content) => fs.writeFileSync(path.join(tmp, 'config.json'), content);
const envFile = () => fs.readFileSync(path.join(tmp, '.env'), 'utf-8');
const loader = () => require('../src/utils/env-loader');
const services = () => require('../src/utils/service-keys');
const handleKey = (args) => require('../src/cli-handlers').handleKey(args);
const why = (problem) => `${problem} (${path.join(tmp, 'config.json')}), so amicus cannot tell whether a local provider keeps its own key under ${VAR}. ` +
  'Correct that file, then try again';
const UNREADABLE = 'the amicus config could not be read';

// Named mutant "UNKNOWNISNONE": take a config problem for "no provider" in service-keys.js :: serviceKeyRefusal.
describe.each([
  ['a stray brace, provider parallel', () => config(text('parallel') + STRAY), UNREADABLE],
  ['a stray brace, provider foo', () => config(text('foo') + STRAY), UNREADABLE],
  ['an empty file', () => config(''), 'the amicus config file is empty'],
  ['a list', () => config('[]'), UNREADABLE],
  ['a folder in its place', () => fs.mkdirSync(path.join(tmp, 'config.json')), UNREADABLE],
])('%s', (_label, breakIt, problem) => {
  beforeEach(() => { breakIt(); loader().loadCredentials(); out.length = 0; });

  test.each([['<key>', { _: ['key', 'parallel', 'typed-local-token'] }], ['--remove', { _: ['key', 'parallel'], remove: true }]])(
    'amicus key parallel %s is refused, and the stored token stays', async (_name, args) => {
      await expect(handleKey(args)).rejects.toThrow('exit 1');
      expect(out).toEqual([`Error: ${why(problem)}. Nothing was changed.`]);
      expect(envFile()).toBe(`${VAR}=${TOKEN}\n`);
    });

  test('the store, the key test and the hint, as the setup window calls them', async () => {
    const refused = { success: false, error: why(problem) };
    expect(services().saveServiceKey('parallel', 'typed-key')).toEqual(refused);
    expect(services().removeServiceKey('parallel')).toEqual(refused);
    await expect(services().validateServiceKey('parallel', TOKEN)).resolves.toEqual({ valid: false, status: null, error: why(problem) });
    expect(services().readServiceKeyHints()).toEqual({ parallel: false, firecrawl: false });
    expect(envFile()).toBe(`${VAR}=${TOKEN}\n`);
  });

  test('the list says why, not "not set"', async () => {
    await handleKey({ _: ['key'] });
    const cannot = `✗  cannot tell: ${problem} (${path.join(tmp, 'config.json')})`;
    expect(out.slice(-3)).toEqual([`  parallel     ${cannot}`, `  firecrawl    ${cannot}`, '']);
  });
});

test('while a readable config names a provider, the key test sends nothing either', async () => {
  config(text('foo'));
  await expect(services().validateServiceKey('parallel', 'typed-key')).resolves.toMatchObject({ valid: false, status: null, error: expect.stringContaining("local provider 'foo'") });
});

test('no config file is still "no provider"', () => {
  expect(services().saveServiceKey('parallel', 'a-search-key')).toEqual({ success: true });
  expect(services().readServiceKeyHints().parallel).toMatch(/^a-search/);
});

// Named mutant "UNSUREFILLED": env-loader.js :: fillUnset without the `unsure` check.
describe('the loader', () => {
  const said = () => {
    const lines = [];
    for (const level of ['warn', 'info']) { jest.spyOn(require('../src/utils/logger').logger, level).mockImplementation((l) => lines.push(`${level}: ${l}`)); }
    return lines;
  };
  const NOT_LOADED = `warn: ${VAR} was not loaded: ${UNREADABLE}, so amicus cannot tell whose key it is`;

  test('leaves the name out at the first load, and says so; other keys load', () => {
    config(text('foo') + STRAY);
    delete process.env.OPENAI_API_KEY;
    fs.appendFileSync(path.join(tmp, '.env'), 'OPENAI_API_KEY=fake-other\n');
    const lines = said();
    loader().loadCredentials();
    expect([process.env[VAR], process.env.OPENAI_API_KEY]).toEqual([undefined, 'fake-other']);
    expect(lines).toContain(NOT_LOADED);
  });

  test("a value in the user's own environment stays", () => {
    config(STRAY);
    process.env[VAR] = 'the-users-own';
    const lines = said();
    loader().loadCredentials();
    loader().refreshCredentials();
    expect(process.env[VAR]).toBe('the-users-own');
    expect(lines).toEqual([]);
  });

  test('a config that breaks under a running server takes the key away once, and a repaired one brings it back', () => {
    config(text('foo'));
    loader().loadCredentials();
    expect(process.env[VAR]).toBe(TOKEN);
    const lines = said();

    config(text('foo') + STRAY);
    expect(loader().refreshCredentials()).toBe(true);
    expect(VAR in process.env).toBe(false);
    expect(loader().refreshCredentials()).toBe(false); // the next call: nothing new, nothing said again
    expect(lines).toEqual([NOT_LOADED]);
    // An engine started before still runs with it, and can quote it.
    expect(require('../src/utils/redact-provider-error').redactProviderError(`refused ${TOKEN}`)).toBe('refused <redacted>');

    config(text('foo'));
    expect(loader().refreshCredentials()).toBe(true);
    expect(process.env[VAR]).toBe(TOKEN);
    expect(loader().credentialGeneration()).toBe(2);
  });

  test('a provider\'s token under EXA_API_KEY goes the same way', () => {
    fs.writeFileSync(path.join(tmp, '.env'), 'EXA_API_KEY=fake-exa-token\n');
    config(JSON.stringify({ providers: { foo: { ...entry, apiKeyEnv: 'EXA_API_KEY' } } }));
    loader().loadCredentials();
    expect(process.env.EXA_API_KEY).toBe('fake-exa-token');
    config(STRAY);
    loader().refreshCredentials();
    expect('EXA_API_KEY' in process.env).toBe(false);
  });
});
