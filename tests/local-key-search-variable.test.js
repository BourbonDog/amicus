'use strict';

/**
 * Issue 377, review F1: a local provider named `parallel` or `exa` once kept its token under the name a
 * search key needs. The way out, end to end, and every way such a provider can let go of that variable: its line in .env goes
 * too, or it would become a search key. The real config, store and loader, in a temp folder. Every key here is made up.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const VAR = 'PARALLEL_API_KEY';
const LAB = { type: 'openai-compatible', baseURL: 'http://127.0.0.1:1/v1', flavor: 'vllm' };

let tmp;
let realEnv;
let said;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'local-key-search-'));
  realEnv = process.env;
  process.env = { ...realEnv, AMICUS_ENV_DIR: tmp, AMICUS_CONFIG_DIR: tmp };
  for (const name of [VAR, 'EXA_API_KEY', 'LAB_API_KEY', 'AMICUS_LOCAL_PARALLEL_KEY', 'AMICUS_LOCAL_EXA_KEY']) { delete process.env[name]; }
  fresh();
  said = [];
  for (const s of ['stdout', 'stderr']) { jest.spyOn(process[s], 'write').mockImplementation((l) => { said.push(String(l)); return true; }); }
});
afterEach(() => {
  jest.restoreAllMocks();
  for (const m of ['auth-json', 'local-probe', 'provider-default-prompt']) { jest.dontMock(`../src/utils/${m}`); }
  jest.resetModules();
  process.env = realEnv;
  fs.rmSync(tmp, { recursive: true, force: true });
});
/** The next amicus process: no module state, and only what the shell itself exports in the environment. */
function fresh() {
  jest.resetModules();
  jest.doMock('../src/utils/auth-json', () => ({ readAuthJsonKeys: () => ({}) })); // never the real auth.json
  jest.doMock('../src/utils/local-probe', () => ({ probeLocalProvider: async () => ({ status: 'unreachable', models: [] }) }));
  expect(require('../src/utils/api-key-store').getEnvPath()).toBe(path.join(tmp, '.env'));
  expect(require('../src/utils/config').getConfigPath()).toBe(path.join(tmp, 'config.json'));
}
const setUp = (providers, env) => {
  fs.writeFileSync(path.join(tmp, 'config.json'), JSON.stringify({ providers }));
  fs.writeFileSync(path.join(tmp, '.env'), env);
};
const envFile = () => fs.readFileSync(path.join(tmp, '.env'), 'utf-8');
const providers = () => JSON.parse(fs.readFileSync(path.join(tmp, 'config.json'), 'utf-8')).providers;
const nextProcess = (exported = {}) => {
  for (const name of [VAR, 'AMICUS_LOCAL_PARALLEL_KEY', 'LAB_API_KEY']) { delete process.env[name]; }
  Object.assign(process.env, exported);
  fresh();
  require('../src/utils/env-loader').loadCredentials();
};
const amicusKey = (...rest) => require('../src/cli-handlers').handleKey({ _: ['key', ...rest] });
const amicusKeyRemove = (id) => require('../src/cli-handlers').handleKey({ _: ['key', id], remove: true });
const services = () => require('../src/utils/service-keys');

test('the two commands the refusal names free the variable: the token is only under its own name, and a search key can be saved', async () => {
  setUp({ parallel: { ...LAB, apiKeyEnv: VAR } }, `${VAR}=fake-lab-token\n`);
  nextProcess();
  expect(process.env[VAR]).toBe('fake-lab-token'); // the provider still works
  expect(services().saveServiceKey('parallel', 'fake-search')).toEqual({ success: false,
    error: expect.stringContaining('amicus key parallel --remove, then: amicus key parallel <its key>') });

  await amicusKeyRemove('parallel');
  nextProcess();
  await amicusKey('parallel', 'fake-lab-token');
  nextProcess();
  expect(envFile()).toBe('AMICUS_LOCAL_PARALLEL_KEY=fake-lab-token\n');
  expect(providers().parallel.apiKeyEnv).toBe('AMICUS_LOCAL_PARALLEL_KEY');
  expect([process.env[VAR], process.env.AMICUS_LOCAL_PARALLEL_KEY]).toEqual([undefined, 'fake-lab-token']);
  expect(services().saveServiceKey('parallel', 'fake-search')).toEqual({ success: true });
  expect(envFile()).toBe(`AMICUS_LOCAL_PARALLEL_KEY=fake-lab-token\n${VAR}=fake-search\n`);
});

// Named mutant "SHELLTOKENSILENT": drop the note in handleLocalKey; the shell's token would become the search key unannounced.
test('--remove of a provider whose key the shell exports says that the variable is still set', async () => {
  setUp({ parallel: { ...LAB, apiKeyEnv: VAR } }, '');
  nextProcess({ [VAR]: 'fake-shell-token' });
  await amicusKeyRemove('parallel');
  expect(said.join('')).toContain(`${VAR} is still set in your own environment. amicus cannot remove that one: unset ${VAR} where you set it.`);
});

test('a provider that keeps the old name keeps working: a new key goes where its entry says', async () => {
  setUp({ parallel: { ...LAB, apiKeyEnv: VAR } }, `${VAR}=fake-old\n`);
  nextProcess();
  await amicusKey('parallel', 'fake-new');
  expect(envFile()).toBe(`${VAR}=fake-new\n`);
  expect(providers().parallel.apiKeyEnv).toBe(VAR);
});

// Final review, minor 4. Named mutant "RELEASESILENT": service-key-status.js :: releasedKeyNotes gives [].
test.each([
  ['provider remove', { _: ['provider', 'remove', 'foo'] }],
  ['provider add over it, without a key', { _: ['provider', 'add', 'foo'], url: LAB.baseURL }],
])('%s says it too', async (_label, args) => {
  setUp({ foo: { ...LAB, apiKeyEnv: VAR } }, '');
  nextProcess({ [VAR]: 'fake-shell-token' });
  await provider(args);
  expect(said.join('')).toContain(`${VAR} is still set in your own environment. amicus cannot remove that one: unset ${VAR} where you set it.`);
});

// Council round 1 on PR 387, C3. Named mutant "SETUPSILENT" (electron/ipc-setup-local.js): no notes.
test('the setup window says it too, beside its warning about plain http, and only when the shell exports the variable', async () => {
  const STILL = `${VAR} is still set in your own environment. amicus cannot remove that one: unset ${VAR} where you set it.`;
  setUp({ foo: { ...LAB, apiKeyEnv: VAR } }, '');
  nextProcess({ [VAR]: 'fake-shell-token' });
  expect((await save({ id: 'foo', ...LAB })).warning).toBe(STILL);
  setUp({ foo: { ...LAB, apiKeyEnv: VAR } }, '');
  nextProcess({ [VAR]: 'fake-shell-token' });
  expect((await save({ id: 'foo', ...LAB, baseURL: 'http://lab.example/v1', bearer: 'fake-new' })).warning).toMatch(/cleartext\. PARALLEL_API_KEY is still set/);
  setUp({ foo: { ...LAB, apiKeyEnv: VAR } }, `${VAR}=fake-lab-token\n`);
  nextProcess();
  expect(await save({ id: 'foo', ...LAB })).not.toHaveProperty('warning');
});

// Final review, minor 2. Named mutant "SEARCHNAMETAKEN": drop the refusal in doAdd.
describe('provider add --bearer-env with the name of a search key', () => {
  const add = (extra) => require('../src/cli-handlers-provider').handleProvider({ _: ['provider', 'add', 'foo'], url: LAB.baseURL, 'bearer-env': VAR, ...extra });
  const REFUSED = `${VAR} is the name of a web search key, so a local provider cannot use it. Choose another name for --bearer-env, such as FOO_API_KEY. Nothing was changed.\n`;

  test.each([['with a key', { bearer: 'fake-tok' }], ['without one', {}]])('is refused, %s, and the saved search key stays', async (_label, extra) => {
    setUp({ foo: LAB }, `${VAR}=the-real-search-key\n`);
    nextProcess();
    expect(await add(extra)).toBe(1);
    expect(said).toContain(REFUSED);
    expect(envFile()).toBe(`${VAR}=the-real-search-key\n`);
    expect(providers().foo.apiKeyEnv).toBeUndefined();
  });

  test('a provider that already has it may be saved again', async () => {
    setUp({ foo: { ...LAB, apiKeyEnv: VAR } }, `${VAR}=fake-old\n`);
    nextProcess();
    expect(await add({ bearer: 'fake-new' })).toBe(0);
    expect(envFile()).toBe(`${VAR}=fake-new\n`);
  });
});

/** The ways to save provider `id` again, or to drop it. */
const CHANGES = {
  'the setup window, with a key': (id) => save({ id, ...LAB, bearer: 'fake-new' }),
  'the setup window, without one': (id) => save({ id, ...LAB }),
  'provider add, with a key': (id) => provider({ _: ['provider', 'add', id], url: LAB.baseURL, bearer: 'fake-new' }),
  'provider add, without one': (id) => provider({ _: ['provider', 'add', id], url: LAB.baseURL }),
  'provider remove': (id) => provider({ _: ['provider', 'remove', id] }),
  'key --remove': (id) => amicusKeyRemove(id),
};
async function save(entry) {
  const handlers = {};
  require('../electron/ipc-setup-local').registerLocalProviderHandlers({ handle: (ch, fn) => { handlers[ch] = fn; } });
  const result = await handlers['setup:save-local-provider']({}, entry);
  expect(result).toMatchObject({ ok: true });
  return result;
}
const provider = async (args) => { expect(await require('../src/cli-handlers-provider').handleProvider(args)).toBe(0); };

// Named mutant "LINELEFT": drop the call to abandonedKeyLines in either file; the rows of that file go red.
describe.each(Object.entries(CHANGES))('%s', (how, change) => {
  test('takes the old search-variable line away with it', async () => {
    setUp({ parallel: { ...LAB, apiKeyEnv: VAR } }, `OPENAI_API_KEY=fake-other\n${VAR}=fake-lab-token\n`);
    nextProcess();
    await change('parallel');
    expect(envFile()).toBe(`OPENAI_API_KEY=fake-other\n${how.endsWith('with a key') ? 'AMICUS_LOCAL_PARALLEL_KEY=fake-new\n' : ''}`);
    expect(process.env[VAR]).toBeUndefined();
  });

  // Council round 1 on PR 387, C2. Named mutant "EXACTCASE" (local-providers.js :: abandonedKeyLines), and drop keyLinesOf for the removal.
  test('the same for an entry edited by hand, its variable spelled parallel_api_key', async () => {
    setUp({ parallel: { ...LAB, apiKeyEnv: 'parallel_api_key' } }, `OPENAI_API_KEY=fake-other\n${VAR}=fake-lab-token\n`);
    nextProcess();
    await change('parallel');
    expect(envFile()).toBe(`OPENAI_API_KEY=fake-other\n${how.endsWith('with a key') ? 'AMICUS_LOCAL_PARALLEL_KEY=fake-new\n' : ''}`);
    expect(process.env[VAR]).toBeUndefined();
  });

  // The line itself in that spelling: on Windows it sets the same variable, so nothing here is the shell's.
  test('a line spelled parallel_api_key goes too, and is not taken for the shell\'s own', async () => {
    setUp({ parallel: { ...LAB, apiKeyEnv: 'parallel_api_key' } }, 'OPENAI_API_KEY=fake-other\nparallel_api_key=fake-lab-token\n');
    delete process.env.parallel_api_key;
    nextProcess();
    said = [];
    const result = await change('parallel');
    expect(envFile()).toBe(`OPENAI_API_KEY=fake-other\n${how.endsWith('with a key') ? 'AMICUS_LOCAL_PARALLEL_KEY=fake-new\n' : ''}`);
    expect(said.join('') + JSON.stringify(result || {})).not.toContain('still set in your own environment');
  });

  test('never deletes a real search key when the provider does not use that variable', async () => {
    setUp({ parallel: { ...LAB, apiKeyEnv: 'LAB_API_KEY' } }, `LAB_API_KEY=fake-lab\n${VAR}=the-real-search-key\n`);
    nextProcess();
    await change('parallel');
    expect(envFile()).toContain(`${VAR}=the-real-search-key\n`);
    setUp({ parallel: LAB }, `${VAR}=the-real-search-key\n`); // nor when it has no key at all
    nextProcess();
    await change('parallel');
    expect(envFile()).toContain(`${VAR}=the-real-search-key\n`);
  });
});

test.each(['the setup window, without one', 'provider add, without one', 'provider remove'].flatMap((how) => [[how, VAR], [how, 'parallel_api_key']]))('%s: a second provider that uses the same variable, spelled %s, keeps its key', async (how, spelled) => {
  setUp({ parallel: { ...LAB, apiKeyEnv: VAR }, second: { ...LAB, apiKeyEnv: spelled } }, `${VAR}=fake-shared\n`);
  nextProcess();
  await CHANGES[how]('parallel');
  expect(envFile()).toBe(`${VAR}=fake-shared\n`);
  expect(services().serviceKeyHolder('parallel')).toBe('second');
});

test('key --remove: a second provider that spells the variable another way keeps its key', async () => {
  setUp({ one: { ...LAB, apiKeyEnv: VAR }, two: { ...LAB, apiKeyEnv: 'parallel_api_key' } }, `${VAR}=fake-one\n`);
  nextProcess();
  await amicusKeyRemove('two');
  expect(envFile()).toBe(`${VAR}=fake-one\n`);
  expect(providers().two.apiKeyEnv).toBeUndefined();
});

// Council round 2 on PR 387, A6 and B3.
test('key --remove: two providers with one variable: the key stays until the last one lets go, and amicus says for whom', async () => {
  setUp({ one: { ...LAB, apiKeyEnv: 'LAB_API_KEY' }, two: { ...LAB, apiKeyEnv: 'LAB_API_KEY' } }, 'LAB_API_KEY=fake-shared\n');
  nextProcess();
  await amicusKeyRemove('one');
  expect(envFile()).toBe('LAB_API_KEY=fake-shared\n');
  expect(process.env.LAB_API_KEY).toBe('fake-shared');
  expect([providers().one.apiKeyEnv, providers().two.apiKeyEnv]).toEqual([undefined, 'LAB_API_KEY']);
  expect(said.join('')).toContain("Removed bearer for 'one'. Kept 'LAB_API_KEY' in .env — still used by provider 'two'.");
  said = [];
  await amicusKeyRemove('two');
  expect(envFile()).toBe('');
  expect(said.join('')).toContain("Removed bearer for 'two'.\n");
});

// The page reader's key has a name of its own, treated as the search names are.
test('provider add --bearer-env FIRECRAWL_API_KEY is refused, in words about a page reader key', async () => {
  const warn = jest.fn();
  const saveConfig = jest.fn();
  const code = await require('../src/cli-handlers-provider').handleProvider(
    { _: ['provider', 'add', 'foo'], url: 'http://127.0.0.1:1/v1', 'bearer-env': 'FIRECRAWL_API_KEY' },
    { loadConfig: () => ({}), saveConfig, warn, log: jest.fn(), saveApiKey: jest.fn() });
  expect(code).toBe(1);
  expect(warn).toHaveBeenCalledWith('FIRECRAWL_API_KEY is the name of a page reader key, so a local provider cannot use it. '
    + 'Choose another name for --bearer-env, such as FOO_API_KEY. Nothing was changed.');
  expect(saveConfig).not.toHaveBeenCalled();
  expect(require('../src/utils/local-providers').deriveKeyEnv('firecrawl')).toBe('AMICUS_LOCAL_FIRECRAWL_KEY');
});
