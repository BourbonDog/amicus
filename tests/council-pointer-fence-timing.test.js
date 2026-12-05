'use strict';
/**
 * The user-visible symptom, Windows only: resolving a run dir whose root names an unanswering machine
 * blocked about 21 seconds per reader call (measured 2026-12-03). With the root gate each reader
 * answers at once. These tests use the REAL filesystem (no spy), so they only run on Windows, the one
 * platform where such a path names another machine; elsewhere they are skipped, and the fs-spy walk
 * (tests/council-pointer-fence-walk.test.js) proves the same refusal on every platform.
 *
 * Every planted host is in TEST-NET-1 (192.0.2.0/24, RFC 5737: reserved, never assigned), so no
 * connection can complete. Each test uses its OWN address, picked at random once per run: Windows
 * remembers an unanswering host for a while, so reusing one address would let every test after the
 * first pass even with the gate removed.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { tempRoot } = require('./helpers/temp-root'); // canonical temp roots (8.3 names expanded)
// Links first: a junction to an unreachable target defeats a plain recursive remove (Node 22 on Windows).
const { removeTree } = require('./helpers/fs-decoy-spy');

const winOnly = process.platform === 'win32' ? test : test.skip;
const BOUND_MS = 2000;
const TIMEOUT_MS = 60000; // longer than one blocked lookup, so a regression fails on the bound, not the timeout
const BASE = 10 + Math.floor(Math.random() * 200);
let next = 0;
const unc = () => `\\\\192.0.2.${BASE + next++}\\share\\x`;

let root;
beforeEach(() => {
  root = tempRoot('ptr-timing-');
});

// Warm-up (review M6): load every reader module and run each reader once against an ordinary local
// pointer (an in-project run dir that does not exist), so a timed call measures the reader rather than
// cold module loading. Local paths only.
beforeAll(async () => {
  if (process.platform !== 'win32') { return; }
  const warm = tempRoot('ptr-timing-warm-');
  try {
    const project = path.join(warm, 'proj');
    fs.mkdirSync(path.join(project, '.claude', 'amicus_sessions'), { recursive: true });
    fs.writeFileSync(path.join(project, '.claude', 'amicus_sessions', 'council-u1.json'),
      JSON.stringify({ runId: 'u1', runDir: path.join(project, 'council-u1') }));
    const awareness = require('../src/mcp-council-awareness');
    const warmers = [...READERS.map(([, run]) => run), (p) => awareness.buildCouncilStatusPayload(p, 'u1'), (p) => awareness.abortCouncilRun(p, 'u1')];
    for (const run of warmers) { await timed(() => run(project)); jest.restoreAllMocks(); }
  } finally { fs.rmSync(warm, { recursive: true, force: true }); }
}, TIMEOUT_MS);
afterEach(() => {
  jest.restoreAllMocks();
  removeTree(root);
});

function plantPointer(runDir) {
  const project = path.join(root, 'proj');
  fs.mkdirSync(path.join(project, '.claude', 'amicus_sessions'), { recursive: true });
  fs.writeFileSync(path.join(project, '.claude', 'amicus_sessions', 'council-u1.json'), JSON.stringify({ runId: 'u1', runDir }));
  return project;
}
function plantStage(stageProject) {
  const project = plantPointer(path.join(root, 'proj', 'council-u1'));
  const runDir = path.join(project, 'council-u1');
  fs.mkdirSync(runDir);
  fs.writeFileSync(path.join(runDir, 'run.json'), JSON.stringify({ schemaVersion: 2, type: 'council-run', runId: 'u1', status: 'running',
    createdAt: '2026-12-03T00:00:00.000Z', stages: [{ name: 'stage1', status: 'running', project: stageProject, waveId: 'w1' }] }));
  return project;
}
async function timed(fn) {
  jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
  jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.spyOn(process, 'exit').mockImplementation(() => { throw new Error('exited'); });
  const t0 = Date.now();
  try { await fn(); } catch (e) { if (e.message !== 'exited') { throw e; } }
  return Date.now() - t0;
}
function ipc(project, channel, ...args) {
  const handlers = {}; const wc = {};
  require('../electron/ipc-workspace').registerWorkspaceHandlers(() => ({ webContents: wc, isDestroyed: () => false }),
    { project, nonce: 'n', ipc: { handle: (c, f) => { handlers[c] = f; } }, deps: { openExternal: () => {} } });
  return handlers[channel]({ sender: wc }, ...args);
}

const READERS = [
  ['amicus status', (p) => require('../src/cli-handlers-status').handleStatus({ _: ['status', 'u1'], cwd: p, json: true })],
  ['amicus abort', (p) => require('../src/cli-handlers-abort').handleAbort({ _: ['abort', 'u1'], cwd: p })],
  ['amicus watch', (p) => require('../src/cli-handlers-watch').handleWatch({ _: ['watch', 'u1'], project: p, json: true })],
  ['amicus list', (p) => require('../src/sidecar/read').listSidecars({ project: p, json: true })],
  ['amicus pack save --from-run', (p) => require('../src/cli-handlers-pack').handlePack({ _: ['pack', 'save', 'timing'], 'from-run': 'u1', cwd: p, json: true })],
  ['MCP amicus_status', (p) => require('../src/mcp-server').handlers.amicus_status({ taskId: 'u1' }, p)],
  ['Workspace run list', (p) => require('../src/workspace/run-scan').scanCouncilRuns(p)],
  ['Workspace run detail', (p) => require('../src/workspace/run-detail').getRunDetail(p, 'u1')],
  ['Workspace artifact read', (p) => require('../src/workspace/artifact-guard').readRunArtifact(p, 'u1', 'verdict.json')],
  ['Workspace open report', (p) => ipc(p, 'workspace:open-report', 'u1')],
];

describe('Windows: a pointer naming an unanswering machine is answered at once', () => {
  for (const [label, run] of READERS) {
    winOnly(`${label}`, async () => {
      const project = plantPointer(unc());
      expect(await timed(() => run(project))).toBeLessThan(BOUND_MS);
    }, TIMEOUT_MS);
  }
});

// A pointer naming an in-project directory that is a junction to an unanswering machine: the fence's
// link walk reads the junction without following it and refuses its target by text.
describe('Windows: a run dir that is a junction to an unanswering machine is never followed', () => {
  function plantLinked() {
    const project = plantPointer(path.join(root, 'proj', 'council-u1'));
    fs.symlinkSync(unc(), path.join(project, 'council-u1'), 'junction');
    return project;
  }
  winOnly('amicus status', async () => {
    const project = plantLinked();
    expect(await timed(() => require('../src/cli-handlers-status').handleStatus({ _: ['status', 'u1'], cwd: project, json: true }))).toBeLessThan(BOUND_MS);
  }, TIMEOUT_MS);
  winOnly('Workspace run list', async () => {
    const project = plantLinked();
    expect(await timed(() => require('../src/workspace/run-scan').scanCouncilRuns(project))).toBeLessThan(BOUND_MS);
  }, TIMEOUT_MS);
});

describe('Windows: a stage project naming an unanswering machine is never followed', () => {
  winOnly('amicus status', async () => {
    const project = plantStage(unc());
    expect(await timed(() => require('../src/mcp-council-awareness').buildCouncilStatusPayload(project, 'u1'))).toBeLessThan(BOUND_MS);
  }, TIMEOUT_MS);
  winOnly('amicus abort', async () => {
    const project = plantStage(unc());
    expect(await timed(() => require('../src/mcp-council-awareness').abortCouncilRun(project, 'u1'))).toBeLessThan(BOUND_MS);
  }, TIMEOUT_MS);
});
