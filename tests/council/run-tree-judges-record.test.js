// tests/council/run-tree-judges-record.test.js
'use strict';

/**
 * #307 step 4, Task 5: run.json records `treeJudges: true` when this run's judges could read the copy, and carries
 * no such key otherwise; the schema allows both fields. Same harness as run-tree.test.js (scripted launchers, no engine).
 *
 * Named mutant JUDGETREEALWAYS: write `treeJudges: !!o.judgeTree` on the checkpoint line in run.js (the key is then
 * present as false on an ordinary run); reddens "a run with no copy has no treeJudges key, typed or not".
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { runCouncil } = require('../../src/council/run');
const runState = require('../../src/council/run-state');
const fakes = require('./helpers/fake-launchers');

let tmp; let project; let runDir; let snap;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'run-tree-judges-'));
  project = path.join(tmp, 'proj');
  runDir = path.join(project, '.amicus', 'council-r1');
  snap = path.join(tmp, 'snap');
  fs.mkdirSync(runDir, { recursive: true });
  fs.mkdirSync(snap);
});
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

const base = (extra = {}) => ({
  briefing: 'Review this.', models: ['gemini', 'gpt', 'qwen'], chair: 'deepseek',
  project, runId: 'r1', runDir, timeout: 1, maxCost: null, gateway: 'auto',
  noValidateModel: true, date: '2026-12-09', json: true,
  tree: { dir: snap, source: 'ref', ref: 'HEAD', commit: 'c0ffee12'.padEnd(40, '0'), files: 4, bytes: 99, withheld: {}, release: () => {} }, ...extra,
});
const READ = ['glob', 'grep', 'read'];
const deny = { permission: '*', pattern: '*', action: 'deny' };
const grant = (tools) => [deny, ...tools.map((id) => ({ permission: id, pattern: '*', action: 'allow' })),
  ...['*.env', '*.env.*', '*.envrc'].map((p) => ({ permission: 'read', pattern: p, action: 'deny' }))];
const seams = () => ({
  listEngineToolIdsFn: jest.fn(async () => ['glob', 'grep', 'read', 'webfetch', 'websearch']),
  listEngineAgentsFn: jest.fn(async () => [
    { name: 'council-seat', mode: 'primary', permission: grant(READ) },
    { name: 'council-judge', mode: 'primary', permission: grant(READ) },
    { name: 'council-support', mode: 'primary', permission: [deny] },
  ]),
});
const go = (extra) => runCouncil(base(extra), { launchers: fakes.scriptedLaunchers(fakes.happyScript('r1')), ...seams() });

describe('run.json treeJudges', () => {
  test('a run whose judges read the copy records treeJudges: true, valid against the schema', async () => {
    const { exitCode } = await go({ treeJudges: true });
    expect(exitCode).toBe(0);
    const run = runState.readRun(runDir);
    expect(run.treeJudges).toBe(true);
    const Ajv2020 = require('ajv/dist/2020');
    const schema = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'schemas', 'council-run.schema.json'), 'utf8'));
    const validate = new Ajv2020({ strict: false }).compile(schema);
    expect(validate(run)).toBe(true);
    expect(validate({ ...run, treeJudges: 'yes' })).toBe(false);
    expect(validate({ ...run, treeJudgesSkipped: { reason: 'a reason' } })).toBe(true);
    expect(validate({ ...run, treeJudgesSkipped: {} })).toBe(false);
  });

  test('an untyped tree run records treeJudges: true (the shipped default is on)', async () => {
    await go({});
    expect(runState.readRun(runDir).treeJudges).toBe(true);
  });

  test('a run with no copy has no treeJudges key, typed or not', async () => {
    await go({ tree: undefined });
    expect(runState.readRun(runDir)).not.toHaveProperty('treeJudges');
  });

  test('a run typed off has no treeJudges key', async () => {
    await go({ treeJudges: false });
    expect(runState.readRun(runDir)).not.toHaveProperty('treeJudges');
  });

  // Owner decision 12: reading judges lift no mark, so the tally input says nothing about reading.
  test('a run whose judges read writes no judgesRead key into tally-input.json or tally.json', async () => {
    const { exitCode } = await go({ treeJudges: true });
    expect(exitCode).toBe(0);
    for (const f of ['tally-input.json', 'tally.json']) {
      const doc = JSON.parse(fs.readFileSync(path.join(runDir, f), 'utf8'));
      expect(doc.meta).not.toHaveProperty('judgesRead');
    }
  });
});
