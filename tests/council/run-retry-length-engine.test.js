// tests/council/run-retry-length-engine.test.js
'use strict';

/**
 * #309 owner ruling 2026-12-05: the length retry's engine is started by the council, verified like
 * the run's own (run-seat-tools.js :: validateSeatToolsAgainstEngine), and closed after the pass
 * (src/council/run-retry-length-engine.js). Nothing here reaches a provider: the engine start, the
 * router and the engine's agent list are all seams.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { makeLengthEngine } = require('../../src/council/run-retry-length-engine');

const ROUTES = { a: 'test/a-1', b: 'test/b-1', crit: 'test/crit-1', chair: 'test/chair-1' };
const AGENTS = { 'council-seat': { mode: 'primary' }, 'council-support': { mode: 'primary' } };
const CLEAN = [
  { name: 'council-seat', mode: 'primary', permission: [{ permission: '*', pattern: '*', action: 'deny' }] },
  { name: 'council-support', mode: 'primary', permission: [{ permission: '*', pattern: '*', action: 'deny' }] },
];

describe('#309: makeLengthEngine', () => {
  const dirs = [];
  afterAll(() => { for (const d of dirs) { fs.rmSync(d, { recursive: true, force: true }); } });

  function setup({ start, agents = async () => CLEAN } = {}) {
    const runDir = fs.mkdtempSync(path.join(os.tmpdir(), 'len309e-'));
    dirs.push(runDir);
    const o = { runId: 'r1', runDir, project: runDir, models: ['a', 'b'], critic: 'crit', chair: 'chair',
      gateway: 'auto', noValidateModel: false, councilAgents: AGENTS, seatTools: [], seatToolsLocal: false };
    const engine = { client: { tag: 'retry-client' }, server: { tag: 'retry-server', close: jest.fn(async () => {}) } };
    const deps = {
      startOpenCodeServerFn: jest.fn(start || (async () => engine)),
      resolveRouteFn: async ({ model }) => (ROUTES[model]
        ? { kind: 'resolved', executableId: ROUTES[model] } : { kind: 'error' }),
      statsFn: () => [],
      listEngineAgentsFn: jest.fn(agents),
    };
    return { o, deps, engine };
  }

  test('starts ONE engine with the budget, the council agents and the run\'s model list; release closes it once', async () => {
    const { o, deps, engine } = setup();
    const got = await makeLengthEngine(o, deps)(64000);
    expect(deps.startOpenCodeServerFn).toHaveBeenCalledTimes(1);
    const [, opts] = deps.startOpenCodeServerFn.mock.calls[0];
    expect(opts.outputBudget).toBe(64000);
    expect(opts.agents).toBe(AGENTS);
    expect(opts.models).toEqual(['test/a-1', 'test/b-1', 'test/crit-1', 'test/chair-1']);
    expect(got.refused).toBeUndefined();
    expect(got.engine).toEqual({ serverClient: engine.client, server: engine.server });
    expect(engine.server.close).not.toHaveBeenCalled();
    await got.release();
    await got.release(); // idempotent
    expect(engine.server.close).toHaveBeenCalledTimes(1);
  });

  // #376. Named mutant "LENGTHVARSDROPPED": drop `webSearchVars` from run-retry-length-engine.js's start.
  test('the engine gets the run\'s agents and the search variables settled for the run', async () => {
    const { o, deps } = setup();
    o.webSearch = { service: 'parallel', problem: null, vars: { OPENCODE_ENABLE_PARALLEL: '1' } };
    await makeLengthEngine(o, deps)(64000);
    expect(deps.startOpenCodeServerFn.mock.calls[0][1]).toMatchObject({ agents: AGENTS, webSearchVars: { OPENCODE_ENABLE_PARALLEL: '1' } });
  });

  test('a throwing start is refused engine-failed, never throws, and nothing is verified', async () => {
    const { o, deps } = setup({ start: async () => { throw new Error('database is locked'); } });
    const got = await makeLengthEngine(o, deps)(64000);
    expect(got).toEqual({ refused: 'engine-failed', detail: 'database is locked' });
    expect(deps.listEngineAgentsFn).not.toHaveBeenCalled();
  });

  test('a verifier error is refused engine-unverified and the engine is closed', async () => {
    // Named mutant "UNVERIFIEDLEFTOPEN": do not close the engine on refusal.
    const widened = CLEAN.map((a) => (a.name === 'council-seat' ? { ...a, prompt: 'tree prompt' } : a));
    const { o, deps, engine } = setup({ agents: async () => widened });
    const got = await makeLengthEngine(o, deps)(64000);
    expect(got.refused).toBe('engine-unverified');
    expect(got.detail).toContain('the engine rendered the council agents differently');
    expect(got.engine).toBeUndefined();
    expect(engine.server.close).toHaveBeenCalledTimes(1);
  });

  test('a verifier with no agent list is refused engine-unverified', async () => {
    const { o, deps, engine } = setup({ agents: async () => null });
    const got = await makeLengthEngine(o, deps)(64000);
    expect(got.refused).toBe('engine-unverified');
    expect(got.detail).toContain('could not be verified');
    expect(engine.server.close).toHaveBeenCalledTimes(1);
  });

  test('while open, a process exit (a second signal\'s process.exit) SIGTERMs the engine; release removes the hook', async () => {
    // Named mutant "EXITUNREAPED": never install the exit hook.
    const { o, deps, engine } = setup();
    engine.server.goPid = 4242;
    deps.killFn = jest.fn();
    const before = process.listeners('exit');
    const got = await makeLengthEngine(o, deps)(64000);
    const added = process.listeners('exit').filter((l) => !before.includes(l));
    expect(added).toHaveLength(1);
    added[0]();
    expect(deps.killFn).toHaveBeenCalledWith(4242, 'SIGTERM');
    await got.release();
    expect(process.listeners('exit').filter((l) => !before.includes(l))).toHaveLength(0);
  });

  test('a refused engine leaves no exit hook behind', async () => {
    const { o, deps } = setup({ agents: async () => null });
    const before = process.listeners('exit').length;
    await makeLengthEngine(o, deps)(64000);
    expect(process.listeners('exit')).toHaveLength(before);
  });

  // Its log lines are true for both callers: the length pass (default purpose 'retry', which is
  // skipped on a refusal) and the findings-repair loop ('repair', which falls back to the run's
  // engine). Named mutant "PURPOSEBLIND": ignore `purpose` (every line worded for the retry).
  describe('log wording per purpose', () => {
    const { logger } = require('../../src/utils/logger');
    let warn; let info;
    beforeEach(() => {
      warn = jest.spyOn(logger, 'warn').mockImplementation(() => {});
      info = jest.spyOn(logger, 'info').mockImplementation(() => {});
    });
    afterEach(() => { warn.mockRestore(); info.mockRestore(); });

    test.each([
      ['retry (default)', undefined, 'Output-length retry engine did not start — the retry is skipped',
        'Output-length retry engine failed verification — closed, the retry is skipped', 'Output-length retry running on its own verified engine'],
      ['repair', { purpose: 'repair' }, "Findings-repair engine did not start — the repairs run on the run's own engine",
        "Findings-repair engine failed verification — closed, the repairs run on the run's own engine", 'Findings repairs running on their own verified engine'],
    ])('%s', async (_label, opts, startLine, verifyLine, okLine) => {
      const call = (s) => makeLengthEngine(s.o, s.deps)(64000, ...(opts ? [opts] : []));
      await call(setup({ start: async () => { throw new Error('boom'); } }));
      expect(warn.mock.calls[0][0]).toBe(startLine);
      await call(setup({ agents: async () => null }));
      expect(warn.mock.calls[1][0]).toBe(verifyLine);
      const got = await call(setup());
      expect(info.mock.calls.map((c) => c[0])).toContain(okLine);
      await got.release();
    });
  });

  // #307 Task 5: this engine (also the repair engine) verifies through validateSeatToolsAgainstEngine,
  // so a tree run's copy is in the folder list it asks about, with no change here; the live project
  // is not. Named mutant TREEUNVERIFIED (leave the copy out of verificationDirectories) reddens this.
  test('on a tree run the agent check asks about the copy, not the live project', async () => {
    const seatGrant = ['glob', 'grep', 'read'];
    const rendered = [
      { name: 'council-seat', mode: 'primary', permission: [
        { permission: '*', pattern: '*', action: 'deny' },
        ...seatGrant.map((id) => ({ permission: id, pattern: '*', action: 'allow' })),
        ...['*.env', '*.env.*', '*.envrc'].map((p) => ({ permission: 'read', pattern: p, action: 'deny' })),
      ] },
      CLEAN[1],
    ];
    const { o, deps } = setup({ agents: async () => rendered });
    const project = fs.mkdtempSync(path.join(os.tmpdir(), 'len309p-')); dirs.push(project);
    const snap = fs.mkdtempSync(path.join(os.tmpdir(), 'len309t-')); dirs.push(snap);
    Object.assign(o, { project, seatTools: seatGrant, seatToolsLocal: true, tree: { dir: snap } });
    deps.listEngineToolIdsFn = jest.fn(async () => ['glob', 'grep', 'read']);
    const got = await makeLengthEngine(o, deps)(64000);
    expect(got.refused).toBeUndefined();
    const asked = deps.listEngineAgentsFn.mock.calls.map((c) => c[1]);
    expect(asked).toEqual([o.runDir, path.join(o.runDir, '_scratch'), snap]);
    expect(asked).not.toContain(project);
    expect(deps.listEngineToolIdsFn.mock.calls[0][1]).toBe(snap);
    await got.release();
  });

  test('the engine handed to the verifier is the NEW one, not the run\'s', async () => {
    // Named mutant "VERIFIEDSHARED": verify `o`'s/the run's engine instead of the one just started.
    const { o, deps, engine } = setup();
    await makeLengthEngine(o, deps)(64000);
    expect(deps.listEngineAgentsFn).toHaveBeenCalled();
    for (const [handle] of deps.listEngineAgentsFn.mock.calls) {
      expect(handle).toEqual({ serverClient: engine.client, server: engine.server });
    }
  });
});
