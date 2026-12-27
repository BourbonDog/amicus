// tests/council/run-tree.test.js
'use strict';

/**
 * #307 step 3a, Task 5: on a tree run (`o.tree`, the clean copy) the Stage-1 seats run with read, glob
 * and grep scoped to the copy, the engine is asked about the copy, and no other leg is pointed at it.
 * Same harness as run-tools.test.js:245-258: scripted launchers plus the listEngineToolIdsFn and
 * listEngineAgentsFn seams; nothing reaches an engine or a provider.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { runCouncil } = require('../../src/council/run');
const { verificationDirectories } = require('../../src/council/run-seat-tools-verify');
const runState = require('../../src/council/run-state');
const fakes = require('./helpers/fake-launchers');
const { TREE_WITH_LOCAL_TOOL, TREE_NEEDS_REVIEW } = require('../../src/council/tree-text');

let tmp; let project; let runDir; let snap;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'run-tree-'));
  project = path.join(tmp, 'proj');
  runDir = path.join(project, '.amicus', 'council-r1'); // INSIDE the project: allowed on a tree run
  snap = path.join(tmp, 'snap');
  fs.mkdirSync(runDir, { recursive: true });
  fs.mkdirSync(snap);
});
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

const TREE_IDS = ['glob', 'grep', 'read'];
const treeOf = (dir) => ({ dir, source: 'ref', ref: 'HEAD', commit: 'c0ffee12', files: 4, bytes: 99,
  withheld: { secret: 1 }, release: () => {} });
const base = (extra = {}) => ({
  briefing: 'Review this.', models: ['gemini', 'gpt', 'qwen'], chair: 'deepseek',
  project, runId: 'r1', runDir, timeout: 1, maxCost: null, gateway: 'auto',
  noValidateModel: true, date: '2026-12-07', json: true, tree: treeOf(snap), ...extra,
});
const launchersFor = () => fakes.scriptedLaunchers(fakes.happyScript('r1'));
const stage1 = (calls) => calls.filter((c) => c.waveId === 'r1-s1')[0];
const others = (calls) => calls.filter((c) => c.waveId !== 'r1-s1');
// A clean rendering of the council agents for a grant (run-tools.test.js's listEngineAgentsFnFor).
const agentsFor = (tools) => jest.fn(async () => ([
  { name: 'council-seat', mode: 'primary', permission: [
    { permission: '*', pattern: '*', action: 'deny' },
    ...tools.map((id) => ({ permission: id, pattern: '*', action: 'allow' })),
    ...(tools.includes('read')
      ? ['*.env', '*.env.*', '*.envrc'].map((p) => ({ permission: 'read', pattern: p, action: 'deny' }))
      : []),
  ] },
  { name: 'council-support', mode: 'primary', permission: [{ permission: '*', pattern: '*', action: 'deny' }] },
]));
const seams = (tools = TREE_IDS) => ({
  listEngineToolIdsFn: jest.fn(async () => ['glob', 'grep', 'read', 'webfetch', 'websearch']),
  listEngineAgentsFn: agentsFor(tools),
});

describe('runCouncil on a tree run (#307 Task 5)', () => {
  test('Stage-1 seats are scoped to the copy, metadata stays in the run folder; no other leg gets a folder', async () => {
    const launchers = launchersFor();
    const deps = { launchers, ...seams() };
    const { exitCode } = await runCouncil(base({ treeJudges: false }), deps); // judges typed off: this test pins that no leg but the seats gets a folder
    expect(exitCode).toBe(0);
    const s1 = stage1(launchers.calls);
    expect(s1.role).toBe('seat');
    expect(s1.directory).toBe(snap);
    expect(s1.project).toBe(runDir);
    expect(s1.prompt).toContain('Your tools: glob, grep, read.');
    expect(others(launchers.calls).length).toBeGreaterThan(0);
    expect(others(launchers.calls).every((c) => c.directory === undefined)).toBe(true);
    // The tool ids are asked at the copy, never at the live project.
    expect(deps.listEngineToolIdsFn).toHaveBeenCalledTimes(1);
    expect(deps.listEngineToolIdsFn.mock.calls[0][1]).toBe(snap);
    // The agent check covers the copy and not the live project.
    const asked = deps.listEngineAgentsFn.mock.calls.map((c) => c[1]);
    expect(asked).toEqual([runDir, path.join(runDir, '_scratch'), snap]);
    expect(asked).not.toContain(project);
  });

  test('run.json records seatTools and the tree record, never the copy\'s path', async () => {
    const launchers = launchersFor();
    await runCouncil(base(), { launchers, ...seams() });
    const run = runState.readRun(runDir);
    expect(run.seatTools).toEqual(TREE_IDS);
    expect(run.tree).toEqual({ source: 'ref', ref: 'HEAD', commit: 'c0ffee12', files: 4, bytes: 99 });
    expect(run.tree).not.toHaveProperty('dir');
    expect(run.tree).not.toHaveProperty('withheld');
    expect(JSON.stringify(run)).not.toContain(snap.replace(/\\/g, '\\\\'));
  });

  test('a remote tool the caller opted in rides along with the tree tools', async () => {
    const launchers = launchersFor();
    const { exitCode } = await runCouncil(base({ tools: ['webfetch'] }),
      { launchers, ...seams(['glob', 'grep', 'read', 'webfetch']) });
    expect(exitCode).toBe(0);
    expect(runState.readRun(runDir).seatTools).toEqual(['glob', 'grep', 'read', 'webfetch']);
  });

  test('an engine that does not declare a tree tool is refused by the existing declared-id rule', async () => {
    const launchers = launchersFor();
    const { exitCode, run } = await runCouncil(base(),
      { launchers, listEngineToolIdsFn: async () => ['read', 'webfetch'], listEngineAgentsFn: agentsFor(TREE_IDS) });
    expect(exitCode).toBe(1);
    expect(run.error.message).toContain('the engine does not declare glob, grep');
    expect(launchers.calls).toHaveLength(0);
  });

  test('verificationDirectories on a tree run is [runDir, scratch, tree.dir] and never holds the project', () => {
    const dirs = verificationDirectories({ runDir, project, seatToolsLocal: true, tree: { dir: snap } });
    expect(dirs).toEqual([runDir, path.join(runDir, '_scratch'), snap]);
    expect(dirs).not.toContain(project);
  });

  describe('refusals at the engine door (nothing launches)', () => {
    const refused = async (extra, expected) => {
      const launchers = launchersFor();
      const { exitCode, run } = await runCouncil(base(extra), { launchers, ...seams() });
      expect(exitCode).toBe(1);
      expect(run.error.code).toBe('BAD_ARGS');
      expect(run.error.message.startsWith('Error: ')).toBe(true);
      expect(run.error.message).toContain(expected);
      expect(launchers.calls).toHaveLength(0);
    };
    // #307 council r2 item 4: a tree run is a review run, and the engine now refuses `agent` on any review run before the
    // tree refusals are reached, so the review-run sentence wins over TREE_WITH_AGENT.
    test('with agent', () => refused({ agent: 'Plan' }, 'agent is not available on a review run'));
    test('with tools: [read]', () => refused({ tools: ['read'] }, TREE_WITH_LOCAL_TOOL(['read'])));
    test('with a task intent', () => refused({ intent: 'task' }, TREE_NEEDS_REVIEW));
    test('with the run folder inside the copy', () => {
      const inside = path.join(snap, 'council-r1'); fs.mkdirSync(inside);
      return refused({ runDir: inside }, 'sits inside the tree copy');
    });
    test('with the copy inside the project', () => {
      const inProj = path.join(project, 'snap'); fs.mkdirSync(inProj);
      return refused({ tree: treeOf(inProj) }, 'sits inside the project or the run folder');
    });
    // Fix round 1, I1 (TREEDIRSHAPE): no usable folder; I2 (PROJECTINSIDETREE): a copy holding the project.
    test('with a tree that has no dir', () => refused({ tree: { source: 'ref', files: 1, bytes: 1 } }, 'needs tree.dir'));
    test('with tree: true', () => refused({ tree: true }, 'needs tree.dir'));
    test('with a relative tree dir', () => refused({ tree: treeOf('snap') }, 'needs tree.dir'));
    test('with a tree dir that does not exist', () => refused({ tree: treeOf(path.join(tmp, 'gone')) }, 'needs tree.dir'));
    test('with the copy holding the project, the run folder outside it', () => {
      const runOut = fs.mkdtempSync(path.join(os.tmpdir(), 'run-tree-out-'));
      return refused({ tree: treeOf(tmp), runDir: runOut }, 'sits inside the tree copy')
        .finally(() => fs.rmSync(runOut, { recursive: true, force: true }));
    });
  });

  // Fix round 1, ruling on concern 2 (named mutant TREETOOLSUNLISTED): a tree run whose engine cannot
  // list its tool ids refuses; a run with no tree keeps today's behaviour and message exactly.
  describe('when the engine cannot list its tool ids', () => {
    test('a tree run is refused with the tree sentence, nothing launches', async () => {
      const launchers = launchersFor();
      const { exitCode, run } = await runCouncil(base(),
        { launchers, listEngineToolIdsFn: async () => null, listEngineAgentsFn: agentsFor(TREE_IDS) });
      expect(exitCode).toBe(1);
      expect(run.error.code).toBe('BAD_ARGS');
      expect(run.error.message).toContain('Error: a tree run gives its seats read, glob and grep on the copy');
      expect(launchers.calls).toHaveLength(0);
    });
    test('without a tree, an explicit --tools keeps the old refusal word for word', async () => {
      const launchers = launchersFor();
      const { exitCode, run } = await runCouncil(base({ tree: undefined, tools: ['webfetch'] }),
        { launchers, listEngineToolIdsFn: async () => null, listEngineAgentsFn: agentsFor(['webfetch']) });
      expect(exitCode).toBe(1);
      expect(run.error.message).toBe('Error: --tools could not be validated: the run\'s engine did not list its tools '
        + '(no shared server, or the tool-ids endpoint failed); nothing was launched');
    });
    test('without a tree, a defaults-only task run still degrades quietly and launches', async () => {
      const launchers = fakes.scriptedLaunchers({
        ...fakes.happyScript('r1'),
        'r1-ch1': () => fakes.okWave([fakes.mkLeg('deepseek', 'Synthesis.\n\nANSWER: Converged', 'complete', 0.03)]),
      });
      const { exitCode } = await runCouncil(base({ tree: undefined, intent: 'task' }),
        { launchers, listEngineToolIdsFn: async () => null, listEngineAgentsFn: agentsFor(['webfetch', 'websearch']) });
      expect(exitCode).toBe(0);
      expect(launchers.calls.length).toBeGreaterThan(0);
    });
  });
});
