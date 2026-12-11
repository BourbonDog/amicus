// tests/council/run-json-before-dispatch.test.js
'use strict';

/**
 * #307 step 5, council round 2 on PR 343 (glm A1, deepseek D1): the write order the Council Review workflow's rerun
 * rule rests on.
 *
 * CONSUMER: the step "Run the adjudicated council (amicus council run, headless)" in
 * .github/workflows/council-review.yml launches the council once more, briefing only, when the first launch with the
 * copy exits 1 and either left no run.json or left one proving nothing was dispatched (status "error", no stage at
 * all, every leg count 0, no cost). That is safe only while runCouncil keeps two properties, pinned here:
 *   (a) run.json is seeded before any check inside the run that can refuse it, and a refusal there ends with
 *       status "error", exit code 1 and `stages: []`, with nothing launched;
 *   (b) the first stage entry (a started status with startedAt) is on disk in run.json BEFORE the first leg is
 *       dispatched, so a run that dispatched anything can never be read as "nothing was dispatched".
 * Changing either property requires changing that rule in the workflow in the same pull request.
 *
 * Harness as tests/council/run-tree.test.js: scripted launchers plus the listEngineToolIdsFn and listEngineAgentsFn
 * seams; nothing reaches an engine or a provider.
 *
 * Named mutant STAGEAFTERLAUNCH (src/council/run.js): move the `runState.updateStage(o.runDir, 'stage1', { status:
 * 'running', ... })` call after `const s1 = await runStage1(ctx);`. The (b) test reddens: the first launch reads
 * `stages: []`.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { runCouncil } = require('../../src/council/run');
const fakes = require('./helpers/fake-launchers');

let tmp; let project; let runDir; let snap;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'run-json-order-'));
  project = path.join(tmp, 'proj');
  runDir = path.join(project, 'council-run');
  snap = path.join(tmp, 'council-tree');
  fs.mkdirSync(runDir, { recursive: true });
  fs.mkdirSync(snap);
});
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

const TREE_IDS = ['glob', 'grep', 'read'];
/** A copy from a folder, as `--tree-from <dir>` gives one. */
const treeOf = (dir) => ({ dir, source: 'folder', files: 2, bytes: 20, withheld: {}, release: () => {} });
const base = (extra = {}) => ({
  briefing: 'Review this.', models: ['gemini', 'gpt', 'qwen'], chair: 'deepseek',
  project, runId: 'r1', runDir, timeout: 1, maxCost: 4, gateway: 'auto',
  noValidateModel: true, date: '2026-12-11', json: true, tree: treeOf(snap), ...extra,
});
const agentsFor = (tools) => jest.fn(async () => ([
  { name: 'council-seat', mode: 'primary', permission: [
    { permission: '*', pattern: '*', action: 'deny' },
    ...tools.map((id) => ({ permission: id, pattern: '*', action: 'allow' })),
    ...['*.env', '*.env.*', '*.envrc'].map((p) => ({ permission: 'read', pattern: p, action: 'deny' })),
  ] },
  { name: 'council-support', mode: 'primary', permission: [{ permission: '*', pattern: '*', action: 'deny' }] },
]));
const readRunJson = () => JSON.parse(fs.readFileSync(path.join(runDir, 'run.json'), 'utf8'));

/** Scripted launchers whose FIRST launch (wave or solo) reads run.json from disk before anything else. */
function recordingLaunchers() {
  const inner = fakes.scriptedLaunchers(fakes.happyScript('r1'));
  const seen = { atFirstLaunch: undefined, launches: 0 };
  const first = () => {
    seen.launches += 1;
    if (seen.launches === 1) { seen.atFirstLaunch = readRunJson(); }
  };
  return {
    seen,
    calls: inner.calls,
    launchWave: async (opts) => { first(); return inner.launchWave(opts); },
    launchSolo: async (opts) => { first(); return inner.launchSolo(opts); },
  };
}

test('(b) the first stage entry is in run.json on disk when the first leg is dispatched', async () => {
  const launchers = recordingLaunchers();
  const { exitCode } = await runCouncil(base({ treeJudges: false }),
    { launchers, listEngineToolIdsFn: async () => TREE_IDS, listEngineAgentsFn: agentsFor(TREE_IDS) });
  expect(exitCode).toBe(0);
  const atFirst = launchers.seen.atFirstLaunch;
  expect(atFirst).toBeDefined();
  expect(atFirst.status).not.toBe('error');
  expect(Array.isArray(atFirst.stages)).toBe(true);
  expect(atFirst.stages.length).toBeGreaterThanOrEqual(1);
  const started = atFirst.stages.filter((s) => s && s.status === 'running' && typeof s.startedAt === 'string' && s.startedAt !== '');
  expect(started.length).toBeGreaterThanOrEqual(1);
});

test('(a) a copy refused at the seat-tools gate: exit 1, run.json on disk says error with no stage, nothing launched', async () => {
  const launchers = recordingLaunchers();
  // The measured case: the engine did not list its tools, so a tree run cannot confirm the seats' read access.
  const { exitCode } = await runCouncil(base(),
    { launchers, listEngineToolIdsFn: async () => null, listEngineAgentsFn: agentsFor(TREE_IDS) });
  expect(exitCode).toBe(1);
  expect(launchers.seen.launches).toBe(0);
  expect(launchers.calls).toHaveLength(0);
  const r = readRunJson();
  expect(r.status).toBe('error');
  expect(r.stages).toEqual([]);
  // The rest of what the workflow's node check reads, so the record stays the one it accepts.
  expect(r.exitCode).toBe(1);
  expect(typeof r.error.code).toBe('string');
  const c = r.usage.cost;
  expect(c.amount === null || c.amount === 0).toBe(true);
  expect([c.reportedLegs, c.estimatedLegs, c.unpricedLegs, r.usage.unknownLegs]).toEqual([0, 0, 0, 0]);
});
