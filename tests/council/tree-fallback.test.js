// tests/council/tree-fallback.test.js
'use strict';

/**
 * #307 step 3a, council round 1 C4: an UNTYPED default tree (`tree.defaulted === true`) that the engine door refuses
 * for a reason of the tree's own falls back to a run with no tree, exactly as --no-tree, and says so; a typed tree is
 * still refused. Same harness as run-tree.test.js (scripted launchers, the two lister seams); no engine, no provider.
 *
 * Named mutants (src/council/tree-fallback.js :: fallsBack): DEFAULTDOORREFUSES (return false): the "falls back"
 * rows redden. TYPEDDOORFALLSBACK (return !!o.tree): the "typed tree is still refused" rows redden.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { runCouncil } = require('../../src/council/run');
const runState = require('../../src/council/run-state');
const fakes = require('./helpers/fake-launchers');
const { treeSeatSentence } = require('../../src/council/seat-dir');

let tmp; let project; let runDir; let snap; let notices;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tree-fallback-'));
  project = path.join(tmp, 'proj');
  runDir = path.join(project, '.amicus', 'council-r1');
  snap = path.join(tmp, 'snap');
  fs.mkdirSync(runDir, { recursive: true });
  fs.mkdirSync(snap);
  notices = [];
});
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

const treeOf = (dir, extra = {}) => {
  const t = { dir, source: 'working-tree', scope: 'tracked', files: 4, bytes: 99, withheld: {}, released: 0, ...extra };
  t.release = () => { t.released += 1; };
  return t;
};
const base = (tree, extra = {}) => ({
  briefing: 'Review this.', models: ['gemini', 'gpt', 'qwen'], chair: 'deepseek',
  project, runId: 'r1', runDir, timeout: 1, maxCost: null, gateway: 'auto',
  noValidateModel: true, date: '2026-12-07', json: true, tree, ...extra,
});
const agentsFor = (tools) => jest.fn(async () => ([
  { name: 'council-seat', mode: 'primary', permission: [
    { permission: '*', pattern: '*', action: 'deny' },
    ...tools.map((id) => ({ permission: id, pattern: '*', action: 'allow' })),
    ...(tools.includes('read') ? ['*.env', '*.env.*', '*.envrc'].map((p) => ({ permission: 'read', pattern: p, action: 'deny' })) : []),
  ] },
  { name: 'council-support', mode: 'primary', permission: [{ permission: '*', pattern: '*', action: 'deny' }] },
]));
const deps = (launchers, extra = {}) => ({ launchers, treeNotice: (s) => notices.push(s),
  listEngineToolIdsFn: jest.fn(async () => ['glob', 'grep', 'read', 'webfetch']), listEngineAgentsFn: agentsFor([]), ...extra });

/** The fallback run: exit 0, no tree anywhere, seats with no tree tools and no tree sentence, the copy released. */
function expectNoTreeRun(launchers, tree, reason) {
  const run = runState.readRun(runDir);
  expect(run).not.toHaveProperty('tree');
  expect(run.seatTools).toBeUndefined();
  expect(run.coverage.access).toBe('briefing-only');
  expect(run.coverage).not.toHaveProperty('tree');
  const s1 = launchers.calls.find((c) => c.waveId === 'r1-s1');
  expect(s1.directory).toBeUndefined();
  expect(s1.prompt).not.toContain('working folder');
  expect(s1.prompt).not.toContain(treeSeatSentence('working-tree-tracked'));
  expect(tree.released).toBe(1);
  expect(notices).toHaveLength(1);
  expect(notices[0]).toMatch(/^Notice: the working-tree copy a review run makes by default was skipped \(/);
  expect(notices[0]).toContain(reason);
  expect(notices[0]).not.toContain('nothing was launched');
}

describe('an untyped default tree refused at the engine door falls back to no tree', () => {
  test.each([
    ['no usable folder', () => treeOf(path.join(tmp, 'gone')), 'needs tree.dir to name an existing folder'],
    ['an unknown source', () => treeOf(snap, { source: 'nowhere' }), 'needs tree.source to be working-tree, ref or folder'],
    ['the copy holding the project', () => treeOf(tmp), 'sits inside the tree copy'],
    ['a .git above the copy', () => { fs.mkdirSync(path.join(tmp, '.git')); return treeOf(snap); }, 'holds .git'],
  ])('%s: the run goes ahead briefing-only and names the reason', async (_n, make, reason) => {
    const tree = make();
    tree.defaulted = true;
    const launchers = fakes.scriptedLaunchers(fakes.happyScript('r1'));
    const { exitCode } = await runCouncil(base(tree), deps(launchers));
    expect(exitCode).toBe(0);
    expectNoTreeRun(launchers, tree, reason);
  });

  test('the engine cannot list its tools: the run goes ahead briefing-only and names the reason', async () => {
    const tree = treeOf(snap);
    tree.defaulted = true;
    const launchers = fakes.scriptedLaunchers(fakes.happyScript('r1'));
    const { exitCode } = await runCouncil(base(tree), deps(launchers, { listEngineToolIdsFn: jest.fn(async () => null) }));
    expect(exitCode).toBe(0);
    expectNoTreeRun(launchers, tree, "the run's engine did not list its tools");
  });

  test('a caller conflict (agent) is not a tree reason: still refused even for a default', async () => {
    const tree = treeOf(snap);
    tree.defaulted = true;
    const launchers = fakes.scriptedLaunchers(fakes.happyScript('r1'));
    const { exitCode } = await runCouncil(base(tree, { agent: 'Plan' }), deps(launchers));
    expect(exitCode).toBe(1);
    expect(notices).toEqual([]);
  });

  test('a usable default tree is not dropped', async () => {
    const tree = treeOf(snap);
    tree.defaulted = true;
    const launchers = fakes.scriptedLaunchers(fakes.happyScript('r1'));
    const { exitCode } = await runCouncil(base(tree), deps(launchers, { listEngineAgentsFn: agentsFor(['glob', 'grep', 'read']) }));
    expect(exitCode).toBe(0);
    expect(runState.readRun(runDir).tree).toEqual({ source: 'working-tree', files: 4, bytes: 99, scope: 'tracked' }); // `defaulted` is not recorded
    expect(notices).toEqual([]);
    expect(tree.released).toBe(0); // the CLI's around() releases it
  });
});

describe('a typed tree is still refused at the engine door', () => {
  test.each([
    ['no usable folder', () => treeOf(path.join(tmp, 'gone')), 'needs tree.dir'],
    ['a .git above the copy', () => { fs.mkdirSync(path.join(tmp, '.git')); return treeOf(snap); }, 'holds .git'],
  ])('%s', async (_n, make, reason) => {
    const launchers = fakes.scriptedLaunchers(fakes.happyScript('r1'));
    const { exitCode, run } = await runCouncil(base(make()), deps(launchers));
    expect(exitCode).toBe(1);
    expect(run.error.message).toContain(reason);
    expect(launchers.calls).toHaveLength(0);
    expect(notices).toEqual([]);
  });

  test('the engine cannot list its tools', async () => {
    const launchers = fakes.scriptedLaunchers(fakes.happyScript('r1'));
    const { exitCode, run } = await runCouncil(base(treeOf(snap)), deps(launchers, { listEngineToolIdsFn: jest.fn(async () => null) }));
    expect(exitCode).toBe(1);
    expect(run.error.message).toContain('a tree run gives its seats read, glob and grep on the copy');
    expect(notices).toEqual([]);
  });
});
