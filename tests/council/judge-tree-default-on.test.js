// tests/council/judge-tree-default-on.test.js
'use strict';

/**
 * #307 step 4, Task 12: judge reading is ON by default whenever the run holds a copy, with the REAL default (no
 * test seam). The decision functions, then runCouncil end to end with scripted launchers (as run-tree-judges-record).
 * Cases: a default copy run reads; --no-tree-judges is a part-1 default-off run; a run with no copy (--no-tree, not a
 * git repository, copy skipped) is today's byte for byte with no extra notice; a record from before the flip.
 *
 * Named mutants:
 * NOCOPYJUDGES (src/council/judge-tree.js :: settleJudgeTree: `o.judgeTree = wanted && !o.treeJudgesSkipped`, dropping
 * the `!!o.tree &&` test): the three no-copy cases redden.
 * DEFAULTOFF (`TREE_JUDGES_DEFAULT = false`): the default cases redden.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const jt = require('../../src/council/judge-tree');
const { runCouncil } = require('../../src/council/run');
const runState = require('../../src/council/run-state');
const { treeStatusOf } = require('../../src/council/tree-outcome');
const fakes = require('./helpers/fake-launchers');

describe('the decision, with the shipped default', () => {
  test('the shipped default is on', () => { expect(jt.TREE_JUDGES_DEFAULT).toBe(true); });
  test('untyped: wanted, not typed', () => { expect(jt.judgeTreeWanted({})).toEqual({ wanted: true, typed: false }); });
  test('a copy run with nothing typed settles judgeTree true', () => {
    const o = { tree: { dir: '/copy' } };
    expect(jt.settleJudgeTree(o)).toBeNull();
    expect(o.judgeTree).toBe(true);
  });
  test('typed off settles false; no copy settles false with no refusal', () => {
    const off = { tree: { dir: '/copy' }, treeJudges: false };
    expect(jt.settleJudgeTree(off)).toBeNull();
    expect(off.judgeTree).toBe(false);
    const none = {};
    expect(jt.settleJudgeTree(none)).toBeNull();
    expect(none.judgeTree).toBe(false);
  });
});

let tmp; let project; let runDir; let snap; let errs; let written;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'judge-default-on-'));
  project = path.join(tmp, 'proj');
  runDir = path.join(project, '.amicus', 'council-r1');
  snap = path.join(tmp, 'snap');
  fs.mkdirSync(runDir, { recursive: true });
  fs.mkdirSync(snap);
  written = [];
  errs = jest.spyOn(process.stderr, 'write').mockImplementation((s) => { written.push(String(s)); return true; });
});
afterEach(() => { errs.mockRestore(); fs.rmSync(tmp, { recursive: true, force: true }); });

const copy = () => ({ dir: snap, source: 'ref', ref: 'HEAD', commit: 'c0ffee12'.padEnd(40, '0'), files: 4, bytes: 99, withheld: {}, release: () => {} });
const base = (extra = {}) => ({
  briefing: 'Review this.', models: ['gemini', 'gpt', 'qwen'], chair: 'deepseek',
  project, runId: 'r1', runDir, timeout: 1, maxCost: null, gateway: 'auto',
  noValidateModel: true, date: '2026-12-09', json: true, ...extra,
});
const deny = { permission: '*', pattern: '*', action: 'deny' };
const grant = (tools) => [deny, ...tools.map((id) => ({ permission: id, pattern: '*', action: 'allow' })),
  ...['*.env', '*.env.*', '*.envrc'].map((p) => ({ permission: 'read', pattern: p, action: 'deny' }))];
const seams = (hasCopy) => ({
  listEngineToolIdsFn: jest.fn(async () => ['glob', 'grep', 'read', 'webfetch', 'websearch']),
  listEngineAgentsFn: jest.fn(async () => [
    { name: 'council-seat', mode: 'primary', permission: hasCopy ? grant(['glob', 'grep', 'read']) : [deny] },
    ...(hasCopy ? [{ name: 'council-judge', mode: 'primary', permission: grant(['glob', 'grep', 'read']) }] : []),
    { name: 'council-support', mode: 'primary', permission: [deny] },
  ]),
});
async function go(extra) {
  const launchers = fakes.scriptedLaunchers(fakes.happyScript('r1'));
  const { exitCode } = await runCouncil(base(extra), { launchers, ...seams(!!extra.tree) });
  return { exitCode, launchers, run: runState.readRun(runDir), judge: launchers.calls.find((c) => c.waveId === 'r1-s2') };
}
const noticeText = () => written.join('');

describe('a copy run with nothing typed (the default)', () => {
  test('judges read: the judge wave runs as the judge role in the copy; run.json says treeJudges true', async () => {
    const { exitCode, run, judge } = await go({ tree: copy() });
    expect(exitCode).toBe(0);
    expect(judge.role).toBe('judge');
    expect(judge.directory).toBe(snap);
    expect(run.treeJudges).toBe(true);
    expect(run).not.toHaveProperty('treeJudgesSkipped');
    expect(treeStatusOf(run)).toMatchObject({ state: 'copied', judges: true });
  });

  test('--no-tree-judges (treeJudges: false) is the part 1 default-off run: no judge role, no key, no judge agent', async () => {
    const { exitCode, run, judge, launchers } = await go({ tree: copy(), treeJudges: false });
    expect(exitCode).toBe(0);
    expect(judge).not.toHaveProperty('role');
    expect(run).not.toHaveProperty('treeJudges');
    expect(run).not.toHaveProperty('treeJudgesSkipped');
    expect(launchers.calls.some((c) => c.role === 'judge')).toBe(false);
    expect(treeStatusOf(run)).not.toHaveProperty('judges');
  });
});

describe('a run with no copy is today\'s, whatever the reason, with no extra notice', () => {
  const reasons = [
    ['--no-tree', {}],
    ['not a git repository', { treeSkipped: { reason: 'this folder is not a git repository' } }],
    ['copy skipped', { treeSkipped: { reason: 'the copy could not be made' } }],
  ];
  const shape = (r) => ({ keys: Object.keys(r).sort(), coverage: r.coverage, degrades: r.degrades, status: r.status, exitCode: r.exitCode });

  test.each(reasons)('%s: no judge role, no judge keys, no notice, records equal a typed-off run', async (_n, extra) => {
    const a = await go(extra);
    const noticesA = noticeText();
    expect([a.exitCode, a.run.error || null]).toEqual([0, null]);
    expect(a.launchers.calls.some((c) => c.role === 'judge')).toBe(false);
    expect(a.judge).not.toHaveProperty('directory');
    for (const k of ['treeJudges', 'treeJudgesSkipped', 'tree']) { expect(a.run).not.toHaveProperty(k); }
    expect(noticesA).not.toMatch(/judge/i);
    // The same run with judges typed off: identical records.
    fs.rmSync(runDir, { recursive: true, force: true });
    fs.mkdirSync(runDir, { recursive: true });
    const b = await go({ ...extra, treeJudges: false });
    expect(shape(a.run)).toEqual(shape(b.run));
    expect(a.judge).toEqual(b.judge);
  });
});

describe('a record from before the flip (no treeJudges key)', () => {
  // A council run is never resumed from run.json: nothing reads a checkpoint back into runCouncil's options, so what a
  // run does is decided by the invocation alone. What reads an old record is the status view, which must say nothing
  // about judges for a copied run whose record has no treeJudges key.
  test('the status view of a copied run with no treeJudges key reports no judges, and no judgesSkipped', () => {
    const old = { runId: 'r1', status: 'complete', tree: { source: 'ref', files: 4, bytes: 99, ref: 'HEAD' } };
    expect(treeStatusOf(old)).toEqual({ state: 'copied', source: 'ref', files: 4, bytes: 99, ref: 'HEAD' });
  });

  test('a new untyped run on the same project starts from the invocation: judges read', async () => {
    runState.initRun(runDir, { schemaVersion: 2, type: 'council-run', runId: 'r1', status: 'running', stages: [] });
    const { run } = await go({ tree: copy() });
    expect(run.treeJudges).toBe(true);
  });
});
