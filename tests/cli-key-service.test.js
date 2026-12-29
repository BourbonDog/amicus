'use strict';

/**
 * Issue 377: `amicus key parallel` and `amicus key exa`, and the "Web search:" block of `amicus key`. The real command over
 * the real store in a temp folder; only the free test of the key is mocked. Every key here is made up.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const mockValidate = jest.fn();
jest.mock('../src/utils/service-keys', () => ({
  ...jest.requireActual('../src/utils/service-keys'), validateServiceKey: (...a) => mockValidate(...a),
}));

const { handleKey } = require('../src/cli-handlers');
const { loadEnvEntries, getEnvPath, PROVIDER_ENV_MAP } = require('../src/utils/api-key-store');
const { getConfigPath } = require('../src/utils/config');

const VAR = 'PARALLEL_API_KEY';
const KEY = 'made-up-parallel-key-of-letters';
const USES = 'Council searches and the page reader now use this key, billed to that Parallel account.';

let tmp;
let realEnv;
let out;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'key-service-'));
  realEnv = process.env;
  process.env = { ...realEnv, AMICUS_ENV_DIR: tmp, AMICUS_CONFIG_DIR: tmp };
  for (const name of [...Object.values(PROVIDER_ENV_MAP), 'GEMINI_API_KEY', VAR, 'EXA_API_KEY', 'FIRECRAWL_API_KEY']) { delete process.env[name]; }
  expect([getEnvPath(), getConfigPath()]).toEqual([path.join(tmp, '.env'), path.join(tmp, 'config.json')]);
  out = [];
  for (const level of ['log', 'warn', 'error']) { jest.spyOn(console, level).mockImplementation((line) => { out.push(line); }); }
  jest.spyOn(process.stderr, 'write').mockImplementation((line) => { out.push(line.trimEnd()); return true; });
  jest.spyOn(process, 'exit').mockImplementation((code) => { throw new Error(`exit ${code}`); });
  mockValidate.mockReset().mockResolvedValue({ valid: true, status: 200 });
});
afterEach(() => {
  jest.restoreAllMocks();
  process.env = realEnv;
  fs.rmSync(tmp, { recursive: true, force: true });
});
const key = (...rest) => handleKey({ _: ['key', ...rest] });
const remove = (id) => handleKey({ _: ['key', id], remove: true });
const saved = () => loadEnvEntries().get(VAR);
const config = (doc) => fs.writeFileSync(getConfigPath(), JSON.stringify(doc));

describe('amicus key: the list', () => {
  const BEFORE = ['', 'Configured API keys:', ...Object.keys(PROVIDER_ENV_MAP).map((p) => `  ${p.padEnd(12)} ✗  not set`)];

  test('with nothing saved, only the new block is new', async () => {
    await key();
    expect(out).toEqual([...BEFORE, '', 'Web search and page reader:', '  parallel     ✗  not set', '  firecrawl    ✗  not set', '']);
  });

  test('a saved key is masked, and a local provider of the same name is listed too', async () => {
    config({ providers: { parallel: { type: 'openai-compatible', baseURL: 'http://127.0.0.1:1/v1', flavor: 'vllm' } } });
    fs.writeFileSync(getEnvPath(), `${VAR}=${KEY}\n`);
    await key();
    expect(out).toEqual([...BEFORE, '', 'Local providers:', '  parallel     no key required',
      '', 'Web search and page reader:', `  parallel     ✓  made-up-${'•'.repeat(12)}`, '  firecrawl    ✗  not set', '']);
  });
});

describe('amicus key parallel <key>', () => {
  test('tests the key, saves it, and says that searches use it', async () => {
    await key('parallel', KEY);
    expect(mockValidate).toHaveBeenCalledWith('parallel', KEY);
    expect(saved()).toBe(KEY);
    expect(out).toEqual(['Testing the parallel key...', 'parallel key tested and saved.', USES]);
  });

  test.each([
    ['a 401', { valid: false, status: 401, keyRejected: true, error: 'Invalid API key (401)' }],
    ['a malformed key', { valid: false, status: null, keyRejected: true, error: 'bad characters' }],
  ])('%s is refused, and the saved key stays', async (_label, verdict) => {
    fs.writeFileSync(getEnvPath(), `${VAR}=${KEY}\n`);
    mockValidate.mockResolvedValue(verdict);
    await expect(key('parallel', 'other-made-up-key')).rejects.toThrow('exit 1');
    expect(out).toEqual(['Testing the parallel key...', `Error: ${verdict.error}. Nothing was saved.`]);
    expect(saved()).toBe(KEY);
  });

  // Named mutant "BLOCKSONANY": refuse whenever the test did not pass.
  test.each([403, 429, 503, null])('status %p warns and saves, and does not claim a test', async (status) => {
    mockValidate.mockResolvedValue({ valid: false, status, error: 'nope' });
    await key('parallel', KEY);
    expect(saved()).toBe(KEY);
    expect(out).toEqual(['Testing the parallel key...', 'Warning: nope',
      'The key could not be tested. Saving it anyway; to test it later, run the same command again.', 'parallel key saved.', USES]);
  });

  test.each([undefined, '   '])('no key (%j): says how, tests nothing, saves nothing', async (blank) => {
    await expect(key('parallel', blank)).rejects.toThrow('exit 1');
    expect(out).toEqual(['Error: API key is required. Usage: amicus key parallel <apikey>  (get one at https://platform.parallel.ai)']);
    expect(mockValidate).not.toHaveBeenCalled();
    expect(saved()).toBeUndefined();
  });

  test.each([
    ['exa', { webSearch: 'exa', pageReader: 'off' }, 'they go to Exa'],
    ['off', { webSearch: 'off' }, 'web search is off ("webSearch" is off in the amicus config)'],
  ])('with the setting at %s, says the key is not used and how to switch, and changes no setting', async (_label, doc, why) => {
    config(doc);
    await key('parallel', KEY);
    expect(out[2]).toBe(`The key is saved, but council searches do not use it: ${why}. To use it there, set "webSearch": "parallel" in ${getConfigPath()}. The page reader does not use it either.`);
    expect(out).toHaveLength(3);
    expect(JSON.parse(fs.readFileSync(getConfigPath(), 'utf-8'))).toEqual(doc);
  });

  // Named mutant "OWNKEYIGNORED" (cli-handlers-key-service.js): says "Council searches now use this key" while they do not.
  test('a different key in the user\'s own environment wins on every later run, and the answer says so', async () => {
    process.env[VAR] = 'the-users-own-key';
    await key('parallel', KEY);
    expect(saved()).toBe(KEY);
    expect(out[2]).toBe(`The key is saved but not used: your environment sets ${VAR} to another key, and that one is used first. ` +
      `To use the saved key, unset ${VAR}.`);
    expect(out).toHaveLength(3);
  });

  test('... and with the setting elsewhere, both reasons are given', async () => {
    config({ webSearch: 'exa', pageReader: 'off' });
    process.env[VAR] = 'the-users-own-key';
    await key('parallel', KEY);
    expect(out.slice(2)).toEqual([expect.stringContaining('they go to Exa'), expect.stringContaining(`unset ${VAR}`)]);
  });

  test('replacing the saved key, which the loader put in the environment, is not a different key of the user\'s', async () => {
    fs.writeFileSync(getEnvPath(), `${VAR}=fake-old\n`);
    process.env[VAR] = 'fake-old';
    await key('parallel', KEY);
    expect(out[2]).toBe(USES);
  });
});

describe('amicus key parallel --remove', () => {
  test('removes the saved key', async () => {
    fs.writeFileSync(getEnvPath(), `${VAR}=${KEY}\n`);
    process.env[VAR] = KEY; // as the loader leaves it
    await remove('parallel');
    expect(saved()).toBeUndefined();
    expect(out).toEqual(['parallel key removed.']);
  });

  const LEFT = `${VAR} is still set in your own environment. amicus cannot remove that one: unset ${VAR} where you set it.`;
  test.each([
    ['it was never in the file', '', 'No parallel key was saved.'],
    ['the file held another value', `${VAR}=${KEY}\n`, 'parallel key removed.'],
  ])('names the variable the user set: %s', async (_label, text, first) => {
    fs.writeFileSync(getEnvPath(), text);
    process.env[VAR] = 'the-users-own-key';
    await remove('parallel');
    expect(saved()).toBeUndefined();
    expect(out).toEqual([first, LEFT]);
  });
});

// Review F1. The provider is not named `parallel`, so the command reaches the search key.
describe('while a local provider keeps its key in PARALLEL_API_KEY', () => {
  const HELD = "Error: local provider 'lab' already keeps its own key under PARALLEL_API_KEY, the name a Parallel search key needs. " +
    'To free it, run: amicus key lab --remove, then: amicus key lab <its key>. Or remove the provider: amicus provider remove lab. Nothing was changed.';
  beforeEach(() => {
    config({ providers: { lab: { type: 'openai-compatible', baseURL: 'http://127.0.0.1:1/v1', flavor: 'vllm', apiKeyEnv: VAR } } });
    fs.writeFileSync(getEnvPath(), `${VAR}=fake-lab-token\n`);
    process.env[VAR] = 'fake-lab-token';
  });

  test('the list names the provider instead of a hint', async () => {
    await key();
    expect(out.slice(-5)).toEqual(['', 'Web search and page reader:', `  parallel     ✗  not set (local provider 'lab' uses ${VAR})`, '  firecrawl    ✗  not set', '']);
  });

  test.each([['a save', () => key('parallel', KEY)], ['--remove', () => remove('parallel')]])('%s is refused before anything is sent', async (_label, go) => {
    await expect(go()).rejects.toThrow('exit 1');
    expect(out).toEqual([HELD]);
    expect(mockValidate).not.toHaveBeenCalled();
    expect(saved()).toBe('fake-lab-token');
  });
});

describe('amicus key exa', () => {
  test.each([
    ['bare', { _: ['key', 'exa'] }],
    ['with a key', { _: ['key', 'exa', 'made-up-exa-key'] }],
    ['--remove', { _: ['key', 'exa'], remove: true }],
  ])('%s: tests nothing, saves nothing, and says why without the typed key', async (_label, args) => {
    await expect(handleKey(args)).rejects.toThrow('exit 1');
    expect(out.join('\n').split('\n')).toEqual([
      'Error: amicus does not save an Exa key. The engine it uses puts that key in the request address, so a dropped connection shows the whole key to the model.',
      'An EXA_API_KEY you set in your own environment still works, with that risk.',
      'To save a key for Parallel instead: amicus key parallel <key>',
    ]);
    expect(mockValidate).not.toHaveBeenCalled();
    expect(fs.existsSync(getEnvPath())).toBe(false);
  });
  test('beside a local provider named parallel it names the setup window: the command would save the key as that provider\'s', async () => {
    config({ providers: { parallel: { type: 'openai-compatible', baseURL: 'http://127.0.0.1:1/v1', flavor: 'vllm' } } });
    await expect(handleKey({ _: ['key', 'exa'] })).rejects.toThrow('exit 1');
    expect(out.join('\n').split('\n').pop()).toBe('To save a key for Parallel instead: amicus setup, under "Web search and page reader (optional)"');
  });
});

// Named mutant "LOCALLOSES": put the service branch of handleKey above the local one.
test.each(['parallel', 'exa'])('a local provider named %s keeps the command', async (id) => {
  jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
  config({ providers: { [id]: { type: 'openai-compatible', baseURL: 'http://127.0.0.1:1/v1', flavor: 'vllm', apiKeyEnv: 'LAB_API_KEY' } } });
  fs.writeFileSync(getEnvPath(), 'LAB_API_KEY=fake-bearer\n');
  await remove(id);
  expect(loadEnvEntries().size).toBe(0);
  expect(process.stdout.write).toHaveBeenCalledWith(`Removed bearer for '${id}'.\n`);
});

test('an unknown name is told of the web search key too; an inherited one is unknown', async () => {
  for (const name of ['fakeai', 'constructor']) {
    out.length = 0;
    await expect(key(name, KEY)).rejects.toThrow('exit 1');
    expect(out).toEqual([`Error: Unknown provider "${name}". Known providers: ${Object.keys(PROVIDER_ENV_MAP).join(', ')}. Web search and page reader keys: parallel, firecrawl`]);
  }
});

describe('amicus key firecrawl', () => {
  const FC = `fc-${'0'.repeat(32)}`;
  const NOW = 'Failed pages and PDFs that council seats open are now read with this key and use that Firecrawl account\'s credits.';
  const stored = () => loadEnvEntries().get('FIRECRAWL_API_KEY');
  const unused = (why) => `The key is saved, but the page reader does not use it: ${why}. To use it there, set "pageReader": "auto" or "firecrawl" in ${getConfigPath()}.`;

  test('adds, lists it masked, replaces and removes', async () => {
    await key('firecrawl', FC);
    expect(mockValidate).toHaveBeenCalledWith('firecrawl', FC);
    expect(stored()).toBe(FC);
    expect(out).toEqual(['Testing the firecrawl key...', 'firecrawl key tested and saved.', NOW]);
    out.length = 0;
    await key();
    expect(out).toContain(`  firecrawl    ✓  fc-00000${'•'.repeat(12)}`);
    expect(out.join()).not.toContain(FC);
    await key('firecrawl', `fc-${'1'.repeat(32)}`);
    expect(stored()).toBe(`fc-${'1'.repeat(32)}`);
    out.length = 0;
    await remove('firecrawl');
    expect(out).toEqual(['firecrawl key removed.']);
    expect(stored()).toBeUndefined();
  });

  test('a 401 saves nothing; with no key it says where to get one', async () => {
    mockValidate.mockResolvedValue({ valid: false, status: 401, keyRejected: true, error: 'Invalid API key (401)' });
    await expect(key('firecrawl', FC)).rejects.toThrow('exit 1');
    expect(stored()).toBeUndefined();
    out.length = 0;
    await expect(key('firecrawl')).rejects.toThrow('exit 1');
    expect(out).toEqual(['Error: API key is required. Usage: amicus key firecrawl <apikey>  (get one at https://www.firecrawl.dev/app/api-keys)']);
  });

  test.each([
    ['the reader on Parallel only', { pageReader: 'parallel' }, 'it uses Parallel only'],
    ['the reader off', { pageReader: 'off' }, '"pageReader" is off in the amicus config'],
    ['a bad value', { pageReader: 'tavily' }, 'pageReader in the amicus config must be "auto", "parallel", "firecrawl" or "off"'],
    ['following a web search that is off', { webSearch: 'off' }, 'it follows web search, which is off ("webSearch" is off in the amicus config)'],
  ])('with %s, says the key is not used, why and what to set', async (_label, doc, why) => {
    config(doc);
    await key('firecrawl', FC);
    expect(out[2]).toBe(unused(why));
    expect(out).toHaveLength(3);
    expect(JSON.parse(fs.readFileSync(getConfigPath(), 'utf-8'))).toEqual(doc);
  });

  test.each([[{ webSearch: 'off', pageReader: 'auto' }], [{ pageReader: 'firecrawl' }], [{ webSearch: 'exa' }]])('%j uses it', async (doc) => {
    config(doc);
    await key('firecrawl', FC);
    expect(out[2]).toBe(NOW);
  });

  test('a shell key shadows the saved one', async () => {
    process.env.FIRECRAWL_API_KEY = 'the-users-own-key';
    await key('firecrawl', FC);
    expect(out.slice(2)).toEqual(['The key is saved but not used: your environment sets FIRECRAWL_API_KEY to another key, and that one is used first. '
      + 'To use the saved key, unset FIRECRAWL_API_KEY.']);
  });

  test('a local provider holding the name: refused before any test, in words about a Firecrawl key', async () => {
    config({ providers: { lab: { type: 'openai-compatible', baseURL: 'http://127.0.0.1:1/v1', flavor: 'vllm', apiKeyEnv: 'FIRECRAWL_API_KEY' } } });
    await expect(key('firecrawl', FC)).rejects.toThrow('exit 1');
    expect(out[0]).toContain("local provider 'lab' already keeps its own key under FIRECRAWL_API_KEY, the name a Firecrawl key needs.");
    expect(mockValidate).not.toHaveBeenCalled();
    out.length = 0;
    await key();
    expect(out).toContain("  firecrawl    ✗  not set (local provider 'lab' uses FIRECRAWL_API_KEY)");
  });
});
