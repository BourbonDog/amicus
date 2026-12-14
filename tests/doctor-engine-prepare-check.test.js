'use strict';
const { evaluateEnginePrepared, preparedMessage } = require('../src/utils/doctor-engine-prepare-check');
const { collectDoctorDegrades } = require('../src/utils/doctor-degrade');
const ep = require('../src/utils/engine-prepare');
const ef = require('../src/utils/engine-prepare-folder');
const { runDoctorChecks } = require('../src/cli-handlers-doctor');
const { makeBaseDeps } = require('./helpers/doctor-base-deps');

const ON = {}; // an env without AMICUS_ENGINE_PREPARE: the unit-run global setup turns it off in process.env
// Every folder seam is injected (writability too): no test here reads, makes or writes a real folder.
// The enabled row shapes need the off switch switched off through its seam (R13): the real decision also
// reads process.env, which the unit-run global setup turns off.
const deps = (over = {}) => ({
  preparationDisabled: (env) => env.AMICUS_ENGINE_PREPARE === '0',
  env: ON,
  engineFolders: () => ['/a/opencode', '/b/.opencode'],
  isFolderPrepared: () => true,
  isFolderWritable: () => true,
  isLockLive: () => false, // K1: no other amicus is installing into a folder
  isUnfinished: () => false, // B-ENG-10 (a): no folder carries an unfinished-preparation marker
  readFailureRecord: () => null,
  prepareEngine: jest.fn(),
  writeStderr: jest.fn(),
  ...over,
});

afterEach(() => { ep._resetForTests(); jest.restoreAllMocks(); });

/**
 * R13: the global off switch holds even when a doctor caller passes its own env (as the doctor's test deps
 * do, `env: {}`). The real module functions are spied on and made inert, so a regression fails here and still
 * never runs npm or touches the real home.
 */
describe('the global off switch (R13)', () => {
  const OFF_ROW = { id: 'engine-prepared', name: 'Engine prepared', status: 'ok', hint: null,
    message: 'preparation turned off (AMICUS_ENGINE_PREPARE=0)' };
  let spies;
  beforeEach(() => {
    spies = [
      jest.spyOn(ep, 'prepareEngine').mockResolvedValue({ state: 'ready', folders: [] }),
      jest.spyOn(ef, 'engineFolders').mockReturnValue([]),
      jest.spyOn(ef, 'isFolderWritable').mockReturnValue(false),
      jest.spyOn(ef, 'isFolderPrepared').mockReturnValue(true),
    ];
  });
  const reachedNothing = () => { for (const s of spies) { expect(s).not.toHaveBeenCalled(); } };

  test('this is a unit run: the global setup turned preparation off', () => {
    expect(process.env.AMICUS_ENGINE_PREPARE).toBe('0');
  });

  test.each([[false], [true]])('evaluateEnginePrepared with env {} (fix: %s): the turned-off row, and the real path is never reached', async (fix) => {
    expect(await evaluateEnginePrepared({ env: {}, fix })).toEqual(OFF_ROW);
    reachedNothing();
  });

  test('runDoctorChecks --fix with the doctor test deps (env {}): the turned-off row, and the real path is never reached', async () => {
    const checks = await runDoctorChecks({ ...makeBaseDeps(), repairElectron: jest.fn().mockResolvedValue({ repaired: false }), fix: true });
    expect(checks.find((c) => c.id === 'engine-prepared')).toEqual(OFF_ROW);
    reachedNothing();
  });
});

describe('evaluateEnginePrepared', () => {
  test('disabled: ok, and no folder is read', async () => {
    const d = deps({ env: { AMICUS_ENGINE_PREPARE: '0' }, engineFolders: jest.fn(), prepareEngine: jest.fn() });
    const row = await evaluateEnginePrepared(d);
    expect(row).toEqual({ id: 'engine-prepared', name: 'Engine prepared', status: 'ok', hint: null,
      message: 'preparation turned off (AMICUS_ENGINE_PREPARE=0)' });
    expect(d.engineFolders).not.toHaveBeenCalled();
    expect(d.prepareEngine).not.toHaveBeenCalled();
  });

  test('disabled wins over --fix', async () => {
    const d = deps({ env: { AMICUS_ENGINE_PREPARE: '0' }, fix: true });
    expect((await evaluateEnginePrepared(d)).message).toMatch(/turned off/);
    expect(d.prepareEngine).not.toHaveBeenCalled();
  });

  test('prepared: ok, naming every folder', async () => {
    const row = await evaluateEnginePrepared(deps());
    expect(row.status).toBe('ok');
    expect(row.message).toBe('plugin package present in /a/opencode, /b/.opencode');
  });

  test('not prepared, no failure record: warn naming the first unprepared folder, with the fix hint', async () => {
    const row = await evaluateEnginePrepared(deps({ isFolderPrepared: (f) => f === '/a/opencode' }));
    expect(row.status).toBe('warn');
    expect(row.message).toBe('not prepared: /b/.opencode');
    expect(row.hint).toBe('Run `amicus doctor --fix` to prepare it now.');
    expect(row.fixed).toBeUndefined();
  });

  test('not prepared with a failure record: the message carries when and why', async () => {
    const row = await evaluateEnginePrepared(deps({
      isFolderPrepared: () => false,
      readFailureRecord: () => ({ when: '2026-12-12 10:00 UTC', cause: 'npm exited 1' }),
    }));
    expect(row.message).toBe('not prepared: /a/opencode; last attempt failed 2026-12-12 10:00 UTC: npm exited 1');
  });

  test('--fix: prepares with force and reports the time; it is a heal record', async () => {
    const prepareEngine = jest.fn().mockResolvedValue({ state: 'prepared', ms: 6200, folders: [] });
    const row = await evaluateEnginePrepared(deps({ fix: true, isFolderPrepared: () => false, prepareEngine }));
    expect(prepareEngine).toHaveBeenCalledWith(expect.objectContaining({ force: true, env: ON }));
    expect(row).toMatchObject({ status: 'ok', fixed: true, message: 'prepared in 6 s' });
    const recs = collectDoctorDegrades([row]);
    expect(recs).toHaveLength(1);
    expect(recs[0]).toMatchObject({ kind: 'heal', channel: 'doctor-fix', data: { checkId: 'engine-prepared' } });
  });

  test('--fix: a failure is a warn with the cause, not fixed', async () => {
    const prepareEngine = jest.fn().mockResolvedValue({ state: 'failed', cause: 'offline', folders: [] });
    const row = await evaluateEnginePrepared(deps({ fix: true, prepareEngine }));
    expect(row).toMatchObject({ status: 'warn', message: 'could not prepare: offline' });
    expect(row.fixed).toBeUndefined();
    expect(collectDoctorDegrades([row])).toEqual([]);
  });

  test('--fix on an already prepared engine is ok and makes no heal record', async () => {
    const prepareEngine = jest.fn().mockResolvedValue({ state: 'ready', folders: [] });
    const row = await evaluateEnginePrepared(deps({ fix: true, prepareEngine }));
    expect(row.status).toBe('ok');
    expect(row.message).toBe('already prepared');
    expect(collectDoctorDegrades([row])).toEqual([]);
  });
});

/**
 * R8 (final review I1): a folder that is not prepared and that amicus cannot write is skipped, as the engine
 * skips it. It is never a warning, and nothing calls it prepared.
 */
describe('a folder amicus cannot write (R8)', () => {
  const A = '/a/opencode';
  const B = '/b/.opencode'; // not prepared, and amicus cannot write it
  const SKIPPED_B = `skipped: amicus cannot write ${B} (the engine skips it too)`;
  const seams = () => ({
    engineFolders: () => [A, B],
    isFolderPrepared: jest.fn((f) => f === A),
    isFolderWritable: jest.fn((f) => f !== B),
  });

  test('plain doctor: ok, naming the prepared folder and the skipped one; writability probed only when not prepared', async () => {
    const s = seams();
    const row = await evaluateEnginePrepared(deps(s));
    expect(row).toEqual({ id: 'engine-prepared', name: 'Engine prepared', status: 'ok', hint: null,
      message: `plugin package present in ${A}; ${SKIPPED_B}` });
    expect(s.isFolderWritable.mock.calls.map((c) => c[0])).toEqual([B]);
  });

  test('plain doctor: the only folder skipped is ok too', async () => {
    const row = await evaluateEnginePrepared(deps({ engineFolders: () => [B], isFolderPrepared: () => false, isFolderWritable: () => false }));
    expect(row).toMatchObject({ status: 'ok', hint: null, message: SKIPPED_B });
  });

  test('plain doctor: a writable unprepared folder still warns, and it is the one named', async () => {
    const row = await evaluateEnginePrepared(deps({
      engineFolders: () => [B, A], isFolderPrepared: () => false, isFolderWritable: (f) => f !== B,
    }));
    expect(row).toMatchObject({ status: 'warn', message: `not prepared: ${A}` });
  });

  test('--fix through the real prepareEngine: ready, the same message as plain doctor, never "already prepared"', async () => {
    const s = seams();
    const runNpmInstall = jest.fn();
    const prepareEngine = (o) => ep.prepareEngine({ ...o, deps: { ...s, runNpmInstall } });
    const fixed = await evaluateEnginePrepared(deps({ ...s, fix: true, prepareEngine }));
    const plain = await evaluateEnginePrepared(deps(s));
    expect(runNpmInstall).not.toHaveBeenCalled();
    expect(fixed).toEqual({ id: 'engine-prepared', name: 'Engine prepared', status: 'ok', hint: null, fixed: false,
      message: `plugin package present in ${A}; ${SKIPPED_B}` });
    expect(fixed.message).toBe(plain.message);
    expect(fixed.message).not.toMatch(/already prepared/);
    expect(collectDoctorDegrades([fixed])).toEqual([]);
  });

  test('--fix that installed into one folder still names the skipped one', async () => {
    const s = seams();
    const prepareEngine = jest.fn().mockResolvedValue({ state: 'prepared', ms: 6200, folders: [A, B] });
    const row = await evaluateEnginePrepared(deps({ ...s, fix: true, prepareEngine }));
    expect(row).toMatchObject({ status: 'ok', fixed: true, message: `prepared in 6 s; ${SKIPPED_B}` });
  });

  test('preparedMessage (init shares it): ready with nothing skipped is "already prepared"; it reads only the result\'s folders', () => {
    const s = seams();
    expect(preparedMessage({ state: 'ready', folders: [A] }, s)).toBe('already prepared');
    expect(preparedMessage({ state: 'ready', folders: [] }, s)).toBe('already prepared');
    expect(preparedMessage({ state: 'ready', folders: [A, B] }, s)).toBe(`plugin package present in ${A}; ${SKIPPED_B}`);
    expect(preparedMessage({ state: 'prepared', ms: 400, folders: [A] }, s)).toBe('prepared in 1 s');
  });
});

/**
 * H7 (council round 2): plain `amicus doctor` is read-only. A missing engine folder is not made and nothing is
 * written into it: it counts as unprepared and writable (the engine creates its own folder), so the row warns.
 * The real readiness and writability checks run, over a temp folder, through the injected fs.
 */
describe('plain doctor touches no file (H7)', () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  let tmp;
  beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'doctor-engine-prepare-')); });
  afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

  test('a missing folder: warn naming it, with no mkdir and no write', async () => {
    const missing = path.join(tmp, 'xdg', 'opencode');
    const model = { ...fs, mkdirSync: jest.fn(), writeFileSync: jest.fn(), rmSync: jest.fn() };
    const row = await evaluateEnginePrepared({
      preparationDisabled: () => false, env: ON, engineFolders: () => [missing], readFailureRecord: () => null, fs: model,
    });
    expect(row).toMatchObject({ status: 'warn', message: `not prepared: ${missing}`, hint: 'Run `amicus doctor --fix` to prepare it now.' });
    for (const m of ['mkdirSync', 'writeFileSync', 'rmSync']) { expect([m, model[m].mock.calls]).toEqual([m, []]); }
    expect(fs.existsSync(path.join(tmp, 'xdg'))).toBe(false);
  });
});

/**
 * K1 (council round 3): npm makes node_modules before it finishes, so a folder another amicus is installing into can
 * look prepared too early. Plain doctor counts a folder whose preparation lock a live process holds as not prepared
 * (engine-prepare-lock.js :: isLockLive, read-only).
 */
describe('a folder another amicus is installing into (K1)', () => {
  const lockMod = require('../src/utils/engine-prepare-lock');

  test('it looks prepared, but its lock is held: warn naming it as being prepared now, with the fix hint', async () => {
    const isLockLive = jest.fn((f) => f === '/b/.opencode');
    const row = await evaluateEnginePrepared(deps({ isLockLive }));
    expect(row).toEqual({ id: 'engine-prepared', name: 'Engine prepared', status: 'warn',
      message: 'not prepared: /b/.opencode (another amicus is preparing it now)', hint: 'Run `amicus doctor --fix` to prepare it now.' });
  });

  test('a failure record is still shown after it', async () => {
    const row = await evaluateEnginePrepared(deps({
      isLockLive: () => true, readFailureRecord: () => ({ when: '2026-12-12 10:00 UTC', cause: 'offline' }),
    }));
    expect(row.message).toBe('not prepared: /a/opencode (another amicus is preparing it now); last attempt failed 2026-12-12 10:00 UTC: offline');
  });

  test('no live lock: ok as before', async () => {
    expect((await evaluateEnginePrepared(deps())).status).toBe('ok');
  });

  test('the default check is engine-prepare-lock.js :: isLockLive, given the doctor\'s fs', async () => {
    const model = { readFileSync: () => '{}' };
    const spy = jest.spyOn(lockMod, 'isLockLive').mockImplementation((f) => f === '/a/opencode');
    const d = deps({ fs: model });
    delete d.isLockLive;
    const row = await evaluateEnginePrepared(d);
    expect(row).toMatchObject({ status: 'warn', message: 'not prepared: /a/opencode (another amicus is preparing it now)' });
    expect(spy).toHaveBeenCalledWith('/a/opencode', { fs: model });
  });
});

/**
 * B-ENG-10 (a): one readiness rule. By default a folder is prepared when it passes engine-prepare-marker.js ::
 * isFolderComplete (the engine's own skip test, and no unfinished-preparation marker) and no live process holds its lock.
 * A marked folder the row names says why: an earlier preparation stopped before it finished.
 */
describe('a folder a preparation left unfinished', () => {
  const A = '/a/opencode';
  const UNFINISHED = `not prepared: ${A} (an earlier preparation stopped before it finished)`;
  const marked = (over = {}) => deps({ isFolderPrepared: (f) => f !== A, isUnfinished: (f) => f === A, ...over });

  test('the row reads: not prepared, an earlier preparation stopped before it finished; warn, with the fix hint', async () => {
    expect(await evaluateEnginePrepared(marked())).toEqual({ id: 'engine-prepared', name: 'Engine prepared', status: 'warn',
      message: UNFINISHED, hint: 'Run `amicus doctor --fix` to prepare it now.' });
  });

  test('with a failure record it adds the last attempt', async () => {
    const row = await evaluateEnginePrepared(marked({ readFailureRecord: () => ({ when: '2026-12-12 10:00 UTC', cause: 'offline' }) }));
    expect(row.message).toBe(`${UNFINISHED}; last attempt failed 2026-12-12 10:00 UTC: offline`);
  });

  test('a folder another amicus holds reads (another amicus is preparing it now) instead', async () => {
    const row = await evaluateEnginePrepared(marked({ isLockLive: (f) => f === A }));
    expect(row.message).toBe(`not prepared: ${A} (another amicus is preparing it now)`);
  });

  test('the default checks are engine-prepare-marker.js :: isFolderComplete and isUnfinished, given the doctor\'s fs', async () => {
    const marker = require('../src/utils/engine-prepare-marker');
    const model = { readFileSync: () => '{}' };
    const complete = jest.spyOn(marker, 'isFolderComplete').mockImplementation((f) => f !== A);
    const unfinished = jest.spyOn(marker, 'isUnfinished').mockImplementation((f) => f === A);
    const d = deps({ fs: model });
    delete d.isFolderPrepared;
    delete d.isUnfinished;
    expect(await evaluateEnginePrepared(d)).toMatchObject({ status: 'warn', message: UNFINISHED });
    expect(complete).toHaveBeenCalledWith(A, { fs: model });
    expect(unfinished).toHaveBeenCalledWith(A, { fs: model });
  });
});

/**
 * K2 (council round 3): `doctor --fix` prepares through engine-prepare-cli.js :: prepareGuarded, so a doctor killed
 * while npm runs stops npm first. The entry point is a spy: nothing is prepared and no listener is added.
 */
describe('doctor --fix goes through the guarded entry (K2)', () => {
  test('by default --fix calls prepareGuarded with force, the env and the notice sink', async () => {
    const cli = require('../src/utils/engine-prepare-cli');
    const guarded = jest.spyOn(cli, 'prepareGuarded').mockResolvedValue({ state: 'prepared', ms: 2000, folders: [] });
    const d = deps({ fix: true });
    delete d.prepareEngine;
    const row = await evaluateEnginePrepared(d);
    expect(guarded).toHaveBeenCalledTimes(1);
    expect(guarded).toHaveBeenCalledWith({ force: true, env: ON, notify: expect.any(Function) });
    expect(row).toMatchObject({ status: 'ok', fixed: true, message: 'prepared in 2 s' });
  });
});

/** Final review I2: `doctor --fix` prepares visibly, on stderr; stdout stays the report or the JSON. */
describe('doctor --fix notices', () => {
  test('START then DONE go to the injected stderr as "Notice: <line>", each once, and nothing to stdout', async () => {
    const stdout = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const writeStderr = jest.fn();
    const prepareEngine = jest.fn(async ({ notify }) => {
      notify(ep.LINES.START('/a/opencode'));
      notify(ep.LINES.START('/a/opencode'));
      await new Promise((r) => { setImmediate(r); });
      notify(ep.LINES.DONE(6));
      return { state: 'prepared', ms: 6200, folders: [] };
    });
    const row = await evaluateEnginePrepared(deps({ fix: true, prepareEngine, writeStderr }));
    expect(writeStderr.mock.calls.map((c) => c[0])).toEqual([
      `Notice: ${ep.LINES.START('/a/opencode')}\n`,
      `Notice: ${ep.LINES.DONE(6)}\n`,
    ]);
    expect(stdout).not.toHaveBeenCalled();
    expect(row).toMatchObject({ status: 'ok', fixed: true });
  });

  test('a dead stderr never stops the repair', async () => {
    const writeStderr = jest.fn(() => { throw new Error('EPIPE'); });
    const prepareEngine = jest.fn(async ({ notify }) => { notify(ep.LINES.DONE(1)); return { state: 'prepared', ms: 900, folders: [] }; });
    await expect(evaluateEnginePrepared(deps({ fix: true, prepareEngine, writeStderr }))).resolves.toMatchObject({ status: 'ok' });
  });

  test('plain doctor prepares nothing and prints nothing', async () => {
    const d = deps({ isFolderPrepared: () => false });
    await evaluateEnginePrepared(d);
    expect(d.prepareEngine).not.toHaveBeenCalled();
    expect(d.writeStderr).not.toHaveBeenCalled();
  });
});
