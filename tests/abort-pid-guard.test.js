'use strict';
/**
 * A process id read from a FILE (a council run.json `pid`, a run's spawn.pid, a session's
 * metadata.json `pid`) is never signalled: an abort signals only the pid amicus recorded itself in the
 * user-level process record (utils/abort-signal.js). A run with a pid in its file and no record gets the
 * earlier-version sentence and no signal, whatever the value (-1, 0, 1, this process, a string, a
 * fraction, a value past 2^53, an ordinary pid). The signal helpers still refuse an unusable pid shape
 * (utils/abort-coordinator.js :: isSignallablePid), and a lock file's pid is probed only when it is one.
 *
 * process.kill is replaced by a recording mock for every test (the abort coordinator binds it at
 * call time, so even a late timer only ever reaches the mock); no real process is signalled.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { tempRoot } = require('./helpers/temp-root'); // canonical temp roots (8.3 names expanded)

jest.mock('../src/utils/logger', () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));

const coordinator = require('../src/utils/abort-coordinator');
const runState = require('../src/council/run-state');
const { abortCouncilRun } = require('../src/mcp-council-awareness');
const { handleAbort } = require('../src/cli-handlers');
const sessionLock = require('../src/utils/session-lock');

const REFUSED_PIDS = [[-1], [0], [1], [-4242], [process.pid], [process.ppid], ['4242'], [4242.5], [2 ** 60], [NaN], [null], [{}]];
const { plantRecord } = require('./helpers/process-record');
const MESSAGE = require('../src/utils/abort-signal').SENTENCES.none;
const named = (p) => coordinator.isProbeablePid(p); // a file value that names a pid at all (else nothing is said about a process)

let killSpy; let project; let errSpy; let logSpy;
beforeEach(() => {
  process.env.AMICUS_ABORT_GRACE_MS = '20';
  killSpy = jest.spyOn(process, 'kill').mockImplementation(() => true); // every pid looks alive; nothing is forwarded
  errSpy = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
  logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
  project = tempRoot('pid-guard-');
});
afterEach(async () => {
  await new Promise((r) => setTimeout(r, 300)); // let any fire-and-forget abort finish against the mock
  killSpy.mockRestore();
  errSpy.mockRestore();
  logSpy.mockRestore();
  delete process.env.AMICUS_ABORT_GRACE_MS;
  fs.rmSync(project, { recursive: true, force: true });
});
const stderr = () => errSpy.mock.calls.map((c) => String(c[0])).join('');

describe('the two pid rules: probe vs signal', () => {
  test.each([[process.pid], [process.ppid]])('pid %p (own or parent): a probe is allowed, a signal is refused', (pid) => {
    expect(coordinator.isProbeablePid(pid)).toBe(true);
    expect(coordinator.isSignallablePid(pid)).toBe(false);
  });
  test.each([[-1], [0], [1], ['4242'], [4242.5], [2 ** 60]])('%p: neither probed nor signalled', (pid) => {
    expect(coordinator.isProbeablePid(pid)).toBe(false);
    expect(coordinator.isSignallablePid(pid)).toBe(false);
  });
});

describe('isSignallablePid', () => {
  test.each(REFUSED_PIDS)('refuses %p', (pid) => { expect(coordinator.isSignallablePid(pid)).toBe(false); });
  test.each([[2], [4242], [2 ** 31]])('accepts %p', (pid) => {
    expect(coordinator.isSignallablePid(pid === process.pid || pid === process.ppid ? pid + 1 : pid)).toBe(true);
  });
});

describe('waitThenKill never signals a refused pid', () => {
  test('a mixed list: only the valid pid is probed and signalled', async () => {
    const kill = jest.fn(() => true);
    const res = await coordinator.waitThenKill([-1, 0, 1, process.pid, process.ppid, '77', 2 ** 60, 4242.5, 54321],
      { graceMs: 5, pollMs: 1, deps: { kill, sleep: async () => {} } });
    expect(kill.mock.calls.every(([pid]) => pid === 54321)).toBe(true);
    expect(res.killed).toEqual([54321]);
  });
});

describe('council abort with a planted run.json pid', () => {
  function seed(pid, spawnPid) {
    const runDir = path.join(project, 'council-pg1');
    runState.initRun(runDir, {
      schemaVersion: 2, type: 'council-run', runId: 'pg1', status: 'running', stages: [],
      bench: ['a', 'b'], chair: 'c', options: { outDir: runDir }, usage: null,
      createdAt: new Date().toISOString(), ...(pid !== undefined ? { pid } : {}),
    });
    if (spawnPid !== undefined) { fs.writeFileSync(path.join(runDir, 'spawn.pid'), String(spawnPid)); }
    runState.writePointer(project, 'pg1', runDir);
  }

  test.each(REFUSED_PIDS.filter(([p]) => p))('run.json pid %p and no record: aborted, no signal (the no-record sentence only for a pid-shaped value)', async (pid) => {
    seed(pid);
    expect(abortCouncilRun(project, 'pg1')).toEqual({ aborted: true, cascaded: 0, ...(named(pid) ? { notices: [MESSAGE] } : {}) });
    await new Promise((r) => setTimeout(r, 60));
    expect(killSpy).not.toHaveBeenCalled();
  });

  test.each([['1'], [String(process.pid)]])('spawn.pid %p and no record: no signal (the no-record sentence only for a pid-shaped value)', async (spawnPid) => {
    seed(undefined, spawnPid);
    expect(abortCouncilRun(project, 'pg1')).toEqual({ aborted: true, cascaded: 0, ...(named(Number(spawnPid)) ? { notices: [MESSAGE] } : {}) });
    await new Promise((r) => setTimeout(r, 60));
    expect(killSpy).not.toHaveBeenCalled();
  });

  test('CLI abort prints the no-record sentence and sends no signal', async () => {
    seed(54321);
    expect(await handleAbort({ _: ['abort', 'pg1'], cwd: project })).toBe(0);
    await new Promise((r) => setTimeout(r, 60));
    expect(stderr()).toContain(MESSAGE);
    expect(killSpy).not.toHaveBeenCalled();
  });

  test('an ordinary pid in run.json and no record: not signalled', async () => {
    seed(54321);
    expect(abortCouncilRun(project, 'pg1')).toEqual({ aborted: true, cascaded: 0, notices: [MESSAGE] });
    await new Promise((r) => setTimeout(r, 400)); // grace 20 ms, then one 250 ms poll
    expect(killSpy).not.toHaveBeenCalledWith(54321, 'SIGTERM');
  });

  test('the recorded pid is signalled after the grace window', async () => {
    seed(54321); plantRecord(project, 'council', 'pg1', 54321);
    expect(abortCouncilRun(project, 'pg1')).toEqual({ aborted: true, cascaded: 0, signalPlanned: true, processes: [{ kind: 'council', pid: 54321 }] });
    await new Promise((r) => setTimeout(r, 400)); // grace 20 ms, then one 250 ms poll
    expect(killSpy).toHaveBeenCalledWith(54321, 'SIGTERM');
  });
});

// Status crash detection: an unusable run.json pid is read as NO pid, so the record behaves exactly
// like a pid-less one (the spawn.pid fallback, then no probe). A planted bad pid can neither pin a
// crashed run at `running` when spawn.pid names the dead engine, nor flip a healthy run to `error`.
describe('status: an unusable recorded pid behaves as no pid', () => {
  const { buildCouncilStatusPayload } = require('../src/mcp-council-awareness');
  const DEAD = 54399;
  function seedRunning(fields, spawnPid) {
    const runDir = path.join(project, 'council-st1');
    runState.initRun(runDir, {
      schemaVersion: 2, type: 'council-run', runId: 'st1', status: 'running', stages: [],
      bench: ['a', 'b'], chair: 'c', options: { outDir: runDir }, usage: null,
      createdAt: new Date().toISOString(), ...fields,
    });
    if (spawnPid !== undefined) { fs.writeFileSync(path.join(runDir, 'spawn.pid'), String(spawnPid)); }
    runState.writePointer(project, 'st1', runDir);
  }
  const deadEngine = () => killSpy.mockImplementation((pid) => {
    if (pid === DEAD) { throw Object.assign(new Error('ESRCH'), { code: 'ESRCH' }); }
    return true;
  });

  test.each([[{}], [{ pid: -1 }], [{ pid: 1 }], [{ pid: '54399' }]])(
    'run.json %p with spawn.pid naming a dead engine: crash detected (error), as with no pid', (fields) => {
      deadEngine();
      seedRunning(fields, DEAD);
      expect(buildCouncilStatusPayload(project, 'st1').status).toBe('error');
      expect(killSpy.mock.calls.map(([pid]) => pid)).toEqual([DEAD]);
    });

  test.each([[{}], [{ pid: -1 }], [{ pid: 0 }]])(
    'run.json %p and no spawn.pid: no probe, the run stays running, as with no pid', (fields) => {
      seedRunning(fields);
      expect(buildCouncilStatusPayload(project, 'st1').status).toBe('running');
      expect(killSpy).not.toHaveBeenCalled();
    });

  // A probe (signal 0) delivers nothing, so this process and its parent may be PROBED; only a real
  // signal excludes them (isProbeablePid vs isSignallablePid).
  test.each([[process.pid], [process.ppid]])('run.json pid %p (own or parent) is probed, not refused: the run stays running', (pid) => {
    seedRunning({ pid });
    expect(buildCouncilStatusPayload(project, 'st1').status).toBe('running');
    expect(killSpy.mock.calls).toEqual([[pid, 0]]);
  });

  test('a healthy run with an ordinary live pid stays running (unchanged)', () => {
    seedRunning({ pid: 54321 });
    expect(buildCouncilStatusPayload(project, 'st1').status).toBe('running');
    expect(killSpy).toHaveBeenCalledWith(54321, 0);
  });
});

describe('session abort with a planted metadata.json pid', () => {
  function writeSession(taskId, pid) {
    const dir = path.join(project, '.claude', 'amicus_sessions', taskId);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'metadata.json'), JSON.stringify({ taskId, status: 'running', pid }));
  }
  test.each([[-1], [1], [process.pid]])('CLI abort with pid %p and no record: marked aborted, no signal (the sentence only for a pid-shaped value)', async (pid) => {
    writeSession('beefa0a1', pid);
    expect(await handleAbort({ _: ['abort', 'beefa0a1'], cwd: project })).toBe(0);
    expect(stderr().includes(MESSAGE)).toBe(named(pid));
    expect(killSpy).not.toHaveBeenCalled();
  });
  test('CLI abort --json with pid 54321 and no record: the sentence on stderr, no signal', async () => {
    writeSession('beefa0a2', 54321);
    expect(await handleAbort({ _: ['abort', 'beefa0a2'], cwd: project, json: true })).toBe(0);
    expect(stderr()).toContain(MESSAGE);
    expect(killSpy).not.toHaveBeenCalled();
  });
  test('MCP amicus_abort with pid -1 sends no signal', async () => {
    writeSession('beefa0a3', -1);
    await require('../src/mcp-server').handlers.amicus_abort({ taskId: 'beefa0a3' }, project);
    await new Promise((r) => setTimeout(r, 60));
    expect(killSpy.mock.calls.filter(([pid]) => pid === -1)).toEqual([]);
  });
});

describe('a lock file\'s pid is probed only when it is a process-id shape', () => {
  test.each([[-1], [0], [1], ['4242']])('session.lock pid %p counts as not alive, and is never probed', (pid) => {
    expect(sessionLock.isPidAlive(pid)).toBe(false);
    expect(killSpy).not.toHaveBeenCalled();
  });
});
