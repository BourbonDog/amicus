'use strict';
/**
 * #281: a council run whose directory is OUTSIDE its launch project (the placement a run whose
 * seats carry a local tool must use) was invisible: every reader of the launch directory's pointer
 * refuses a runDir outside the project, by design. run-state.js :: initCouncilRun now also writes
 * the pointer into the run dir itself, so `--cwd <runDir>` reaches the run through the SAME fence,
 * which stays untouched. Seeds use the real writer; nothing launches a model.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const runState = require('../../src/council/run-state');

let root; let project; let outside;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'outside-ptr-'));
  project = path.join(root, 'tree');
  fs.mkdirSync(project);
  outside = path.join(root, 'run-outside');
});
afterEach(() => {
  jest.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

/**
 * Seed a running council run through the real writer. initCouncilRun stamps `pid: process.pid`;
 * it is cleared at once, because abortCouncilRun hands a recorded pid to waitThenKill and this
 * process is the jest worker.
 */
function seed(runId, runDir) {
  runState.initCouncilRun({
    project, runId, runDir, models: ['gemini', 'gpt'], chair: 'deepseek', critic: null, lenses: null,
  });
  runState.checkpoint(runDir, { pid: null });
  return runDir;
}

const sessionDir = (dir, id) => path.join(dir, '.claude', 'amicus_sessions', id);
function writeMeta(dir, meta) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'metadata.json'), JSON.stringify(meta));
}
const statusOf = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'metadata.json'), 'utf-8')).status;

describe('initCouncilRun writes a second pointer only for a run dir outside the project', () => {
  test('an outside run dir carries its own pointer, naming itself; the launch pointer is unchanged', () => {
    seed('twin281a', outside);
    expect(runState.readPointer(outside, 'twin281a')).toEqual({ runId: 'twin281a', runDir: outside });
    expect(runState.readPointer(project, 'twin281a')).toEqual({ runId: 'twin281a', runDir: outside });
  });

  // Review M3: the second pointer is a convenience; failing to write it must not kill the run
  // after run.json and the launch pointer exist. It says so on stderr instead.
  test('a twin that cannot be written warns on stderr and the run record stands', () => {
    fs.mkdirSync(outside, { recursive: true });
    fs.writeFileSync(path.join(outside, '.claude'), 'a file where the sessions dir would go');
    const err = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
    expect(() => seed('twin281c', outside)).not.toThrow();
    const lines = err.mock.calls.map((c) => String(c[0]));
    expect(lines.some((l) => l.startsWith("Warning: could not write council run twin281c's pointer into its run directory"))).toBe(true);
    expect(runState.readRun(outside).status).toBe('running');
    expect(runState.readPointer(project, 'twin281c')).toEqual({ runId: 'twin281c', runDir: outside });
  });

  // GREEN at base (preservation). Named mutant TWINALWAYS reddens it.
  test('an in-project run dir gets no second pointer (the launch pointer is enough)', () => {
    const inside = seed('twin281b', path.join(project, 'council-twin281b'));
    expect(fs.existsSync(runState.pointerPath(inside, 'twin281b'))).toBe(false);
    expect(runState.readPointer(project, 'twin281b')).toEqual({ runId: 'twin281b', runDir: inside });
  });
});

// GREEN at base (ruling 1: the fence is unchanged, and the twin must not open it). Named mutants
// LAUNCHFENCEOPEN and WATCHFENCEOPEN redden it.
describe('the launch directory still refuses an outside run (the fence is unchanged)', () => {
  test('status resolves to null, abort returns null and writes nothing, list skips it, watch says unknown', () => {
    seed('fence281', outside);
    const aw = require('../../src/mcp-council-awareness');
    const before = fs.readFileSync(path.join(outside, 'run.json'), 'utf-8');
    expect(aw.buildCouncilStatusPayload(project, 'fence281')).toBeNull();
    expect(aw.abortCouncilRun(project, 'fence281')).toBeNull();
    expect(fs.readFileSync(path.join(outside, 'run.json'), 'utf-8')).toBe(before);
    expect(aw.listCouncilRuns(project).map((r) => r.id)).toEqual([]);
    expect(require('../../src/cli-handlers-watch').resolveWatchTarget('fence281', project))
      .toEqual({ kind: 'unknown', id: 'fence281' });
  });
});

describe('from the run dir, every reader finds the outside run', () => {
  test('status, list, watch and the Workspace detail resolve it with project = the run dir', () => {
    seed('find281', outside);
    const aw = require('../../src/mcp-council-awareness');
    expect(aw.buildCouncilStatusPayload(outside, 'find281'))
      .toMatchObject({ type: 'council-run', runId: 'find281', status: 'running' });
    expect(aw.listCouncilRuns(outside).map((r) => r.id)).toEqual(['find281']);
    expect(require('../../src/cli-handlers-watch').resolveWatchTarget('find281', outside))
      .toEqual({ kind: 'council', id: 'find281', runDir: outside });
    const detail = require('../../src/workspace/run-detail').getRunDetail(outside, 'find281');
    expect('error' in detail).toBe(false);
  });
});

// Ruling 7: the real CLI abort handler against a keyless staged run, addressed by --cwd <run dir>.
describe('abort end to end through the real CLI handler, with --cwd <run dir> (no model leg)', () => {
  /** A running stage1 (project = run dir) whose one wave holds two running legs. */
  function stageRunningLegs(runId) {
    const wave = `${runId}-s1`;
    runState.updateStage(outside, 'stage1', { status: 'running', project: outside, waveId: wave });
    writeMeta(sessionDir(outside, wave), { taskId: wave, type: 'wave', status: 'running', legs: [`${runId}la`, `${runId}lb`] });
    writeMeta(sessionDir(outside, `${runId}la`), { taskId: `${runId}la`, status: 'running' });
    writeMeta(sessionDir(outside, `${runId}lb`), { taskId: `${runId}lb`, status: 'running' });
    return wave;
  }

  test('human mode: run.json ends aborted and the cascade found both running legs', async () => {
    seed('abrt281h', outside);
    const wave = stageRunningLegs('abrt281h');
    const logs = [];
    jest.spyOn(console, 'log').mockImplementation((...a) => { logs.push(a.join(' ')); });
    jest.spyOn(process, 'exit').mockImplementation(() => { throw new Error('exited'); });
    const code = await require('../../src/cli-handlers-abort').handleAbort({ _: ['abort', 'abrt281h'], cwd: outside });
    expect(code).toBe(0);
    expect(logs).toContain('Council run abrt281h marked as aborted (2 running leg(s) aborted).');
    expect(runState.readRun(outside).status).toBe('aborted');
    expect([wave, 'abrt281hla', 'abrt281hlb'].map((id) => statusOf(sessionDir(outside, id))))
      .toEqual(['aborted', 'aborted', 'aborted']);
  });

  test('--json mode: one council-run abort doc, and run.json and the legs end aborted', async () => {
    seed('abrt281j', outside);
    const wave = stageRunningLegs('abrt281j');
    const logs = [];
    jest.spyOn(console, 'log').mockImplementation((...a) => { logs.push(a.join(' ')); });
    jest.spyOn(process, 'exit').mockImplementation(() => { throw new Error('exited'); });
    const code = await require('../../src/cli-handlers-abort').handleAbort({ _: ['abort', 'abrt281j'], cwd: outside, json: true });
    expect(code).toBe(0);
    expect(logs).toHaveLength(1);
    expect(JSON.parse(logs[0])).toMatchObject({ scope: 'council-run', taskId: 'abrt281j', aborted: ['abrt281j'] });
    expect(runState.readRun(outside).status).toBe('aborted');
    expect([wave, 'abrt281jla', 'abrt281jlb'].map((id) => statusOf(sessionDir(outside, id))))
      .toEqual(['aborted', 'aborted', 'aborted']);
  });
});
