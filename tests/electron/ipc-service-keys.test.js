'use strict';

/**
 * Issue 377: the setup window's main-process side of the Parallel search key. The real handlers over the real store in a temp
 * folder; the free test of the key and the shared sentences are mocked. Every key here is made up.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const mockValidate = jest.fn();
const mockSave = jest.fn();
const mockRemove = jest.fn();
const mockHints = jest.fn();
jest.mock('../../src/utils/service-keys', () => ({
  ...jest.requireActual('../../src/utils/service-keys'), validateServiceKey: (...a) => mockValidate(...a),
  saveServiceKey: (...a) => mockSave(...a), removeServiceKey: (...a) => mockRemove(...a), readServiceKeyHints: (...a) => mockHints(...a),
}));
// The sentences are the shared module's, and tested there. Here: that the window asks for them, and with what.
jest.mock('../../src/utils/service-key-status', () => ({
  ownEnvironmentKey: () => process.env.PARALLEL_API_KEY || null,
  savedKeyNotes: (_id, key, own) => [`saved ${key}, own ${own}`],
  removedKeyNotes: (_id, own) => (own ? [`removed, own ${own}`] : []),
}), { virtual: true });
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
const USES = `saved ${KEY}, own null`;

let tmp;
let realEnv;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ipc-service-'));
  realEnv = process.env;
  process.env = { ...realEnv, AMICUS_ENV_DIR: tmp, AMICUS_CONFIG_DIR: tmp };
  for (const name of [...Object.values(PROVIDER_ENV_MAP), 'GEMINI_API_KEY', VAR]) { delete process.env[name]; }
  expect([getEnvPath(), getConfigPath()]).toEqual([path.join(tmp, '.env'), path.join(tmp, 'config.json')]);
  jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
  mockRefreshCatalog.mockClear();
  mockRemoveFromAuthJson.mockClear();
  const real = jest.requireActual('../../src/utils/service-keys');
  mockSave.mockReset().mockImplementation(real.saveServiceKey);
  mockRemove.mockReset().mockImplementation(real.removeServiceKey);
  mockHints.mockReset().mockImplementation(real.readServiceKeyHints);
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
const store = (key) => { fs.writeFileSync(getEnvPath(), `${VAR}=${key}\n`); process.env[VAR] = key; }; // as the loader leaves it

describe('what the page is told when it opens', () => {
  test('a stored key is a masked hint, and never counts as a model key', async () => {
    store(KEY);
    const answer = await openWindow()('get-api-keys');
    expect(answer.hints.parallel).toBe(`made-up-${'•'.repeat(12)}`);
    expect(Object.values(answer.status)).toEqual([false, false, false, false, false]);
    expect(JSON.stringify(answer)).not.toContain(KEY);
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

  test('a key the store refuses is reported with its reason, and nothing claims a save', async () => {
    mockSave.mockReturnValueOnce({ success: false, error: 'the reason' });
    expect(await openWindow()('save-key', 'parallel', KEY)).toEqual({ success: false, error: 'the reason' });
  });

  // Named mutant "OWNKEYASKEDLATE" (ipc-service-keys.js): ask for the user's own key on every call, not once.
  test('another key in the user\'s own environment is asked for before the first save, and remembered', async () => {
    process.env[VAR] = OWN;
    const invoke = openWindow();
    expect((await invoke('save-key', 'parallel', KEY)).notes).toEqual([`saved ${KEY}, own ${OWN}`]);
    expect((await invoke('save-key', 'parallel', 'second-made-up-key')).notes).toEqual([`saved second-made-up-key, own ${OWN}`]);
    const notes = [`removed, own ${OWN}`];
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
    store(KEY);
    mockHints.mockReturnValue({ parallel: false });
    expect(await openWindow()('test-stored-key', 'parallel')).toMatchObject({ valid: false, error: 'No key is stored for this provider' });
    expect(mockValidate).not.toHaveBeenCalled();
  });

  test('nothing stored: nothing is tested', async () => {
    expect(await openWindow()('test-stored-key', 'parallel')).toMatchObject({ valid: false, error: 'No key is stored for this provider' });
    expect(mockValidate).not.toHaveBeenCalled();
  });
});

describe('Remove', () => {
  test('a removal the store refuses is reported with its reason', async () => {
    mockRemove.mockReturnValueOnce({ success: false, error: 'the reason' });
    expect(await openWindow()('remove-key', 'parallel')).toEqual({ success: false, error: 'the reason' });
  });

  test('takes the key out of the store and leaves OpenCode\'s own file alone', async () => {
    store(KEY);
    expect(await openWindow()('remove-key', 'parallel')).toEqual({ success: true, message: 'Key removed', notes: [`removed, own ${KEY}`] });
    expect(saved()).toBeUndefined();
    expect(mockRemoveFromAuthJson).not.toHaveBeenCalled();
  });
});
