// tests/council/web-search-default.test.js
'use strict';

/**
 * #376/#375: which council seats may search the web, what the run says about it (one notice line, both doors) and what
 * run.json records. The service itself comes from src/utils/web-search.js; this file is about the council's use of it
 * (src/council/seat-web-search.js, run-seat-tools.js, tree-fallback.js, mcp-council-run.js).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const Ajv2020 = require('ajv/dist/2020');
const { runCouncil } = require('../../src/council/run');
const { seatToolsGate } = require('../../src/council/tree-fallback');
const { preflightSeatTools, validateSeatToolsAgainstEngine } = require('../../src/council/run-seat-tools');
const { hasHostedModel, settleWebSearch, mcpWebSearch } = require('../../src/council/seat-web-search');
const { pageReaderNotice, pageReaderOffNotice } = require('../../src/utils/page-reader-setting');
const { resolveWebSearch } = require('../../src/utils/web-search');
const st = require('../../src/council/seat-tools');
const { handleCouncilRunTool } = require('../../src/mcp-council-run');
const { getConfigPath } = require('../../src/utils/config');
const { webSearchNotice, webSearchOffNotice, webSearchRefusal } = require('../../src/utils/web-search');
const { startServer } = require('../../src/opencode-client');
const fakes = require('./helpers/fake-launchers');

const OLLAMA = { ollama: { type: 'openai-compatible', baseURL: 'http://127.0.0.1:11434/v1' } };
/** The fake bench's own names, every one pointing at a local model. */
const LOCAL_ALIASES = { gemini: 'ollama/a', gpt: 'ollama/b', qwen: 'ollama/c', deepseek: 'ollama/d' };
const ALL_LOCAL = { providers: OLLAMA, aliases: LOCAL_ALIASES };
const PARALLEL = () => webSearchNotice('parallel', getConfigPath());
const READER = (setting = 'auto') => pageReaderNotice(setting, getConfigPath());
/** The MCP tool's one block when search and the page reader are both on. */
const BOTH = () => `${PARALLEL()}\n${READER()}`;

let tmp; let errs;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'web-search-default-'));
  errs = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
});
afterEach(() => {
  errs.mockRestore();
  fs.rmSync(getConfigPath(), { force: true });
  delete process.env.OPENCODE_ENABLE_EXA;
  delete process.env.OPENCODE_ENABLE_PARALLEL;
  delete process.env.OPENCODE_EXPERIMENTAL;
  fs.rmSync(tmp, { recursive: true, force: true });
});

const writeConfig = (c) => fs.writeFileSync(getConfigPath(), typeof c === 'string' ? c : JSON.stringify(c));
/** Every stderr line about web search, in order. */
const said = () => errs.mock.calls.map((c) => String(c[0])).join('').split('\n').filter((l) => /search the web|web search/.test(l));

/** A run through the whole council with scripted legs. */
async function council(extra = {}, more = {}) {
  const script = fakes.happyScript();
  if (extra.intent === 'task') {
    script['abc123-ch1'] = () => fakes.okWave([fakes.mkLeg('deepseek', 'Synthesis.\n\nANSWER: Converged', 'complete', 0.03)]);
  }
  const launchers = fakes.scriptedLaunchers(script);
  const { exitCode, run } = await runCouncil(fakes.baseOptions(tmp, extra),
    { launchers, appendRunFn: () => {}, statsFn: () => [], installSignalAbortFn: () => () => {}, listEngineToolIdsFn: async () => ['webfetch', 'websearch'], ...more });
  return { exitCode, run, calls: launchers.calls };
}

describe('the pure tool policy', () => {
  test('defaultToolsFor: websearch joins the task default only when search is on', () => {
    expect(st.defaultToolsFor('task', { webSearch: true })).toEqual(['webfetch', 'websearch']);
    expect(st.defaultToolsFor('task')).toEqual(['webfetch']);
    expect(st.defaultToolsFor(undefined, { webSearch: true })).toEqual([]);
  });

  test('resolveSeatTools passes webSearch on, and the declared-id check covers both ids', () => {
    expect(st.resolveSeatTools({ intent: 'task', webSearch: true })).toEqual({ ok: true, tools: ['webfetch', 'websearch'], local: false });
    expect(st.resolveSeatTools({ intent: undefined, webSearch: true })).toEqual({ ok: true, tools: [], local: false });
    const r = st.resolveSeatTools({ intent: 'task', webSearch: true, declaredIds: ['webfetch'] });
    expect(r).toMatchObject({ ok: false, code: 'BAD_ARGS' });
    expect(r.message).toContain('does not declare websearch');
  });

  test('the seat sentence says to search first only when the seat has both tools', () => {
    const base = (tools) => `Your tools: ${tools}. You have no others — do not attempt to read files, search directories, `
      + 'or run commands; if research is incomplete, say so in the deliverable rather than leave it unwritten.';
    expect(st.seatToolsSentence(['webfetch', 'websearch'], 'answer'))
      .toBe(`${base('webfetch, websearch')} Search before you fetch; do not guess web addresses.`);
    expect(st.seatToolsSentence(['webfetch'], 'answer')).toBe(base('webfetch'));
    expect(st.seatToolsSentence(['websearch'], 'answer')).toBe(base('websearch'));
    expect(st.seatToolsSentence(['webfetch', 'websearch'], 'answer', { agent: 'Plan' })).not.toContain('Search before');
  });
});

describe('a task run', () => {
  test('nothing set: both tools, the service recorded, one notice', async () => {
    const { exitCode, run, calls } = await council({ intent: 'task' });
    expect(exitCode).toBe(0);
    expect(run.seatTools).toEqual(['webfetch', 'websearch']);
    expect(run.webSearch).toBe('parallel');
    expect(calls[0].prompt).toContain('Search before you fetch; do not guess web addresses.');
    expect(said()).toEqual([PARALLEL()]);
  });

  test('the user\'s own Exa variable: Exa is recorded and named', async () => {
    process.env.OPENCODE_ENABLE_EXA = '1';
    const { run } = await council({ intent: 'task' });
    expect(run.webSearch).toBe('exa');
    expect(said()).toEqual([webSearchNotice('exa', getConfigPath())]);
  });

  test.each([
    ['the config says off', () => writeConfig({ webSearch: 'off' })],
    ['the environment says off', () => { process.env.OPENCODE_ENABLE_PARALLEL = '0'; }],
  ])('%s: webfetch alone, no notice, no record', async (_name, arrange) => {
    arrange();
    const { exitCode, run } = await council({ intent: 'task' });
    expect(exitCode).toBe(0);
    expect(run.seatTools).toEqual(['webfetch']);
    expect(run).not.toHaveProperty('webSearch');
    expect(said()).toEqual([]);
  });

  test('a broken config file: webfetch alone and the off notice, never the default', async () => {
    writeConfig('{ "webSearch": "off", }');
    const { run } = await council({ intent: 'task' });
    expect(run.seatTools).toEqual(['webfetch']);
    expect(run).not.toHaveProperty('webSearch');
    expect(said()).toEqual([webSearchOffNotice('the amicus config could not be read')]);
  });

  // Named mutant "AGENTSEARCHES": resolve the setting for an --agent run too in run-seat-tools.js.
  test('--agent Plan: no tools, no notice (a broken config included), no record', async () => {
    writeConfig('{ "webSearch": "off", }');
    const { exitCode, run } = await council({ intent: 'task', agent: 'Plan' });
    expect(exitCode).toBe(0);
    expect(run).not.toHaveProperty('seatTools');
    expect(run).not.toHaveProperty('webSearch');
    expect(said()).toEqual([]);
    expect(preflightSeatTools({ intent: 'task', agent: 'Plan', runDir: tmp, project: tmp }).webSearch).toBeNull();
  });
});

describe('a review run', () => {
  test('gets no search, no notice and no record, a broken config included', async () => {
    const { exitCode, run } = await council();
    expect(exitCode).toBe(0);
    expect(run).not.toHaveProperty('seatTools');
    expect(run).not.toHaveProperty('webSearch');
    writeConfig('{ broken');
    fs.rmSync(path.join(tmp, 'council-abc123'), { recursive: true, force: true });
    await council();
    expect(said()).toEqual([]);
  });

  test('typed websearch with search on: allowed, recorded, announced', async () => {
    const { exitCode, run } = await council({ tools: ['WebSearch'] });
    expect(exitCode).toBe(0);
    expect(run.seatTools).toEqual(['websearch']);
    expect(run.webSearch).toBe('parallel');
    expect(said()).toEqual([PARALLEL()]);
  });
});

// Named mutant "TYPEDUNREFUSED": drop the refusal line in run-seat-tools.js.
describe('typed websearch while search is off is refused before any engine starts', () => {
  test.each([
    ['task', 'off in the config', { webSearch: 'off' }, { source: 'config', problem: null }],
    [undefined, 'off in the config', { webSearch: false }, { source: 'config', problem: null }],
    ['task', 'an unknown setting', { webSearch: 'none' }, { source: 'config', problem: 'webSearch in the amicus config must be "parallel", "exa" or "off"' }],
    [undefined, 'a broken file', '{ "webSearch": "exa", }', { source: 'config', problem: 'the amicus config could not be read' }],
    ['task', 'off in the environment', null, { source: 'env', problem: null }],
  ])('intent %s, %s', async (intent, _name, config, resolved) => {
    if (config) { writeConfig(config); } else { process.env.OPENCODE_ENABLE_PARALLEL = '0'; }
    const startOpenCodeServerFn = jest.fn();
    const { exitCode, run, calls } = await council({ tools: ['websearch'], ...(intent ? { intent } : {}) }, { launchers: undefined, startOpenCodeServerFn });
    expect(exitCode).toBe(1);
    expect(run.error).toEqual({ code: 'BAD_ARGS', message: `Error: ${webSearchRefusal(resolved, getConfigPath())}`, reason: 'web search is off' });
    expect(startOpenCodeServerFn).not.toHaveBeenCalled();
    expect(calls).toHaveLength(0);
    expect(run).not.toHaveProperty('webSearch');
    expect(said()).toEqual([]);
  });
});

// README.md and PRIVACY.md promise that a council that is local end to end runs offline, so the DEFAULT may not add a
// third party to one. The user's own choice (the setting, a variable, a typed websearch) still does.
// Named mutant "LOCALSEARCHES": make `offline` false in seat-web-search.js.
describe('a task run whose models are all local', () => {
  const offline = async (extra) => {
    const { exitCode, run } = await council({ intent: 'task', ...extra });
    expect(exitCode).toBe(0);
    expect(run.seatTools).toEqual(['webfetch']);
    expect(run).not.toHaveProperty('webSearch');
    expect(said()).toEqual([]);
  };
  const searches = async (extra) => {
    const { exitCode, run } = await council({ intent: 'task', ...extra });
    expect(exitCode).toBe(0);
    expect(run.seatTools).toEqual(['webfetch', 'websearch']);
    expect(run.webSearch).toBe('parallel');
    expect(said()).toEqual([PARALLEL()]);
  };

  test('by default: webfetch alone, no notice, no record', async () => { writeConfig(ALL_LOCAL); await offline(); });
  test('the config names a service: search is on', async () => { writeConfig({ ...ALL_LOCAL, webSearch: 'parallel' }); await searches(); });
  test('the environment names a service: search is on', async () => {
    writeConfig(ALL_LOCAL); process.env.OPENCODE_ENABLE_PARALLEL = '1'; await searches();
  });
  test('the engine\'s broad experimental switch is not a choice of search: off', async () => {
    writeConfig(ALL_LOCAL); process.env.OPENCODE_EXPERIMENTAL = '1'; await offline();
  });
  test('a run settled as not searching carries no search variables', () => {
    writeConfig(ALL_LOCAL);
    expect(settleWebSearch({ models: ['ollama/a', 'ollama/b'], chair: 'ollama/c' }))
      .toEqual({ service: null, problem: null, vars: {}, pageReader: null, pageReaderProblem: null });
  });
  test('typed websearch: search is on', async () => { writeConfig(ALL_LOCAL); await searches({ tools: ['websearch'] }); });
  test('one hosted chair with local seats: search is on', async () => {
    writeConfig({ ...ALL_LOCAL, aliases: { ...LOCAL_ALIASES, deepseek: 'deepseek/deepseek-v4-pro' } }); await searches();
  });
  test('a chair that cannot be resolved does not count as hosted: off', async () => { writeConfig(ALL_LOCAL); await offline({ chair: 'no-such-alias' }); });

  // Named mutant "ANYVENDORHOSTED": in seat-web-search.js, end `isHosted` with `return true`.
  test.each([
    ['a provider that is not configured', 'lmstudio/foo'],
    ['a misspelled one', 'ollma/a'],
    ['a vendor nobody knows', 'nosuch/model'],
    ['a configured entry amicus skips as invalid', 'broken/x'],
  ])('%s does not count as hosted: off', async (_name, chair) => {
    writeConfig({ ...ALL_LOCAL, providers: { ...OLLAMA, broken: { type: 'nonsense' } } });
    expect(hasHostedModel({ models: ['ollama/a', 'ollama/b'], chair })).toBe(false);
    await offline({ chair });
  });

  // Named mutant "EVIDENCETHROWS": rethrow from the catch in seat-web-search.js :: hasHostedModel.
  test('evidence that cannot be read is no evidence: no default search and no exception', () => {
    const hosted = { models: ['gemini', 'gpt'], chair: 'deepseek' };
    expect(hasHostedModel(hosted)).toBe(true);
    jest.isolateModules(() => {
      jest.doMock('../../src/utils/config', () => ({
        ...jest.requireActual('../../src/utils/config'), loadConfig: () => { throw new Error('unreadable'); },
      }));
      try {
        expect(require('../../src/council/seat-web-search').settleWebSearch(hosted).service).toBeNull();
      } finally { jest.dontMock('../../src/utils/config'); }
    });
  });

  test('a bare vendor with no direct route counts when the shipped list or the cached catalog has it on OpenRouter', () => {
    writeConfig({ providers: { ...OLLAMA, deepseek: { type: 'nonsense' } } });
    const local = { models: ['ollama/a', 'ollama/b'] };
    expect(hasHostedModel({ ...local, chair: 'qwen/qwen3.8-max-0902' })).toBe(true);
    expect(hasHostedModel({ ...local, chair: 'deepseek/deepseek-v4-pro' })).toBe(false); // named in config.providers
    expect(hasHostedModel({ ...local, chair: 'openrouter/ollama/a' })).toBe(false);
    expect(hasHostedModel({ ...local, chair: 'cohere/command' })).toBe(false);
    const { catalogPath } = require('../../src/utils/model-catalog');
    // A row cached for a local provider since removed is no evidence of a hosted one.
    fs.writeFileSync(catalogPath(), JSON.stringify({ models: [{ id: 'openrouter/cohere/command' }, { id: 'lmstudio/foo' }, null] }));
    try {
      expect(hasHostedModel({ ...local, chair: 'cohere/command' })).toBe(true);
      expect(hasHostedModel({ ...local, chair: 'lmstudio/foo' })).toBe(false);
    } finally { fs.rmSync(catalogPath(), { force: true }); }
  });

  test('hasHostedModel: bench, critic and chair, as aliases or full ids', () => {
    writeConfig({ providers: OLLAMA, aliases: { mine: 'ollama/a', emptied: null, gemini: null } });
    const local = { models: ['mine', ' ollama/b '], critic: null, chair: 'ollama/c' };
    expect(hasHostedModel(local)).toBe(false);
    expect(hasHostedModel({ ...local, models: ['mine', 'gpt'] })).toBe(true);
    expect(hasHostedModel({ ...local, critic: 'openrouter/qwen/qwen3' })).toBe(true);
    expect(hasHostedModel({ ...local, chair: ' gpt ' })).toBe(true);
    for (const chair of ['emptied', 'gemini', 'toString', 'openai/', 'openrouter/openai', '', undefined, 7]) {
      expect(hasHostedModel({ ...local, chair })).toBe(false);
    }
  });
});

describe('the gate, with the search variables each engine is spawned with', () => {
  const DENY = { permission: '*', pattern: '*', action: 'deny' };
  const harness = (extra, listIds) => {
    const servers = [];
    const spawned = [];
    const o = { runId: 'r1', runDir: path.join(tmp, 'run'), project: tmp, models: ['gemini', 'gpt'], chair: 'deepseek', ...extra };
    const granted = () => Object.keys(servers[servers.length - 1]['council-seat'].tools).filter((id) => id !== '*');
    const deps = {
      startOpenCodeServerFn: async (_mcp, options) => {
        servers.push(options.agents);
        // The real startServer up to the spawn, which only notes the variables it was given.
        await startServer({ ...options, _hasOpencodeBinary: () => true, _prepareEngine: async () => {}, _createClient: () => ({}),
          _createOpencodeServer: async () => {
            spawned.push(Object.fromEntries(Object.entries(process.env).filter(([k]) => /^OPENCODE_.*(PARALLEL|EXA|WEBSEARCH)/.test(k))));
            return { url: 'http://127.0.0.1:1', close: () => {} };
          } });
        return { client: {}, server: { url: 'http://127.0.0.1:1', goPid: 1, close: async () => {} } };
      },
      resolveRouteFn: async ({ model }) => ({ kind: 'resolved', executableId: `openrouter/x/${model}` }),
      statsFn: () => [],
      listEngineToolIdsFn: listIds,
      listEngineAgentsFn: async () => [
        { name: 'council-seat', mode: 'primary', permission: [DENY, ...granted().map((id) => ({ permission: id, pattern: '*', action: 'allow' }))] },
        { name: 'council-support', mode: 'primary', permission: [DENY] },
      ],
    };
    return { o, deps, servers, spawned };
  };
  const quiet = { note: () => {} };

  test('a review run registers a seat agent without websearch; a task run registers it for the seat only', async () => {
    const review = harness({}, async () => ['webfetch', 'websearch']);
    expect((await seatToolsGate(review.o, review.deps, quiet)).error).toBeNull();
    expect(review.servers[0]['council-seat'].tools).toEqual({ '*': false });
    expect(review.spawned).toEqual([{}]);
    const task = harness({ intent: 'task' }, async () => ['webfetch', 'websearch']);
    expect((await seatToolsGate(task.o, task.deps, quiet)).error).toBeNull();
    expect(task.o.webSearch).toEqual({ service: 'parallel', problem: null, pageReader: 'auto', pageReaderProblem: null,
      vars: { OPENCODE_ENABLE_PARALLEL: '1', AMICUS_PAGE_READER: 'auto' } });
    expect(task.spawned).toEqual([{ OPENCODE_ENABLE_PARALLEL: '1' }]);
    expect(task.servers[0]['council-seat'].tools).toEqual({ '*': false, webfetch: true, websearch: true });
    expect(task.servers[0]['council-support'].tools).toEqual({ '*': false });
  });

  // Named mutant "NOTICEBEFOREDOOR": say the line in gateBody without the `!gate.error` test.
  test('a refused gate says nothing about search', async () => {
    const { o, deps } = harness({ intent: 'task' }, async () => ['webfetch']);
    const gate = await seatToolsGate(o, deps, quiet);
    expect(gate.error.message).toContain('does not declare websearch');
    expect(said()).toEqual([]);
  });

  // Named mutants "SETTINGREREAD": drop `o.webSearch ||` in run-seat-tools.js; "SHAREDVARSDROPPED": drop `webSearchVars`
  // in run-server.js.
  test.each(['exa', 'off'])('a gate that restarts after the setting changed to %s keeps the service it settled, and says the line once', async (changed) => {
    const snap = fs.mkdtempSync(path.join(os.tmpdir(), 'web-search-snap-'));
    try {
      let asked = 0;
      const { o, deps, servers, spawned } = harness({
        project: path.join(tmp, 'proj'), tools: ['websearch'], treeJudges: false,
        tree: { dir: snap, source: 'working-tree', scope: 'tracked', files: 1, bytes: 1, withheld: {}, defaulted: true, release: () => {} },
      }, async () => {
        asked += 1;
        if (asked > 1) { return ['websearch']; }
        writeConfig({ webSearch: changed });
        return null;
      });
      expect((await seatToolsGate(o, deps, quiet)).error).toBeNull();
      expect(servers).toHaveLength(2);
      expect(spawned).toEqual([{ OPENCODE_ENABLE_PARALLEL: '1' }, { OPENCODE_ENABLE_PARALLEL: '1' }]);
      expect(o.webSearch.service).toBe('parallel');
      expect(said()).toEqual([PARALLEL()]);
    } finally { fs.rmSync(snap, { recursive: true, force: true }); }
  });

  // Named mutant "GATEBLIND": drop `webSearch` from the second resolveSeatTools call in run-seat-tools.js.
  test('the engine check asks about websearch from the settled value, not a second read of the config', async () => {
    writeConfig({ webSearch: 'off' });
    const o = { intent: 'task', seatTools: ['webfetch', 'websearch'], webSearch: { service: 'parallel', problem: null }, project: tmp };
    const { error } = await validateSeatToolsAgainstEngine(o, null, { launchers: {}, listEngineToolIdsFn: async () => ['webfetch'] });
    expect(error.message).toContain('does not declare websearch');
  });
});

describe('the MCP door', () => {
  const call = async (extra = {}) => {
    const briefingFile = path.join(tmp, 'briefing.md');
    fs.writeFileSync(briefingFile, 'Do this.');
    const spawned = [];
    const res = await handleCouncilRunTool({ briefingFile, models: ['gemini', 'gpt', 'qwen'], ...extra }, tmp,
      { spawnFn: (args) => { spawned.push(args); }, clientName: 'cowork' });
    return { res, spawned, lines: res.content.map((c) => c.text).filter((t) => t.startsWith('Notice:') && /search/.test(t)) };
  };

  test('a task run carries the notice once, as its own content block', async () => {
    const { res, spawned, lines } = await call({ intent: 'task' });
    expect(res.isError).toBeUndefined();
    expect(spawned).toHaveLength(1);
    expect(spawned[0]).not.toContain('--tools');
    expect(lines).toEqual([BOTH()]);
  });

  test('a review run says nothing; with typed websearch it carries the line', async () => {
    expect((await call()).lines).toEqual([]);
    expect((await call({ intent: 'review', tools: ['websearch'] })).lines).toEqual([PARALLEL()]);
  });

  test('off, a broken config, --agent: silence, the off notice, silence', async () => {
    writeConfig({ webSearch: 'off' });
    expect((await call({ intent: 'task' })).lines).toEqual([]);
    writeConfig('{ broken');
    expect((await call({ intent: 'task' })).lines).toEqual([webSearchOffNotice('the amicus config could not be read')]);
    expect((await call({ intent: 'task', agent: 'Plan' })).lines).toEqual([]);
  });

  test('typed websearch while search is off is refused in MCP words, with nothing spawned or written', async () => {
    writeConfig({ webSearch: 'off' });
    const { res, spawned } = await call({ tools: ['websearch'] });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toBe(webSearchRefusal({ source: 'config', problem: null }, getConfigPath()).replace('--tools', 'tools'));
    expect(spawned).toHaveLength(0);
    expect(fs.readdirSync(tmp)).toEqual(['briefing.md']);
  });

  test('an all-local council says nothing, a saved preset included; one hosted chair brings the line back', async () => {
    writeConfig({ ...ALL_LOCAL, councils: { home: ['gemini', 'gpt'] } });
    expect((await call({ intent: 'task' })).lines).toEqual([]);
    expect((await call({ intent: 'task', models: undefined, council: 'home' })).lines).toEqual([]);
    expect((await call({ intent: 'task', models: undefined, council: 'home', chair: 'opus' })).lines).toEqual([BOTH()]);
  });
});

test('the run schema takes the two services and nothing else', () => {
  const schema = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'schemas', 'council-run.schema.json'), 'utf-8'));
  const validate = new Ajv2020({ strict: false }).compile({ ...schema, required: [] });
  expect(validate({ webSearch: 'parallel' })).toBe(true);
  expect(validate({ webSearch: 'exa' })).toBe(true);
  expect(validate({ webSearch: 'google' })).toBe(false);
});

// Issue 377, second half: the backup page reader's setting, through both doors.
describe('the page reader', () => {
  const task = async (config, extra = {}) => {
    if (config) { writeConfig(config); }
    const { exitCode, run } = await council({ intent: 'task', ...extra });
    expect(exitCode).toBe(0);
    const told = errs.mock.calls.map((c) => String(c[0])).join('').split('\n').filter((l) => /page reader|seat opens fails/.test(l));
    return { run, told };
  };
  const door = (extra = {}) => mcpWebSearch({ intent: 'task', tools: [], models: ['gemini', 'gpt'], chair: 'deepseek', ...extra }).line;
  const readerLines = (line) => (line || '').split('\n').filter((l) => /page reader|seat opens fails/.test(l));

  test('the notice names who gets the address, and only the reader that was chosen', () => {
    expect(pageReaderNotice('auto', 'C')).toBe('Notice: when a page a seat opens fails, is nearly empty or is a PDF, its address goes to '
      + 'Parallel (search.parallel.ai) and Firecrawl (mcp.firecrawl.dev), which return the text. To turn this off, set "pageReader": "off" in C.');
    expect(pageReaderNotice('parallel', 'C')).toContain('goes to Parallel (search.parallel.ai), which returns the text.');
    expect(pageReaderNotice('parallel', 'C')).not.toContain('Firecrawl');
    expect(pageReaderNotice('firecrawl', 'C')).not.toContain('Parallel');
  });

  test.each([
    ['nothing set', null, 'auto'],
    ['auto with search off', { webSearch: 'off', pageReader: 'auto' }, 'auto'],
    ['parallel', { pageReader: 'parallel' }, 'parallel'],
    ['firecrawl with search off', { webSearch: 'off', pageReader: 'firecrawl' }, 'firecrawl'],
    ['an explicit value on an all-local council', { ...ALL_LOCAL, pageReader: 'auto' }, 'auto'],
  ])('%s: recorded, announced once, and in the engine variables', async (_label, config, setting) => {
    const { run, told } = await task(config);
    expect(run.pageReader).toBe(setting);
    expect(told).toEqual([READER(setting)]);
    expect(readerLines(door())).toEqual([READER(setting)]);
    expect(settleWebSearch({ models: ['gemini', 'gpt'], chair: 'deepseek' }).vars.AMICUS_PAGE_READER).toBe(setting);
  });

  test.each([
    ['off', { pageReader: 'off' }],
    ['false', { pageReader: false }],
    ['webSearch off, pageReader unset', { webSearch: 'off' }],
    ['an all-local council', ALL_LOCAL],
    ['a config that cannot be read', '{ "pageReader": "auto", }'],
    ['an empty config file', ''],
  ])('%s: no record, no line, no variable', async (_label, config) => {
    writeConfig(config);
    const { run, told } = await task(null);
    expect(run).not.toHaveProperty('pageReader');
    expect(told).toEqual([]);
    expect(readerLines(door())).toEqual([]);
    expect(settleWebSearch({ models: ['ollama/a'], chair: 'ollama/c' }).vars).not.toHaveProperty('AMICUS_PAGE_READER');
  });

  test('a bad value turns it off and both doors say so', async () => {
    const line = pageReaderOffNotice('pageReader in the amicus config must be "auto", "parallel", "firecrawl" or "off"');
    expect(line.startsWith('Notice: the page reader is off for this run: ')).toBe(true);
    const { run, told } = await task({ pageReader: 'tavily' });
    expect(run).not.toHaveProperty('pageReader');
    expect(told).toEqual([line]);
    expect(door()).toBe(`${PARALLEL()}\n${line}`);
  });

  // Named mutant "READERWITHOUTFETCH" (seat-web-search.js): drop the webfetch test in seatReader.
  test('seats without webfetch: no record and no line, whatever the setting', async () => {
    writeConfig({ pageReader: 'auto' });
    const { run } = await council();
    expect(run).not.toHaveProperty('pageReader');
    expect(said().join()).not.toContain('seat opens');
    expect(door({ intent: undefined })).toBeNull();
    writeConfig({ pageReader: 'tavily' });
    expect(door({ intent: 'review', tools: ['websearch'] })).toBe(PARALLEL());
    expect(door({ intent: 'review', tools: ['webfetch'] })).toContain('page reader is off');
  });

  // `amicus start` and `amicus fanout` call resolveWebSearch and start their engine without settled variables.
  // Named mutant "READERVARINRESOLVE": put AMICUS_PAGE_READER into resolveWebSearch's own vars.
  test('an engine started outside a council never gets the variable', async () => {
    writeConfig({ pageReader: 'auto' });
    expect(resolveWebSearch().vars).not.toHaveProperty('AMICUS_PAGE_READER');
    let seen;
    await startServer({ agents: { build: { tools: { webfetch: true, websearch: true } } }, _hasOpencodeBinary: () => true,
      _prepareEngine: async () => {}, _createClient: () => ({}),
      _createOpencodeServer: async () => { seen = process.env.AMICUS_PAGE_READER; return { url: 'http://127.0.0.1:1', close: () => {} }; } });
    expect(seen).toBeUndefined();
  });

  test('the run schema takes the three settings and nothing else', () => {
    const schema = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'schemas', 'council-run.schema.json'), 'utf-8'));
    expect(schema.properties.pageReader).toMatchObject({ enum: ['auto', 'parallel', 'firecrawl'] });
  });
});
