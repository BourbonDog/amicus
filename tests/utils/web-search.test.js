'use strict';

/** The web search setting (#376): which service a run's seats may search, and the engine variables. */

const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  resolveWebSearch, agentsMaySearch, withWebSearchVars, WEB_SEARCH_CONFIG_KEY,
  webSearchNotice, webSearchOffNotice, webSearchRefusal, webSearchKeyNote, heldKeyVars, engineKeyName,
} = require('../../src/utils/web-search');
const { buildCouncilAgents } = require('../../src/council/seat-tools');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'amicus-websearch-'));
const configPath = path.join(dir, 'config.json');
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
beforeEach(() => fs.rmSync(configPath, { recursive: true, force: true }));

const resolve = (env = {}) => resolveWebSearch({ env, configPath });
const writeConfig = (text) => fs.writeFileSync(configPath, text);
const PARALLEL_VARS = { OPENCODE_ENABLE_PARALLEL: '1', OPENCODE_WEBSEARCH_PROVIDER: 'parallel' };
const EXA_VARS = { OPENCODE_ENABLE_EXA: '1', OPENCODE_WEBSEARCH_PROVIDER: 'exa' };
const VALUE_PROBLEM = 'webSearch in the amicus config must be "parallel", "exa" or "off"';
const UNREADABLE = 'the amicus config could not be read';
const EMPTY = 'the amicus config file is empty';
const DEFAULT = { service: 'parallel', source: 'default', vars: { OPENCODE_ENABLE_PARALLEL: '1' }, problem: null };

describe('resolveWebSearch: the config key decides first', () => {
  it('names the key', () => { expect(WEB_SEARCH_CONFIG_KEY).toBe('webSearch'); });

  it.each([
    ['parallel', 'parallel', PARALLEL_VARS],
    [' Parallel ', 'parallel', PARALLEL_VARS],
    ['exa', 'exa', EXA_VARS],
    ['EXA', 'exa', EXA_VARS],
    [false, null, {}],
    ['off', null, {}],
    ['OFF', null, {}],
    [' off ', null, {}],
  ])('%j gives %j with no complaint', (value, service, vars) => {
    writeConfig(JSON.stringify({ webSearch: value }));
    expect(resolve()).toEqual({ service, source: 'config', vars, problem: null });
  });

  it('wins over the search variables in the environment', () => {
    writeConfig('{"webSearch":"off"}');
    expect(resolve({ OPENCODE_ENABLE_EXA: '1' })).toEqual({ service: null, source: 'config', vars: {}, problem: null });
  });

  it.each([['none'], [null], [true], [0], ['false'], [''], [{}]])('%j is off, with a problem', (value) => {
    writeConfig(JSON.stringify({ webSearch: value }));
    expect(resolve()).toEqual({ service: null, source: 'config', vars: {}, problem: VALUE_PROBLEM });
  });

  // Named mutant "BROKENDEFAULTS": treat a parse error as an absent file; these go red.
  it.each([['{"webSearch":"off",}'], ['[]'], ['null'], ['"off"'], ['7']])('a file holding %s is off, not the default', (text) => {
    writeConfig(text);
    expect(resolve()).toEqual({ service: null, source: 'config', vars: {}, problem: UNREADABLE });
  });

  it('a file that is there but cannot be read is off', () => {
    fs.mkdirSync(configPath);
    expect(resolve()).toEqual({ service: null, source: 'config', vars: {}, problem: UNREADABLE });
  });

  // existsSync answers false for any stat error, so it must not be what decides "no file".
  const failing = (code) => ({
    existsSync: () => false,
    readFileSync: () => { throw Object.assign(new Error(code), { code }); },
  });

  // Named mutant "EXISTSFIRST": return null when existsSync is false, before reading; this goes red.
  it.each([['EACCES'], ['EPERM'], ['ELOOP']])('a config that cannot be reached (%s) is off', (code) => {
    expect(resolveWebSearch({ env: {}, configPath, fs: failing(code) }))
      .toEqual({ service: null, source: 'config', vars: {}, problem: UNREADABLE });
  });

  it('only a missing file says nothing', () => {
    expect(resolveWebSearch({ env: {}, configPath, fs: failing('ENOENT') })).toEqual(DEFAULT);
  });

  // Named mutant "EXACTKEYONLY": match the key by its exact spelling alone; both go red.
  it.each([['websearch'], ['WEBSEARCH']])('the key spelled %s counts as the setting', (key) => {
    writeConfig(JSON.stringify({ [key]: 'off' }));
    expect(resolve()).toEqual({ service: null, source: 'config', vars: {}, problem: null });
  });

  it('with several spellings, the exact one decides, else the first', () => {
    writeConfig('{"websearch":"off","webSearch":"exa"}');
    expect(resolve().service).toBe('exa');
    writeConfig('{"WebSearch":"off","websearch":"exa"}');
    expect(resolve().service).toBeNull();
  });

  // A crash can empty a file that said "off". Named mutant "EMPTYDEFAULTS": return null for an empty file; these go red.
  it.each([[''], ['  \n'], ['\ufeff']])('an empty file (%j) is off, not the default', (text) => {
    writeConfig(text);
    expect(resolve()).toEqual({ service: null, source: 'config', vars: {}, problem: EMPTY });
  });

  it.each([['{}'], ['{"other":1}']])('a file holding %j sets nothing: the default', (text) => {
    writeConfig(text);
    expect(resolve()).toEqual(DEFAULT);
  });

  it('with no configPath, reads the amicus config of this process', () => {
    const { getConfigPath } = require('../../src/utils/config');
    fs.mkdirSync(path.dirname(getConfigPath()), { recursive: true });
    fs.writeFileSync(getConfigPath(), '{"webSearch":"off"}');
    try {
      expect(resolveWebSearch({ env: {} }).service).toBeNull();
    } finally { fs.rmSync(getConfigPath()); }
  });
});

describe('resolveWebSearch: the user\'s own search variables are left as they are', () => {
  const P = 'OPENCODE_ENABLE_PARALLEL';
  const E = 'OPENCODE_ENABLE_EXA';
  const W = 'OPENCODE_WEBSEARCH_PROVIDER';
  const X = 'OPENCODE_EXPERIMENTAL';

  // The measured table (engine 1.19.6) without its empty row, then the legacy names and spellings.
  it.each([
    [{ [P]: '1' }, 'parallel'],
    [{ [P]: 'true' }, 'parallel'],
    [{ [E]: '1' }, 'exa'],
    [{ [P]: '0' }, null],
    [{ [P]: 'off' }, null],
    [{ [W]: 'exa', [P]: '1' }, 'exa'],
    [{ [P]: '0', [E]: '1' }, 'exa'],
    [{ OPENCODE_EXPERIMENTAL_PARALLEL: 'yes' }, 'parallel'],
    [{ OPENCODE_EXPERIMENTAL_EXA: 'Y' }, 'exa'],
    [{ OPENCODE_EXPERIMENTAL_PARALLEL: 'no' }, null],
    [{ OPENCODE_EXPERIMENTAL_EXA: 'n' }, null],
    [{ [P]: 'on', [E]: '1' }, 'parallel'],
    [{ [E]: '1', [W]: 'parallel' }, 'parallel'],
    [{ [P]: '0', [W]: 'exa' }, null],
  ])('%j gives %j', (env, service) => {
    expect(resolve({ ...env })).toEqual({ service, source: 'env', vars: {}, problem: null });
  });

  it('OPENCODE_WEBSEARCH_PROVIDER=exa alone enables nothing, so the default runs through Exa', () => {
    expect(resolve({ [W]: 'exa' })).toEqual({ ...DEFAULT, service: 'exa' });
  });

  it('an empty variable counts as not set, so amicus\'s own 1 replaces it', () => {
    expect(resolve({ [P]: '' })).toEqual(DEFAULT);
    expect(resolve({ [E]: '' })).toEqual(DEFAULT);
  });

  // The engine's broad switch turns its search on (measured: Exa), but nobody chose search by setting it, so an
  // all-local run (seat-web-search.js) must still see the default. Named mutant "EXPERIMENTALCHOOSES": source 'env'.
  it.each([
    [{ [X]: '1' }, 'exa'],
    [{ [X]: 'ON' }, 'exa'],
    [{ [X]: '1', [W]: 'parallel' }, 'parallel'],
    [{ [X]: '1', [P]: '0' }, 'exa'],
  ])('%j searches with %j, but is not the user choosing search', (env, service) => {
    expect(resolve({ ...env })).toEqual({ service, source: 'default', vars: {}, problem: null });
  });

  it('OPENCODE_EXPERIMENTAL beside a search variable that is on: the variable is the choice', () => {
    expect(resolve({ [X]: '1', [P]: '1' })).toEqual({ service: 'parallel', source: 'env', vars: {}, problem: null });
  });

  it('OPENCODE_EXPERIMENTAL off is not a search setting', () => {
    expect(resolve({ [X]: '0' })).toEqual(DEFAULT);
  });

  it('nothing set: Parallel', () => { expect(resolve()).toEqual(DEFAULT); });
});

const HELD = (id, variable = 'PARALLEL_API_KEY', service = 'Parallel') => `local provider '${id}' keeps its key in ${variable}, which the engine reads as the ${service} search key, so that key would go to ${service} with each search. ` +
  `To give it a name of its own, run: amicus key ${id} --remove, then: amicus key ${id} <its key>`;

// Issue 377, review F1: the engine would send such a provider's token to the search service.
describe('resolveWebSearch: a local provider keeps its key in the variable of the service', () => {
  const provider = (apiKeyEnv, more = {}) => writeConfig(JSON.stringify({ providers: { ollama: { baseURL: 'x' }, broken: null, lab: { apiKeyEnv } }, ...more }));
  // Named mutant "HELDSEARCHES": return the choice without asking keyHolder; every row goes red.
  it.each([
    ['the default', 'PARALLEL_API_KEY', {}, {}, 'default', HELD('lab')],
    ['the config', 'PARALLEL_API_KEY', { webSearch: 'parallel' }, {}, 'config', HELD('lab')],
    ['the environment', 'PARALLEL_API_KEY', {}, { OPENCODE_ENABLE_PARALLEL: '1' }, 'env', HELD('lab')],
    ['the config, Exa', 'EXA_API_KEY', { webSearch: 'exa' }, {}, 'config', HELD('lab', 'EXA_API_KEY', 'Exa')],
    ['the environment, Exa', 'EXA_API_KEY', {}, { OPENCODE_ENABLE_EXA: '1' }, 'env', HELD('lab', 'EXA_API_KEY', 'Exa')],
    ['the default through Exa', 'EXA_API_KEY', {}, { OPENCODE_WEBSEARCH_PROVIDER: 'exa' }, 'default', HELD('lab', 'EXA_API_KEY', 'Exa')],
    ['Windows reads any case as the same variable', 'parallel_api_key', {}, {}, 'default', HELD('lab')],
  ])('%s chooses it: off, saying which provider and how to fix it', (_label, name, more, env, source, problem) => {
    provider(name, more);
    expect(resolve(env)).toEqual({ service: null, source, vars: {}, problem, held: true });
  });

  it('the other service, and a provider with a name of its own, are not affected', () => {
    provider('EXA_API_KEY');
    expect(resolve()).toEqual(DEFAULT);
    provider('LAB_API_KEY', { webSearch: 'exa' });
    expect(resolve().service).toBe('exa');
  });

  it('a setting that is off stays plainly off', () => {
    provider('PARALLEL_API_KEY', { webSearch: 'off' });
    expect(resolve()).toEqual({ service: null, source: 'config', vars: {}, problem: null });
  });

  it('the config file is read once', () => {
    provider('PARALLEL_API_KEY');
    const readFileSync = jest.fn(fs.readFileSync);
    resolveWebSearch({ env: {}, configPath, fs: { readFileSync } });
    expect(readFileSync).toHaveBeenCalledTimes(1);
  });

  it('the refusal of a typed websearch does not send the user to the setting', () => {
    provider('PARALLEL_API_KEY');
    expect(webSearchRefusal(resolve(), 'C:/c.json')).toBe(`--tools websearch: web search is off (${HELD('lab')}); nothing was launched.`);
  });

  it('heldKeyVars moves the key to a name no search service reads, for the engine spawn alone', () => {
    const env = { PARALLEL_API_KEY: 'fake-lab', EXA_API_KEY: 'fake-exa' };
    expect(heldKeyVars({ lab: { apiKeyEnv: 'LAB_API_KEY' } }, env)).toEqual({});
    const vars = heldKeyVars({ lab: { apiKeyEnv: 'PARALLEL_API_KEY' } }, env);
    expect(withWebSearchVars(vars, () => ({ ...env }), env)).toStrictEqual({ [engineKeyName('PARALLEL_API_KEY')]: 'fake-lab', EXA_API_KEY: 'fake-exa' });
    expect(env).toStrictEqual({ PARALLEL_API_KEY: 'fake-lab', EXA_API_KEY: 'fake-exa' });
    expect(engineKeyName('LAB_API_KEY')).toBe('LAB_API_KEY');
  });
});

describe('agentsMaySearch', () => {
  it('is true only when some agent has the websearch tool', () => {
    expect(agentsMaySearch(buildCouncilAgents({ tools: ['webfetch', 'websearch'] }))).toBe(true);
    expect(agentsMaySearch(buildCouncilAgents({ tools: ['webfetch'] }))).toBe(false);
    expect(agentsMaySearch(undefined)).toBe(false);
  });
});

describe('withWebSearchVars', () => {
  const vars = { A: '1', B: '2' };

  it('sets the variables for the call and restores absent as absent, present as it was', () => {
    const env = { B: '' };
    const out = withWebSearchVars(vars, () => ({ ...env }), env);
    expect(out).toEqual({ A: '1', B: '2' });
    expect(env).toStrictEqual({ B: '' });
  });

  it('restores when fn throws', () => {
    const env = { B: 'x' };
    expect(() => withWebSearchVars(vars, () => { throw new Error('boom'); }, env)).toThrow('boom');
    expect(env).toStrictEqual({ B: 'x' });
  });

  it('restores before a returned promise settles', () => {
    const env = {};
    const promise = Promise.resolve(3);
    expect(withWebSearchVars(vars, () => promise, env)).toBe(promise);
    expect(env).toStrictEqual({});
  });

  it('with no variables, leaves the environment alone', () => {
    const env = { A: 'mine' };
    expect(withWebSearchVars({}, () => env.A, env)).toBe('mine');
    expect(env).toStrictEqual({ A: 'mine' });
  });
});

describe('the sentences', () => {
  it('the notice names the service, what is sent, and how to turn it off', () => {
    expect(webSearchNotice('parallel', 'C:/c.json')).toBe('Notice: seats can search the web through Parallel (search.parallel.ai). Their search queries, which can quote your briefing or files they read, go there with a session id and the model\'s name. To turn web search off, set "webSearch": "off" in C:/c.json.');
    expect(webSearchNotice('exa', 'C:/c.json')).toBe('Notice: seats can search the web through Exa (mcp.exa.ai). Their search queries, which can quote your briefing or files they read, go there. To turn web search off, set "webSearch": "off" in C:/c.json.');
    expect(webSearchOffNotice('why')).toBe('Notice: web search is off for this run: why.');
  });

  it.each([
    [{ service: 'parallel', source: 'default' }, 'Council searches now use this key and are billed to that Parallel account.'],
    [{ service: 'exa', source: 'env' }, 'The key is saved, but council searches do not use it: they go to Exa. To use it there, set "webSearch": "parallel" in C:/c.json.'],
    [{ service: null, source: 'config', problem: VALUE_PROBLEM }, `The key is saved, but council searches do not use it: web search is off (${VALUE_PROBLEM}). To use it there, set "webSearch": "parallel" in C:/c.json.`],
    [{ service: null, source: 'env', problem: null }, 'The key is saved, but council searches do not use it: web search is off (this environment sets the engine\'s search variables to off). To use it there, set "webSearch": "parallel" in C:/c.json.'],
  ])('what a just-saved Parallel key does under %j', (resolved, note) => {
    expect(webSearchKeyNote(resolved, 'C:/c.json')).toBe(note);
  });

  it.each([
    [{ source: 'config', problem: VALUE_PROBLEM }, VALUE_PROBLEM],
    [{ source: 'config', problem: null }, '"webSearch" is off in the amicus config'],
    [{ source: 'env', problem: null }, 'this environment sets the engine\'s search variables to off'],
  ])('the refusal for %j says why', (resolved, why) => {
    expect(webSearchRefusal(resolved, 'C:/c.json')).toBe(`--tools websearch: web search is off (${why}); nothing was launched. To turn it on, set "webSearch": "parallel" or "exa" in C:/c.json`);
  });
});
