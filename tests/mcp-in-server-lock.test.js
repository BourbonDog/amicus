'use strict';

/**
 * A headless amicus_start on the shared engine runs INSIDE the MCP server process. It holds the session's lock until the
 * run settles, so a resume or continue of that session, from this server or another process, is refused meanwhile.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const EventEmitter = require('events');

jest.mock('../src/utils/route-launch', () => ({
  resolveRouteForLaunch: jest.fn(async ({ model }) => ({ kind: 'resolved', gateway: 'direct', executableId: model, provenance: {} })),
}));

const START = { prompt: 'p', noUi: true, model: 'google/gemini-test' };
const MOCKED = ['child_process', '../src/sidecar/session-utils', '../src/opencode-client', '../src/sidecar/context-builder',
  '../src/prompt-builder', '../src/headless', '../src/sidecar/session-finalize', '../src/mcp-wait'];

let tmp;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-in-server-lock-')); });
afterEach(() => {
  MOCKED.forEach((m) => jest.dontMock(m));
  jest.resetModules();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const sessionsDir = () => path.join(tmp, '.claude', 'amicus_sessions');
const lockOf = (id) => path.join(sessionsDir(), id, 'session.lock');
const taskIdOf = (res) => JSON.parse(res.content[0].text).taskId;
const drain = async () => { for (let i = 0; i < 8; i++) { await new Promise((r) => setImmediate(r)); } };

/** Every file under the sessions folder with its text. */
function tree() {
  return Object.fromEntries(fs.readdirSync(sessionsDir(), { recursive: true }).map(String).sort()
    .filter((f) => fs.statSync(path.join(sessionsDir(), f)).isFile())
    .map((f) => [f, fs.readFileSync(path.join(sessionsDir(), f), 'utf-8')]));
}

/**
 * The real handlers over a fake engine whose run is pending until `run.resolve` / `run.reject`.
 * @param {(ctx: {handlers: object, run: object, spawn: jest.Mock}) => Promise<void>} fn
 * @param {object} [extra] module path -> overrides
 */
async function withServer(fn, extra = {}) {
  await jest.isolateModulesAsync(async () => {
    const run = {};
    const pending = new Promise((resolve, reject) => { Object.assign(run, { resolve, reject }); });
    const spawn = jest.fn(() => Object.assign(new EventEmitter(), { pid: undefined, unref: () => {} }));
    const over = (m, o) => jest.doMock(m, () => ({ ...jest.requireActual(m), ...o }));
    over('child_process', { spawn });
    over('../src/sidecar/session-utils', {
      startOpenCodeServer: async () => ({ server: { url: 'http://127.0.0.1:0', goPid: null, close: jest.fn() }, client: {} }),
    });
    over('../src/opencode-client', { createSession: async () => 'engine-session' });
    over('../src/sidecar/context-builder', { buildContext: () => null });
    over('../src/prompt-builder', { buildPrompts: () => ({ system: 's', userMessage: 'u' }) });
    over('../src/headless', { runHeadless: jest.fn(() => pending) });
    for (const [m, o] of Object.entries(extra)) { over(m, o); }
    await fn({ handlers: require('../src/mcp-server').handlers, run, spawn });
  });
}

describe('an in-server start holds the session lock until its run settles', () => {
  test('mode mcp while the run goes on, gone when it resolves', async () => {
    await withServer(async ({ handlers, run }) => {
      const id = taskIdOf(await handlers.amicus_start(START, tmp));
      expect(JSON.parse(fs.readFileSync(lockOf(id), 'utf-8'))).toMatchObject({ mode: 'mcp', pid: process.pid });
      run.resolve({ completed: true, summary: 'done' });
      await drain();
      expect(fs.existsSync(lockOf(id))).toBe(false);
    });
  });

  test('gone when the run rejects', async () => {
    await withServer(async ({ handlers, run }) => {
      const id = taskIdOf(await handlers.amicus_start(START, tmp));
      expect(fs.existsSync(lockOf(id))).toBe(true);
      run.reject(new Error('boom'));
      await drain();
      expect(fs.existsSync(lockOf(id))).toBe(false);
    });
  });

  test('gone when finalize throws', async () => {
    const finalizeHeadlessResult = jest.fn(() => { throw new Error('disk full'); });
    await withServer(async ({ handlers, run }) => {
      const id = taskIdOf(await handlers.amicus_start(START, tmp));
      expect(fs.existsSync(lockOf(id))).toBe(true);
      run.resolve({ completed: true, summary: 'done' });
      await drain();
      expect(finalizeHeadlessResult).toHaveBeenCalledTimes(1);
      expect(fs.existsSync(lockOf(id))).toBe(false);
    }, { '../src/sidecar/session-finalize': { finalizeHeadlessResult } });
  });

  // Named mutant SETTLEFIRST: settleInProcessRun before releaseLock.
  test('released before the waiter is settled, so a caller amicus_wait wakes can resume at once', async () => {
    const lockedAtSettle = [];
    await withServer(async ({ handlers, run }) => {
      const id = taskIdOf(await handlers.amicus_start(START, tmp));
      expect(fs.existsSync(lockOf(id))).toBe(true);
      run.resolve({ completed: true, summary: 'done' });
      await drain();
      expect(lockedAtSettle).toEqual([false]);
    }, { '../src/mcp-wait': { settleInProcessRun: (id) => { lockedAtSettle.push(fs.existsSync(lockOf(id))); } } });
  });

  // Named mutant FALLBACKKEEPSLOCK: no releaseLock in the shared-server branch's catch.
  test('a start that fails before launch leaves no lock for the CLI child it falls back to', async () => {
    await withServer(async ({ handlers, spawn }) => {
      const { SharedServerManager } = require('../src/utils/shared-server');
      const locks = () => fs.readdirSync(sessionsDir()).map((id) => fs.existsSync(lockOf(id)));
      let before; let atSpawn;
      jest.spyOn(SharedServerManager.prototype, 'addSession').mockImplementation(() => { before = locks(); throw new Error('full'); });
      spawn.mockImplementation(() => { atSpawn = locks(); return Object.assign(new EventEmitter(), { pid: undefined, unref: () => {} }); });
      await handlers.amicus_start(START, tmp);
      expect(before).toEqual([true]);
      expect(atSpawn).toEqual([false]);
    });
  });
});

// Named mutant EVICTRELEASES: releaseLock in amicus_start's onEvict callback.
test('an idle eviction ends the record, not the run: the lock stays until the run settles', async () => {
  await withServer(async ({ handlers, run, spawn }) => {
    const { SharedServerManager } = require('../src/utils/shared-server');
    let evict;
    jest.spyOn(SharedServerManager.prototype, 'addSession').mockImplementation((_id, onEvict) => { evict = onEvict; });
    const id = taskIdOf(await handlers.amicus_start(START, tmp));
    evict();
    expect(JSON.parse(fs.readFileSync(path.join(sessionsDir(), id, 'metadata.json'), 'utf-8')).status).toBe('idle-timeout');
    expect((await handlers.amicus_resume({ taskId: id, noUi: true }, tmp)).isError).toBe(true);
    expect(spawn).not.toHaveBeenCalled();
    run.resolve({ completed: true, summary: 'done' });
    await drain();
    expect(fs.existsSync(lockOf(id))).toBe(false);
  });
});

describe('a session this server is running is not reopened', () => {
  const refusal = (id, verb) => `Session ${id} is still running or stopping in this Amicus server, so it was not ${verb}. `
    + 'Wait for it with amicus_wait, or stop it with amicus_abort. If it has already ended, try again shortly.';

  test.each([
    ['amicus_resume', 'resumed', {}],
    ['amicus_continue', 'continued', { prompt: 'more' }],
  ])('%s is refused, starts nothing and writes nothing; it works once the run has ended', async (tool, verb, input) => {
    await withServer(async ({ handlers, run, spawn }) => {
      const id = taskIdOf(await handlers.amicus_start(START, tmp));
      const before = tree();
      const res = await handlers[tool]({ taskId: id, noUi: true, ...input }, tmp);
      expect(res).toEqual({ isError: true, content: [{ type: 'text', text: refusal(id, verb) }] });
      expect(spawn).not.toHaveBeenCalled();
      expect(tree()).toEqual(before);

      run.resolve({ completed: true, summary: 'done' });
      await drain();
      expect((await handlers[tool]({ taskId: id, noUi: true, ...input }, tmp)).isError).toBeFalsy();
      expect(spawn).toHaveBeenCalledTimes(1);
    });
  });
});
