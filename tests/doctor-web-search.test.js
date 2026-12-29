'use strict';

/** Issue 377: doctor's "Web search" row. Every key here is made up. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const { evaluateWebSearch, evaluatePageReader } = require('../src/utils/doctor-web-search-check');
const { makeBaseDeps } = require('./helpers/doctor-base-deps');
const { seedEngineFolder } = require('../scripts/seed-engine-config');

const KEY = 'made-up-key-of-letters';

let dir;
const hermetic = process.env.AMICUS_CONFIG_DIR;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'doctor-search-'));
  process.env.AMICUS_CONFIG_DIR = dir;
});
afterEach(() => {
  jest.restoreAllMocks();
  process.env.AMICUS_CONFIG_DIR = hermetic;
  fs.rmSync(dir, { recursive: true, force: true });
});

/** The row for this environment and this config.json text (undefined: no file). */
function row(env, text) {
  if (text !== undefined) { fs.writeFileSync(path.join(dir, 'config.json'), text); }
  return evaluateWebSearch({ env, getConfigDir: () => dir });
}
const setTo = (value) => JSON.stringify({ webSearch: value });

test.each([
  ['Parallel without a key', {}, undefined, 'Parallel, no key: free, with lower limits'],
  ['a blank variable is no key', { PARALLEL_API_KEY: ' ' }, undefined, 'Parallel, no key: free, with lower limits'],
  ['Parallel with a key', { PARALLEL_API_KEY: KEY }, undefined, 'Parallel, with your key: searches are billed to that Parallel account'],
  ['Exa without a key', { PARALLEL_API_KEY: KEY }, setTo('exa'), 'Exa, no key'],
  ['Exa with a key', { EXA_API_KEY: KEY }, setTo('exa'),
    'Exa, with the EXA_API_KEY from your environment. If a connection drops, the error can show that whole key to the model'],
  ['off in the config', {}, setTo('off'), 'off ("webSearch" is off in the amicus config)'],
  ['off in the environment', { OPENCODE_ENABLE_EXA: '0' }, undefined, 'off (this environment sets the engine\'s search variables to off)'],
])('%s is ok', (_label, env, text, message) => {
  const got = row(env, text);
  expect(got).toEqual({ id: 'web-search', name: 'Web search', status: 'ok', message, hint: null });
  expect(JSON.stringify(got)).not.toContain(KEY.slice(0, 8)); // not even a hint of it
});

// A local provider set up by an earlier version can hold its own key under the search service's name; the engine gets it under another.
// Named mutant "PROVIDERKEYCOUNTS" (doctor-web-search-check.js): look at the environment alone.
// The entry has no address, so amicus skips the provider; its key is still not Parallel's.
test.each([
  ['PARALLEL_API_KEY', 'parallel', 'Parallel, no key: free, with lower limits'],
  ['EXA_API_KEY', 'exa', 'Exa, no key'],
])('a local provider\'s key under %s, in any letter case, is not a search key, and the row says so', (name, webSearch, message) => {
  const text = JSON.stringify({ webSearch, providers: { lab: { apiKeyEnv: name.toLowerCase() } } });
  expect(row({ [name]: KEY }, text)).toMatchObject({ status: 'ok',
    message: `${message}. ${name} is set, but amicus takes it for the key of local provider 'lab' and does not use it for search` });
  expect(row({}, text)).toMatchObject({ status: 'ok', message }); // nothing set: nothing to say
});

// Named mutant "PROBLEMOK" (doctor-web-search-check.js): status 'ok' whatever the problem.
test.each([
  ['not JSON', '{', 'the amicus config could not be read'],
  ['empty', '', 'the amicus config file is empty'],
  ['an unknown value', setTo('google'), 'webSearch in the amicus config must be "parallel", "exa" or "off"'],
])('off because the config is %s: a warning that names the file to fix', (_label, text, problem) => {
  expect(row({}, text)).toMatchObject({ status: 'warn', message: `off: ${problem}`, hint: expect.stringContaining(path.join(dir, 'config.json')) });
});

describe('the Page reader row', () => {
  const reader = (env, doc) => {
    if (doc !== undefined) { fs.writeFileSync(path.join(dir, 'config.json'), typeof doc === 'string' ? doc : JSON.stringify(doc)); }
    return evaluatePageReader({ env, getConfigDir: () => dir });
  };
  const NONE = 'no key: free, with a daily limit';
  const LOCAL = '; off for a council of local models only';
  const BOTH = `Parallel (no key) and Firecrawl (${NONE})`;

  test.each([
    ['nothing set', {}, undefined, `${BOTH}${LOCAL}`],
    ['both keys', { PARALLEL_API_KEY: KEY, FIRECRAWL_API_KEY: KEY }, undefined, `Parallel (your key) and Firecrawl (your key)${LOCAL}`],
    ['a Parallel key, search on Exa', { PARALLEL_API_KEY: KEY }, { webSearch: 'exa' }, `Parallel (your key) and Firecrawl (${NONE})`],
    ['auto, set', {}, { pageReader: 'auto' }, BOTH],
    ['firecrawl only', {}, { pageReader: 'firecrawl' }, `Firecrawl only (${NONE})`],
    ['parallel only', {}, { pageReader: 'parallel' }, 'Parallel only (no key)'],
    ['parallel only with a key', { PARALLEL_API_KEY: KEY }, { webSearch: 'off', pageReader: 'parallel' }, 'Parallel only (your key)'],
    ['off', {}, { pageReader: false }, 'off ("pageReader" is off in the amicus config)'],
    ['following search off', {}, { webSearch: 'off' }, 'off (it follows web search, which is off ("webSearch" is off in the amicus config))'],
  ])('%s is ok', (_label, env, doc, message) => {
    const got = reader(env, doc);
    expect(got).toEqual({ id: 'page-reader', name: 'Page reader', status: 'ok', message, hint: null });
    expect(JSON.stringify(got)).not.toContain(KEY.slice(0, 8));
  });

  test.each([
    ['PARALLEL_API_KEY', { pageReader: 'parallel' }, 'Parallel only (no key)'],
    ['FIRECRAWL_API_KEY', { pageReader: 'auto' }, BOTH],
  ])('a local provider\'s key under %s is not a service key, and the row says so', (name, doc, message) => {
    const got = reader({ [name]: KEY }, { ...doc, providers: { lab: { apiKeyEnv: name } } });
    expect(got.message).toBe(`${message}. ${name} is set, but amicus takes it for the key of local provider 'lab' and does not use it for the page reader`);
  });

  test.each([
    ['a bad value', { pageReader: 'tavily' }, 'pageReader in the amicus config must be "auto", "parallel", "firecrawl" or "off"'],
    ['a broken file', '{', 'the amicus config could not be read'],
  ])('%s: a warning that names the file to fix', (_label, doc, problem) => {
    expect(reader({}, doc)).toMatchObject({ status: 'warn', message: `off: ${problem}`, hint: expect.stringContaining(path.join(dir, 'config.json')) });
  });

  describe('its setting is on, but the engine would start without it', () => {
    const at = (...more) => path.join(dir, ...more);
    const NOT_PREPARED = (folder) => ({ status: 'warn', message: `off: ${folder} is not prepared, and amicus does not prepare it`, hint: expect.stringContaining('needs npm') });
    const prepared = { XDG_CONFIG_HOME: '' };
    beforeEach(() => {
      jest.spyOn(os, 'homedir').mockReturnValue(dir);
      prepared.XDG_CONFIG_HOME = at('ready');
      seedEngineFolder(at('ready', 'opencode'));
    });

    test.each([['1'], ['yes']])('OPENCODE_PURE=%s', (value) => {
      expect(reader({ ...prepared, OPENCODE_PURE: value })).toMatchObject({ status: 'warn', message: 'off: OPENCODE_PURE is set, which turns the engine\'s plugins off' });
    });

    test('a folder is not prepared and AMICUS_ENGINE_PREPARE=0 keeps amicus from doing it', () => {
      expect(reader({ XDG_CONFIG_HOME: at('new'), AMICUS_ENGINE_PREPARE: '0' })).toMatchObject(NOT_PREPARED(at('new', 'opencode')));
    });

    test('a trusted project\'s own folder, which amicus never prepares', () => {
      fs.mkdirSync(at('project', '.git'), { recursive: true });
      fs.mkdirSync(at('project', '.opencode'));
      jest.spyOn(process, 'cwd').mockReturnValue(at('project'));
      expect(reader({ ...prepared, AMICUS_TRUST_PROJECT_CONFIG: '1' })).toMatchObject(NOT_PREPARED(at('project', '.opencode')));
      expect(reader({ XDG_CONFIG_HOME: at('new'), AMICUS_TRUST_PROJECT_CONFIG: '1' })).toMatchObject(NOT_PREPARED(at('project', '.opencode')));
      expect(reader(prepared).status).toBe('ok');
    });

    test('a folder the next run prepares is no warning here; nor is any of this when the reader is off', () => {
      expect(reader({ XDG_CONFIG_HOME: at('new') }).status).toBe('ok');
      expect(reader({ ...prepared, OPENCODE_PURE: '0' }).status).toBe('ok');
      expect(reader({ OPENCODE_PURE: '1' }, { pageReader: 'off' }).status).toBe('ok');
    });
  });
});

test('doctor shows the row, and it asks nothing of the network', async () => {
  const request = jest.spyOn(https, 'request');
  const { runDoctorChecks } = require('../src/cli-handlers-doctor');
  const rows = await runDoctorChecks(makeBaseDeps({ getConfigDir: () => dir }));
  expect(rows.filter((r) => r.id === 'web-search')).toEqual([expect.objectContaining({ name: 'Web search', status: 'ok' })]);
  expect(rows.filter((r) => r.id === 'page-reader')).toEqual([expect.objectContaining({ name: 'Page reader', status: 'ok' })]);
  expect(rows.map((r) => r.id)).toContain('anthropic-base-url');
  expect(request).not.toHaveBeenCalled();
});
