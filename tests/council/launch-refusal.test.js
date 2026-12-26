// tests/council/launch-refusal.test.js
'use strict';

/**
 * Issue 328: with --json the council child writes its refusal to stdout, which the MCP server discards, so the child
 * also records it over the MCP handler's own untouched pre-seed (src/council/launch-refusal.js). Named mutants there:
 * RECORDOVEROTHERRUN (drop the runId comparison), RECORDOVERLIVE (drop the pid condition), RECORDOVERENDED (drop the
 * status condition), STALEFAILURE (drop the takeLastFailure() before run()), RECORDONSUCCESS (drop the exit code test),
 * RECORDWITHOUTIDS (drop the `given` line and read both as String), NODOOR (write to the --out-dir text without asking
 * guardRunDir), SILENTFAILURE (drop the notice), LOUDFAILURE (say the error's message in it).
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { tempRoot, shortPath } = require('../helpers/temp-root');
const runState = require('../../src/council/run-state');
const { failJson, takeLastFailure } = require('../../src/utils/error-doc');
const { recordTreeRefusal } = require('../../src/council/tree-outcome');
const { recordRefusal, withRefusalRecord } = require('../../src/council/launch-refusal');

const BIN = path.join(__dirname, '..', '..', 'bin', 'amicus.js');
const DIR_LINK = process.platform === 'win32' ? 'junction' : 'dir';
const ERR = { code: 'BAD_ARGS', message: 'Error: refused here' };
let tmp;
beforeEach(() => { tmp = tempRoot('launch-refusal-'); takeLastFailure(); });
afterEach(() => { jest.restoreAllMocks(); fs.rmSync(tmp, { recursive: true, force: true }); });

const fileOf = (dir) => path.join(dir, 'run.json');
const seed = (rec, name = 'run') => {
  const dir = path.join(tmp, name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(fileOf(dir), JSON.stringify(rec));
  return dir;
};
const PRE = { runId: 'r1', status: 'running', stages: [] };

let stderr;
beforeEach(() => { stderr = jest.spyOn(process.stderr, 'write').mockImplementation(() => true); });

describe('recordRefusal', () => {
  test('writes the refusal over this run\'s own pre-seed and keeps its other keys', () => {
    const dir = seed({ ...PRE, bench: ['a', 'b'] });
    expect(recordRefusal(dir, 'r1', ERR)).toBe(true);
    expect(runState.readRun(dir)).toEqual({ ...PRE, bench: ['a', 'b'], status: 'error', exitCode: 1, error: ERR, completedAt: expect.any(String) });
  });

  test('extra keys go into the error', () => {
    const dir = seed(PRE);
    recordRefusal(dir, 'r1', ERR, { tree: true });
    expect(runState.readRun(dir).error).toEqual({ ...ERR, tree: true });
  });

  test.each([
    ['another run', { ...PRE, runId: 'other' }],
    ['a record with a pid (the engine owns it)', { ...PRE, pid: 1 }],
    ['a record that already ended', { ...PRE, status: 'aborted' }],
  ])('%s is left byte-identical', (_name, rec) => {
    const dir = seed(rec);
    const before = fs.readFileSync(fileOf(dir), 'utf8');
    expect(recordRefusal(dir, 'r1', ERR)).toBe(false);
    expect(fs.readFileSync(fileOf(dir), 'utf8')).toBe(before);
    expect(stderr).not.toHaveBeenCalled();
  });

  test('a write that fails is said once on stderr: the run id and the error code, never its message', () => {
    const dir = seed(PRE);
    jest.spyOn(runState, 'checkpoint').mockImplementation(() => { throw Object.assign(new Error('EACCES: C:/private/run.json'), { code: 'EACCES' }); });
    expect(recordRefusal(dir, 'r1', ERR)).toBe(false);
    expect(stderr.mock.calls).toEqual([['Notice: why council run r1 was refused could not be recorded in its run.json (EACCES).\n']]);
  });

  test('no run.json: nothing is created', () => {
    expect(recordRefusal(path.join(tmp, 'none'), 'r1', ERR)).toBe(false);
    expect(fs.existsSync(path.join(tmp, 'none'))).toBe(false);
    expect(stderr).not.toHaveBeenCalled();
  });

  test('the message is one line of at most 600 characters', () => {
    const dir = seed(PRE);
    recordRefusal(dir, 'r1', { code: 'BAD_ARGS', message: `first\n${'x'.repeat(900)}` });
    const { message } = runState.readRun(dir).error;
    expect(message).toHaveLength(600);
    expect(message.startsWith('first xxx')).toBe(true);
  });

  test('a hint is recorded like the message: one line of at most 600 characters', () => {
    const dir = seed(PRE);
    recordRefusal(dir, 'r1', { ...ERR, hint: `do\n${'y'.repeat(900)}` });
    const { hint, ...rest } = runState.readRun(dir).error;
    expect(rest).toEqual(ERR);
    expect(hint).toHaveLength(600);
    expect(hint.startsWith('do yyy')).toBe(true);
  });

  // Named mutant BLANKHINT: record the collapsed hint without asking whether anything is left.
  test.each([undefined, null, '', ' \n '])('no hint (%j): no key', (hint) => {
    const dir = seed(PRE);
    recordRefusal(dir, 'r1', { ...ERR, hint });
    expect(Object.keys(runState.readRun(dir).error)).toEqual(['code', 'message']);
  });

  test('never throws', () => {
    expect(recordRefusal(undefined, 'r1', ERR)).toBe(false);
    expect(recordRefusal(seed(PRE), 'r1', null)).toBe(false);
  });
});

describe('withRefusalRecord', () => {
  beforeEach(() => { jest.spyOn(process.stdout, 'write').mockImplementation(() => true); });
  const args = (extra = {}) => ({ json: true, cwd: tmp, 'run-id': 'r1', 'out-dir': 'run', ...extra });

  test('a returned failure is recorded, --out-dir resolved against --cwd, the exit code kept', async () => {
    const dir = seed(PRE);
    expect(await withRefusalRecord(args(), async () => failJson(true, { ...ERR, hint: 'do this instead' }))).toBe(1);
    expect(runState.readRun(dir)).toMatchObject({ status: 'error', error: { ...ERR, hint: 'do this instead' } });
  });

  test('a throw is recorded as INTERNAL and rethrown', async () => {
    const dir = seed(PRE);
    const boom = new Error('boom');
    await expect(withRefusalRecord(args(), async () => { throw boom; })).rejects.toBe(boom);
    expect(runState.readRun(dir)).toMatchObject({ status: 'error', error: { code: 'INTERNAL', message: 'boom' } });
  });

  test('a tree refusal already recorded keeps tree: true and its own message', async () => {
    const dir = seed(PRE);
    await withRefusalRecord(args(), async () => {
      recordTreeRefusal(dir, 'r1', { code: 'BAD_ARGS', message: 'the tree sentence' });
      return failJson(true, ERR);
    });
    expect(runState.readRun(dir).error).toEqual({ code: 'BAD_ARGS', message: 'the tree sentence', tree: true });
  });

  test('exit 0 records nothing, even after a failure was emitted', async () => {
    const dir = seed(PRE);
    expect(await withRefusalRecord(args(), async () => { failJson(true, ERR); return 0; })).toBe(0);
    expect(runState.readRun(dir)).toEqual(PRE);
  });

  test('a stale failure left by an earlier call is not recorded', async () => {
    const dir = seed(PRE);
    failJson(true, ERR);
    expect(await withRefusalRecord(args(), async () => 1)).toBe(1);
    expect(runState.readRun(dir)).toEqual(PRE);
  });

  // A flag typed without a value parses as true: the two records are the ones `true` read as a name would hit.
  test.each([['run-id', 'run', 'true'], ['out-dir', 'true', 'r1']])('without a value for --%s nothing is recorded', async (key, dirName, runId) => {
    const rec = { ...PRE, runId };
    const dir = seed(rec, dirName);
    for (const value of [undefined, true, '']) {
      expect(await withRefusalRecord(args({ [key]: value }), async () => failJson(true, ERR))).toBe(1);
    }
    expect(runState.readRun(dir)).toEqual(rec);
  });

  test('an --out-dir that is a link out of the project: the file there stays byte-identical', async () => {
    const outside = seed(PRE, 'outside');
    const project = path.join(tmp, 'proj');
    fs.mkdirSync(project);
    fs.symlinkSync(outside, path.join(project, 'out'), DIR_LINK);
    const before = fs.readFileSync(fileOf(outside), 'utf8');
    expect(await withRefusalRecord(args({ cwd: project, 'out-dir': 'out' }), async () => failJson(true, ERR))).toBe(1);
    expect(fs.readFileSync(fileOf(outside), 'utf8')).toBe(before);
  });

  // The run dir is the one the MCP door returned (physical), the project as the caller spelled it.
  test.each([
    ['as it is on disk', (project) => project],
    ['through a link', (project) => { const alias = path.join(tmp, 'alias'); fs.symlinkSync(project, alias, DIR_LINK); return alias; }],
    ['by its 8.3 short name (Windows, where the volume has them)', (project) => shortPath(project) || project],
    ['in another case (Windows)', (project) => (process.platform === 'win32' ? project.toUpperCase() : project)],
  ])('an MCP pre-seed is recorded with the project spelled %s', async (_name, spell) => {
    const project = path.join(tmp, 'a long project name');
    fs.mkdirSync(project);
    const cwd = spell(project);
    const { runDir } = require('../../src/mcp-council-run-dir').resolveMcpRunDir({}, cwd, 'r1');
    runState.initRun(runDir, PRE);
    expect(await withRefusalRecord(args({ cwd, 'out-dir': runDir }), async () => failJson(true, ERR))).toBe(1);
    expect(runState.readRun(runDir)).toMatchObject({ status: 'error', error: ERR });
  });
});

// Zero spend: the chair is a bench seat, refused before any engine or network call. The environment is built from
// nothing but the names below, so no provider key, home or config folder of this machine reaches the child.
test('end to end: the spawned CLI child records its refusal and the MCP status says it', () => {
  const runDir = path.join(tmp, 'council-abc123');
  const home = path.join(tmp, 'home');
  fs.mkdirSync(home);
  runState.initRun(runDir, {
    schemaVersion: 2, type: 'council-run', runId: 'abc123', status: 'running', stages: [],
    bench: ['a', 'b'], chair: 'a', critic: null, lenses: null, labelMap: null,
    options: { timeout: null, maxCost: null, gateway: 'auto', outDir: runDir }, usage: null, createdAt: new Date().toISOString(),
  });
  runState.writePointer(tmp, 'abc123', runDir);
  const briefing = path.join(runDir, 'briefing.md');
  fs.writeFileSync(briefing, 'Review this.');
  const env = {
    HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home, XDG_DATA_HOME: home, XDG_CONFIG_HOME: home,
    AMICUS_CONFIG_DIR: home, AMICUS_ENV_DIR: home, AMICUS_MACHINE_TOKEN_DIR: home,
    AMICUS_NO_NETWORK_PROBES: '1', NO_UPDATE_NOTIFIER: '1', NODE_ENV: 'test',
  };
  for (const k of ['PATH', 'Path', 'PATHEXT', 'SystemRoot', 'ComSpec', 'TEMP', 'TMP', 'TMPDIR']) {
    if (process.env[k] !== undefined) { env[k] = process.env[k]; }
  }

  const r = spawnSync(process.execPath, [BIN, 'council', 'run', '--json', '--run-id', 'abc123', '--out-dir', runDir,
    '--cwd', tmp, '--prompt-file', briefing, '--models', 'a,b', '--chair', 'a'], { env, encoding: 'utf8', timeout: 60000 });

  const sentence = "Error: chair 'a' is a bench seat — the chair must not review";
  const hint = "pick a chair outside --models (default: deepseek), or remove 'a' from the bench";
  expect(r.status).toBe(1);
  expect(JSON.parse(r.stdout).error).toMatchObject({ message: sentence, hint });
  expect(runState.readRun(runDir)).toMatchObject({ status: 'error', exitCode: 1, error: { code: 'BAD_ARGS', message: sentence, hint } });
  const { buildCouncilStatusPayload } = require('../../src/mcp-council-awareness');
  expect(buildCouncilStatusPayload(tmp, 'abc123')).toMatchObject({ status: 'error', exitCode: 1, reason: `BAD_ARGS: ${sentence} → ${hint}` });
});
