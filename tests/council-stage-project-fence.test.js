'use strict';
/**
 * run.json is a file in the project tree, so a stage's `project` field is believed only when it is one
 * of the two roots the engine records for the run dir the pointer was fenced to: the run dir itself or
 * its `_scratch` directory (src/utils/path-fence.js :: isRunOwnRoot). Status (CLI, MCP, the Workspace's
 * live view) and abort (CLI, MCP, the Workspace button) read wave and leg records from that root, and
 * abort writes to them, so any other value is ignored and never followed. Planted paths use TEST-NET-1
 * only; the fs spy refuses calls on them.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { tempRoot } = require('./helpers/temp-root'); // canonical temp roots (8.3 names expanded)
const { installFsTouchSpy } = require('./helpers/fs-touch-spy');
const runState = require('../src/council/run-state');
const { buildCouncilStatusPayload, abortCouncilRun } = require('../src/mcp-council-awareness');

let root; let project; let runDir;
beforeEach(() => {
  root = tempRoot('stage-project-');
  project = path.join(root, 'proj');
  runDir = path.join(project, 'council-sp1');
});
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

/** A running run inside the project whose only stage names `stageProject` as its root. */
function seed(stageProject) {
  runState.initRun(runDir, {
    schemaVersion: 2, type: 'council-run', runId: 'sp1', status: 'running',
    stages: [{ name: 'stage1', status: 'running', project: stageProject, waveId: 'w1' }],
    bench: ['gemini', 'gpt'], chair: 'deepseek', options: { outDir: runDir }, usage: null,
    createdAt: new Date().toISOString(),
  });
  runState.writePointer(project, 'sp1', runDir);
}
/** A wave record with one running leg, under `base`'s sessions dir. */
function seedWave(base) {
  const sd = path.join(base, '.claude', 'amicus_sessions');
  fs.mkdirSync(path.join(sd, 'w1'), { recursive: true });
  fs.mkdirSync(path.join(sd, 'leg1'), { recursive: true });
  fs.writeFileSync(path.join(sd, 'w1', 'metadata.json'), JSON.stringify({ type: 'wave', status: 'running', legs: ['leg1'] }));
  fs.writeFileSync(path.join(sd, 'leg1', 'metadata.json'), JSON.stringify({ status: 'running', model: 'gemini' }));
}

describe('a stage project naming a network root is never followed', () => {
  test('status: the payload builds, counts no legs, and no filesystem call reaches the path', () => {
    seed('\\\\192.0.2.1\\share');
    const spy = installFsTouchSpy(['192.0.2.1']);
    let doc;
    try { doc = buildCouncilStatusPayload(project, 'sp1'); } finally { spy.uninstall(); }
    expect(doc).toMatchObject({ runId: 'sp1', status: 'running', currentStage: 'stage1', legsTotal: null });
    expect(spy.touches).toEqual([]);
  });

  test('abort: the run is marked aborted, nothing is cascaded, and no filesystem call reaches the path', () => {
    seed('\\\\192.0.2.1\\share');
    const spy = installFsTouchSpy(['192.0.2.1']);
    let res;
    try { res = abortCouncilRun(project, 'sp1'); } finally { spy.uninstall(); }
    expect(res).toEqual({ aborted: true, cascaded: 0 });
    expect(runState.readRun(runDir).status).toBe('aborted');
    expect(spy.touches).toEqual([]);
  });
});

describe('a stage project naming a real local directory other than the run dir is ignored', () => {
  test('status does not count the legs recorded there', () => {
    const elsewhere = path.join(root, 'elsewhere');
    seedWave(elsewhere);
    seed(elsewhere);
    expect(buildCouncilStatusPayload(project, 'sp1').legsTotal).toBeNull();
  });

  test('abort does not mark the legs recorded there', () => {
    const elsewhere = path.join(root, 'elsewhere');
    seedWave(elsewhere);
    seed(elsewhere);
    expect(abortCouncilRun(project, 'sp1')).toEqual({ aborted: true, cascaded: 0 });
    const leg = JSON.parse(fs.readFileSync(path.join(elsewhere, '.claude', 'amicus_sessions', 'leg1', 'metadata.json'), 'utf-8'));
    expect(leg.status).toBe('running');
  });
});

describe('the engine\'s own shape (stage project === the run dir) still works', () => {
  test('status counts the run dir\'s legs', () => {
    seed(runDir);
    seedWave(runDir);
    expect(buildCouncilStatusPayload(project, 'sp1')).toMatchObject({ legsTotal: 1, legsComplete: 0 });
  });

  test('abort cascades to the run dir\'s running leg', () => {
    seed(runDir);
    seedWave(runDir);
    expect(abortCouncilRun(project, 'sp1')).toEqual({ aborted: true, cascaded: 1 });
  });

  // Judge, debate and re-vote legs run in <runDir>/_scratch (council/run.js, run-debate-stage.js).
  test('status counts, and abort cascades to, the legs under the run dir\'s _scratch directory', () => {
    const scratch = path.join(runDir, '_scratch');
    seed(scratch);
    seedWave(scratch);
    expect(buildCouncilStatusPayload(project, 'sp1')).toMatchObject({ legsTotal: 1, legsComplete: 0 });
    expect(abortCouncilRun(project, 'sp1')).toEqual({ aborted: true, cascaded: 1 });
  });

  test('another directory inside the run dir is not one of its roots and is ignored', () => {
    const other = path.join(runDir, 'other');
    seed(other);
    seedWave(other);
    expect(buildCouncilStatusPayload(project, 'sp1').legsTotal).toBeNull();
  });
});
