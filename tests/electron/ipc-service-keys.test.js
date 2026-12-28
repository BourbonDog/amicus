'use strict';

/**
 * Issue 377: the setup window's main-process side of the Parallel search key. The real handlers over the real store in a temp
 * folder; only the free test of the key is mocked. Every key here is made up.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const mockValidate = jest.fn();
jest.mock('../../src/utils/service-keys', () => ({
  ...jest.requireActual('../../src/utils/service-keys'), validateServiceKey: (...a) => mockValidate(...a),
}));
const mockRefreshCatalog = jest.fn(async () => []);
jest.mock('../../src/utils/model-catalog', () => ({ refreshCatalog: mockRefreshCatalog, getCatalog: jest.fn(async () => []) }));
const mockRemoveFromAuthJson = jest.fn();
jest.mock('../../src/utils/auth-json', () => ({ importFromAuthJson: () => ({ imported: [] }), removeFromAuthJson: mockRemoveFromAuthJson }));

const { registerSetupHandlers } = require('../../electron/ipc-setup');
const { loadEnvEntries, getEnvPath, PROVIDER_ENV_MAP } = require('../../src/utils/api-key-store');
const { getConfigPath } = require('../../src/utils/config');

const VAR = 'PARALLEL_API_KEY';
const KEY = 'made-up-parallel-key-of-letters';
const OWN = 'the-users-own-key';
const SHADOWED = `The key is saved but not used: your environment sets ${VAR} to another key, and that one is used first. ` +
  `To use the saved key, unset ${VAR}.`;
const USES = 'Council searches and the page reader now use this key, billed to that Parallel account.';
const HELD = `local provider 'lab' already keeps its own key under ${VAR}, the name a Parallel search key needs. ` +
  'To free it, run: amicus key lab --remove, then: amicus key lab <its key>. Or remove the provider: amicus provider remove lab';

let tmp;
let realEnv;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ipc-service-'));
  realEnv = process.env;
  process.env = { ...realEnv, AMICUS_ENV_DIR: tmp, AMICUS_CONFIG_DIR: tmp };
  for (const name of [...Object.values(PROVIDER_ENV_MAP), 'GEMINI_API_KEY', VAR, 'FIRECRAWL_API_KEY']) { delete process.env[name]; }
  expect([getEnvPath(), getConfigPath()]).toEqual([path.join(tmp, '.env'), path.join(tmp, 'config.json')]);
  jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
  mockRefreshCatalog.mockClear();
  mockRemoveFromAuthJson.mockClear();
  mockValidate.mockReset().mockResolvedValue({ valid: true, status: 200 });
});
afterEach(() => {
  jest.restoreAllMocks();
  process.env = realEnv;
  fs.rmSync(tmp, { recursive: true, force: true });
});

/** Open the window: its handlers, called by their short names. */
function openWindow() {
  const handlers = {};
  registerSetupHandlers(() => null, { ipcMain: { handle: (channel, fn) => { handlers[channel] = fn; } } });
  return (channel, ...args) => handlers[`sidecar:${channel}`]({}, ...args);
}
const saved = () => loadEnvEntries().get(VAR);
/** A local provider that keeps its own key under the search key's name. */
const hold = () => {
  store(KEY);
  fs.writeFileSync(getConfigPath(), JSON.stringify({ providers: { lab: { type: 'openai-compatible', baseURL: 'http://127.0.0.1:1/v1', flavor: 'vllm', apiKeyEnv: VAR } } }));
};
const store = (key) => { fs.writeFileSync(getEnvPath(), `${VAR}=${key}\n`); process.env[VAR] = key; }; // as the loader leaves it

describe('what the page is told when it opens', () => {
  test('a stored key is a masked hint, and never counts as a model key', async () => {
    store(KEY);
    const answer = await openWindow()('get-api-keys');
    expect(answer.hints.parallel).toBe(`made-up-${'•'.repeat(12)}`);
    expect(Object.values(answer.status)).toEqual([false, false, false, false, false]);
    expect(JSON.stringify(answer)).not.toContain(KEY);
  });

  test('a local provider\'s key under that name is not shown as the search key', async () => {
    hold();
    expect((await openWindow()('get-api-keys')).hints.parallel).toBe(false);
  });

  test('nothing stored: no hint', async () => {
    expect((await openWindow()('get-api-keys')).hints.parallel).toBe(false);
  });
});

describe('Save & Test', () => {
  test('tests the key, saves it, and answers with what searches do now', async () => {
    const answer = await openWindow()('save-key', 'parallel', ` ${KEY} `);
    await new Promise((r) => setImmediate(r));
    expect(mockValidate).toHaveBeenCalledTimes(1);
    expect(saved()).toBe(KEY);
    expect(answer).toEqual({ success: true, notes: [USES] });
    expect(mockRefreshCatalog).not.toHaveBeenCalled(); // no model list depends on this key
  });

  // Named mutant "WINDOWSAVESREFUSED" (ipc-service-keys.js): drop the blocksSave line.
  test.each([
    ['a 401', { valid: false, status: 401, keyRejected: true, error: 'Invalid API key (401)' }],
    ['a malformed key', { valid: false, status: null, keyRejected: true, error: 'bad characters' }],
  ])('%s is refused, and the stored key stays', async (_label, verdict) => {
    store(KEY);
    mockValidate.mockResolvedValue(verdict);
    expect(await openWindow()('save-key', 'parallel', 'other-made-up-key')).toEqual({ success: false, error: verdict.error });
    expect(saved()).toBe(KEY);
  });

  test('a test that got no answer saves, and says that the key was not tested', async () => {
    mockValidate.mockResolvedValue({ valid: false, status: null, error: 'Request timed out' });
    const answer = await openWindow()('save-key', 'parallel', KEY);
    expect(saved()).toBe(KEY);
    expect(answer.notes).toEqual(['The key could not be tested (Request timed out). To test it later, click Save & Test again.', USES]);
  });

  test.each(['', '   '])('a blank key (%j) is refused, and the stored key stays', async (blank) => {
    store(KEY);
    mockValidate.mockResolvedValue({ valid: false, status: null, error: 'API key is required' });
    expect(await openWindow()('save-key', 'parallel', blank)).toEqual({ success: false, error: 'API key is required' });
    expect(saved()).toBe(KEY);
  });

  // Named mutant "TESTEDBEFOREHELD" (ipc-service-keys.js): drop the holder check in `save`.
  test('while a local provider holds the name, the key is refused before it is tested, and nothing changes', async () => {
    hold();
    const before = fs.readFileSync(getEnvPath(), 'utf-8');
    expect(await openWindow()('save-key', 'parallel', 'other-made-up-key')).toEqual({ success: false, error: HELD });
    expect(mockValidate).not.toHaveBeenCalled();
    expect(fs.readFileSync(getEnvPath(), 'utf-8')).toBe(before);
  });

  test('searches that go to Exa, page reader off: says that the key is not used and what to set', async () => {
    fs.writeFileSync(getConfigPath(), JSON.stringify({ webSearch: 'exa', pageReader: 'off' }));
    expect((await openWindow()('save-key', 'parallel', KEY)).notes).toEqual(['The key is saved, but council searches do not use it: they go to Exa. '
      + `To use it there, set "webSearch": "parallel" in ${getConfigPath()}. The page reader does not use it either.`]);
  });

  test('another key in the user\'s own environment is used first: said at every save in the window, and at every removal', async () => {
    process.env[VAR] = OWN;
    const invoke = openWindow();
    expect((await invoke('save-key', 'parallel', KEY)).notes).toEqual([SHADOWED]);
    expect((await invoke('save-key', 'parallel', 'second-made-up-key')).notes).toEqual([SHADOWED]);
    const notes = [`${VAR} is still set in your own environment. amicus cannot remove that one: unset ${VAR} where you set it.`];
    expect(await invoke('remove-key', 'parallel')).toEqual({ success: true, message: 'Key removed', notes });
    expect(await invoke('remove-key', 'parallel')).toEqual({ success: true, message: 'No key was saved', notes });
  });
});

describe('Save & Test on the empty box', () => {
  test('tests the stored key and answers with the verdict only', async () => {
    store(KEY);
    mockValidate.mockResolvedValue({ valid: false, status: 401, keyRejected: true, error: `no: ${KEY}` });
    const answer = await openWindow()('test-stored-key', 'parallel');
    expect(mockValidate).toHaveBeenCalledWith('parallel', KEY);
    expect(answer).toMatchObject({ valid: false, status: 401, keyRejected: true });
    expect(JSON.stringify(answer)).not.toContain(KEY);
  });

  // Named mutant "TESTSANYVALUE" (ipc-service-keys.js): drop the hint check in `stored`.
  test('a value that is not shown as a search key, such as a local provider\'s, is never sent to the service', async () => {
    hold();
    expect(await openWindow()('test-stored-key', 'parallel')).toMatchObject({ valid: false, error: 'No key is stored for this provider' });
    expect(mockValidate).not.toHaveBeenCalled();
  });

  test('nothing stored: nothing is tested', async () => {
    expect(await openWindow()('test-stored-key', 'parallel')).toMatchObject({ valid: false, error: 'No key is stored for this provider' });
    expect(mockValidate).not.toHaveBeenCalled();
  });
});

describe('Remove', () => {
  test('while a local provider holds the name, its key is not removed, and the page is told why', async () => {
    hold();
    expect(await openWindow()('remove-key', 'parallel')).toEqual({ success: false, error: HELD });
    expect(saved()).toBe(KEY);
  });

  test('takes the key out of the store and leaves OpenCode\'s own file alone', async () => {
    store(KEY);
    expect(await openWindow()('remove-key', 'parallel')).toEqual({ success: true, message: 'Key removed', notes: [] });
    expect(saved()).toBeUndefined();
    expect(mockRemoveFromAuthJson).not.toHaveBeenCalled();
  });
});

test('the Firecrawl key: saved through its own probe, shown as a hint, removed, and it is no model key', async () => {
  const call = openWindow();
  const FC = `fc-${'0'.repeat(32)}`;
  const answer = await call('save-key', 'firecrawl', FC);
  expect(mockValidate).toHaveBeenCalledWith('firecrawl', FC);
  expect(answer).toEqual({ success: true, notes: ['Failed pages and PDFs that council seats open are now read with this key and use that Firecrawl account\'s credits.'] });
  const keys = await call('get-api-keys');
  expect(keys.hints.firecrawl).toBe(`fc-00000${'•'.repeat(12)}`);
  expect(Object.values(keys.status)).toEqual([false, false, false, false, false]);
  expect(await call('remove-key', 'firecrawl')).toMatchObject({ success: true, message: 'Key removed' });
  expect(loadEnvEntries().has('FIRECRAWL_API_KEY')).toBe(false);
});
