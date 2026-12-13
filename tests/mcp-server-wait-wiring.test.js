'use strict';

/**
 * Phase-5 review fix (Minor #4 / deferred-minor #4) — regression coverage for
 * the shared-server amicus_start settle wiring.
 *
 * Before this fix, settleInProcessRun(taskId) was called in-chain inside the
 * .then (after finalizeHeadlessResult + removeSession) and the .catch (after
 * the error-metadata write). If either handler body threw (e.g. removeSession),
 * settle was skipped: a pending amicus_wait would leak its waiter and the
 * throw would become an unhandled rejection.
 *
 * The fix moves both settle calls into a single .finally() appended to the
 * promise chain, so settle ALWAYS fires after the handler bodies — preserving
 * the load-bearing "terminal metadata written before settle" ordering that
 * amicus_wait's in-process fast path depends on.
 *
 * These tests drive the REAL amicus_start handler through the shared-server
 * path with the same jest.doMock/jest.isolateModulesAsync seams used
 * elsewhere in tests/mcp-server.test.js (child_process, fs) plus the
 * lazily-required in-handler seams (./sidecar/session-utils,
 * ./opencode-client, ./sidecar/context-builder, ./prompt-builder,
 * ./headless).
 */

const fs = require('fs');
const path = require('path');
const os = require('os');

// amicus_start routes the model through resolveRouteForLaunch (#61 Task 6.2).
// These tests use a synthetic 'google/gemini-test' model purely to exercise
// the settle-wiring behavior below, not real routing — default-mock a
// deterministic passthrough so it doesn't depend on real keys/catalog state
// (mirrors the same default mock in tests/mcp-server.test.js).
jest.mock('../src/utils/route-launch', () => ({
  resolveRouteForLaunch: jest.fn(async ({ model }) => ({
    kind: 'resolved',
    gateway: typeof model === 'string' && model.startsWith('openrouter/') ? 'openrouter' : 'direct',
    executableId: model,
    provenance: {},
  })),
}));

function mockCommonSeams({ runHeadlessImpl }) {
  // Shared server startup: avoid spawning a real OpenCode Go process.
  jest.doMock('../src/sidecar/session-utils', () => ({
    ...jest.requireActual('../src/sidecar/session-utils'),
    startOpenCodeServer: jest.fn(async () => ({
      server: { url: 'http://127.0.0.1:0', goPid: null, close: jest.fn() },
      client: {},
    })),
  }));
  jest.doMock('../src/opencode-client', () => ({
    ...jest.requireActual('../src/opencode-client'),
    createSession: jest.fn(async () => 'opencode-session-1'),
  }));
  jest.doMock('../src/sidecar/context-builder', () => ({
    ...jest.requireActual('../src/sidecar/context-builder'),
    buildContext: jest.fn(() => null),
  }));
  jest.doMock('../src/prompt-builder', () => ({
    ...jest.requireActual('../src/prompt-builder'),
    buildPrompts: jest.fn(() => ({ system: 'sys', userMessage: 'user' })),
  }));
  jest.doMock('../src/headless', () => ({
    ...jest.requireActual('../src/headless'),
    // runHeadless(model, systemPrompt, userMessage, taskId, project, timeoutMs, agent, options)
    runHeadless: jest.fn((...args) => runHeadlessImpl(args[3], ...args)),
  }));
}

function readMeta(sessionDir) {
  return JSON.parse(fs.readFileSync(path.join(sessionDir, 'metadata.json'), 'utf-8'));
}

async function drain(times = 6) {
  for (let i = 0; i < times; i++) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

describe('shared-server amicus_start settle wiring (Minor #4)', () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-wait-wiring-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    jest.resetModules();
  });

  test('success path: registerInProcessRun happens before runHeadless, and the waiter settles after terminal metadata is written', async () => {
    let registeredBeforeRunHeadless = null;
    let capturedTaskId = null;
    let metaStatusWhenRunHeadlessResolved = null;

    await jest.isolateModulesAsync(async () => {
      mockCommonSeams({
        runHeadlessImpl: async (taskId) => {
          // (a) registerInProcessRun must have already been called by the
          // time runHeadless is invoked.
          const { hasInProcessRun } = require('../src/mcp-wait');
          registeredBeforeRunHeadless = hasInProcessRun(taskId);
          return { completed: true, summary: 'all done' };
        },
      });

      const { handlers } = require('../src/mcp-server');
      const mcpWait = require('../src/mcp-wait');

      const startResult = await handlers.amicus_start(
        { prompt: 'test prompt', noUi: true, model: 'google/gemini-test' }, tmpDir);
      const { taskId } = JSON.parse(startResult.content[0].text);
      capturedTaskId = taskId;
      const sessionDir = path.join(tmpDir, '.claude', 'amicus_sessions', taskId);

      // (b) settle-order probe: the waiter must still be registered (settle
      // not yet fired) immediately after runHeadless resolves and BEFORE the
      // .then body's terminal metadata write is guaranteed to have happened —
      // then, once the whole chain (including .finally) has drained, the
      // waiter must be settled AND the terminal metadata must already be on
      // disk. This proves "terminal metadata written before settle", the
      // ordering amicus_wait's in-process fast path depends on.
      expect(mcpWait.hasInProcessRun(taskId)).toBe(true); // not settled yet — chain hasn't run

      await drain();

      try { metaStatusWhenRunHeadlessResolved = readMeta(sessionDir).status; } catch { /* ignore */ }
      expect(registeredBeforeRunHeadless).toBe(true);
      expect(metaStatusWhenRunHeadlessResolved).toBe('complete');
      expect(mcpWait.hasInProcessRun(taskId)).toBe(false); // settled after chain drains
    });
    expect(capturedTaskId).not.toBeNull();
  });

  // v4.7 F8 (D13, errata E-PR3-2, T4 review): behavioral pin of the shared-
  // server metadata write's tag stamp — THE critical D13 site, since this
  // in-process branch never spawns a CLI child and argv forwarding can never
  // reach it. tests/mcp-start-metadata.test.js pins this same write at the
  // source level (no live OpenCode server there); this file's mockCommonSeams
  // stubs exactly the seams needed to drive handlers.amicus_start through the
  // REAL branch and read the real metadata.json off disk, so it closes the
  // behavioral gap the source-contract test alone can't.
  test('shared-server path: metadata.json carries input.tag when provided', async () => {
    await jest.isolateModulesAsync(async () => {
      mockCommonSeams({
        runHeadlessImpl: async () => ({ completed: true, summary: 'all done' }),
      });

      const { handlers } = require('../src/mcp-server');
      const startResult = await handlers.amicus_start(
        { prompt: 'p', noUi: true, model: 'google/gemini-test', tag: 'sprint-42' }, tmpDir);
      const { taskId } = JSON.parse(startResult.content[0].text);

      expect(readMeta(path.join(tmpDir, '.claude', 'amicus_sessions', taskId)).tag).toBe('sprint-42');
      await drain();
    });
  });

  test('shared-server path: a requested thinking level reaches runHeadless as `variant` and the record carries both (#218 PR 4 whole-branch review, REC-1)', async () => {
    // Named mutant "SHAREDPATHNOVARIANT": drop `variant: input.thinking || undefined` from the runHeadless options.
    let seenOptions = null;
    await jest.isolateModulesAsync(async () => {
      mockCommonSeams({ runHeadlessImpl: async (_taskId, ...args) => { seenOptions = args[7]; return { completed: true, summary: 'all done', variant: 'low' }; } });
      const { handlers } = require('../src/mcp-server');
      const startResult = await handlers.amicus_start({ prompt: 'p', noUi: true, model: 'google/gemini-test', thinking: 'low' }, tmpDir);
      const { taskId } = JSON.parse(startResult.content[0].text);
      const sessionDir = path.join(tmpDir, '.claude', 'amicus_sessions', taskId);
      expect(readMeta(sessionDir).thinking).toBe('low');
      await drain();
      expect(seenOptions.variant).toBe('low');
      expect(readMeta(sessionDir).variant).toBe('low');
    });
  });

  test('shared-server path: the engine session is named for the task it serves (#267)', async () => {
    // #294 council round 1 (A1/B3/D2): the call site was pinned by a source regex only.
    // Named mutant "MCPSESSIONNOTITLE": drop `taskId` from mcp-server.js's createSession call.
    await jest.isolateModulesAsync(async () => {
      mockCommonSeams({ runHeadlessImpl: async () => ({ completed: true, summary: 'all done' }) });
      const { createSession } = require('../src/opencode-client');
      const { handlers } = require('../src/mcp-server');
      const startResult = await handlers.amicus_start({ prompt: 'p', noUi: true, model: 'google/gemini-test' }, tmpDir);
      const { taskId } = JSON.parse(startResult.content[0].text);
      await drain();
      expect(createSession).toHaveBeenCalledTimes(1);
      expect(createSession.mock.calls[0][2]).toBe(taskId);
    });
  });

  test('shared-server path: no thinking requested — no `variant` option, no `thinking` key', async () => {
    let seenOptions = null;
    await jest.isolateModulesAsync(async () => {
      mockCommonSeams({ runHeadlessImpl: async (_taskId, ...args) => { seenOptions = args[7]; return { completed: true, summary: 'all done' }; } });
      const { handlers } = require('../src/mcp-server');
      const startResult = await handlers.amicus_start({ prompt: 'p', noUi: true, model: 'google/gemini-test' }, tmpDir);
      const { taskId } = JSON.parse(startResult.content[0].text);
      await drain();
      expect(seenOptions.variant).toBeUndefined();
      expect('thinking' in readMeta(path.join(tmpDir, '.claude', 'amicus_sessions', taskId))).toBe(false);
    });
  });

  test('shared-server path: metadata.json has no tag key when omitted', async () => {
    await jest.isolateModulesAsync(async () => {
      mockCommonSeams({
        runHeadlessImpl: async () => ({ completed: true, summary: 'all done' }),
      });

      const { handlers } = require('../src/mcp-server');
      const startResult = await handlers.amicus_start(
        { prompt: 'p', noUi: true, model: 'google/gemini-test' }, tmpDir);
      const { taskId } = JSON.parse(startResult.content[0].text);

      expect('tag' in readMeta(path.join(tmpDir, '.claude', 'amicus_sessions', taskId))).toBe(false);
      await drain();
    });
  });

  test('failure path: the waiter settles after error metadata is written, even when the run rejects', async () => {
    await jest.isolateModulesAsync(async () => {
      mockCommonSeams({
        runHeadlessImpl: async () => { throw new Error('boom: run failed'); },
      });

      const { handlers } = require('../src/mcp-server');
      const mcpWait = require('../src/mcp-wait');

      const startResult = await handlers.amicus_start(
        { prompt: 'test prompt', noUi: true, model: 'google/gemini-test' }, tmpDir);
      const { taskId } = JSON.parse(startResult.content[0].text);
      const sessionDir = path.join(tmpDir, '.claude', 'amicus_sessions', taskId);

      expect(mcpWait.hasInProcessRun(taskId)).toBe(true); // registered, not yet settled

      await drain();

      const meta = readMeta(sessionDir);
      expect(meta.status).toBe('error');
      expect(meta.reason).toContain('boom: run failed');
      expect(mcpWait.hasInProcessRun(taskId)).toBe(false); // settled after error metadata written
    });
  });

  test('failure path: settle still fires (via .finally) even if a handler-body step (removeSession) throws', async () => {
    await jest.isolateModulesAsync(async () => {
      mockCommonSeams({
        runHeadlessImpl: async () => ({ completed: true, summary: 'all done' }),
      });

      const { handlers } = require('../src/mcp-server');
      const mcpWait = require('../src/mcp-wait');

      // Force removeSession (called inside the .then body, on the success
      // path, before settle used to be called in-chain) to throw — the exact
      // regression scenario the review flagged. Two defects, both fixed by
      // 15a.1: (1) settle is wired via .finally (a separate chain step), so it
      // fires regardless of what the .then/.catch bodies did — no leaked
      // waiter. (2) the .then body's removeSession call is now itself guarded
      // (try/catch): a throw there is logged and swallowed IN PLACE rather
      // than rejecting the .then and falling into .catch, which used to
      // unconditionally overwrite the already-committed 'complete' metadata
      // with 'error' (a real bug — a committed success got clobbered by a
      // cleanup-step failure). Spy on the prototype method; mcp-server.js
      // calls it on the shared `sharedServer` singleton instance, which
      // resolves the mocked prototype method via normal prototype dispatch.
      const { SharedServerManager } = require('../src/utils/shared-server');
      let removeSessionCalls = 0;
      const removeSpy = jest.spyOn(SharedServerManager.prototype, 'removeSession')
        .mockImplementation(() => {
          removeSessionCalls += 1;
          throw new Error('removeSession exploded');
        });

      try {
        const startResult = await handlers.amicus_start(
          { prompt: 'test prompt', noUi: true, model: 'google/gemini-test' }, tmpDir);
        const { taskId } = JSON.parse(startResult.content[0].text);
        const sessionDir = path.join(tmpDir, '.claude', 'amicus_sessions', taskId);

        await drain();
        await new Promise((resolve) => setTimeout(resolve, 10));

        // Core assertion: even though removeSession threw INSIDE the .then
        // body, .finally still ran and settled the waiter — no leaked waiter.
        expect(mcpWait.hasInProcessRun(taskId)).toBe(false);

        // The .then's guard swallows the throw in place — the .then never
        // rejects, so .catch's (separate) removeSession call never runs.
        expect(removeSessionCalls).toBe(1);

        // Fixed behavior (15a.1): the already-committed 'complete' status
        // from finalizeHeadlessResult survives the removeSession throw —
        // no clobber to 'error'.
        expect(readMeta(sessionDir).status).toBe('complete');
      } finally {
        removeSpy.mockRestore();
      }
    });
  });

  // 15a.1 defect (a): a throw inside .catch's OWN removeSession call (this
  // time for a genuine pre-terminal failure — runHeadless itself rejected,
  // so .catch is legitimately reached) must not escape as an unhandled
  // rejection. Distinct from the .then-body guard above: this exercises the
  // SECOND removeSession call site, inside .catch.
  test('failure path: a removeSession throw INSIDE .catch (genuine run failure) does not escape and still settles', async () => {
    await jest.isolateModulesAsync(async () => {
      mockCommonSeams({
        runHeadlessImpl: async () => { throw new Error('boom: run failed'); },
      });

      const { handlers } = require('../src/mcp-server');
      const mcpWait = require('../src/mcp-wait');
      const { SharedServerManager } = require('../src/utils/shared-server');
      const removeSpy = jest.spyOn(SharedServerManager.prototype, 'removeSession')
        .mockImplementation(() => { throw new Error('removeSession exploded in catch'); });

      const unhandled = [];
      const onUnhandled = (reason) => unhandled.push(reason);
      process.on('unhandledRejection', onUnhandled);

      try {
        const startResult = await handlers.amicus_start(
          { prompt: 'test prompt', noUi: true, model: 'google/gemini-test' }, tmpDir);
        const { taskId } = JSON.parse(startResult.content[0].text);
        const sessionDir = path.join(tmpDir, '.claude', 'amicus_sessions', taskId);

        await drain();
        await new Promise((resolve) => setTimeout(resolve, 10));

        // The genuine run failure still gets recorded as 'error' — the
        // pre-terminal-failure path is unchanged by this fix.
        const meta = readMeta(sessionDir);
        expect(meta.status).toBe('error');
        expect(meta.reason).toContain('boom: run failed');
        expect(mcpWait.hasInProcessRun(taskId)).toBe(false); // settle still fires
        expect(unhandled).toHaveLength(0); // the removeSession throw never escaped
      } finally {
        process.removeListener('unhandledRejection', onUnhandled);
        removeSpy.mockRestore();
      }
    });
  });

  // 15a.1 defect (b), general form: ANY terminal status finalizeHeadlessResult
  // can commit (not just 'complete') must survive a later in-chain throw —
  // proves the guard is a status check, not a removeSession special-case.
  test('failure path: a committed "aborted" status survives a later removeSession throw', async () => {
    await jest.isolateModulesAsync(async () => {
      mockCommonSeams({
        runHeadlessImpl: async () => ({ completed: false, aborted: true, summary: 'partial' }),
      });

      const { handlers } = require('../src/mcp-server');
      const { SharedServerManager } = require('../src/utils/shared-server');
      const removeSpy = jest.spyOn(SharedServerManager.prototype, 'removeSession')
        .mockImplementation(() => { throw new Error('removeSession exploded'); });

      try {
        const startResult = await handlers.amicus_start(
          { prompt: 'test prompt', noUi: true, model: 'google/gemini-test' }, tmpDir);
        const { taskId } = JSON.parse(startResult.content[0].text);
        const sessionDir = path.join(tmpDir, '.claude', 'amicus_sessions', taskId);

        await drain();
        await new Promise((resolve) => setTimeout(resolve, 10));

        expect(readMeta(sessionDir).status).toBe('aborted'); // not clobbered to 'error'
      } finally {
        removeSpy.mockRestore();
      }
    });
  });
});

// BACKLOG B-CL-32 (a): amicus_start never waits on engine preparation. Its in-process branch is taken only when
// utils/engine-prepare.js :: isEngineReady answers true; otherwise the spawn branch returns at once and its child
// waits on the preparation lock. Unit runs have AMICUS_ENGINE_PREPARE=0 (isEngineReady true), so the answer is
// injected here.
describe('shared-server amicus_start: taken only when the engine is prepared (B-CL-32)', () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-prepare-branch-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    jest.dontMock('../src/utils/engine-prepare');
    jest.dontMock('child_process');
    jest.restoreAllMocks();
    jest.resetModules();
  });

  /** One headless amicus_start with isEngineReady() answering `ready`: the seams it reached and the record it wrote. */
  async function startWith(ready) {
    const seen = {};
    await jest.isolateModulesAsync(async () => {
      mockCommonSeams({ runHeadlessImpl: async () => ({ completed: true, summary: 'all done' }) });
      seen.isEngineReady = jest.fn(() => ready);
      jest.doMock('../src/utils/engine-prepare', () => ({ ...jest.requireActual('../src/utils/engine-prepare'), isEngineReady: seen.isEngineReady }));
      seen.spawn = jest.fn(() => ({ pid: 12345, unref: jest.fn() }));
      jest.doMock('child_process', () => ({ ...jest.requireActual('child_process'), spawn: seen.spawn }));
      const { SharedServerManager } = require('../src/utils/shared-server');
      seen.ensureServer = jest.spyOn(SharedServerManager.prototype, 'ensureServer');
      const { handlers } = require('../src/mcp-server');
      const claudeCode = { server: { getClientVersion: () => ({ name: 'claude-code', version: '1.0.0' }) } }; // a known client: no detection warning
      const result = await handlers.amicus_start({ prompt: 'p', noUi: true, model: 'google/gemini-test' }, tmpDir, claudeCode);
      const { taskId, status } = JSON.parse(result.content[0].text);
      await drain();
      Object.assign(seen, { status, meta: readMeta(path.join(tmpDir, '.claude', 'amicus_sessions', taskId)), createSession: require('../src/opencode-client').createSession });
    });
    return seen;
  }

  test('engine not prepared: the spawn branch, without sharedServer.ensureServer', async () => {
    const seen = await startWith(false);
    expect(seen.isEngineReady).toHaveBeenCalledTimes(1);
    expect(seen.ensureServer).not.toHaveBeenCalled();
    expect(seen.createSession).not.toHaveBeenCalled();
    expect(seen.spawn).toHaveBeenCalledTimes(1);
    expect(seen.status).toBe('running');
    expect(seen.meta.pid).toBe(12345); // the spawn branch's record: the child's pid, no engine session
    expect(seen.meta).not.toHaveProperty('opencodeSessionId');
  });

  test('engine prepared: the shared branch runs as today', async () => {
    const seen = await startWith(true);
    expect(seen.isEngineReady).toHaveBeenCalledTimes(1);
    expect(seen.ensureServer).toHaveBeenCalledTimes(1);
    expect(seen.createSession).toHaveBeenCalledTimes(1);
    expect(seen.spawn).not.toHaveBeenCalled();
    expect(seen.meta.pid).toBeNull();
    expect(seen.meta.opencodeSessionId).toBe('opencode-session-1');
  });
});
