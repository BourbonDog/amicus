'use strict';

/**
 * Issue 377, review F2: whose value PARALLEL_API_KEY is, and what to say after a save or a removal
 * (src/utils/service-key-status.js). The real loader and store, in a temp folder. Every key here is made up.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const VAR = 'PARALLEL_API_KEY';
const USES = 'Council searches and the page reader now use this key, billed to that Parallel account.';
const SHADOWED = `The key is saved but not used: your environment sets ${VAR} to another key, and that one is used first. To use the saved key, unset ${VAR}.`;

let tmp;
let realEnv;
let status;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'service-key-status-'));
  realEnv = process.env;
  process.env = { ...realEnv, AMICUS_ENV_DIR: tmp, AMICUS_CONFIG_DIR: tmp };
  delete process.env[VAR];
  jest.resetModules();
  jest.doMock('../src/utils/auth-json', () => ({ readAuthJsonKeys: () => ({}) })); // never the real auth.json
  expect(require('../src/utils/api-key-store').getEnvPath()).toBe(path.join(tmp, '.env'));
  status = require('../src/utils/service-key-status');
});
afterEach(() => {
  jest.dontMock('../src/utils/auth-json');
  process.env = realEnv;
  fs.rmSync(tmp, { recursive: true, force: true });
});
const load = () => require('../src/utils/env-loader').loadCredentials();
const store = (value) => fs.writeFileSync(path.join(tmp, '.env'), `${VAR}=${value}\n`);

describe('ownEnvironmentKey', () => {
  // Named mutant "FILEDECIDES": compare with the file in a loaded process too; the second row goes red.
  test.each([
    ['nothing set, nothing saved', null, null, null],
    ['the shell holds the value that is also saved', 'key-a', 'key-a', 'key-a'],
    ['the shell holds another one', 'key-a', 'key-b', 'key-a'],
    ['only the file has one', null, 'key-b', null],
  ])('after a load: %s', (_label, shell, saved, own) => {
    if (saved) { store(saved); }
    if (shell) { process.env[VAR] = shell; }
    load();
    expect(status.ownEnvironmentKey('parallel')).toBe(own);
  });

  // The setup window: a child of a CLI that loaded, so it inherits the file's value and never loads itself.
  test.each([
    ['the inherited value of the file', 'key-b', 'key-b', null],
    ['another value', 'key-a', 'key-b', 'key-a'],
    ['a value with nothing saved', 'key-a', null, 'key-a'],
  ])('in a process that never loaded, the file decides: %s', (_label, shell, saved, own) => {
    if (saved) { store(saved); }
    process.env[VAR] = shell;
    expect(status.ownEnvironmentKey('parallel')).toBe(own);
  });

  // On Windows a line spelled parallel_api_key sets PARALLEL_API_KEY. Named mutant "FALSEOWN" (service-key-status.js): ignore `spelled`.
  test('a provider lets go of a line in another letter case: its value is not the shell\'s own, another one is', () => {
    fs.writeFileSync(path.join(tmp, '.env'), 'parallel_api_key=key-b\n');
    process.env[VAR] = 'key-b';
    expect(status.releasedKeyNotes('parallel_api_key')).toEqual([]);
    process.env[VAR] = 'key-a';
    expect(status.releasedKeyNotes('parallel_api_key')).toEqual([expect.stringContaining('still set in your own environment')]);
  });

  test.each(['constructor', '__proto__', undefined])('no such service: %s', (id) => {
    expect(status.ownEnvironmentKey(id)).toBeNull();
  });
});

describe('the lines', () => {
  test('after a save: used; or shadowed by another key; the same key in the environment is no obstacle', () => {
    expect(status.savedKeyNotes('parallel', 'key-b', null)).toEqual([USES]);
    expect(status.savedKeyNotes('parallel', 'key-b', 'key-a')).toEqual([SHADOWED]);
    expect(status.savedKeyNotes('parallel', 'key-b', 'key-b')).toEqual([USES]);
  });

  test('after a save with the setting elsewhere, both reasons', () => {
    fs.writeFileSync(path.join(tmp, 'config.json'), '{"webSearch":"exa","pageReader":"off"}');
    expect(status.savedKeyNotes('parallel', 'key-b', 'key-a')).toEqual([
      `The key is saved, but council searches do not use it: they go to Exa. To use it there, set "webSearch": "parallel" in ${path.join(tmp, 'config.json')}. The page reader does not use it either.`, SHADOWED]);
  });

  // The Parallel key serves two uses. Named mutant "READERUNSAID" (page-reader-setting.js): the search note alone.
  const SEARCHES = 'Council searches now use this key and are billed to that Parallel account.';
  const READER = 'The page reader now uses this key, billed to that Parallel account. Council searches do not use it.';
  const neither = (why) => `The key is saved, but council searches do not use it: ${why}. `
    + 'To use it there, set "webSearch": "parallel" in <config>. The page reader does not use it either.';
  const EXA = 'they go to Exa';
  const OFF = 'web search is off ("webSearch" is off in the amicus config)';
  test.each([
    ['nothing set', {}, USES],
    ['parallel search, reader parallel', { pageReader: 'parallel' }, USES],
    ['reader off', { pageReader: 'off' }, SEARCHES],
    ['reader on Firecrawl', { pageReader: 'firecrawl' }, SEARCHES],
    ['exa, reader unset', { webSearch: 'exa' }, READER],
    ['exa, reader parallel', { webSearch: 'exa', pageReader: 'parallel' }, READER],
    ['search off, reader auto', { webSearch: 'off', pageReader: 'auto' }, READER],
    ['search off, reader parallel', { webSearch: 'off', pageReader: 'parallel' }, READER],
    ['search off, reader unset', { webSearch: 'off' }, neither(OFF)],
    ['exa, reader off', { webSearch: 'exa', pageReader: 'off' }, neither(EXA)],
    ['exa, reader on Firecrawl', { webSearch: 'exa', pageReader: 'firecrawl' }, neither(EXA)],
  ])('the Parallel key: %s', (_label, doc, note) => {
    const file = path.join(tmp, 'config.json');
    fs.writeFileSync(file, JSON.stringify(doc));
    expect(status.savedKeyNotes('parallel', 'key-b', null)).toEqual([note.replace('<config>', file)]);
    // Shadowed by the shell's key: a note about use is dropped exactly when something uses the variable.
    expect(status.savedKeyNotes('parallel', 'key-b', 'key-a')).toHaveLength(note.startsWith('The key is saved') ? 2 : 1);
  });

  test('after a removal', () => {
    expect(status.removedKeyNotes('parallel', null)).toEqual([]);
    expect(status.removedKeyNotes('parallel', 'key-a')).toEqual([
      `${VAR} is still set in your own environment. amicus cannot remove that one: unset ${VAR} where you set it.`]);
  });
});

// The reviewer's two cases, through the command: the shell exports A, and A is also the saved key.
describe('amicus key parallel, with the saved key exported by the shell too', () => {
  let out;
  const run = async (args) => {
    out = [];
    const spies = ['log', 'warn', 'error'].map((m) => jest.spyOn(console, m).mockImplementation((l) => { out.push(l); }));
    try { await require('../src/cli-handlers').handleKey(args); } finally { spies.forEach((s) => s.mockRestore()); }
  };
  beforeEach(() => { store('key-a'); process.env[VAR] = 'key-a'; load(); });

  test('replacing it says the exported one is used first', async () => {
    const services = require('../src/utils/service-keys');
    jest.spyOn(require('https'), 'request').mockImplementation(() => { throw new Error('no network'); });
    await run({ _: ['key', 'parallel', 'key-b'] });
    jest.restoreAllMocks();
    expect(services.readServiceKeyHints()).toEqual({ parallel: 'k••••', firecrawl: false });
    expect(out.slice(-1)).toEqual([SHADOWED]);
  });

  test('--remove names the variable that is left', async () => {
    await run({ _: ['key', 'parallel'], remove: true });
    expect(out).toEqual(['parallel key removed.', expect.stringContaining(`${VAR} is still set in your own environment`)]);
  });
});
