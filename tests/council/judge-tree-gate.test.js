// tests/council/judge-tree-gate.test.js
'use strict';

/**
 * #307 step 4, Task 4: tree-fallback.js :: seatToolsGate with judges that read the copy. The real acquire path (a fake
 * startOpenCodeServerFn, no injected launchers, as tree-fallback-restart.test.js), so a restart's server close and
 * second start are observed. The lister renders exactly what each server was started with, then applies a case's edit.
 *
 * Named mutants (src/council/run-seat-tools.js, src/council/tree-fallback.js):
 * JUDGEUNVERIFIED (the check loop never adds council-judge): case 3 reddens.
 * JUDGEDROPSCOPY (the judge-agent branch falls through to dropping the default copy): case 4 reddens.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const runState = require('../../src/council/run-state');
const { seatToolsGate } = require('../../src/council/tree-fallback');
const { buildCouncilAgents } = require('../../src/council/seat-tools');
const { verificationDirectories } = require('../../src/council/run-seat-tools-verify');
const { TREE_JUDGES_NO_COPY, TREE_JUDGES_SKIPPED } = require('../../src/council/tree-text');

let tmp; let project; let runDir; let snap; let notices; let errs;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'judge-tree-gate-'));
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

const ENV_DENY = ['*.env', '*.env.*', '*.envrc'];
const WIDEN = { permission: 'external_directory', pattern: '/elsewhere/*', action: 'allow' };
/** The well-formed rendering of one registered agent: the wildcard deny, each granted tool, the `.env` read denials. */
const rendered = (cfg) => {
  const tools = Object.keys((cfg && cfg.tools) || {}).filter((k) => k !== '*' && cfg.tools[k] === true);
  return [{ permission: '*', pattern: '*', action: 'deny' },
    ...tools.map((id) => ({ permission: id, pattern: '*', action: 'allow' })),
    ...(tools.includes('read') ? ENV_DENY.map((p) => ({ permission: 'read', pattern: p, action: 'deny' })) : [])];
};
/**
 * A lister that renders every agent the server registered; `edit(name, dir, rules)` returns the rules to report, or
 * null to leave that agent out of the answer. Records which agent names each call answered for.
 */
const renderLister = (edit = (_n, _d, r) => r) => jest.fn(async (shared, dir) => {
  const agents = shared.server.agents || {};
  return Object.keys(agents).map((name) => {
    const rules = edit(name, dir, rendered(agents[name]));
    return rules ? { name, mode: 'primary', permission: rules } : null;
  }).filter(Boolean);
});

function harness({ defaulted = false, tree: withTree = true, extra = {} } = {}) {
  const servers = [];
  const startOpenCodeServerFn = async (mcp, options) => {
    const s = { n: servers.length + 1, agents: options.agents, closes: 0, url: 'http://127.0.0.1:1', goPid: 1000 + servers.length };
    s.close = async () => { s.closes += 1; };
    servers.push(s);
    return { client: {}, server: s };
  };
  const tree = { dir: snap, source: 'working-tree', scope: 'tracked', files: 1, bytes: 1, withheld: {}, released: 0, ...(defaulted ? { defaulted: true } : {}) };
  tree.release = () => { tree.released += 1; };
  const o = { runId: 'r1', runDir, project, models: ['gemini', 'gpt'], chair: 'deepseek', ...(withTree ? { tree } : {}), ...extra };
  const deps = {
    startOpenCodeServerFn,
    resolveRouteFn: async ({ model }) => ({ kind: 'resolved', executableId: `openrouter/x/${model}` }),
    statsFn: () => [],
    listEngineToolIdsFn: jest.fn(async () => ['glob', 'grep', 'read']),
    listEngineAgentsFn: renderLister(),
    treeNotice: (s) => notices.push(s),
  };
  return { servers, o, tree, deps };
}
const omitJudge = (name, _d, r) => (name === 'council-judge' ? null : r);
const run = () => runState.readRun(runDir);

test('1. no tree, judges not wanted: two agents registered and asked about, as before (the byte-identical pin)', async () => {
  const { servers, o, deps } = harness({ tree: false });
  const seen = [];
  deps.listEngineAgentsFn = jest.fn(async () => {
    const two = [{ name: 'council-seat', mode: 'primary', permission: [{ permission: '*', pattern: '*', action: 'deny' }] },
      { name: 'council-support', mode: 'primary', permission: [{ permission: '*', pattern: '*', action: 'deny' }] }];
    // Record each name the gate looks up.
    const orig = two.find.bind(two);
    two.find = (fn) => { const hit = orig(fn); if (hit) { seen.push(hit.name); } return hit; };
    return two;
  });
  const gate = await seatToolsGate(o, deps, { note: () => {} });
  expect(gate.error).toBeNull();
  expect(Object.keys(o.councilAgents).sort()).toEqual(['council-seat', 'council-support']);
  expect(o.councilAgents).toEqual(buildCouncilAgents({ tools: [] }));
  expect(Object.keys(servers[0].agents).sort()).toEqual(['council-seat', 'council-support']);
  expect(new Set(seen)).toEqual(new Set(['council-seat', 'council-support']));
  expect(o.judgeTree).toBe(false);
  expect(o).not.toHaveProperty('treeJudgesSkipped');
  expect(run()).not.toHaveProperty('treeJudgesSkipped');
  expect(notices).toEqual([]);
});

test('1b. a tree run whose judges are typed off registers the two agents it always did', async () => {
  const { servers, o, deps } = harness({ extra: { treeJudges: false } });
  const gate = await seatToolsGate(o, deps, { note: () => {} });
  expect(gate.error).toBeNull();
  expect(o.judgeTree).toBe(false);
  expect(Object.keys(servers[0].agents).sort()).toEqual(['council-seat', 'council-support']);
  expect(o.councilAgents).toEqual(buildCouncilAgents({ tools: ['glob', 'grep', 'read'] }));
});

describe('7. the shipped default (no seam, nothing typed)', () => {
  test('a copy run registers council-judge, settles judgeTree true, no notice', async () => {
    const { servers, o, tree, deps } = harness();
    const gate = await seatToolsGate(o, deps, { note: () => {} });
    expect(gate.error).toBeNull();
    expect(o.judgeTree).toBe(true);
    expect(Object.keys(o.councilAgents).sort()).toEqual(['council-judge', 'council-seat', 'council-support']);
    expect(Object.keys(servers[0].agents).sort()).toEqual(['council-judge', 'council-seat', 'council-support']);
    expect(servers).toHaveLength(1);
    expect(tree.released).toBe(0);
    expect(notices).toEqual([]);
  });

  // Review Focus 1: no copy for any reason, nothing typed: the run is today's, with no extra notice.
  test.each([
    ['--no-tree (no reason recorded)', undefined],
    ['not a git repository', { reason: 'this folder is not a git repository' }],
    ['copy skipped', { reason: 'the copy could not be made' }],
  ])('no copy (%s): two agents, judgeTree false, no notice, no judge record', async (_n, treeSkipped) => {
    const { servers, o, deps } = harness({ tree: false, extra: treeSkipped ? { treeSkipped } : {} });
    const gate = await seatToolsGate(o, deps, { note: () => {} });
    expect(gate.error).toBeNull();
    expect(o.judgeTree).toBe(false);
    expect(o.councilAgents).toEqual(buildCouncilAgents({ tools: [] }));
    expect(Object.keys(servers[0].agents).sort()).toEqual(['council-seat', 'council-support']);
    expect(o).not.toHaveProperty('treeJudgesSkipped');
    expect(run()).not.toHaveProperty('treeJudgesSkipped');
    expect(notices).toEqual([]);
  });

  // Review Focus 2: typed off on a copy run registers no council-judge.
  test('--no-tree-judges on a copy run: no council-judge registered, the two agents it always had', async () => {
    const { servers, o, deps } = harness({ extra: { treeJudges: false } });
    const gate = await seatToolsGate(o, deps, { note: () => {} });
    expect(gate.error).toBeNull();
    expect(o.judgeTree).toBe(false);
    expect(o.councilAgents).toEqual(buildCouncilAgents({ tools: ['glob', 'grep', 'read'] }));
    expect(Object.keys(servers[0].agents)).not.toContain('council-judge');
    expect(notices).toEqual([]);
  });
});

describe('2. a tree, judges typed on, all three agents well formed', () => {
  test('the gate passes with three agents', async () => {
    const { servers, o, tree, deps } = harness({ extra: { treeJudges: true } });
    const gate = await seatToolsGate(o, deps, { note: () => {} });
    expect(gate.error).toBeNull();
    expect(o.judgeTree).toBe(true);
    expect(Object.keys(o.councilAgents).sort()).toEqual(['council-judge', 'council-seat', 'council-support']);
    expect(Object.keys(servers[0].agents).sort()).toEqual(['council-judge', 'council-seat', 'council-support']);
    expect(servers).toHaveLength(1);
    expect(tree.released).toBe(0);
    expect(notices).toEqual([]);
  });

  test('the judge agent is checked in every folder the launch check covers', async () => {
    const { o } = harness();
    const dirs = verificationDirectories(o);
    expect(dirs).toContain(snap);
    for (const bad of dirs) {
      const h = harness({ extra: { treeJudges: true } });
      h.deps.listEngineAgentsFn = renderLister((name, dir, r) => (name === 'council-judge' && dir === bad ? null : r));
      const gate = await seatToolsGate(h.o, h.deps, { note: () => {} });
      expect(gate.error).not.toBeNull();
      expect(gate.error.agent).toBe('council-judge');
    }
  });
});

test('3. a tree, judges typed on, the engine did not register council-judge: refused, the copy kept', async () => {
  const { servers, o, tree, deps } = harness({ extra: { treeJudges: true } });
  deps.listEngineAgentsFn = renderLister(omitJudge);
  const gate = await seatToolsGate(o, deps, { note: () => {} });
  expect(gate.error).not.toBeNull();
  expect(gate.error.message).toContain('council-judge');
  expect(gate.error.agent).toBe('council-judge');
  expect(o.tree).toBe(tree);
  expect(tree.released).toBe(0);
  expect(servers).toHaveLength(1);
  expect(notices).toEqual([]);
  expect(run()).not.toHaveProperty('treeJudgesSkipped');
  expect(o.judgeTree).toBe(false); // fix round 1, minor 3: a refused run never says its judges read
});

/**
 * Fix round 1, Important 2: on a DEFAULT copy with judges TYPED on, a refusal of the judge agent is the run's error as
 * it is: no restart, the copy kept, no notice, the attempt's server handed back like any refused run's.
 */
describe('a default copy, judges typed on, the judge agent refused', () => {
  test.each([
    ['council-judge not registered', omitJudge],
    ['council-judge rendered wrongly in the copy folder only', (name, dir, r) => (name === 'council-judge' && dir === snap ? [...r, WIDEN] : r)],
  ])('%s: the judge refusal stands, the copy is kept', async (_n, edit) => {
    const { servers, o, tree, deps } = harness({ defaulted: true, extra: { treeJudges: true } });
    deps.listEngineAgentsFn = renderLister(edit);
    const gate = await seatToolsGate(o, deps, { note: () => {} });
    expect(gate.error).not.toBeNull();
    expect(gate.error.message).toContain('council-judge');
    expect(gate.error.message).not.toContain('this run has no copy');
    expect(gate.error.agent).toBe('council-judge');
    expect(o.tree).toBe(tree);
    expect(tree.released).toBe(0);
    expect(notices).toEqual([]);
    expect(servers).toHaveLength(1);
    expect(servers[0].closes).toBe(0); // as any refused run: run.js finalize closes it
    expect(gate.sharedServer.server).toBe(servers[0]);
    expect(o.judgeTree).toBe(false);
    expect(run()).not.toHaveProperty('treeSkipped');
  });
});

/**
 * Fix round 1, minor 1: judges dropped (attempt 1), then the default copy dropped (attempt 2 refused at the copy), then
 * the no-copy run passes (attempt 3, whose engine start fails: its degrade is the only one, delivered once).
 */
test('judge dropped, then the default copy dropped: the run ends with no copy and no judge record', async () => {
  const { createDegradeSink } = require('../../src/council/run-degrade');
  const { servers, o, tree, deps } = harness({ defaulted: true });
  let starts = 0;
  const start = deps.startOpenCodeServerFn;
  deps.startOpenCodeServerFn = async (...a) => { starts += 1; if (starts === 3) { throw new Error('third start failed'); } return start(...a); };
  // Attempt 1: no judge registered. Attempt 2: the seat widened at the copy. Attempt 3 (no server): render o's own agents.
  deps.listEngineAgentsFn = jest.fn(async (shared, dir) => {
    const agents = shared ? shared.server.agents : o.councilAgents;
    return Object.keys(agents).filter((n) => n !== 'council-judge' || starts !== 1).map((name) => ({ name, mode: 'primary',
      permission: [...rendered(agents[name]), ...(name === 'council-seat' && dir === snap ? [WIDEN] : [])] }));
  });
  const checkpoints = [];
  const realCheckpoint = runState.checkpoint;
  const spy = jest.spyOn(runState, 'checkpoint').mockImplementation((d, patch) => { checkpoints.push(patch); return realCheckpoint(d, patch); });
  const degraded = { value: false };
  const lines = [];
  const degrade = createDegradeSink({ runDir, degraded, write: (s) => lines.push(s) });
  try {
    const gate = await seatToolsGate(o, deps, degrade);
    expect(gate.error).toBeNull();
  } finally { spy.mockRestore(); }
  expect(o.tree).toBeUndefined();
  expect(tree.released).toBe(1);
  expect(o.judgeTree).toBe(false);
  expect(Object.keys(o.councilAgents).sort()).toEqual(['council-seat', 'council-support']);
  expect(notices).toHaveLength(1);
  expect(notices[0]).toMatch(/^Notice: the working-tree copy a review run makes by default was skipped \(/);
  expect(o.treeSkipped).toBeDefined();
  expect(o.treeJudgesSkipped).toBeUndefined();
  expect(run()).not.toHaveProperty('treeJudgesSkipped');
  const last = checkpoints.filter((p) => 'treeJudgesSkipped' in p).pop();
  if (last) { expect(last.treeJudgesSkipped).toBeUndefined(); }
  expect(starts).toBe(3);
  expect(servers).toHaveLength(2);
  expect(servers.map((s) => s.closes)).toEqual([1, 1]);
  expect(lines).toHaveLength(1);
  expect(lines[0]).toContain('third start failed');
  expect(run().degrades).toHaveLength(1);
});

/**
 * Fix round 1, Important 1: on a run with no judge reading the launch check's refusals keep exactly the keys they had
 * (finalize writes the whole error object into run.json). Named mutant AGENTKEYALWAYS reddens both rows.
 */
describe('no judge reading: refusals keep code, message and reason only', () => {
  const { validateSeatToolsAgainstEngine } = require('../../src/council/run-seat-tools');
  const DENY = { permission: '*', pattern: '*', action: 'deny' };
  test.each([
    ['a seat mismatch', [{ name: 'council-seat', mode: 'primary', permission: [DENY, WIDEN] }, { name: 'council-support', mode: 'primary', permission: [DENY] }]],
    ['council-support missing', [{ name: 'council-seat', mode: 'primary', permission: [DENY] }]],
  ])('%s', async (_n, list) => {
    const o = { councilAgents: buildCouncilAgents({ tools: [] }), seatTools: [], runDir, project, judgeTree: false };
    const { error } = await validateSeatToolsAgainstEngine(o, null, { listEngineAgentsFn: async () => list });
    expect(Object.keys(error).sort()).toEqual(['code', 'message', 'reason']);
  });
});

test('4. a default tree, judges wanted by default, council-judge not registered: judges drop reading, the copy stays', async () => {
  const { servers, o, tree, deps } = harness({ defaulted: true });
  deps.listEngineAgentsFn = renderLister(omitJudge);
  const gate = await seatToolsGate(o, deps, { note: () => {} });
  expect(gate.error).toBeNull();
  expect(o.judgeTree).toBe(false);
  expect(o.tree).toBe(tree);
  expect(tree.released).toBe(0);
  expect(Object.keys(o.councilAgents).sort()).toEqual(['council-seat', 'council-support']);
  // The first server (started with the judge agent) is closed once; the second is started without it.
  expect(servers).toHaveLength(2);
  expect(servers[0].closes).toBe(1);
  expect(Object.keys(servers[0].agents)).toContain('council-judge');
  expect(Object.keys(servers[1].agents).sort()).toEqual(['council-seat', 'council-support']);
  expect(servers[1].closes).toBe(0);
  expect(gate.sharedServer.server).toBe(servers[1]);
  expect(run().sharedServer.goPid).toBe(servers[1].goPid);
  const reason = 'the engine did not register council-judge';
  expect(o.treeJudgesSkipped).toEqual({ reason });
  expect(notices).toEqual([TREE_JUDGES_SKIPPED(reason)]);
  expect(run().treeJudgesSkipped).toEqual({ reason });
  expect(run()).not.toHaveProperty('treeSkipped');
});

describe('a refusal that is not about the judge agent, on a default tree', () => {
  const seatWidenAtCopy = (name, dir, r) => (name === 'council-seat' && dir === snap ? [...r, WIDEN] : r);
  const seatReason = "an opencode.json the engine loaded gives amicus's council-seat agent an external_directory entry that allows or asks (external_directory[/elsewhere/*]=allow is allowed after the wildcard deny)";

  test('5. judges typed on: the copy is dropped as today, then the run is refused for having no copy', async () => {
    const { servers, o, tree, deps } = harness({ defaulted: true, extra: { treeJudges: true } });
    deps.listEngineAgentsFn = renderLister(seatWidenAtCopy);
    const gate = await seatToolsGate(o, deps, { note: () => {} });
    expect(gate.error).not.toBeNull();
    expect(gate.error.message).toBe(`Error: ${TREE_JUDGES_NO_COPY(seatReason)}`);
    expect(gate.error.code).toBe('BAD_ARGS');
    expect(o.tree).toBeUndefined();
    expect(tree.released).toBe(1);
    expect(servers).toHaveLength(1);
    expect(servers[0].closes).toBe(1);
    expect(gate.sharedServer).toBeNull();
    expect(notices).toEqual([]);
    expect(run()).not.toHaveProperty('treeSkipped');
    expect(run()).not.toHaveProperty('treeJudgesSkipped');
  });

  test('6. judges wanted by default: the copy is dropped as today, one notice (the skipped copy), judges off', async () => {
    const { servers, o, tree, deps } = harness({ defaulted: true });
    deps.listEngineAgentsFn = renderLister(seatWidenAtCopy);
    const gate = await seatToolsGate(o, deps, { note: () => {} });
    expect(gate.error).toBeNull();
    expect(o.judgeTree).toBe(false);
    expect(o.tree).toBeUndefined();
    expect(tree.released).toBe(1);
    expect(Object.keys(servers[1].agents).sort()).toEqual(['council-seat', 'council-support']);
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatch(/^Notice: the working-tree copy a review run makes by default was skipped \(/);
    expect(notices[0]).toContain(seatReason);
    expect(o).not.toHaveProperty('treeJudgesSkipped');
    expect(run().treeSkipped).toEqual({ reason: seatReason });
  });
});

describe('hostile value: the engine renders council-judge with webfetch allowed after the wildcard deny', () => {
  const judgeWebfetch = (name, _d, r) => (name === 'council-judge' ? [...r, { permission: 'webfetch', pattern: '*', action: 'allow' }] : r);

  test('typed on: refused, naming council-judge; no judge launched', async () => {
    const { servers, o, deps } = harness({ extra: { treeJudges: true } });
    deps.listEngineAgentsFn = renderLister(judgeWebfetch);
    const gate = await seatToolsGate(o, deps, { note: () => {} });
    expect(gate.error.agent).toBe('council-judge');
    expect(gate.error.message).toContain('webfetch[*]=allow');
    expect(gate.error.message).toContain('council-judge');
    expect(servers).toHaveLength(1);
  });

  test('wanted by default: judges drop reading; the surviving server has no judge agent', async () => {
    const { servers, o, deps } = harness();
    deps.listEngineAgentsFn = renderLister(judgeWebfetch);
    const gate = await seatToolsGate(o, deps, { note: () => {} });
    expect(gate.error).toBeNull();
    expect(o.judgeTree).toBe(false);
    expect(o.councilAgents).not.toHaveProperty('council-judge');
    expect(gate.sharedServer.server).toBe(servers[1]);
    expect(servers[1].agents).not.toHaveProperty('council-judge');
    expect(notices).toHaveLength(1);
    expect(notices[0]).toContain('webfetch[*]=allow');
  });
});

test('a typed-on run with no copy at all is refused before any server starts', async () => {
  const { servers, o, deps } = harness({ tree: false, extra: { treeJudges: true } });
  const gate = await seatToolsGate(o, deps, { note: () => {} });
  expect(gate.error.message.startsWith('Error: --tree-judges lets judges read the copy the seats read, but this run has no copy (')).toBe(true);
  expect(servers).toHaveLength(0);
  expect(gate.sharedServer).toBeNull();
});
