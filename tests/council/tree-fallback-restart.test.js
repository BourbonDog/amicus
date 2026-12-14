// tests/council/tree-fallback-restart.test.js
'use strict';

/**
 * #307 step 3a, council round 1 review I1/M4: the tools-unlisted fallback of tree-fallback.js :: seatToolsGate with a
 * REAL acquire path (a fake startOpenCodeServerFn, no injected launchers). Server 1 is started with the tree's agents,
 * closed exactly once, and server 2 is started with the no-tree agents (no read/glob/grep, the tool-output deny kept);
 * the fallback notice prints once, each route notice prints once, the gate restarts at most once, and run.json's
 * `sharedServer` record is the second start's alone.
 *
 * Named mutant RESTARTLEAKSSERVER (delete the releaseRunServer line in tree-fallback.js :: releaseServer, which both
 * restarts and the #322 throw paths share): the close row reddens.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const runState = require('../../src/council/run-state');
const { seatToolsGate } = require('../../src/council/tree-fallback');

let tmp; let project; let runDir; let snap; let notices; let errs;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tree-fallback-restart-'));
  project = path.join(tmp, 'proj');
  runDir = path.join(project, 'council-r1');
  snap = path.join(tmp, 'snap');
  fs.mkdirSync(runDir, { recursive: true });
  fs.mkdirSync(snap);
  runState.initRun(runDir, { schemaVersion: 2, type: 'council-run', runId: 'r1', status: 'running', stages: [] });
  notices = [];
  errs = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
});
afterEach(() => { errs.mockRestore(); fs.rmSync(tmp, { recursive: true, force: true }); });

const ROUTE_NOTICE = 'gemini routed through openrouter for this run';
const GRANTED = (agent, id) => Boolean(agent.tools && agent.tools[id] === true);

function harness() {
  const servers = [];
  const startOpenCodeServerFn = async (mcp, options) => {
    const s = { n: servers.length + 1, agents: options.agents, closes: 0, url: 'http://127.0.0.1:1', goPid: 1000 + servers.length };
    s.close = async () => { s.closes += 1; };
    servers.push(s);
    return { client: {}, server: s };
  };
  const tree = { dir: snap, source: 'working-tree', scope: 'tracked', files: 1, bytes: 1, withheld: {}, defaulted: true, released: 0 };
  tree.release = () => { tree.released += 1; };
  // Judges typed off: this file is about the seats' copy fallback; judge reading (on by default) is judge-tree-gate.test.js's.
  const o = { runId: 'r1', runDir, project, models: ['gemini', 'gpt'], chair: 'deepseek', tree, treeJudges: false };
  const deps = {
    startOpenCodeServerFn,
    resolveRouteFn: async ({ model }) => ({ kind: 'resolved', executableId: `openrouter/x/${model}`, ...(model === 'gemini' ? { notice: ROUTE_NOTICE } : {}) }),
    statsFn: () => [],
    listEngineToolIdsFn: jest.fn(async () => null), // the engine never lists its tools
    listEngineAgentsFn: jest.fn(async () => ([
      { name: 'council-seat', mode: 'primary', permission: [{ permission: '*', pattern: '*', action: 'deny' }] },
      { name: 'council-support', mode: 'primary', permission: [{ permission: '*', pattern: '*', action: 'deny' }] },
    ])),
    treeNotice: (s) => notices.push(s),
  };
  return { servers, o, tree, deps };
}

test('tools unlisted on a default tree: server 1 closed once, server 2 started with the no-tree agents, once', async () => {
  const { servers, o, tree, deps } = harness();
  const degrade = { note: () => {} };
  const gate = await seatToolsGate(o, deps, degrade);
  expect(gate.error).toBeNull();
  expect(servers).toHaveLength(2); // never a third start
  const [s1, s2] = servers;
  expect(s1.closes).toBe(1);
  expect(s2.closes).toBe(0); // the caller (run.js finalize) owns server 2
  expect(gate.sharedServer.server).toBe(s2);
  for (const id of ['read', 'glob', 'grep']) {
    expect(GRANTED(s1.agents['council-seat'], id)).toBe(true);
    expect(GRANTED(s2.agents['council-seat'], id)).toBe(false);
  }
  const ext = s2.agents['council-seat'].permission.external_directory;
  expect(ext['*']).toBe('deny');
  expect(Object.keys(ext).filter((k) => k !== '*' && /tool-output/.test(k)).map((k) => ext[k])).toEqual(['deny']); // the tool-output deny is kept
  expect(o.tree).toBeUndefined();
  expect(tree.released).toBe(1);
  expect(notices).toHaveLength(1);
  expect(notices[0]).toContain("the run's engine did not list its tools");
  const routeLines = errs.mock.calls.map((c) => String(c[0])).filter((l) => l.includes(ROUTE_NOTICE));
  expect(routeLines).toHaveLength(1);
  expect(runState.readRun(runDir).sharedServer.goPid).toBe(s2.goPid);
});

test('a failed second start leaves only its own record: no closed server 1 beside it', async () => {
  const { servers, o, deps } = harness();
  const start = deps.startOpenCodeServerFn;
  deps.startOpenCodeServerFn = async (...a) => { if (servers.length === 1) { throw new Error('second start failed'); } return start(...a); };
  const gate = await seatToolsGate(o, deps, { note: () => {} });
  expect(servers).toHaveLength(1);
  expect(servers[0].closes).toBe(1);
  expect(gate.sharedServer).toBeNull();
  const run = runState.readRun(runDir);
  expect(run).not.toHaveProperty('sharedServer');
  expect(run.sharedServerUnavailable.error).toBe('second start failed');
});

/**
 * Council round 2 A1 with the real acquire path: a render mismatch at the copy restarts once (server 1 closed, server 2
 * with the no-tree agents); a mismatch that persists without the tree stops after the second gate. Named mutant
 * FALLBACKLOOPS (make the fallback `if` in tree-fallback.js a `while`): the persistent row reddens (the lister's guard
 * throws on a third gate).
 */
describe('council round 2 A1: render mismatches with a real server start', () => {
  const WIDEN = { permission: 'external_directory', pattern: '/elsewhere/*', action: 'allow' };
  const seat = (tools, extra) => [{ permission: '*', pattern: '*', action: 'deny' },
    ...tools.map((id) => ({ permission: id, pattern: '*', action: 'allow' })),
    ...(tools.includes('read') ? ['*.env', '*.env.*', '*.envrc'].map((p) => ({ permission: 'read', pattern: p, action: 'deny' })) : []),
    ...(extra ? [WIDEN] : [])];
  const support = { name: 'council-support', mode: 'primary', permission: [{ permission: '*', pattern: '*', action: 'deny' }] };
  /** Renders what the server was started with; `widen(dir)` adds the widening allow. Throws on a third gate (a loop). */
  const renderLister = (widen) => {
    let gates = new Set();
    return jest.fn(async (shared, dir) => {
      gates.add(shared && shared.server ? shared.server.n : 0);
      if (gates.size > 2) { gates = new Set(); throw new Error('a third gate: the fallback looped'); }
      const tools = Object.keys((shared.server.agents['council-seat'] || {}).tools || {}).filter((k) => k !== '*');
      return [{ name: 'council-seat', mode: 'primary', permission: seat(tools, widen(dir)) }, support];
    });
  };

  test('a mismatch only at the copy: server 1 closed once, server 2 without tree tools, one notice', async () => {
    const { servers, o, tree, deps } = harness();
    deps.listEngineToolIdsFn = jest.fn(async () => ['glob', 'grep', 'read']);
    deps.listEngineAgentsFn = renderLister((dir) => dir === snap);
    const gate = await seatToolsGate(o, deps, { note: () => {} });
    expect(gate.error).toBeNull();
    expect(servers).toHaveLength(2);
    expect(servers[0].closes).toBe(1);
    expect(servers[1].closes).toBe(0);
    expect(GRANTED(servers[1].agents['council-seat'], 'read')).toBe(false);
    expect(tree.released).toBe(1);
    expect(notices).toHaveLength(1);
    expect(notices[0]).toContain("an opencode.json the engine loaded gives amicus's council-seat agent an external_directory entry");
    expect(runState.readRun(runDir).sharedServer.goPid).toBe(servers[1].goPid);
  });

  test('a mismatch that persists: two gates, never a third; the no-tree refusal; no notice', async () => {
    const { servers, o, tree, deps } = harness();
    deps.listEngineToolIdsFn = jest.fn(async () => ['glob', 'grep', 'read']);
    deps.listEngineAgentsFn = renderLister(() => true);
    const gate = await seatToolsGate(o, deps, { note: () => {} });
    expect(gate.error.message).toContain(`directory ${runDir})`);
    expect(servers).toHaveLength(2);
    expect(servers[0].closes).toBe(1);
    expect(gate.sharedServer.server).toBe(servers[1]); // run.js finalize closes it
    expect(tree.released).toBe(1);
    expect(o.tree).toBeUndefined();
    expect(notices).toEqual([]);
  });
});

/** Council round 2 A5: run-state's checkpoint really deletes a key written as undefined (JSON drops it). */
test('A5: checkpoint with sharedServer undefined removes the key from run.json', () => {
  runState.checkpoint(runDir, { sharedServer: { acquired: true, goPid: 7 }, sharedServerUnavailable: { error: 'x' } });
  expect(runState.readRun(runDir).sharedServer.goPid).toBe(7);
  runState.checkpoint(runDir, { sharedServer: undefined, sharedServerUnavailable: undefined });
  const raw = fs.readFileSync(path.join(runDir, 'run.json'), 'utf8');
  expect(raw).not.toContain('sharedServer');
  expect(runState.readRun(runDir)).not.toHaveProperty('sharedServer');
});

/** A run with no tree is one gate, as before this wave: one server start, a refusal is the run's error, no notice. */
describe('no tree: the gate runs once', () => {
  const support = { name: 'council-support', mode: 'primary', permission: [{ permission: '*', pattern: '*', action: 'deny' }] };
  const seatDeny = (extra) => ({ name: 'council-seat', mode: 'primary', permission: [{ permission: '*', pattern: '*', action: 'deny' }, ...extra] });
  test.each([
    ['clean', [], null],
    ['a render mismatch', [{ permission: 'external_directory', pattern: '/elsewhere/*', action: 'allow' }], "an opencode.json the engine loaded gives amicus's council-seat agent an external_directory entry"],
  ])('%s', async (_n, extra, error) => {
    const { servers, o, deps } = harness();
    delete o.tree;
    deps.listEngineAgentsFn = jest.fn(async () => [seatDeny(extra), support]);
    const gate = await seatToolsGate(o, deps, { note: () => {} });
    expect(servers).toHaveLength(1);
    expect(servers[0].closes).toBe(0); // run.js finalize owns it
    expect(notices).toEqual([]);
    if (error) { expect(gate.error.message).toContain(error); } else { expect(gate.error).toBeNull(); }
    expect(deps.listEngineToolIdsFn).not.toHaveBeenCalled(); // a no-tree review seat holds no tools: nothing to declare
  });
});

/**
 * Council round 2 review M2: a failed first engine start on a default tree is not left behind by the restart. Only the
 * surviving attempt's outcome is recorded (run.json `degrades`) and printed. Named mutant STALEDEGRADE (tree-fallback.js:
 * the first attempt notes into the real sink): both rows redden.
 */
describe('review M2: the first attempt\'s degrade does not survive a restart', () => {
  const { createDegradeSink } = require('../../src/council/run-degrade');
  const sinkFor = () => {
    const degraded = { value: false };
    const lines = [];
    return { degraded, lines, degrade: createDegradeSink({ runDir, degraded, write: (s) => lines.push(s) }) };
  };

  test('first start fails, second succeeds: no degrade recorded or printed, the run is not degraded', async () => {
    const { servers, o, deps } = harness();
    const start = deps.startOpenCodeServerFn;
    let calls = 0;
    deps.startOpenCodeServerFn = async (...a) => { calls += 1; if (calls === 1) { throw new Error('first start failed'); } return start(...a); };
    const { degraded, lines, degrade } = sinkFor();
    const gate = await seatToolsGate(o, deps, degrade);
    expect(gate.error).toBeNull();
    expect(servers).toHaveLength(1);
    expect(degraded.value).toBe(false);
    expect(lines).toEqual([]);
    const run = runState.readRun(runDir);
    expect(run.degrades).toBeUndefined();
    expect(run).not.toHaveProperty('sharedServerUnavailable');
    expect(run.sharedServer.goPid).toBe(servers[0].goPid);
  });

  test('both starts fail: the degrade is recorded and printed once, the run is degraded', async () => {
    const { o, deps } = harness();
    deps.startOpenCodeServerFn = async () => { throw new Error('no engine'); };
    const { degraded, lines, degrade } = sinkFor();
    const gate = await seatToolsGate(o, deps, degrade);
    expect(gate.error).toBeNull();
    expect(degraded.value).toBe(true);
    expect(lines).toHaveLength(1);
    expect(runState.readRun(runDir).degrades).toHaveLength(1);
    expect(runState.readRun(runDir).sharedServerUnavailable.error).toBe('no engine');
  });

  test('a default that stands (no restart) still records its first attempt\'s degrade', async () => {
    const { o, deps } = harness();
    deps.startOpenCodeServerFn = async () => { throw new Error('no engine'); };
    deps.listEngineToolIdsFn = jest.fn(async () => ['glob', 'grep', 'read']); // the tree is not refused
    deps.listEngineAgentsFn = jest.fn(async () => ([
      { name: 'council-seat', mode: 'primary', permission: [{ permission: '*', pattern: '*', action: 'deny' },
        ...['glob', 'grep', 'read'].map((id) => ({ permission: id, pattern: '*', action: 'allow' })),
        ...['*.env', '*.env.*', '*.envrc'].map((p) => ({ permission: 'read', pattern: p, action: 'deny' }))] },
      { name: 'council-support', mode: 'primary', permission: [{ permission: '*', pattern: '*', action: 'deny' }] },
    ]));
    const { degraded, lines, degrade } = sinkFor();
    const gate = await seatToolsGate(o, deps, degrade);
    expect(gate.error).toBeNull();
    expect(o.tree).toBeDefined();
    expect(degraded.value).toBe(true);
    expect(lines).toHaveLength(1);
  });
});

/** #322: a throw inside the gate after an attempt's engine started must release that attempt's server and rethrow as it is. */
describe('#322: a throw after the server started releases it', () => {
  const rst = require('../../src/council/run-seat-tools');
  afterEach(() => { jest.restoreAllMocks(); });

  test('a throw after the first attempt acquired its server releases it and rethrows the same error', async () => {
    const { servers, o, deps } = harness();
    const err = new Error('validate blew up');
    jest.spyOn(rst, 'validateSeatToolsAgainstEngine').mockRejectedValue(err);
    await expect(seatToolsGate(o, deps, { note: () => {} })).rejects.toBe(err);
    expect(servers).toHaveLength(1);
    expect(servers[0].closes).toBe(1);
  });

  test('a throw in the restart attempt releases that attempt\'s server (the first was already released)', async () => {
    const { servers, o, deps } = harness();
    const err = new Error('second validate blew up');
    const real = rst.validateSeatToolsAgainstEngine;
    let n = 0;
    jest.spyOn(rst, 'validateSeatToolsAgainstEngine').mockImplementation(async (...a) => {
      n += 1;
      if (n === 2) { throw err; }
      return real(...a);
    });
    await expect(seatToolsGate(o, deps, { note: () => {} })).rejects.toBe(err);
    expect(servers).toHaveLength(2);
    expect(servers[0].closes).toBe(1); // released once by the restart, never twice
    expect(servers[1].closes).toBe(1);
  });

  test('a release that itself throws does not replace the original error', async () => {
    const { servers, o, deps } = harness();
    const err = new Error('validate blew up');
    jest.spyOn(rst, 'validateSeatToolsAgainstEngine').mockRejectedValue(err);
    const start = deps.startOpenCodeServerFn;
    deps.startOpenCodeServerFn = async (...a) => { const r = await start(...a); r.server.close = async () => { throw new Error('close failed'); }; return r; };
    await expect(seatToolsGate(o, deps, { note: () => {} })).rejects.toBe(err);
    expect(servers).toHaveLength(1);
  });

  test('a throwing treeNotice after the restart attempt passed releases the second server once and rethrows', async () => {
    const { servers, o, deps } = harness();
    const err = new Error('notice blew up');
    deps.treeNotice = () => { throw err; };
    await expect(seatToolsGate(o, deps, { note: () => {} })).rejects.toBe(err);
    expect(servers).toHaveLength(2);
    expect(servers[0].closes).toBe(1);
    expect(servers[1].closes).toBe(1);
  });

  test('a throwing tree.announce after a first attempt that passed releases its server once and rethrows', async () => {
    const { servers, o, tree, deps } = harness();
    const err = new Error('announce blew up');
    deps.listEngineToolIdsFn = jest.fn(async () => ['glob', 'grep', 'read']);
    deps.listEngineAgentsFn = jest.fn(async (shared) => {
      const tools = Object.keys((shared.server.agents['council-seat'] || {}).tools || {}).filter((k) => k !== '*');
      const deny = { permission: '*', pattern: '*', action: 'deny' };
      return [{ name: 'council-seat', mode: 'primary', permission: [deny, ...tools.map((id) => ({ permission: id, pattern: '*', action: 'allow' })),
        ...['*.env', '*.env.*', '*.envrc'].map((p) => ({ permission: 'read', pattern: p, action: 'deny' }))] },
      { name: 'council-support', mode: 'primary', permission: [deny] }];
    });
    tree.announce = () => { throw err; };
    await expect(seatToolsGate(o, deps, { note: () => {} })).rejects.toBe(err);
    expect(servers).toHaveLength(1);
    expect(servers[0].closes).toBe(1);
  });

  // R15 (council finding A2): a release on a throw path also drops the run.json record acquireRunServer wrote, as the
  // restarts' release does, so run.json never names a closed server; the original error still propagates as it is.
  const SERVER_KEYS = ['sharedServer', 'sharedServerUnavailable'];
  const recordAtThrow = () => runState.readRun(runDir).sharedServer;
  const noServerRecord = () => { for (const k of SERVER_KEYS) { expect(runState.readRun(runDir)).not.toHaveProperty(k); } };

  test('R15: a throw from validate after the first attempt acquired its server leaves run.json with no sharedServer record', async () => {
    const { servers, o, deps } = harness();
    const err = new Error('validate blew up');
    let seen;
    jest.spyOn(rst, 'validateSeatToolsAgainstEngine').mockImplementation(async () => { seen = recordAtThrow(); throw err; });
    await expect(seatToolsGate(o, deps, { note: () => {} })).rejects.toBe(err);
    expect(seen.goPid).toBe(servers[0].goPid); // the record was there when validate threw
    noServerRecord();
  });

  test('R15: a throw from validate in the restart attempt leaves run.json with no sharedServer record', async () => {
    const { servers, o, deps } = harness();
    const err = new Error('second validate blew up');
    const real = rst.validateSeatToolsAgainstEngine;
    let n = 0;
    let seen;
    jest.spyOn(rst, 'validateSeatToolsAgainstEngine').mockImplementation(async (...a) => {
      n += 1;
      if (n === 2) { seen = recordAtThrow(); throw err; }
      return real(...a);
    });
    await expect(seatToolsGate(o, deps, { note: () => {} })).rejects.toBe(err);
    expect(seen.goPid).toBe(servers[1].goPid);
    noServerRecord();
  });

  test('R15: a throw later in the gate (the notice, after the restart attempt passed) leaves run.json with no sharedServer record', async () => {
    const { servers, o, deps } = harness();
    const err = new Error('notice blew up');
    let seen;
    deps.treeNotice = () => { seen = recordAtThrow(); throw err; };
    await expect(seatToolsGate(o, deps, { note: () => {} })).rejects.toBe(err);
    expect(seen.goPid).toBe(servers[1].goPid);
    noServerRecord();
  });

  test('R15: a record that cannot be cleared does not replace the original error, and the server is still closed', async () => {
    const { servers, o, deps } = harness();
    const err = new Error('validate blew up');
    jest.spyOn(rst, 'validateSeatToolsAgainstEngine').mockRejectedValue(err);
    const checkpoint = runState.checkpoint;
    const spy = jest.spyOn(runState, 'checkpoint').mockImplementation((dir, patch) => {
      if (Object.prototype.hasOwnProperty.call(patch, 'sharedServer') && patch.sharedServer === undefined) { throw new Error('disk full'); }
      return checkpoint(dir, patch);
    });
    await expect(seatToolsGate(o, deps, { note: () => {} })).rejects.toBe(err);
    expect(servers[0].closes).toBe(1);
    expect(spy.mock.calls.some(([, p]) => 'sharedServer' in p && p.sharedServer === undefined)).toBe(true); // it was tried
  });

  test('R15: a throw after a start that failed keeps the true sharedServerUnavailable record (no server was acquired)', async () => {
    const { o, deps } = harness();
    deps.startOpenCodeServerFn = async () => { throw new Error('engine would not start'); };
    const err = new Error('validate blew up');
    jest.spyOn(rst, 'validateSeatToolsAgainstEngine').mockRejectedValue(err);
    await expect(seatToolsGate(o, deps, { note: () => {} })).rejects.toBe(err);
    const run = runState.readRun(runDir);
    expect(run).not.toHaveProperty('sharedServer');
    expect(run.sharedServerUnavailable.error).toBe('engine would not start');
  });

  // Review M2: the same R15.1 rule in seatToolsGate's own catch, for a throw after prepare returned. A default tree holds
  // the failed start's degrade; it is noted only after the gate passed, and that note throws.
  test('R15.1: a throw after an attempt whose start failed passed the gate keeps the true sharedServerUnavailable record', async () => {
    const { o, deps } = harness();
    deps.startOpenCodeServerFn = async () => { throw new Error('engine would not start'); };
    jest.spyOn(rst, 'validateSeatToolsAgainstEngine').mockResolvedValue({ error: null });
    const err = new Error('degrade sink blew up');
    const degrade = { note: jest.fn(() => { throw err; }) };
    await expect(seatToolsGate(o, deps, degrade)).rejects.toBe(err);
    expect(degrade.note).toHaveBeenCalledTimes(1); // the held degrade of the failed start, noted after the gate passed
    const run = runState.readRun(runDir);
    expect(run).not.toHaveProperty('sharedServer');
    expect(run.sharedServerUnavailable.error).toBe('engine would not start');
  });

  test('R15: an attempt that acquired no server (launchers injected) clears no record on a throw', async () => {
    const { o, deps } = harness();
    deps.launchers = {};
    const err = new Error('validate blew up');
    jest.spyOn(rst, 'validateSeatToolsAgainstEngine').mockRejectedValue(err);
    const spy = jest.spyOn(runState, 'checkpoint');
    await expect(seatToolsGate(o, deps, { note: () => {} })).rejects.toBe(err);
    expect(spy.mock.calls.filter(([, p]) => 'sharedServer' in p)).toEqual([]);
  });
});

/**
 * r2 B1/C1: a signal that already fired stops both gate restarts. A restart would run a second engine preparation (an npm
 * install of up to 300 s) and another engine start for a run the user aborted, and print a "copy skipped" notice for it.
 * The refused attempt and its server come back as they are; run.js finalizes with the signal's exit code and releases it.
 * Named mutant RESTARTIGNORESSIGNAL: delete a `!(deps.isSignalled ...)` term in tree-fallback.js :: gateBody; its row reddens.
 */
describe('r2 B1/C1: a signalled run does not restart the gate', () => {
  const rendersAll = (omitJudge) => jest.fn(async (shared) => {
    const agents = shared.server.agents || {};
    const deny = { permission: '*', pattern: '*', action: 'deny' };
    return Object.keys(agents).filter((n) => !(omitJudge && n === 'council-judge')).map((name) => {
      const tools = Object.keys(agents[name].tools || {}).filter((k) => k !== '*' && agents[name].tools[k] === true);
      return { name, mode: 'primary', permission: [deny, ...tools.map((id) => ({ permission: id, pattern: '*', action: 'allow' })),
        ...(tools.includes('read') ? ['*.env', '*.env.*', '*.envrc'].map((p) => ({ permission: 'read', pattern: p, action: 'deny' })) : [])] };
    });
  });

  test('a default copy, tools unlisted, signalled: one start, no notice, no announce, the refusal and its server returned', async () => {
    const { servers, o, tree, deps } = harness();
    tree.announce = jest.fn();
    deps.isSignalled = () => true;
    const gate = await seatToolsGate(o, deps, { note: () => {} });
    expect(servers).toHaveLength(1); // no second start (and so no second engine preparation)
    expect(servers[0].closes).toBe(0); // run.js finalize releases it
    expect(gate.error).not.toBeNull();
    expect(gate.sharedServer.server).toBe(servers[0]);
    expect(o.tree).toBe(tree); // the copy is not dropped
    expect(tree.released).toBe(0);
    expect(notices).toEqual([]);
    expect(tree.announce).not.toHaveBeenCalled();
  });

  test('control: the same run not signalled restarts once, as before', async () => {
    const { servers, o, deps } = harness();
    deps.isSignalled = () => false;
    const gate = await seatToolsGate(o, deps, { note: () => {} });
    expect(gate.error).toBeNull();
    expect(servers).toHaveLength(2);
    expect(servers[0].closes).toBe(1);
    expect(notices).toHaveLength(1);
  });

  test('a judge refusal (council-judge not registered), signalled: one start, no judge restart, no notice, no copy restart', async () => {
    const { servers, o, tree, deps } = harness();
    delete o.treeJudges; // judges read by default
    deps.listEngineToolIdsFn = jest.fn(async () => ['glob', 'grep', 'read']);
    deps.listEngineAgentsFn = rendersAll(true);
    deps.isSignalled = () => true;
    const gate = await seatToolsGate(o, deps, { note: () => {} });
    expect(servers).toHaveLength(1);
    expect(servers[0].closes).toBe(0);
    expect(gate.error && gate.error.agent).toBe('council-judge');
    expect(gate.sharedServer.server).toBe(servers[0]);
    expect(o.tree).toBe(tree);
    expect(notices).toEqual([]);
  });

  test('control: the same judge refusal not signalled restarts without judge reading and prints its notice', async () => {
    const { servers, o, deps } = harness();
    delete o.treeJudges;
    deps.listEngineToolIdsFn = jest.fn(async () => ['glob', 'grep', 'read']);
    deps.listEngineAgentsFn = rendersAll(true);
    deps.isSignalled = () => false;
    const gate = await seatToolsGate(o, deps, { note: () => {} });
    expect(gate.error).toBeNull();
    expect(servers).toHaveLength(2);
    expect(servers[0].closes).toBe(1);
    expect(notices).toHaveLength(1);
  });
});
