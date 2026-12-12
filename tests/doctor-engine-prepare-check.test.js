'use strict';
const { evaluateEnginePrepared } = require('../src/utils/doctor-engine-prepare-check');
const { collectDoctorDegrades } = require('../src/utils/doctor-degrade');

const ON = {}; // an env without AMICUS_ENGINE_PREPARE: the unit-run global setup turns it off in process.env
const deps = (over = {}) => ({
  env: ON,
  engineFolders: () => ['/a/opencode', '/b/.opencode'],
  isFolderPrepared: () => true,
  readFailureRecord: () => null,
  prepareEngine: jest.fn(),
  ...over,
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
    expect(collectDoctorDegrades([row])).toEqual([]);
  });
});
