// tests/council/run-tree-project-line.test.js
'use strict';

/**
 * #307 step 4, Task 13: the system text's Project line names the folder a leg works in. runCouncil with the REAL
 * createLaunchers (no injected `launchers`), so the run.js -> run-launch.js -> runFanout threading is what is tested;
 * only the transport (runFanout), the server start and the two engine listings are faked (as run-single-server).
 *
 * On a copy run the seats and the reading judges send `promptProject: COPY_PROJECT_TEXT` (never the copy's path, which
 * is never put in a prompt: spec 2026-12-05, step 3a builder call); the chair never does; every leg's `project` (session
 * folders, wave records) is what it was. A run with no copy and no local `--tools` id sends `promptProject` on no leg;
 * a run with a local `--tools` id and no copy sends `promptProject: LIVE_PROJECT_TEXT` on its seats and on no other leg.
 */
const mockRunFanout = jest.fn();
jest.mock('../../src/sidecar/fanout', () => ({
  ...jest.requireActual('../../src/sidecar/fanout'),
  runFanout: (...args) => mockRunFanout(...args),
}));
jest.mock('../../src/utils/route-launch', () => ({
  resolveRouteForLaunch: jest.fn(async ({ model }) => ({ kind: 'resolved', executableId: `p/${model}`, gateway: 'direct', provenance: {} })),
}));
jest.mock('../../src/utils/pricing', () => {
  const actual = jest.requireActual('../../src/utils/pricing');
  return { ...actual, lookupPricing: jest.fn(() => null) };
});

const fs = require('fs');
const os = require('os');
const path = require('path');
const { runCouncil } = require('../../src/council/run');
const fakes = require('./helpers/fake-launchers');
const { COPY_PROJECT_TEXT, LIVE_PROJECT_TEXT } = require('../../src/council/launch-role');

let tmp; let project; let runDir; let snap; let errs;
beforeEach(() => {
  jest.clearAllMocks();
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'run-tree-project-line-'));
  project = path.join(tmp, 'proj');
  runDir = path.join(project, '.amicus', 'council-r1');
  snap = path.join(tmp, 'snap');
  fs.mkdirSync(runDir, { recursive: true });
  fs.mkdirSync(snap);
  errs = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
  const script = fakes.happyScript('r1');
  mockRunFanout.mockImplementation(async (o) => {
    const fn = script[o.waveId];
    if (!fn) { throw new Error(`no transport script for waveId ${o.waveId}`); }
    const r = await fn({ ...o, models: String(o.models).split(',') });
    // Stamp the roster slot (run-single-server.test.js does the same at this seam).
    const remaining = String(o.models).split(',');
    r.wave.legs.forEach((leg, i) => {
      const k = remaining.indexOf(leg.modelInput || leg.model);
      if (k >= 0) { remaining[k] = null; }
      leg.taskId = `${o.waveId}-${k >= 0 ? k + 1 : i + 1}`;
      leg.waveId = o.waveId;
    });
    return r;
  });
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
const deps = (hasCopy) => ({
  appendRunFn: jest.fn(), statsFn: () => [], installSignalAbortFn: () => () => {},
  startOpenCodeServerFn: jest.fn(async () => ({ client: { tag: 'c' }, server: { url: 'http://127.0.0.1:9', goPid: 7, close: jest.fn(async () => {}) } })),
  listEngineToolIdsFn: jest.fn(async () => ['glob', 'grep', 'read', 'webfetch', 'websearch']),
  listEngineAgentsFn: jest.fn(async () => [
    { name: 'council-seat', mode: 'primary', permission: hasCopy ? grant(['glob', 'grep', 'read']) : [deny] },
    ...(hasCopy ? [{ name: 'council-judge', mode: 'primary', permission: grant(['glob', 'grep', 'read']) }] : []),
    { name: 'council-support', mode: 'primary', permission: [deny] },
  ]),
});
const call = (waveId) => mockRunFanout.mock.calls.map((c) => c[0]).find((o) => o.waveId === waveId);
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

describe('the Project line on a copy run (#307 step 4 Task 13)', () => {
  test('seats and reading judges are told COPY_PROJECT_TEXT, never the copy path; the chair is not; project is unchanged for every leg', async () => {
    const { exitCode } = await runCouncil(base({ tree: copy() }), deps(true));
    expect(exitCode).toBe(0);
    const seats = call('r1-s1'); const judges = call('r1-s2'); const chair = call('r1-ch1');
    for (const leg of [seats, judges]) {
      expect(leg.promptProject).toBe(COPY_PROJECT_TEXT);
      expect(leg.promptProject).not.toContain(snap);
      expect(leg.prompt).not.toContain(snap); // nor is the path in the briefing itself
      expect(leg.directory).toBe(snap);
    }
    expect(seats.project).toBe(runDir);
    expect(judges.agent).toBe('council-judge');
    expect(judges.project).toBe(path.join(runDir, '_scratch'));
    expect(has(chair, 'promptProject')).toBe(false);
    expect(chair.project).toBe(runDir);
  });

  test('judges typed off on a copy run: the seats are told COPY_PROJECT_TEXT, the (no-tools) judges are not', async () => {
    await runCouncil(base({ tree: copy(), treeJudges: false }), deps(true));
    expect(call('r1-s1').promptProject).toBe(COPY_PROJECT_TEXT);
    expect(has(call('r1-s2'), 'promptProject')).toBe(false);
    expect(call('r1-s2').agent).toBe('council-support');
  });

  test('a run with no copy sends promptProject on no leg', async () => {
    const { exitCode } = await runCouncil(base(), deps(false));
    expect(exitCode).toBe(0);
    expect(mockRunFanout.mock.calls.length).toBeGreaterThanOrEqual(3);
    for (const [o] of mockRunFanout.mock.calls) { expect(has(o, 'promptProject')).toBe(false); }
  });
});

describe('a --tools read run with no copy', () => {
  // The run folder sits outside the project (a --tools seat reads the live project); council-seat holds `read`.
  const readDeps = () => ({
    ...deps(false),
    listEngineAgentsFn: jest.fn(async () => [
      { name: 'council-seat', mode: 'primary', permission: grant(['read']) },
      { name: 'council-support', mode: 'primary', permission: [deny] },
    ]),
  });

  test('the seats are told LIVE_PROJECT_TEXT and no other leg carries promptProject', async () => {
    const outDir = path.join(tmp, 'out', 'council-r1');
    fs.mkdirSync(outDir, { recursive: true });
    const { exitCode } = await runCouncil(base({ runDir: outDir, tools: ['read'] }), readDeps());
    expect(exitCode).toBe(0);
    const calls = mockRunFanout.mock.calls.map((c) => c[0]);
    const seatCalls = calls.filter((o) => o.waveId === 'r1-s1' || o.retryOfWaveId === 'r1-s1');
    expect(seatCalls.length).toBeGreaterThanOrEqual(1);
    for (const o of seatCalls) {
      expect(has(o, 'promptProject')).toBe(true);
      expect(o.promptProject).toBe(LIVE_PROJECT_TEXT);
      expect(o.directory).toBe(project);
    }
    const others = calls.filter((o) => !seatCalls.includes(o));
    expect(others.length).toBeGreaterThanOrEqual(2);
    for (const o of others) { expect(has(o, 'promptProject')).toBe(false); }
  });
});
