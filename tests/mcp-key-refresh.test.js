'use strict';

/**
 * Issue 374: a replaced key takes effect without restarting the MCP server. callTool re-reads the key files before every
 * tool, a spawned child gets the new values, and a headless start never uses, or closes, a busy engine with the old ones.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const EventEmitter = require('events');

jest.mock('../src/utils/route-launch', () => ({
  resolveRouteForLaunch: jest.fn(async ({ model }) => ({ kind: 'resolved', gateway: 'direct', executableId: model, provenance: {} })),
}));

const VAR = 'OPENROUTER_API_KEY';
const START = { prompt: 'p', noUi: true, model: 'google/gemini-test' };
const MOCKED = ['child_process', '../src/sidecar/session-utils', '../src/opencode-client', '../src/sidecar/context-builder',
  '../src/prompt-builder', '../src/headless', '../src/sidecar/session-finalize', '../src/mcp-wait', '../src/mcp-notices', '../src/utils/auth-json', '../src/utils/env-loader'];

let tmp;
let realEnv;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-key-refresh-'));
  const { PROVIDER_ENV_MAP } = require('../src/utils/api-key-store');
  realEnv = process.env;
  process.env = { ...realEnv, AMICUS_ENV_DIR: tmp, AMICUS_PROJECT_DIR: tmp };
  for (const name of [...Object.values(PROVIDER_ENV_MAP), 'GEMINI_API_KEY', 'PARALLEL_API_KEY', 'AMICUS_SHARED_SERVER']) { delete process.env[name]; }
  expect(require('../src/utils/api-key-store').getEnvPath()).toBe(path.join(tmp, '.env'));
});
afterEach(() => {
  MOCKED.forEach((m) => jest.dontMock(m));
  jest.restoreAllMocks();
  jest.resetModules();
  process.env = realEnv;
  fs.rmSync(tmp, { recursive: true, force: true });
});

const setKey = (value) => fs.writeFileSync(path.join(tmp, '.env'), `${VAR}=${value}\n`, { mode: 0o600 });
const drain = async () => { for (let i = 0; i < 8; i++) { await new Promise((r) => setImmediate(r)); } };
function deferred() {
  const d = {};
  d.promise = new Promise((resolve, reject) => { Object.assign(d, { resolve, reject }); });
  return d;
}

/**
 * The real server, manager and env-loader over a fake engine. `engine.start`, `engine.createSession`, `engine.run` and
 * `engine.notice` can be replaced by a test; `engine.servers` lists every engine started, each with a `close` mock.
 * @param {(ctx: {start: Function, callTool: Function, handlers: object, spawn: jest.Mock, engine: object, ready: jest.SpyInstance}) => Promise<void>} fn
 * @param {object} [extra] module path -> overrides
 */
async function withServer(fn, extra = {}) {
  await jest.isolateModulesAsync(async () => {
    const spawn = jest.fn(() => Object.assign(new EventEmitter(), { pid: undefined, unref: () => {} }));
    const engine = { servers: [], run: async () => ({ completed: true, summary: 'done' }), createSession: async () => `s${Math.random()}` };
    engine.start = async () => {
      const server = { url: 'http://127.0.0.1:0', goPid: null, close: jest.fn() };
      engine.servers.push(server);
      return { server, client: {} };
    };
    const over = (m, o) => jest.doMock(m, () => ({ ...jest.requireActual(m), ...o }));
    over('child_process', { spawn });
    over('../src/sidecar/session-utils', { startOpenCodeServer: () => engine.start() });
    over('../src/opencode-client', { createSession: () => engine.createSession() });
    over('../src/sidecar/context-builder', { buildContext: () => null });
    over('../src/prompt-builder', { buildPrompts: () => ({ system: 's', userMessage: 'u' }) });
    over('../src/headless', { runHeadless: jest.fn(() => engine.run()) });
    over('../src/utils/auth-json', { readAuthJsonKeys: () => ({}) });
    const notices = jest.requireActual('../src/mcp-notices');
    over('../src/mcp-notices', { projectConfigNotice: (...a) => (engine.notice || notices.projectConfigNotice)(...a) });
    for (const [m, o] of Object.entries(extra)) { over(m, o); }
    require('../src/utils/env-loader').loadCredentials();
    const ready = jest.spyOn(require('../src/utils/shared-server').SharedServerManager.prototype, 'readyForCurrentKeys');
    const { callTool, handlers } = require('../src/mcp-server');
    const start = (input = {}) => callTool('amicus_start', { ...START, ...input }, null);
    await fn({ start, callTool, handlers, spawn, engine, ready });
  });
}

describe('callTool re-reads the keys first', () => {
  test('before the handler, for every tool', async () => {
    const order = [];
    await withServer(async ({ callTool, handlers }) => {
      const names = require('../src/mcp-tools').getTools().map((t) => t.name);
      expect(names.length).toBeGreaterThan(10);
      for (const name of names) {
        handlers[name] = async () => { order.push(name); return { content: [] }; };
        await callTool(name, {}, null);
      }
      expect(order).toEqual(names.flatMap((name) => ['refresh', name]));
    }, { '../src/utils/env-loader': { refreshCredentials: () => { order.push('refresh'); return false; } } });
  });

  test('a throw inside the refresh never fails the call', async () => {
    const refreshCredentials = jest.fn(() => { throw new Error('boom'); });
    await withServer(async ({ callTool }) => {
      const res = await callTool('amicus_guide', {}, null);
      expect(refreshCredentials).toHaveBeenCalledTimes(1);
      expect(res.isError).toBeFalsy();
      expect(res.content[0].text).toContain('amicus');
    }, { '../src/utils/env-loader': { refreshCredentials } });
  });

  test('a key replaced between two calls reaches the next spawned child', async () => {
    process.env.AMICUS_SHARED_SERVER = '0';
    setKey('fake-old');
    await withServer(async ({ start, spawn }) => {
      await start();
      setKey('fake-new');
      await start();
      expect(spawn.mock.calls.map((c) => c[2].env[VAR])).toEqual(['fake-old', 'fake-new']);
    });
  });
});

// Issue 377: the search key of `amicus key parallel`, saved, replaced and removed by another process (the store writes the file only).
describe('a saved Parallel key in a running server', () => {
  const SEARCH = 'PARALLEL_API_KEY';
  const file = () => path.join(tmp, '.env');
  const store = () => jest.requireActual('../src/utils/env-raw-store');
  const STEPS = [
    [() => store().upsertEnvLine(file(), SEARCH, 'fake-old'), 'fake-old'],
    [() => store().upsertEnvLine(file(), SEARCH, 'fake-new'), 'fake-new'],
    [() => store().deleteEnvLine(file(), SEARCH), undefined],
  ];

  // Named mutant SERVICEKEYNOTLOADED: env-loader.js :: fillUnset without the service names; reddens both.
  test('reaches the next spawned child each time', async () => {
    process.env.AMICUS_SHARED_SERVER = '0';
    await withServer(async ({ start, spawn }) => {
      for (const [change] of STEPS) { change(); await start(); }
      expect(spawn.mock.calls.map((c) => c[2].env[SEARCH])).toEqual(STEPS.map(([, value]) => value));
    });
  });

  test('replaces an idle shared engine each time, started with the key as it is now', async () => {
    await withServer(async ({ start, spawn, engine }) => {
      const startedWith = [];
      const boot = engine.start;
      engine.start = () => { startedWith.push(process.env[SEARCH]); return boot(); };
      for (const [change] of STEPS) { change(); await start(); await drain(); }
      expect(startedWith).toEqual(STEPS.map(([, value]) => value));
      expect(engine.servers.map((s) => s.close.mock.calls.length)).toEqual([1, 1, 0]);
      expect(spawn).not.toHaveBeenCalled();
    });
  });
});

describe('a headless start and the shared engine\'s keys', () => {
  test('spawns when the engine is not ready for the current keys', async () => {
    await withServer(async ({ start, spawn, engine, ready }) => {
      ready.mockReturnValue(false);
      expect((await start()).isError).toBeFalsy();
      expect(engine.servers).toHaveLength(0);
      expect(spawn).toHaveBeenCalledTimes(1);
    });
  });

  // Named mutant ASKEDFIRST: readyForCurrentKeys() first in the condition.
  test('an interactive start, which never uses the engine, does not ask and so never closes an idle one', async () => {
    await withServer(async ({ start, spawn, ready }) => {
      await start({ noUi: false });
      expect(spawn).toHaveBeenCalledTimes(1);
      expect(ready).not.toHaveBeenCalled();
    });
  });

  // Named mutants PENDINGIGNORED (shared-server.js drops engineRuns) and NOTCOUNTED (mcp-server.js never counts).
  test('a start that sees new keys while another is still creating its session spawns, and leaves that engine alone', async () => {
    setKey('fake-old');
    await withServer(async ({ start, spawn, engine }) => {
      const session = deferred();
      const run = deferred();
      engine.createSession = () => session.promise;
      engine.run = () => run.promise;
      const first = start();
      await drain();
      engine.createSession = async () => 's-later';
      expect(engine.servers).toHaveLength(1);

      setKey('fake-new');
      await start();
      expect(engine.servers[0].close).not.toHaveBeenCalled();
      expect(spawn).toHaveBeenCalledTimes(1);
      expect(spawn.mock.calls[0][2].env[VAR]).toBe('fake-new');

      session.resolve('s-first');
      expect((await first).isError).toBeFalsy();
      expect(spawn).toHaveBeenCalledTimes(1); // the first start ran on the engine: no fallback
      expect(engine.servers[0].close).not.toHaveBeenCalled();

      run.resolve({ completed: true, summary: 'done' });
      await drain();
      await start(); // nothing is on the old engine now: it is replaced
      expect(engine.servers[0].close).toHaveBeenCalledTimes(1);
      expect(engine.servers).toHaveLength(2);
      expect(spawn).toHaveBeenCalledTimes(1);
      await drain();
    });
  });

  // Named mutant IGNORESTARTING: readyForCurrentKeys() does not ask whether a start is in flight.
  test('a start that sees new keys while another is still starting the engine spawns, and the first keeps that engine', async () => {
    setKey('fake-old');
    await withServer(async ({ start, spawn, engine }) => {
      const up = deferred();
      const run = deferred();
      const boot = engine.start;
      engine.start = async () => { await up.promise; return boot(); };
      engine.run = () => run.promise;
      const first = start();
      await drain();

      setKey('fake-new');
      const second = start();
      await drain();
      expect(spawn).toHaveBeenCalledTimes(1);
      expect(spawn.mock.calls[0][2].env[VAR]).toBe('fake-new');
      expect((await second).isError).toBeFalsy();

      up.resolve();
      expect((await first).isError).toBeFalsy();
      expect(engine.servers).toHaveLength(1);
      expect(engine.servers[0].close).not.toHaveBeenCalled();
      expect(spawn).toHaveBeenCalledTimes(1); // the first start ran on the engine: no fallback
      run.resolve({ completed: true, summary: 'done' });
      await drain();
    });
  });

  /** Start one run and evict its session as the idle watchdog does. The run itself goes on. */
  async function startAndEvict(start, engine) {
    const { SharedServerManager } = require('../src/utils/shared-server');
    const add = jest.spyOn(SharedServerManager.prototype, 'addSession');
    engine.createSession = async () => 's-evicted';
    const id = JSON.parse((await start()).content[0].text).taskId;
    const manager = add.mock.contexts[0];
    manager.getSessionWatchdog('s-evicted').onTimeout();
    expect(manager.sessionCount).toBe(0);
    engine.createSession = async () => 's-later';
    return id;
  }

  // Named mutant UNTILSESSION: the run stops counting once addSession has returned.
  test('a run whose session was evicted still holds the engine: new keys spawn, and replace the engine once it settles', async () => {
    setKey('fake-old');
    await withServer(async ({ start, spawn, engine, ready }) => {
      const run = deferred();
      engine.run = () => run.promise;
      await startAndEvict(start, engine);

      setKey('fake-new');
      await start();
      expect(engine.servers[0].close).not.toHaveBeenCalled();
      expect(spawn).toHaveBeenCalledTimes(1);
      expect(spawn.mock.calls[0][2].env[VAR]).toBe('fake-new');

      run.resolve({ completed: true, summary: 'done' });
      await drain();
      await start();
      expect(engine.servers[0].close).toHaveBeenCalledTimes(1);
      expect(engine.servers).toHaveLength(2);
      expect(spawn).toHaveBeenCalledTimes(1);
      expect(ready.mock.calls).toEqual([[0], [1], [0]]);
      await drain();
    });
  });

  // Named mutant LATERELEASE: the count is released in a setImmediate, after the waiter is settled.
  test('a caller that the end of the run wakes already gets the new engine', async () => {
    setKey('fake-old');
    let woken;
    const settleInProcessRun = jest.fn(() => { if (woken) { woken.resolve(); } });
    await withServer(async ({ start, spawn, engine, ready }) => {
      const run = deferred();
      engine.run = () => run.promise;
      await start();
      setKey('fake-new');
      woken = deferred();
      const next = woken.promise.then(() => start());
      run.resolve({ completed: true, summary: 'done' });
      await next;
      expect(ready.mock.calls).toEqual([[0], [0]]);
      expect(engine.servers).toHaveLength(2);
      expect(spawn).not.toHaveBeenCalled();
      await drain();
    }, { '../src/mcp-wait': { settleInProcessRun } });
  });

  // Named mutants LEAKONTHROW (the catch does not count down) and LEAKONSETTLE (the finally does not).
  test.each([
    ['the run succeeds', () => {}, 0],
    ['the run rejects', (engine) => { engine.run = async () => { throw new Error('no run'); }; }, 0],
    ['finalize throws', () => {}, 0, { '../src/sidecar/session-finalize': { finalizeHeadlessResult: () => { throw new Error('disk full'); } } }],
    ['ensureServer throws', (engine) => { engine.start = async () => { throw new Error('no engine'); }; }, 1],
    ['createSession throws', (engine) => { engine.createSession = async () => { throw new Error('no session'); }; }, 1],
    ['a step after addSession throws', (engine) => {
      let thrown = false;
      engine.notice = () => { if (thrown) { return { fields: {}, blocks: [] }; } thrown = true; throw new Error('no notice'); };
    }, 1],
    ['the run throws before it returns a promise', (engine) => { engine.run = () => { throw new Error('no launch'); }; }, 1],
  ])('no run is counted once it has ended: %s', async (_name, arrange, spawned, extra = {}) => {
    await withServer(async ({ start, spawn, engine, ready }) => {
      arrange(engine);
      expect((await start()).isError).toBeFalsy();
      expect(spawn).toHaveBeenCalledTimes(spawned);
      await drain();
      await start();
      expect(ready.mock.calls).toEqual([[0], [0]]);
      await drain();
    }, extra);
  });

  // Named mutant REPLYAFTERLAUNCH: put `pcn.blocks` into the reply below the launch, as it once was.
  test('a throw while the reply is built launches nothing here: one child, no lock, and the run is not counted', async () => {
    await withServer(async ({ start, spawn, engine, ready }) => {
      const { runHeadless } = require('../src/headless');
      let calls = 0;
      engine.notice = () => ({ fields: {}, blocks: calls++ ? [] : null }); // null: spreading it into the in-process reply throws
      const res = await start();
      expect(res.isError).toBeFalsy();
      expect(runHeadless).not.toHaveBeenCalled();
      expect(spawn).toHaveBeenCalledTimes(1);
      const { taskId } = JSON.parse(res.content[0].text);
      const dir = path.join(tmp, '.claude', 'amicus_sessions', taskId);
      expect(fs.existsSync(dir)).toBe(true);
      expect(fs.existsSync(path.join(dir, 'session.lock'))).toBe(false);
      await start();
      expect(ready.mock.calls).toEqual([[0], [0]]);
      await drain();
    });
  });

  // Named mutant ROUTENOTICELAST: the route notice pushed after the reminder.
  test('the reply\'s blocks keep their order: the document, the project notice, the route notice, the reminder', async () => {
    await withServer(async ({ start, spawn, engine }) => {
      const { resolveRouteForLaunch } = require('../src/utils/route-launch');
      resolveRouteForLaunch.mockResolvedValueOnce({ kind: 'resolved', gateway: 'direct', executableId: START.model, provenance: {}, notice: 'route notice' });
      engine.notice = () => ({ fields: { extra: 1 }, blocks: [{ type: 'text', text: 'project notice' }] });
      const [doc, ...rest] = (await start()).content.map((c) => c.text);
      expect(spawn).not.toHaveBeenCalled();
      expect(JSON.parse(doc)).toMatchObject({ status: 'running', mode: 'headless', extra: 1 });
      expect(rest).toEqual(['project notice', 'route notice', expect.stringContaining('<system-reminder>')]);
      await drain();
    });
  });
});
