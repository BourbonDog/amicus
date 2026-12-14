// tests/utils/engine-prepare.test.js
'use strict';

/**
 * src/utils/engine-prepare.js: preparing the engine's config folders before an engine starts. Every test
 * passes `env` explicitly: the unit-run global setup sets AMICUS_ENGINE_PREPARE=0 in this worker too
 * (tests/setup/global-setup.js). The folders are temp folders (deps.engineFolders), npm is a fake child
 * (deps.spawn), the lock is injected, and the failure record lives in this worker's hermetic config
 * folder (tests/setup/hermetic-config-dir.js). Nothing touches the real home or engine folder.
 */
const EventEmitter = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ep = require('../../src/utils/engine-prepare');
const { getConfigDir } = require('../../src/utils/config');
const { logger } = require('../../src/utils/logger');
const { system32Exe } = require('../../src/utils/program-path');
const { lockPathFor, STALE_MS, acquireRepairLock } = require('../../src/utils/engine-lock');

const V = '1.18.15';
const ON = Object.freeze({}); // preparation on (no AMICUS_ENGINE_PREPARE)
const OFF = Object.freeze({ AMICUS_ENGINE_PREPARE: '0' });
const failureFile = () => path.join(getConfigDir(), ep.FAILURE_FILE);

let tmp;
let dir;
beforeEach(() => {
  ep._resetForTests();
  // its real path (macOS: /var is a link to /private/var; a Windows runner's TEMP can be an 8.3 name): a folder's lock key
  // is its real path (engine-prepare-lock.js :: lockKey, r1 C5), and lockKeyOf below spells it from the path as given
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'engine-prepare-')));
  dir = path.join(tmp, 'opencode');
  fs.rmSync(failureFile(), { force: true });
});
afterEach(() => {
  ep._resetForTests();
  jest.restoreAllMocks();
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.rmSync(failureFile(), { force: true });
});

/** The folder npm leaves (Task 1's measured shape), the plugin's own package.json included (H3). */
function writePrepared(folder) {
  fs.mkdirSync(path.join(folder, 'node_modules', '@opencode-ai', 'plugin'), { recursive: true });
  fs.writeFileSync(path.join(folder, 'node_modules', '@opencode-ai', 'plugin', 'package.json'), '{}');
  fs.writeFileSync(path.join(folder, 'package.json'), JSON.stringify({ dependencies: { '@opencode-ai/plugin': V } }));
  fs.writeFileSync(path.join(folder, 'package-lock.json'), JSON.stringify({ packages: { '': { dependencies: { '@opencode-ai/plugin': V } } } }));
}

/**
 * Injected seams. npm is a fake child that closes with `code` (after writing the prepared folder when it
 * succeeds), or never closes when `close` is false; `spawned` resolves when it starts.
 */
function rig({ code = 0, sig = null, stderr = '', close = true, acquire } = {}) {
  const calls = { notify: [], spawn: [], killTree: [], release: 0 };
  let spawned;
  const started = new Promise((r) => { spawned = r; });
  const deps = {
    engineFolders: jest.fn(() => [dir]),
    installedEngineVersion: () => V,
    sleep: () => Promise.resolve(),
    acquireRepairLock: acquire || (() => ({ release: () => { calls.release += 1; } })),
    commandFor: (_name, args) => ({ command: '/opt/node/bin/npm', args, shell: false }),
    killTree: (pid) => { calls.killTree.push(pid); },
    spawn: (cmd, args, opts) => {
      calls.spawn.push({ cmd, args, opts });
      const child = new EventEmitter();
      child.pid = 9000 + calls.spawn.length;
      child.stderr = new EventEmitter();
      if (close) {
        process.nextTick(() => {
          if (stderr) { child.stderr.emit('data', Buffer.from(stderr)); }
          if (code === 0) { writePrepared(opts.cwd); }
          child.emit('close', code, sig);
        });
      }
      spawned(child);
      return child;
    },
  };
  return { deps, calls, started, notify: (line) => { calls.notify.push(line); } };
}

const eexist = () => Object.assign(new Error('EEXIST: lock held'), { code: 'EEXIST' });
/** The folder's lock key on this platform (H6b: lower-cased on win32), for a folder under the real-path `tmp`. */
const lockKeyOf = (f) => (process.platform === 'win32' ? f.toLowerCase() : f);

describe('the notice lines', () => {
  test('are the exact sentences, with no Notice prefix', () => {
    expect(ep.LINES.START('/h/.config/opencode')).toBe('Preparing the engine (one time): installing its plugin package into /h/.config/opencode.');
    expect(ep.LINES.WAIT('/h/.config/opencode')).toBe('Waiting for another amicus to finish preparing the engine (/h/.config/opencode).');
    expect(ep.LINES.DONE(6)).toBe('Engine prepared in 6 s.');
    expect(ep.LINES.FAILED('npm exited with code 1: x')).toBe('Could not prepare the engine (npm exited with code 1: x). '
      + 'The engine will install its plugin itself, so its first request may wait about a minute.');
    expect(ep.LINES.SKIPPED('2026-12-12 09:30 UTC', 'c')).toBe('The engine is not prepared (last attempt failed 2026-12-12 09:30 UTC: c); '
      + 'run amicus doctor --fix to try again.');
  });

  // B-ENG-10 (a): a folder that passes the engine's own skip test but is not finished: the engine will not install there.
  test('UNFINISHED and the unfinished SKIPPED are the exact sentences', () => {
    expect(ep.LINES.UNFINISHED('x', '/h/.config/opencode')).toBe('Could not prepare the engine (x). /h/.config/opencode is not finished, '
      + 'and the engine will not install its plugin there itself; run amicus doctor --fix to try again.');
    expect(ep.LINES.SKIPPED('2026-12-12 09:30 UTC', 'x', '/h/.config/opencode')).toBe('The engine is not prepared (last attempt failed '
      + '2026-12-12 09:30 UTC: x); /h/.config/opencode is not finished, and the engine will not install its plugin there itself; '
      + 'run amicus doctor --fix to try again.');
    for (const none of [undefined, null, '']) { expect(ep.LINES.SKIPPED('w', 'c', none)).toBe(ep.LINES.SKIPPED('w', 'c')); }
    expect(ep.LINES).toBe(require('../../src/utils/engine-prepare-lines').LINES); // moved there, re-exported here
  });

  // Ruling R-E7b: a package.json declarePlugin refuses stops the engine's own installer too (it reads the same file).
  test('REFUSED is the exact sentence', () => {
    expect(ep.LINES.REFUSED('x')).toBe('Could not prepare the engine (x). The engine cannot install its plugin there either until '
      + 'that is fixed; fix it, then run amicus doctor --fix.');
  });

  test('the constants', () => {
    expect(ep.PREPARE_TIMEOUT_MS).toBe(300000);
    expect(ep.FAILURE_BACKOFF_MS).toBe(86400000);
    expect(ep.FAILURE_FILE).toBe('engine-prepare-failure.json');
    expect(ep.PREPARING_TEXT).toBe('preparing the engine (one time)');
  });
});

describe('prepareEngine', () => {
  test('an already prepared folder: state ready, no notice, no npm', async () => {
    writePrepared(dir);
    const { deps, calls, notify } = rig();
    expect(await ep.prepareEngine({ notify, env: ON, deps })).toEqual({ state: 'ready', folders: [dir] });
    expect(calls.notify).toEqual([]);
    expect(calls.spawn).toEqual([]);
    expect(ep.preparationState({ env: ON }).state).toBe('ready');
  });

  test('an empty folder: START, then DONE, and state prepared; the folder is then ready', async () => {
    const { deps, calls, notify } = rig();
    const r = await ep.prepareEngine({ notify, env: ON, deps });
    expect(r).toEqual({ state: 'prepared', ms: expect.any(Number), folders: [dir] });
    expect(calls.notify).toEqual([ep.LINES.START(dir), ep.LINES.DONE(1)]);
    expect(calls.spawn).toHaveLength(1);
    expect(calls.spawn[0].opts.cwd).toBe(dir);
    expect(calls.release).toBe(1);
    expect(ep.isEngineReady({ env: ON, deps })).toBe(true);
    expect(ep.preparationState({ env: ON })).toEqual({ state: 'ready', since: expect.any(Number), unwritable: [] });
  });

  test('npm failing: FAILED, the failure record written, and the promise resolves', async () => {
    const { deps, calls, notify } = rig({ code: 1, stderr: 'npm ERR! network ETIMEDOUT\n' });
    const cause = 'npm exited with code 1: npm ERR! network ETIMEDOUT';
    const r = await ep.prepareEngine({ notify, env: ON, deps });
    expect(r).toEqual({ state: 'failed', ms: expect.any(Number), cause, folders: [dir] });
    expect(calls.notify).toEqual([ep.LINES.START(dir), ep.LINES.FAILED(cause)]);
    expect(calls.release).toBe(1);
    const stored = JSON.parse(fs.readFileSync(failureFile(), 'utf8'));
    expect(stored).toEqual({ at: expect.any(Number), cause, folder: dir, folders: [dir] });
    expect(ep.readFailureRecord()).toEqual({ ...stored, when: expect.stringMatching(/^\d{4}-\d\d-\d\d \d\d:\d\d UTC$/) });
  });

  // Follow-up G1: a Ctrl+C reaches npm (not detached) while amicus survives it (the council run's SIGINT
  // handler). npm ended by a signal or a console interrupt is stopped, as an abort is: no record, no FAILED.
  test.each([
    ['SIGINT (POSIX)', null, 'SIGINT'],
    ['SIGTERM (POSIX)', null, 'SIGTERM'],
    ['exit 130', 130, null],
    ['0xC000013A (Windows console Ctrl+C)', 3221225786, null],
  ])('npm ended by %s: no failure record, no FAILED line, and the next run tries again', async (_what, code, sig) => {
    const { deps, calls, notify } = rig({ code, sig });
    const r = await ep.prepareEngine({ notify, env: ON, deps });
    expect(r.state).toBe('failed');
    expect(calls.notify).toEqual([ep.LINES.START(dir)]);
    expect(fs.existsSync(failureFile())).toBe(false);
    expect(calls.release).toBe(1);
    const again = rig();
    expect((await ep.prepareEngine({ notify: again.notify, env: ON, deps: again.deps })).state).toBe('prepared');
    expect(again.calls.notify).toEqual([ep.LINES.START(dir), ep.LINES.DONE(1)]);
  });

  // r1 B1: an npm ended by any other signal (SIGKILL from the OOM killer, a crash) failed. It is recorded (the 24 h
  // back-off), FAILED is said, and the next run inside the 24 h skips instead of running npm again.
  test('npm ended on SIGKILL: FAILED naming the signal, the failure recorded, and the next run is skipped', async () => {
    const { deps, calls, notify } = rig({ code: null, sig: 'SIGKILL' });
    const cause = 'npm ended on signal SIGKILL';
    expect(await ep.prepareEngine({ notify, env: ON, deps })).toEqual({ state: 'failed', ms: expect.any(Number), cause, folders: [dir] });
    expect(calls.notify).toEqual([ep.LINES.START(dir), ep.LINES.FAILED(cause)]);
    expect(ep.readFailureRecord()).toMatchObject({ cause, folder: dir });
    ep._resetForTests(); // a later process
    const again = rig();
    expect((await ep.prepareEngine({ notify: again.notify, env: ON, deps: again.deps })).state).toBe('skipped');
    expect(again.calls.spawn).toEqual([]);
  });

  test('the time limit is our own kill: it still records "did not finish within" and says FAILED', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
    try {
      let t = 1000;
      const { deps, calls, started, notify } = rig({ close: false });
      deps.now = () => t;
      const pending = ep.prepareEngine({ notify, env: ON, deps });
      await started;
      t += ep.PREPARE_TIMEOUT_MS;
      jest.advanceTimersByTime(1000);
      const r = await pending;
      expect(r.cause).toBe('npm did not finish within 300 s');
      expect(calls.killTree).toHaveLength(1);
      expect(calls.notify).toEqual([ep.LINES.START(dir), ep.LINES.FAILED(r.cause)]);
      expect(JSON.parse(fs.readFileSync(failureFile(), 'utf8')).cause).toBe(r.cause);
    } finally {
      jest.useRealTimers();
    }
  });

  // Council F1: the record is written while the lock is still held. A process that takes the lock the moment it
  // is released (here: a second module instance, started inside release()) finds the record and says SKIPPED;
  // it never starts a second npm that is bound to fail.
  test('npm failing: the record exists when the lock is released, and a run starting right then says SKIPPED with no npm', async () => {
    let other;
    jest.isolateModules(() => { other = require('../../src/utils/engine-prepare'); }); // another process's state
    const seen = {};
    const second = { notify: [], install: jest.fn(async () => ({ ok: false, ms: 1, cause: 'a second npm ran' })) };
    const { deps, notify } = rig({
      code: 1,
      stderr: 'npm ERR! network ETIMEDOUT\n',
      acquire: () => ({
        release: () => {
          seen.recordAtRelease = fs.existsSync(failureFile());
          seen.waiter = other.prepareEngine({
            notify: (line) => second.notify.push(line),
            env: ON,
            deps: { engineFolders: () => [dir], installedEngineVersion: () => V, isFolderWritable: () => true,
              acquireRepairLock: () => ({ release: () => {} }), runNpmInstall: second.install },
          });
        },
      }),
    });
    expect((await ep.prepareEngine({ notify, env: ON, deps })).state).toBe('failed');
    expect(seen.recordAtRelease).toBe(true);
    const waited = await seen.waiter;
    expect(second.install).not.toHaveBeenCalled();
    expect(waited.state).toBe('skipped');
    const rec = ep.readFailureRecord();
    expect(second.notify).toEqual([ep.LINES.SKIPPED(rec.when, rec.cause)]);
  });

  test('within 24 h of a failure in another process: one SKIPPED, no npm; a third call says nothing more; force runs npm', async () => {
    const failing = rig({ code: 1, stderr: 'npm ERR! offline\n' });
    await ep.prepareEngine({ notify: failing.notify, env: ON, deps: failing.deps });
    ep._resetForTests(); // a later process: the record stays
    const rec = ep.readFailureRecord();
    const { deps, calls, notify } = rig();
    expect(await ep.prepareEngine({ notify, env: ON, deps })).toEqual({ state: 'skipped', cause: rec.cause, folders: [dir] });
    expect(calls.notify).toEqual([ep.LINES.SKIPPED(rec.when, rec.cause)]);
    expect(ep.preparationState({ env: ON })).toEqual({ state: 'failed', line: ep.LINES.SKIPPED(rec.when, rec.cause), since: expect.any(Number), unwritable: [] });
    expect((await ep.prepareEngine({ notify, env: ON, deps })).state).toBe('skipped');
    expect(calls.notify).toHaveLength(1);
    expect(calls.spawn).toEqual([]);
    expect((await ep.prepareEngine({ notify, env: ON, deps, force: true })).state).toBe('prepared');
    expect(calls.spawn).toHaveLength(1);
    expect(fs.existsSync(failureFile())).toBe(false); // a success clears the record
  });

  test('after FAILED in this process, a later call is skipped silently: no SKIPPED, no npm (R6)', async () => {
    const { deps, calls, notify } = rig({ code: 1, stderr: 'npm ERR! offline\n' });
    await ep.prepareEngine({ notify, env: ON, deps });
    expect(calls.notify).toHaveLength(2);
    const r = await ep.prepareEngine({ notify, env: ON, deps });
    expect(r.state).toBe('skipped');
    expect(calls.notify).toHaveLength(2);
    expect(calls.spawn).toHaveLength(1);
    expect(ep.preparationState({ env: ON }).line).toBe(calls.notify[1]);
  });

  test('a record older than 24 h does not hold a run back', async () => {
    fs.mkdirSync(getConfigDir(), { recursive: true });
    fs.writeFileSync(failureFile(), JSON.stringify({ at: Date.now() - ep.FAILURE_BACKOFF_MS - 1, cause: 'old', folder: dir }));
    const { deps, calls, notify } = rig();
    expect((await ep.prepareEngine({ notify, env: ON, deps })).state).toBe('prepared');
    expect(calls.notify[0]).toBe(ep.LINES.START(dir));
  });

  test('a lock held by a live process: WAIT once; when the holder prepared the folder meanwhile, no npm (Review Focus 3)', async () => {
    let tries = 0;
    const acquire = jest.fn(() => {
      tries += 1;
      if (tries <= 2) { throw eexist(); }
      writePrepared(dir); // the holder finished
      return { release: () => {} };
    });
    const { deps, calls, notify } = rig({ acquire });
    expect(await ep.prepareEngine({ notify, env: ON, deps })).toEqual({ state: 'ready', folders: [dir] });
    expect(acquire).toHaveBeenCalledTimes(3);
    expect(acquire).toHaveBeenCalledWith({ pkgDir: lockKeyOf(dir), beatMs: 30000 }); // B-ENG-10 (b): engine-prepare-lock.js :: BEAT_MS
    expect(calls.notify).toEqual([ep.LINES.WAIT(dir)]);
    expect(calls.spawn).toEqual([]);
  });

  test('a lock held, then released with the folder still empty: WAIT, START, DONE, one npm', async () => {
    let tries = 0;
    const acquire = () => { tries += 1; if (tries <= 2) { throw eexist(); } return { release: () => {} }; };
    const { deps, calls, notify } = rig({ acquire });
    expect((await ep.prepareEngine({ notify, env: ON, deps })).state).toBe('prepared');
    expect(calls.notify).toEqual([ep.LINES.WAIT(dir), ep.LINES.START(dir), ep.LINES.DONE(1)]);
    expect(calls.spawn).toHaveLength(1);
  });

  test('a holder whose npm fails while we wait on its lock: WAIT, then SKIPPED with its failure, and no npm (Review Focus 2, 3)', async () => {
    const cause = 'npm exited with code 1: npm ERR! network ETIMEDOUT';
    let tries = 0;
    const acquire = () => {
      tries += 1;
      if (tries === 2) { // the holder fails and records it, then releases
        fs.mkdirSync(getConfigDir(), { recursive: true });
        fs.writeFileSync(failureFile(), JSON.stringify({ at: Date.now(), cause, folder: dir }));
      }
      if (tries <= 2) { throw eexist(); }
      return { release: () => {} };
    };
    const { deps, calls, notify } = rig({ acquire });
    const r = await ep.prepareEngine({ notify, env: ON, deps });
    const rec = ep.readFailureRecord();
    expect(r).toEqual({ state: 'skipped', cause, folders: [dir] });
    expect(calls.notify).toEqual([ep.LINES.WAIT(dir), ep.LINES.SKIPPED(rec.when, cause)]);
    expect(calls.spawn).toEqual([]);
    expect(ep.preparationState({ env: ON }).line).toBe(ep.LINES.SKIPPED(rec.when, cause));
  });

  // H5 (council round 2): the 24 h pause never skips past a live holder. `doctor --fix` (force) may be installing into
  // the folder right now; a run that met the record and skipped would start its engine against a half-installed folder.
  test('H5: a recent failure record while a live holder has the lock: WAIT, then ready once it prepared the folder; no SKIPPED, no npm', async () => {
    fs.mkdirSync(getConfigDir(), { recursive: true });
    fs.writeFileSync(failureFile(), JSON.stringify({ at: Date.now(), cause: 'offline', folder: dir }));
    let tries = 0;
    const acquire = jest.fn(() => {
      tries += 1;
      if (tries <= 2) { throw eexist(); } // the check without waiting, then the first wait
      writePrepared(dir); // the holder finished
      return { release: () => {} };
    });
    const { deps, calls, notify } = rig({ acquire });
    expect(await ep.prepareEngine({ notify, env: ON, deps })).toEqual({ state: 'ready', folders: [dir] });
    expect(calls.notify).toEqual([ep.LINES.WAIT(dir)]);
    expect(calls.spawn).toEqual([]);
    expect(ep.preparationState({ env: ON }).state).toBe('ready');
  });

  test('H5: a recent failure record and a free lock: the lock is checked without waiting and released at once, then SKIPPED as before', async () => {
    fs.mkdirSync(getConfigDir(), { recursive: true });
    fs.writeFileSync(failureFile(), JSON.stringify({ at: Date.now(), cause: 'offline', folder: dir }));
    const order = [];
    const acquire = jest.fn((o) => { order.push(`acquire ${o.pkgDir}`); return { release: () => { order.push('release'); } }; });
    const { deps, calls, notify } = rig({ acquire });
    const rec = ep.readFailureRecord();
    expect(await ep.prepareEngine({ notify, env: ON, deps })).toEqual({ state: 'skipped', cause: 'offline', folders: [dir] });
    expect(order).toEqual([`acquire ${lockKeyOf(dir)}`, 'release']);
    expect(calls.notify).toEqual([ep.LINES.SKIPPED(rec.when, 'offline')]);
    expect(calls.spawn).toEqual([]);
  });

  test('H5: a recent failure record, a live holder, and the folder still unprepared when it lets go: SKIPPED after the WAIT, no npm', async () => {
    fs.mkdirSync(getConfigDir(), { recursive: true });
    fs.writeFileSync(failureFile(), JSON.stringify({ at: Date.now(), cause: 'offline', folder: dir }));
    let tries = 0;
    const acquire = () => { tries += 1; if (tries <= 2) { throw eexist(); } return { release: () => {} }; };
    const { deps, calls, notify } = rig({ acquire });
    const rec = ep.readFailureRecord();
    expect((await ep.prepareEngine({ notify, env: ON, deps })).state).toBe('skipped');
    expect(calls.notify).toEqual([ep.LINES.WAIT(dir), ep.LINES.SKIPPED(rec.when, 'offline')]);
    expect(calls.spawn).toEqual([]);
  });

  // H6a: the engine installs its plugin itself after a failure; once every folder is prepared the record is stale.
  test('H6a: a failure record on disk and every folder already prepared: ready, and the record is removed', async () => {
    writePrepared(dir);
    fs.mkdirSync(getConfigDir(), { recursive: true });
    fs.writeFileSync(failureFile(), JSON.stringify({ at: Date.now(), cause: 'offline', folder: dir }));
    const { deps, calls, notify } = rig();
    expect(await ep.prepareEngine({ notify, env: ON, deps })).toEqual({ state: 'ready', folders: [dir] });
    expect(fs.existsSync(failureFile())).toBe(false);
    expect(calls.notify).toEqual([]);
    expect(calls.spawn).toEqual([]);
  });

  // H6b: on win32 two spellings of one folder share one lock (lockPathFor hashes the key as given).
  test.each([
    ['win32', (f) => f.toLowerCase()],
    ['linux', (f) => f],
  ])('H6b: on %s the lock is taken under the folder key engine-prepare gives it', async (platform, key) => {
    const mixed = path.join(tmp, 'Config', 'OpenCode');
    const acquire = jest.fn(() => ({ release: () => {} }));
    const { deps, notify } = rig({ acquire });
    deps.engineFolders = () => [mixed];
    deps.platform = platform;
    expect((await ep.prepareEngine({ notify, env: ON, deps })).state).toBe('prepared');
    expect(acquire.mock.calls).toEqual([[{ pkgDir: key(mixed), beatMs: 30000 }]]);
  });

  test('force: a holder that failed while we waited does not stop the retry', async () => {
    let tries = 0;
    const acquire = () => {
      tries += 1;
      if (tries === 2) { fs.mkdirSync(getConfigDir(), { recursive: true }); fs.writeFileSync(failureFile(), JSON.stringify({ at: Date.now(), cause: 'c', folder: dir })); }
      if (tries <= 2) { throw eexist(); }
      return { release: () => {} };
    };
    const { deps, calls, notify } = rig({ acquire });
    expect((await ep.prepareEngine({ notify, env: ON, deps, force: true })).state).toBe('prepared');
    expect(calls.spawn).toHaveLength(1);
  });

  test('two concurrent calls share one run and one npm', async () => {
    const { deps, calls, notify } = rig();
    const a = ep.prepareEngine({ notify, env: ON, deps });
    const b = ep.prepareEngine({ notify, env: ON, deps });
    expect(b).toBe(a);
    expect((await a).state).toBe('prepared');
    expect(calls.spawn).toHaveLength(1);
  });

  test('AMICUS_ENGINE_PREPARE=0: disabled, nothing read or written, no notice, and the engine counts as ready', async () => {
    const writes = ['writeFileSync', 'mkdirSync', 'rmSync', 'renameSync'].map((m) => jest.spyOn(fs, m));
    const { deps, calls, notify } = rig();
    expect(await ep.prepareEngine({ notify, env: OFF, deps })).toEqual({ state: 'disabled', folders: [] });
    expect(ep.isEngineReady({ env: OFF, deps })).toBe(true);
    expect(ep.preparationState({ env: OFF })).toEqual({ state: 'disabled' });
    for (const w of writes) { expect(w).not.toHaveBeenCalled(); }
    expect(deps.engineFolders).not.toHaveBeenCalled();
    expect(calls.notify).toEqual([]);
    expect(calls.spawn).toEqual([]);
    expect(ep.preparationDisabled(OFF)).toBe(true);
    expect(ep.preparationDisabled(ON)).toBe(false);
    expect(ep.preparationDisabled({ AMICUS_ENGINE_PREPARE: '1' })).toBe(false);
  });

  test('preparationState: preparing with the START line while npm runs, failed with the FAILED line after', async () => {
    const { deps, calls, started, notify } = rig({ close: false });
    expect(ep.preparationState({ env: ON })).toEqual({ state: 'idle', unwritable: [] });
    const pending = ep.prepareEngine({ notify, env: ON, deps });
    const child = await started;
    expect(ep.preparationState({ env: ON })).toEqual({ state: 'preparing', line: ep.LINES.START(dir), since: expect.any(Number), unwritable: [] });
    expect(ep.isEngineReady({ env: ON, deps })).toBe(false);
    child.stderr.emit('data', Buffer.from('npm ERR! code E403\n'));
    child.emit('close', 1, null);
    const r = await pending;
    expect(ep.preparationState({ env: ON })).toEqual({ state: 'failed', line: ep.LINES.FAILED(r.cause), since: expect.any(Number), unwritable: [] });
    expect(calls.notify[1]).toBe(ep.LINES.FAILED('npm exited with code 1: npm ERR! code E403'));
  });

  test('abortPreparation during a run stops npm and releases the lock once; no failure is recorded', async () => {
    const { deps, calls, started, notify } = rig({ close: false });
    const pending = ep.prepareEngine({ notify, env: ON, deps });
    const child = await started;
    ep.abortPreparation();
    expect(calls.killTree).toEqual([child.pid]);
    expect(calls.release).toBe(1);
    const r = await pending;
    expect(r.state).toBe('failed');
    expect(calls.release).toBe(1);
    expect(calls.notify).toEqual([ep.LINES.START(dir)]);
    expect(fs.existsSync(failureFile())).toBe(false);
    expect(() => ep.abortPreparation()).not.toThrow(); // nothing running
  });

  // R7.4: an abort while waiting on another process's lock (engine-prepare-lock.js :: takeLock's `stopped` branch).
  test('abortPreparation during the lock wait: the wait ends at its next try, no FAILED line, no record, no npm', async () => {
    let t = 1000;
    const acquire = jest.fn(() => { throw eexist(); });
    const { deps, calls, notify } = rig({ acquire });
    deps.now = () => t;
    deps.sleep = jest.fn(async (ms) => { t += ms; if (deps.sleep.mock.calls.length === 2) { ep.abortPreparation(); } });
    const r = await ep.prepareEngine({ notify, env: ON, deps });
    expect(r).toEqual({ state: 'failed', ms: 2000, cause: 'the preparation was stopped', folders: [dir] });
    expect(acquire).toHaveBeenCalledTimes(2); // the abort is seen before a third try
    expect(calls.notify).toEqual([ep.LINES.WAIT(dir)]);
    expect(fs.existsSync(failureFile())).toBe(false);
    expect(calls.spawn).toEqual([]);
  });

  test('win32: abortPreparation runs taskkill /T /F on the npm pid to completion before it returns and before the lock is released (Review Focus 5)', async () => {
    const order = [];
    const { deps, started, notify } = rig({ close: false, acquire: () => ({ release: () => { order.push('release'); } }) });
    delete deps.killTree; // the real killTree, through its seams
    deps.platform = 'win32';
    deps.spawnSync = jest.fn((exe, args, opts) => { order.push({ exe, args, opts }); return { status: 0 }; });
    // No real taskkill may start, whatever path the code takes: both child_process forms are blocked and recorded.
    const cp = require('child_process');
    jest.spyOn(cp, 'spawn').mockImplementation(() => { order.push('child_process.spawn'); return new EventEmitter(); });
    jest.spyOn(cp, 'spawnSync').mockImplementation(() => { order.push('child_process.spawnSync'); return { status: 0 }; });
    const pending = ep.prepareEngine({ notify, env: ON, deps });
    const child = await started;
    ep.abortPreparation();
    expect(order).toEqual([
      { exe: system32Exe('taskkill'), args: ['/pid', String(child.pid), '/T', '/F'], opts: { stdio: 'ignore', windowsHide: true, timeout: 5000 } },
      'release',
    ]);
    expect((await pending).state).toBe('failed');
    expect(order).toHaveLength(2); // nothing more: no second taskkill, no second release
  });

  test('no readable engine version: FAILED with the exact cause, and no npm', async () => {
    const { deps, calls, notify } = rig();
    deps.installedEngineVersion = () => undefined;
    deps.declaredVersion = 'latest';
    const r = await ep.prepareEngine({ notify, env: ON, deps });
    expect(r.cause).toBe('the engine version could not be read');
    expect(calls.notify).toEqual([ep.LINES.FAILED('the engine version could not be read')]);
    expect(calls.spawn).toEqual([]);
  });

  test('the declared version is used when the installed one cannot be read', async () => {
    const { deps, calls, notify } = rig();
    deps.installedEngineVersion = () => { throw new Error('unreadable'); };
    deps.declaredVersion = '1.18.14';
    const inner = deps.spawn;
    let declared; // E2: the version reaches npm through package.json (read at spawn time), not the command line
    deps.spawn = (cmd, args, opts) => { declared = JSON.parse(fs.readFileSync(path.join(opts.cwd, 'package.json'), 'utf8')).dependencies; return inner(cmd, args, opts); };
    await ep.prepareEngine({ notify, env: ON, deps });
    expect(declared['@opencode-ai/plugin']).toBe('1.18.14');
    expect(calls.spawn[0].args.some((a) => a.startsWith('@opencode-ai/plugin'))).toBe(false);
  });

  test('a notify that throws never stops preparation, and a throwing folder list never rejects', async () => {
    const { deps } = rig();
    expect((await ep.prepareEngine({ notify: () => { throw new Error('EPIPE'); }, env: ON, deps })).state).toBe('prepared');
    ep._resetForTests();
    const broken = rig();
    broken.deps.engineFolders = () => { throw new Error('no home'); };
    await expect(ep.prepareEngine({ notify: broken.notify, env: ON, deps: broken.deps })).resolves.toMatchObject({ state: 'failed' });
  });
});

/**
 * J1 (council round 2 re-review): preparationState().since is when the preparation BEGAN. Every WAIT and START line
 * sets the preparing stage again; a second folder's START, or a WAIT that becomes a START, must not move `since`, or a
 * run started during the first step reads as "started before" and gets a stall (and its amicus_abort recovery) back
 * while it only waits on the lock (mcp-engine-prepare.js :: withEnginePreparation). Driven through the real
 * prepareEngine; the clock is injected.
 */
describe('since is when the preparation began, not its latest line (J1)', () => {
  const T0 = 5000000;

  /** mcp-engine-prepare.js, reading THIS module's real stage with preparation on (the unit run turns it off in process.env). */
  function mcpOverRealStage() {
    let mep;
    jest.isolateModules(() => {
      jest.doMock('../../src/utils/engine-prepare', () => ({ ...jest.requireActual('../../src/utils/engine-prepare'), preparationState: () => ep.preparationState({ env: ON }) }));
      mep = require('../../src/mcp-engine-prepare');
    });
    jest.dontMock('../../src/utils/engine-prepare');
    return mep;
  }

  test('two folders: the second START keeps the first transition\'s since, and a run started between the steps shows no stall', async () => {
    let t = T0;
    const second = path.join(tmp, 'second');
    const { deps, notify } = rig({ close: false });
    deps.engineFolders = () => [dir, second];
    deps.now = () => t;
    const children = [];
    let onSpawn = null;
    const baseSpawn = deps.spawn;
    deps.spawn = (cmd, args, opts) => { const child = baseSpawn(cmd, args, opts); child.cwd = opts.cwd; children.push(child); if (onSpawn) { onSpawn(child); } return child; };
    const nextSpawn = () => new Promise((r) => { onSpawn = r; });

    let spawned = nextSpawn();
    const pending = ep.prepareEngine({ notify, env: ON, deps });
    const first = await spawned;
    expect(ep.preparationState({ env: ON })).toMatchObject({ state: 'preparing', line: ep.LINES.START(dir), since: T0 });
    t = T0 + 60000; // the first folder's npm takes 60 s
    spawned = nextSpawn();
    writePrepared(first.cwd);
    first.emit('close', 0, null);
    const next = await spawned;
    expect(ep.preparationState({ env: ON })).toMatchObject({ state: 'preparing', line: ep.LINES.START(second), since: T0 });

    // A run that started 30 s into the first step, read 150 s after the preparation began: it has waited 120 s.
    t = T0 + 150000;
    const stalled = (elapsed) => ({ taskId: 'r', status: 'running', elapsed, stalled: true, stalledForSeconds: 120, legs: [{ taskId: 'r-1', stalled: true }] });
    const mep = mcpOverRealStage();
    const out = mep.withEnginePreparation(stalled('2m 0s'), { now: () => t });
    expect(out.enginePreparation).toBe(ep.PREPARING_TEXT);
    expect(out).not.toHaveProperty('stalled');
    expect(out.legs[0]).not.toHaveProperty('stalled');
    // One that started 10 s before the preparation began keeps its stall.
    expect(mep.withEnginePreparation(stalled('2m 40s'), { now: () => t }).stalled).toBe(true);

    writePrepared(next.cwd);
    next.emit('close', 0, null);
    expect((await pending).state).toBe('prepared');
    expect(ep.preparationState({ env: ON })).toMatchObject({ state: 'ready', since: T0 + 150000 }); // a new stage stamps its own
  });

  test('a WAIT that becomes a START keeps the WAIT\'s since', async () => {
    let t = T0;
    let tries = 0;
    const acquire = () => { tries += 1; if (tries === 1) { throw eexist(); } return { release: () => {} }; };
    const { deps, notify } = rig({ acquire });
    deps.now = () => t;
    deps.sleep = async () => { t += 45000; }; // the holder lets go 45 s later, with the folder still empty
    const seen = [];
    const baseSpawn = deps.spawn;
    deps.spawn = (...a) => { seen.push(ep.preparationState({ env: ON })); return baseSpawn(...a); };
    expect((await ep.prepareEngine({ notify, env: ON, deps })).state).toBe('prepared');
    expect(seen).toEqual([{ state: 'preparing', line: ep.LINES.START(dir), since: T0, unwritable: [] }]);
  });

  test('a new preparation after one ended stamps its own since', async () => {
    let t = T0;
    const { deps, notify } = rig({ code: 1, stderr: 'npm ERR! offline\n' });
    deps.now = () => t;
    expect((await ep.prepareEngine({ notify, env: ON, deps, force: true })).state).toBe('failed');
    expect(ep.preparationState({ env: ON })).toMatchObject({ state: 'failed', since: T0 });
    t = T0 + 1000;
    const again = rig({ close: false });
    again.deps.now = () => t;
    const pending = ep.prepareEngine({ notify: again.notify, env: ON, deps: again.deps, force: true });
    const child = await again.started;
    expect(ep.preparationState({ env: ON })).toMatchObject({ state: 'preparing', since: T0 + 1000 });
    child.emit('close', 1, null);
    await pending;
  });
});

/**
 * One deadline for the whole preparation (Review Focus 4): started + PREPARE_TIMEOUT_MS. Every folder's lock wait and
 * npm share it, so two folders with a slow holder still end within PREPARE_TIMEOUT_MS of the start, and a folder reached
 * with no time left is not attempted. The clock is injected; npm is a fake (deps.runNpmInstall) that takes the time it
 * is told to and leaves the folder prepared; the lock is a seam held until the clock reaches its holder's release.
 */
describe('one deadline for the whole preparation (Review Focus 4)', () => {
  const T0 = 9000000;
  let t;
  let second;
  beforeEach(() => {
    t = T0;
    second = path.join(tmp, 'second');
  });

  /**
   * Two pending folders. `held[folder]`: when its holder lets go (Infinity: never); `npm[folder]`: how long npm takes;
   * `fails[folder]`: the cause of an npm that exits with an error after that time.
   */
  function timed({ held = {}, npm = {}, fails = {} } = {}) {
    const { deps, calls, notify } = rig();
    deps.engineFolders = () => [dir, second];
    deps.now = () => t;
    deps.sleep = jest.fn(async (ms) => { t += ms; });
    deps.acquireRepairLock = jest.fn(({ pkgDir }) => {
      const folder = [dir, second].find((f) => lockKeyOf(f) === pkgDir);
      if (t < (held[folder] || 0)) { throw eexist(); }
      return { release: () => {} };
    });
    deps.runNpmInstall = jest.fn(async (folder, { timeoutMs }) => {
      const takes = npm[folder] || 0;
      if (takes > timeoutMs) { // stopped at its limit, as engine-prepare-folder.js :: superviseNpm stops it
        t += timeoutMs;
        return { ok: false, ms: timeoutMs, cause: `npm did not finish within ${timeoutMs / 1000} s`, timedOut: true };
      }
      t += takes;
      if (fails[folder]) { return { ok: false, ms: takes, cause: fails[folder] }; }
      writePrepared(folder);
      return { ok: true, ms: takes };
    });
    const limits = () => deps.runNpmInstall.mock.calls.map(([f, o]) => [f, o.timeoutMs]);
    return { deps, calls, notify, limits };
  }
  const record = () => (fs.existsSync(failureFile()) ? JSON.parse(fs.readFileSync(failureFile(), 'utf8')) : null);

  test('npm taking 150 s on the first folder: the second folder\'s npm is given the 150 s that remain', async () => {
    const { deps, notify, limits } = timed({ npm: { [dir]: 150000, [second]: 10000 } });
    expect(await ep.prepareEngine({ notify, env: ON, deps })).toEqual({ state: 'prepared', ms: 160000, folders: [dir, second] });
    expect(limits()).toEqual([[dir, ep.PREPARE_TIMEOUT_MS], [second, 150000]]);
  });

  // R6: rounded DOWN, so npm's limit ends by the deadline; whole seconds, as its "did not finish within N s" cause names them
  test('149.5 s left: the second folder\'s npm is given 149 s, the time that remains rounded down to whole seconds (R6)', async () => {
    const { deps, notify, limits } = timed({ npm: { [dir]: 150500 } });
    expect((await ep.prepareEngine({ notify, env: ON, deps })).state).toBe('prepared');
    expect(limits()).toEqual([[dir, ep.PREPARE_TIMEOUT_MS], [second, 149000]]);
  });

  test('0.5 s left once the second folder\'s lock is held: OUT_OF_TIME, no START, no npm, no record (R6, R3)', async () => {
    const { deps, calls, notify, limits } = timed({ npm: { [dir]: 299500 } });
    const cause = 'the preparation did not finish within 300 s';
    expect(await ep.prepareEngine({ notify, env: ON, deps })).toEqual({ state: 'failed', ms: 299500, cause, folders: [dir, second] });
    expect(limits()).toEqual([[dir, ep.PREPARE_TIMEOUT_MS]]);
    expect(calls.notify).toEqual([ep.LINES.START(dir), ep.LINES.FAILED(cause)]);
    expect(record()).toBeNull();
  });

  // R6 with an INJECTED clock that jumps back. Since R13 the production clock (no deps.now) never goes back: see below.
  test('a wall clock that jumps back never gives npm more than PREPARE_TIMEOUT_MS (R6)', async () => {
    const { deps, notify, limits } = timed({ npm: { [dir]: 1000, [second]: 1000 } });
    const acquire = deps.acquireRepairLock;
    let jumped = false;
    deps.acquireRepairLock = jest.fn((o) => {
      if (!jumped) { jumped = true; t -= 3600000; } // an hour back, after the preparation began
      return acquire(o);
    });
    expect((await ep.prepareEngine({ notify, env: ON, deps })).state).toBe('prepared');
    expect(limits()).toEqual([[dir, ep.PREPARE_TIMEOUT_MS], [second, ep.PREPARE_TIMEOUT_MS]]);
  });

  /**
   * R13 (council finding C2): with no deps.now the preparation's clock is anchored at its start (monotonic-clock.js ::
   * anchoredClock). Date.now (the wall clock) and performance.now (the monotonic one) are stubbed: `t` is the time the
   * fake npm and the sleeps move on, and the wall clock reads `back` ms behind it.
   */
  function productionClock(rigged) {
    delete rigged.deps.now;
    const wall = { back: 0 };
    jest.spyOn(Date, 'now').mockImplementation(() => t - wall.back);
    jest.spyOn(performance, 'now').mockImplementation(() => t - T0);
    return wall;
  }

  test('no injected clock: a wall clock set back an hour after the first folder leaves the second folder\'s npm only what is left of the one 300 s (R13)', async () => {
    const rigged = timed({ npm: { [dir]: 150000, [second]: 1000 } });
    const wall = productionClock(rigged);
    const install = rigged.deps.runNpmInstall;
    rigged.deps.runNpmInstall = jest.fn(async (folder, opts) => {
      const r = await install(folder, opts);
      if (folder === dir) { wall.back = 3600000; } // set back an hour once the first folder's npm is done
      return r;
    });
    const r = await ep.prepareEngine({ notify: rigged.notify, env: ON, deps: rigged.deps });
    expect(rigged.limits()).toEqual([[dir, ep.PREPARE_TIMEOUT_MS], [second, 150000]]); // not a fresh 300 s
    expect(r).toEqual({ state: 'prepared', ms: 151000, folders: [dir, second] });
  });

  test('no injected clock: ctx.install receives the context\'s clock as deps.now, so npm\'s own limit cannot be lengthened either (R13)', async () => {
    const rigged = timed({ npm: { [dir]: 1000, [second]: 1000 } });
    const wall = productionClock(rigged);
    await ep.prepareEngine({ notify: rigged.notify, env: ON, deps: rigged.deps });
    const given = rigged.deps.runNpmInstall.mock.calls.map(([, o]) => o.deps);
    expect(given).toHaveLength(2);
    expect(typeof given[0].now).toBe('function');
    expect(given[0].now).toBe(given[1].now); // one clock: the context's
    const before = given[0].now();
    wall.back = 3600000;
    t += 5000;
    expect(given[0].now()).toBe(before + 5000); // it moves with the monotonic clock, not back with the wall clock
    expect(given[0].runNpmInstall).toBe(rigged.deps.runNpmInstall); // the rest of deps passes through as it was
  });

  // R13.1: budgets stay on the anchored clock, dates go on the wall clock. A record dated by the anchored clock after the
  // wall clock went back would be future-dated: readFailureRecord ignores such a record, so the back-off would not engage.
  test('no injected clock: a wall clock set back an hour during npm dates the failure record by the wall clock, and the next run honours it (R13.1)', async () => {
    const rigged = timed({ npm: { [dir]: 400000 } });
    const wall = productionClock(rigged);
    const install = rigged.deps.runNpmInstall;
    rigged.deps.runNpmInstall = jest.fn(async (folder, opts) => { wall.back = 3600000; return install(folder, opts); });
    const cause = 'npm did not finish within 300 s';
    expect(await ep.prepareEngine({ notify: rigged.notify, env: ON, deps: rigged.deps })).toMatchObject({ state: 'failed', cause });
    expect(rigged.limits()).toEqual([[dir, ep.PREPARE_TIMEOUT_MS]]); // the budget: anchored, a full 300 s
    const wallAtWrite = T0 + ep.PREPARE_TIMEOUT_MS - 3600000;
    expect(Date.now()).toBe(wallAtWrite);
    expect(record()).toEqual({ at: wallAtWrite, cause, folder: dir, folders: [dir] }); // not an hour ahead of the wall clock
    expect(ep.readFailureRecord({ now: () => wallAtWrite })).toMatchObject({ at: wallAtWrite, cause });
    expect(ep.readFailureRecord()).toMatchObject({ at: wallAtWrite, cause }); // the default reader: Date.now
    // the next run, at that wall time, is inside the 24 h: the recorded folder is skipped, no second npm there (not a fresh
    // 300 s stall). r1 D3: the second folder, which the first run ran out of time for (no npm, no record), is prepared.
    expect(await ep.prepareEngine({ notify: rigged.notify, env: ON, deps: rigged.deps })).toMatchObject({ state: 'skipped', cause });
    expect(rigged.deps.runNpmInstall.mock.calls.map(([f]) => f)).toEqual([dir, second]);
  });

  /**
   * R13.1, every wall-clock site (review M1): with no injected clock the wall clock jumps after the preparation began, so
   * the anchored clock (ctx.now) and the wall clock (ctx.wall) disagree by the jump. Each test reddens when the site it
   * names goes back to ctx.now. `wall.back` < 0 sets the wall clock forward.
   */
  const HOUR = 3600000;
  const writeRecord = (rec) => {
    fs.mkdirSync(getConfigDir(), { recursive: true });
    fs.writeFileSync(failureFile(), JSON.stringify(rec));
  };
  const unreadableVersion = (deps) => { deps.installedEngineVersion = () => undefined; deps.declaredVersion = 'latest'; };

  test('R13.1, fail: a record fail() writes is dated by the wall clock, set back an hour before it writes', async () => {
    const rigged = timed();
    const wall = productionClock(rigged);
    unreadableVersion(rigged.deps);
    rigged.deps.installedEngineVersion = () => { wall.back = HOUR; return undefined; };
    const cause = 'the engine version could not be read';
    expect(await ep.prepareEngine({ notify: rigged.notify, env: ON, deps: rigged.deps })).toMatchObject({ state: 'failed', cause });
    // ctx.now would date it T0, an hour ahead; an unread version stops every folder, so the record names both (r1 D3)
    expect(record()).toEqual({ at: T0 - HOUR, cause, folder: dir, folders: [dir, second] });
  });

  test('R13.1, prepareFolder\'s read: a record the holder wrote after the wall clock went forward is read once the lock is taken: skipped, no npm', async () => {
    const rigged = timed();
    rigged.deps.engineFolders = () => [dir];
    const wall = productionClock(rigged);
    let tries = 0;
    rigged.deps.acquireRepairLock = jest.fn(() => {
      tries += 1;
      if (tries === 1) { throw eexist(); }
      // the holder: the wall clock went forward an hour; its npm failed, it recorded that, then let go
      wall.back = -HOUR;
      if (tries === 2) { writeRecord({ at: Date.now(), cause: 'offline', folder: dir }); }
      return { release: () => {} };
    });
    expect(await ep.prepareEngine({ notify: rigged.notify, env: ON, deps: rigged.deps })).toMatchObject({ state: 'skipped', cause: 'offline' });
    expect(rigged.deps.runNpmInstall).not.toHaveBeenCalled(); // ctx.now would read the record as future-dated: a second npm
  });

  test('R13.1, the back-off in prepare and in prepareFolder: a record 25 h old by the wall clock (set forward) is stale, so npm runs', async () => {
    const rigged = timed();
    const wall = productionClock(rigged);
    writeRecord({ at: T0 - 1000, cause: 'offline', folder: dir });
    rigged.deps.engineFolders = () => { wall.back = -25 * HOUR; return [dir]; };
    expect(await ep.prepareEngine({ notify: rigged.notify, env: ON, deps: rigged.deps })).toMatchObject({ state: 'prepared' });
    expect(rigged.deps.runNpmInstall).toHaveBeenCalledTimes(1); // by ctx.now the record is 1 s old: skipped
    expect(record()).toBeNull();
  });

  test('R13.1, prepare\'s read: a record dated after the wall clock went forward is honoured before the engine version is read: skipped', async () => {
    const rigged = timed();
    const wall = productionClock(rigged);
    unreadableVersion(rigged.deps); // reached only if prepare misses the record: then FAILED, not skipped
    writeRecord({ at: T0 + HOUR - 1000, cause: 'offline', folder: dir });
    rigged.deps.engineFolders = () => { wall.back = -HOUR; return [dir]; };
    expect(await ep.prepareEngine({ notify: rigged.notify, env: ON, deps: rigged.deps })).toMatchObject({ state: 'skipped', cause: 'offline' });
    expect(rigged.deps.runNpmInstall).not.toHaveBeenCalled();
  });

  test('R13.1, ready\'s read: every folder prepared clears a record dated after the wall clock went forward', async () => {
    const rigged = timed();
    const wall = productionClock(rigged);
    writePrepared(dir);
    writeRecord({ at: T0 + HOUR - 1000, cause: 'offline', folder: dir });
    rigged.deps.engineFolders = () => { wall.back = -HOUR; return [dir]; };
    expect(await ep.prepareEngine({ notify: rigged.notify, env: ON, deps: rigged.deps })).toEqual({ state: 'ready', folders: [dir] });
    expect(record()).toBeNull(); // ctx.now would read it as future-dated and keep it
  });

  // R13.2 (review M3): the stage's `since` is a date: mcp-engine-prepare.js :: startedSince compares it with wall-clock
  // run times. So every stage change reads the wall clock (ctx.wall), not the anchored one.
  test('R13.2: with no injected clock, `since` is the wall clock at each stage change, set back an hour before START', async () => {
    const rigged = timed({ npm: { [dir]: 1000 } });
    rigged.deps.engineFolders = () => [dir];
    const wall = productionClock(rigged);
    rigged.deps.installedEngineVersion = () => { wall.back = HOUR; return V; };
    const install = rigged.deps.runNpmInstall;
    let during;
    rigged.deps.runNpmInstall = jest.fn(async (folder, opts) => { during = ep.preparationState({ env: ON }); return install(folder, opts); });
    expect((await ep.prepareEngine({ notify: rigged.notify, env: ON, deps: rigged.deps })).state).toBe('prepared');
    expect(during).toMatchObject({ state: 'preparing', line: ep.LINES.START(dir), since: T0 - HOUR }); // anchored: T0
    expect(ep.preparationState({ env: ON })).toMatchObject({ state: 'ready', since: T0 + 1000 - HOUR });
  });

  test('an injected deps.now is the clock ctx.install receives, as it is (R13)', async () => {
    const { deps, notify } = timed({ npm: { [dir]: 1000, [second]: 1000 } });
    await ep.prepareEngine({ notify, env: ON, deps });
    expect(deps.runNpmInstall.mock.calls.map(([, o]) => o.deps.now)).toEqual([deps.now, deps.now]);
  });

  test('Review Focus 4: two folders whose npm both run to their limits end within PREPARE_TIMEOUT_MS of the start (R6)', async () => {
    const { deps, calls, notify, limits } = timed({ npm: { [dir]: 150500, [second]: 200000 } });
    const cause = 'npm did not finish within 149 s';
    const r = await ep.prepareEngine({ notify, env: ON, deps });
    expect(r).toEqual({ state: 'failed', ms: 299500, cause, folders: [dir, second] });
    expect(t).toBeLessThanOrEqual(T0 + ep.PREPARE_TIMEOUT_MS);
    expect(limits()).toEqual([[dir, ep.PREPARE_TIMEOUT_MS], [second, 149000]]);
    expect(calls.notify).toEqual([ep.LINES.START(dir), ep.LINES.START(second), ep.LINES.FAILED(cause)]);
  });

  test('a lock held 200 s on the first folder: its npm is given the 100 s that remain; npm taking them all, the second folder is not attempted and nothing is recorded (R3)', async () => {
    const { deps, calls, notify, limits } = timed({ held: { [dir]: T0 + 200000 }, npm: { [dir]: 100000 } });
    const cause = 'the preparation did not finish within 300 s';
    expect(cause).toBe(`the preparation did not finish within ${ep.PREPARE_TIMEOUT_MS / 1000} s`);
    expect(await ep.prepareEngine({ notify, env: ON, deps })).toEqual({ state: 'failed', ms: ep.PREPARE_TIMEOUT_MS, cause, folders: [dir, second] });
    expect(limits()).toEqual([[dir, 100000]]);
    expect(deps.acquireRepairLock.mock.calls.map(([o]) => o.pkgDir)).not.toContain(lockKeyOf(second));
    expect(calls.notify).toEqual([ep.LINES.WAIT(dir), ep.LINES.START(dir), ep.LINES.FAILED(cause)]);
    // R3: no npm ran on the second folder, so there is no evidence that npm cannot prepare it: nothing is recorded,
    // and the next run gives it a full PREPARE_TIMEOUT_MS
    expect(fs.existsSync(failureFile())).toBe(false);
  });

  test('a lock that comes free only at the deadline: nothing remains for npm, so no START and no npm, FAILED with the time limit and no record (R3)', async () => {
    const { deps, calls, notify, limits } = timed({ held: { [dir]: T0 + ep.PREPARE_TIMEOUT_MS } });
    const cause = 'the preparation did not finish within 300 s';
    expect(await ep.prepareEngine({ notify, env: ON, deps })).toEqual({ state: 'failed', ms: ep.PREPARE_TIMEOUT_MS, cause, folders: [dir, second] });
    expect(limits()).toEqual([]);
    expect(calls.notify).toEqual([ep.LINES.WAIT(dir), ep.LINES.FAILED(cause)]);
    expect(fs.existsSync(failureFile())).toBe(false); // as R2's lock still held a moment earlier
  });

  // Council C3 (PR 355): out of time, the folder is checked once more. One another amicus prepared meanwhile, with no
  // live process holding its lock (K1), counts as prepared, not FAILED; one still held is OUT_OF_TIME, unrecorded (R3).
  test('out of time, but the folder is prepared and no live process holds its lock: it counts as prepared, not FAILED (C3)', async () => {
    const { deps, calls, notify } = timed({ npm: { [dir]: ep.PREPARE_TIMEOUT_MS } });
    const install = deps.runNpmInstall;
    deps.runNpmInstall = jest.fn(async (folder, opts) => {
      const r = await install(folder, opts);
      writePrepared(second); // another amicus prepared the second folder while this npm ran
      return r;
    });
    deps.isLockLive = () => false;
    expect(await ep.prepareEngine({ notify, env: ON, deps })).toEqual({ state: 'prepared', ms: ep.PREPARE_TIMEOUT_MS, folders: [dir, second] });
    expect(deps.runNpmInstall).toHaveBeenCalledTimes(1);
    expect(calls.notify).toEqual([ep.LINES.START(dir), ep.LINES.DONE(ep.PREPARE_TIMEOUT_MS / 1000)]);
    expect(record()).toBeNull();
  });

  // B-ENG-10 (a): the folder passes the engine's own skip test, so the engine will not install there: UNFINISHED.
  test('out of time, folder prepared but a live process holds its lock: OUT_OF_TIME, not recorded, and UNFINISHED (C3, K1, R3)', async () => {
    const { deps, calls, notify } = timed({ npm: { [dir]: ep.PREPARE_TIMEOUT_MS } });
    const install = deps.runNpmInstall;
    deps.runNpmInstall = jest.fn(async (folder, opts) => {
      const r = await install(folder, opts);
      writePrepared(second); // looks prepared, but its holder's npm may still be running
      return r;
    });
    deps.isLockLive = (f) => f === second;
    const cause = 'the preparation did not finish within 300 s';
    expect(await ep.prepareEngine({ notify, env: ON, deps })).toEqual({ state: 'failed', ms: ep.PREPARE_TIMEOUT_MS, cause, folders: [dir, second] });
    expect(deps.runNpmInstall).toHaveBeenCalledTimes(1);
    expect(calls.notify).toEqual([ep.LINES.START(dir), ep.LINES.UNFINISHED(cause, second)]);
    expect(record()).toBeNull();
  });

  // R10: "cut short" is what this preparation did before the npm started (a lock wait, or another folder's npm), never
  // the rounded budget. A timeout after either is no evidence npm cannot prepare the folder in its full time.
  test('an npm timeout after a 200 s lock wait: FAILED with npm\'s own cause, and no record (R10)', async () => {
    const { deps, calls, notify, limits } = timed({ held: { [dir]: T0 + 200000 }, npm: { [dir]: 150000 } });
    const cause = 'npm did not finish within 100 s';
    expect(await ep.prepareEngine({ notify, env: ON, deps })).toEqual({ state: 'failed', ms: ep.PREPARE_TIMEOUT_MS, cause, folders: [dir, second] });
    expect(limits()).toEqual([[dir, 100000]]);
    expect(calls.notify).toEqual([ep.LINES.WAIT(dir), ep.LINES.START(dir), ep.LINES.FAILED(cause)]);
    expect(record()).toBeNull();
  });

  test('an npm timeout with no lock wait and no npm before it IS recorded (R10)', async () => {
    const { deps, calls, notify, limits } = timed({ npm: { [dir]: 400000 } });
    const cause = 'npm did not finish within 300 s';
    expect(await ep.prepareEngine({ notify, env: ON, deps })).toEqual({ state: 'failed', ms: ep.PREPARE_TIMEOUT_MS, cause, folders: [dir, second] });
    expect(limits()).toEqual([[dir, ep.PREPARE_TIMEOUT_MS]]);
    expect(calls.notify).toEqual([ep.LINES.START(dir), ep.LINES.FAILED(cause)]);
    expect(record()).toEqual({ at: T0 + ep.PREPARE_TIMEOUT_MS, cause, folder: dir, folders: [dir] });
  });

  // C1: on a real clock some milliseconds always pass before the first npm starts, so its budget rounds down to 299 s
  test('a ticking clock: the first folder\'s npm timeout IS recorded, though its budget rounds down to 299 s (R10)', async () => {
    const { deps, calls, notify, limits } = timed({ npm: { [dir]: 400000 } });
    deps.now = () => (t += 7); // every reading of the clock moves it on
    const cause = 'npm did not finish within 299 s';
    expect(await ep.prepareEngine({ notify, env: ON, deps })).toMatchObject({ state: 'failed', cause });
    expect(limits()).toEqual([[dir, 299000]]);
    expect(calls.notify).toEqual([ep.LINES.START(dir), ep.LINES.FAILED(cause)]);
    expect(record()).toEqual({ at: expect.any(Number), cause, folder: dir, folders: [dir] });
  });

  test('after a lock wait, an npm timeout is NOT recorded, even when its budget is still the full 300 s (R10)', async () => {
    const { deps, calls, notify, limits } = timed({ npm: { [dir]: 400000 } });
    const acquire = deps.acquireRepairLock;
    let busy = true; // the first try finds the lock held; the wait's one sleep does not move the clock
    deps.acquireRepairLock = jest.fn((o) => {
      if (busy) { busy = false; throw eexist(); }
      return acquire(o);
    });
    deps.sleep = jest.fn(async () => {});
    const cause = 'npm did not finish within 300 s';
    expect(await ep.prepareEngine({ notify, env: ON, deps })).toMatchObject({ state: 'failed', cause });
    expect(deps.sleep).toHaveBeenCalledTimes(1);
    expect(limits()).toEqual([[dir, ep.PREPARE_TIMEOUT_MS]]);
    expect(calls.notify).toEqual([ep.LINES.WAIT(dir), ep.LINES.START(dir), ep.LINES.FAILED(cause)]);
    expect(record()).toBeNull();
  });

  test('after another folder\'s npm, an npm timeout is NOT recorded, even when its budget is still the full 300 s (R10)', async () => {
    const { deps, calls, notify, limits } = timed({ npm: { [second]: 400000 } }); // the first folder's npm takes no time
    const cause = 'npm did not finish within 300 s';
    expect(await ep.prepareEngine({ notify, env: ON, deps })).toMatchObject({ state: 'failed', cause });
    expect(limits()).toEqual([[dir, ep.PREPARE_TIMEOUT_MS], [second, ep.PREPARE_TIMEOUT_MS]]);
    expect(calls.notify).toEqual([ep.LINES.START(dir), ep.LINES.START(second), ep.LINES.FAILED(cause)]);
    expect(record()).toBeNull();
  });

  test('any other npm failure after a lock wait IS recorded (R10); the second folder is still given what remains (r1 D3)', async () => {
    const cause = 'npm exited with code 1: npm ERR! code E404';
    const { deps, notify, limits } = timed({ held: { [dir]: T0 + 200000 }, npm: { [dir]: 5000 }, fails: { [dir]: cause } });
    expect(await ep.prepareEngine({ notify, env: ON, deps })).toMatchObject({ state: 'failed', cause });
    expect(limits()).toEqual([[dir, 100000], [second, 95000]]);
    expect(record()).toEqual({ at: T0 + 205000, cause, folder: dir, folders: [dir] });
  });

  test('the second folder\'s lock wait gets only what remains: a holder that never lets go ends the preparation at the deadline', async () => {
    const { deps, calls, notify, limits } = timed({ held: { [second]: Infinity }, npm: { [dir]: 150500 } });
    const cause = `another amicus was still preparing ${second} when this preparation's 300 s ran out`;
    const r = await ep.prepareEngine({ notify, env: ON, deps });
    expect(r).toEqual({ state: 'failed', ms: ep.PREPARE_TIMEOUT_MS, cause, folders: [dir, second] });
    expect(t).toBe(T0 + ep.PREPARE_TIMEOUT_MS); // the last sleep is cut to the deadline
    expect(calls.notify).toEqual([ep.LINES.START(dir), ep.LINES.WAIT(second), ep.LINES.FAILED(cause)]);
    expect(limits()).toEqual([[dir, ep.PREPARE_TIMEOUT_MS]]);
  });
});

describe('a folder amicus cannot write is skipped, as the engine skips it (R8)', () => {
  /** A folder that cannot be created on any platform: its parent is a file. */
  const uncreatable = (name) => {
    const file = path.join(tmp, `${name}-is-a-file`);
    fs.writeFileSync(file, '');
    return path.join(file, 'opencode');
  };

  test('one unwritable folder among two: START and DONE for the writable one only, state prepared, no record; a debug log only', async () => {
    const ro = uncreatable('ro');
    const debug = jest.spyOn(logger, 'debug').mockImplementation(() => {});
    const { deps, calls, notify } = rig();
    deps.engineFolders = () => [ro, dir];
    expect(await ep.prepareEngine({ notify, env: ON, deps })).toEqual({ state: 'prepared', ms: expect.any(Number), folders: [ro, dir] });
    expect(calls.notify).toEqual([ep.LINES.START(dir), ep.LINES.DONE(1)]);
    expect(calls.spawn.map((s) => s.opts.cwd)).toEqual([dir]);
    expect(fs.existsSync(failureFile())).toBe(false);
    expect(debug).toHaveBeenCalledWith(expect.any(String), { folder: ro });
    expect(ep.isEngineReady({ env: ON, deps })).toBe(true);
  });

  test('every folder unwritable: state ready, no notice, no npm, no record, even with a fresh failure record', async () => {
    fs.mkdirSync(getConfigDir(), { recursive: true });
    fs.writeFileSync(failureFile(), JSON.stringify({ at: Date.now(), cause: 'offline', folder: 'x' }));
    const { deps, calls, notify } = rig();
    const folders = [uncreatable('a'), uncreatable('b')];
    deps.engineFolders = () => folders;
    expect(await ep.prepareEngine({ notify, env: ON, deps })).toEqual({ state: 'ready', folders });
    expect(calls.notify).toEqual([]);
    expect(calls.spawn).toEqual([]);
    expect(JSON.parse(fs.readFileSync(failureFile(), 'utf8')).cause).toBe('offline'); // untouched
  });

  test('isEngineReady is true when the only unprepared folder is unwritable, false when it is writable', () => {
    writePrepared(dir);
    const ro = uncreatable('ro');
    expect(ep.isEngineReady({ env: ON, deps: { engineFolders: () => [dir, ro] } })).toBe(true);
    expect(ep.isEngineReady({ env: ON, deps: { engineFolders: () => [ro] } })).toBe(true);
    expect(ep.isEngineReady({ env: ON, deps: { engineFolders: () => [dir, path.join(tmp, 'writable')] } })).toBe(false);
  });

  test('a prepared folder costs no write probe', async () => {
    writePrepared(dir);
    const writes = ['writeFileSync', 'mkdirSync'].map((m) => jest.spyOn(fs, m));
    const { deps, notify } = rig();
    expect(ep.isEngineReady({ env: ON, deps })).toBe(true);
    expect((await ep.prepareEngine({ notify, env: ON, deps })).state).toBe('ready');
    for (const w of writes) { expect(w).not.toHaveBeenCalled(); }
  });

  // Council F4: the MCP failed line (mcp-engine-prepare.js :: failedLine) ignores these folders, without a write.
  test('preparationState().unwritable: the folders this run skipped as unwritable, a copy; [] otherwise', async () => {
    const other = path.join(tmp, 'other');
    expect(ep.preparationState({ env: ON }).unwritable).toEqual([]);
    const { deps, calls, notify } = rig();
    deps.engineFolders = () => [other, dir];
    deps.isFolderWritable = (f) => f !== other;
    fs.mkdirSync(dir, { recursive: true }); // the injected check makes no folder; declarePlugin writes into it
    expect((await ep.prepareEngine({ notify, env: ON, deps })).state).toBe('prepared');
    const state = ep.preparationState({ env: ON });
    expect(state.unwritable).toEqual([other]);
    state.unwritable.push('x');
    expect(ep.preparationState({ env: ON }).unwritable).toEqual([other]);
    // a later run that can write it prepares it, and it is no longer listed
    deps.isFolderWritable = () => true;
    fs.mkdirSync(other, { recursive: true }); // the injected check makes no folder; declarePlugin writes into it
    expect((await ep.prepareEngine({ notify, env: ON, deps })).state).toBe('prepared');
    expect(calls.spawn.map((s) => s.opts.cwd)).toEqual([dir, other]);
    expect(ep.preparationState({ env: ON }).unwritable).toEqual([]);
    deps.isFolderWritable = (f) => f !== other;
    fs.rmSync(other, { recursive: true, force: true });
    await ep.prepareEngine({ notify, env: ON, deps });
    expect(ep.preparationState({ env: ON }).unwritable).toEqual([other]);
    ep._resetForTests();
    expect(ep.preparationState({ env: ON }).unwritable).toEqual([]);
  });

  test('the check is the injected one when given (deps.isFolderWritable), for prepareEngine and isEngineReady alike', async () => {
    const other = path.join(tmp, 'other');
    const isFolderWritable = jest.fn((f) => f !== other);
    const { deps, calls, notify } = rig();
    deps.engineFolders = () => [other, dir];
    deps.isFolderWritable = isFolderWritable;
    fs.mkdirSync(dir, { recursive: true }); // the injected check makes no folder; declarePlugin writes into it
    expect((await ep.prepareEngine({ notify, env: ON, deps })).state).toBe('prepared');
    expect(calls.spawn.map((s) => s.opts.cwd)).toEqual([dir]);
    expect(ep.isEngineReady({ env: ON, deps })).toBe(true);
    expect(isFolderWritable).toHaveBeenCalledWith(other, { fs: undefined });
  });
});

describe('isEngineReady', () => {
  // H7 (council round 2): every MCP amicus_start calls this. A missing folder is not made and nothing is written:
  // it counts as unprepared and writable (the engine creates its own folder), so the engine is not ready.
  test('a missing folder: false, and the file system is untouched (no mkdir, no write, through the injected fs)', () => {
    const missing = path.join(tmp, 'xdg', 'opencode');
    const model = { ...fs, mkdirSync: jest.fn(), writeFileSync: jest.fn(), rmSync: jest.fn() };
    expect(ep.isEngineReady({ env: ON, deps: { engineFolders: () => [missing], fs: model } })).toBe(false);
    for (const m of ['mkdirSync', 'writeFileSync', 'rmSync']) { expect([m, model[m].mock.calls]).toEqual([m, []]); }
    expect(fs.existsSync(path.join(tmp, 'xdg'))).toBe(false);
  });

  test('true when every folder is prepared, false when one is not', () => {
    writePrepared(dir);
    const other = path.join(tmp, 'other');
    expect(ep.isEngineReady({ env: ON, deps: { engineFolders: () => [dir] } })).toBe(true);
    expect(ep.isEngineReady({ env: ON, deps: { engineFolders: () => [dir, other] } })).toBe(false);
    expect(ep.isEngineReady({ env: ON, deps: { engineFolders: () => [other], isFolderPrepared: () => true } })).toBe(true);
  });
});

/**
 * B-ENG-10 (a): one readiness rule. A folder is prepared only when it passes the engine's own skip test
 * (engine-prepare-folder.js :: isFolderPrepared), carries no unfinished-preparation marker (engine-prepare-marker.js ::
 * isUnfinished) and no live process holds its lock. The marker is the real one, written into this test's temp folder
 * after the prepared shape, so its time is not before the lock file's (not superseded).
 */
describe('a folder a preparation left unfinished (B-ENG-10 (a))', () => {
  const ef = require('../../src/utils/engine-prepare-folder');
  const { markUnfinished, MARKER_FILE } = require('../../src/utils/engine-prepare-marker');
  const markerOf = (f) => path.join(f, MARKER_FILE);
  /** The prepared shape, then the marker an earlier preparation left: the engine's skip test passes. */
  const marked = (f = dir) => {
    writePrepared(f);
    expect(markUnfinished(f)).toEqual({ ok: true });
    expect(ef.isFolderPrepared(f)).toBe(true);
  };
  const writeRecord = (rec) => {
    fs.mkdirSync(getConfigDir(), { recursive: true });
    fs.writeFileSync(failureFile(), JSON.stringify(rec));
  };

  test('a marked folder that passes isFolderPrepared is prepared again: npm runs', async () => {
    marked();
    const { deps, calls, notify } = rig();
    expect(await ep.prepareEngine({ notify, env: ON, deps })).toEqual({ state: 'prepared', ms: expect.any(Number), folders: [dir] });
    expect(calls.spawn).toHaveLength(1);
    expect(calls.notify).toEqual([ep.LINES.START(dir), ep.LINES.DONE(1)]);
    expect(fs.existsSync(markerOf(dir))).toBe(false); // the verified success removed it
  });

  // R-E3b: another installer (the engine itself) finished after the marker: the folder passes the engine's skip test, holds
  // the plugin's own package.json, and its package-lock.json is STRICTLY newer than the marker. The marker is superseded:
  // treated as absent, never deleted by a reader.
  test('a marker superseded by a later install: ready, no npm, the stale failure record cleared, the marker left', async () => {
    marked();
    const t0 = new Date(Date.now() - 3600000);
    fs.utimesSync(markerOf(dir), t0, t0);
    fs.utimesSync(path.join(dir, 'package-lock.json'), new Date(t0.getTime() + 10000), new Date(t0.getTime() + 10000));
    expect(fs.existsSync(path.join(dir, 'node_modules', '@opencode-ai', 'plugin', 'package.json'))).toBe(true);
    writeRecord({ at: Date.now() - 1000, cause: 'offline', folder: dir }); // inside the 24 h: only every folder prepared clears it
    const { deps, calls, notify } = rig();
    expect(await ep.prepareEngine({ notify, env: ON, deps })).toEqual({ state: 'ready', folders: [dir] });
    expect(calls.spawn).toEqual([]);
    expect(calls.notify).toEqual([]);
    expect(fs.existsSync(failureFile())).toBe(false); // ready() cleared it (H6a)
    expect(fs.existsSync(markerOf(dir))).toBe(true); // a reader never deletes it; the next npm success does
    expect(ep.isEngineReady({ env: ON, deps: { engineFolders: () => [dir] } })).toBe(true);
  });

  test('a marked folder is not ready for isEngineReady', () => {
    marked();
    expect(ep.isEngineReady({ env: ON, deps: { engineFolders: () => [dir] } })).toBe(false);
    fs.rmSync(markerOf(dir));
    expect(ep.isEngineReady({ env: ON, deps: { engineFolders: () => [dir] } })).toBe(true);
  });

  test('inside the 24-hour back-off a marked folder gives the unfinished SKIPPED, and the failure record stays', async () => {
    marked();
    const rec = { at: Date.now() - 3600000, cause: 'offline', folder: dir }; // 1 h old
    writeRecord(rec);
    const { when } = ep.readFailureRecord();
    const { deps, calls, notify } = rig();
    expect(await ep.prepareEngine({ notify, env: ON, deps })).toEqual({ state: 'skipped', cause: 'offline', folders: [dir] });
    expect(calls.notify).toEqual([ep.LINES.SKIPPED(when, 'offline', dir)]);
    expect(ep.preparationState({ env: ON }).line).toBe(ep.LINES.SKIPPED(when, 'offline', dir));
    expect(calls.spawn).toEqual([]);
    expect(JSON.parse(fs.readFileSync(failureFile(), 'utf8'))).toEqual(rec); // not cleared: a marked folder is not prepared
    expect(fs.existsSync(markerOf(dir))).toBe(true);
  });

  test('SKIPPED names the first pending folder that passes the engine\'s skip test, not the first pending one', async () => {
    const second = path.join(tmp, 'second');
    fs.mkdirSync(dir, { recursive: true }); // pending, and the engine's skip test fails: the engine installs there itself
    marked(second);
    // both recorded (r1 D3: a folder the record does not name is prepared, not skipped)
    writeRecord({ at: Date.now() - 3600000, cause: 'offline', folder: dir, folders: [dir, second] });
    const { when } = ep.readFailureRecord();
    const { deps, calls, notify } = rig();
    deps.engineFolders = () => [dir, second];
    expect((await ep.prepareEngine({ notify, env: ON, deps })).state).toBe('skipped');
    expect(calls.spawn).toEqual([]);
    expect(calls.notify).toEqual([ep.LINES.SKIPPED(when, 'offline', second)]);
    expect(calls.notify[0]).toContain(`; ${second} is not finished, and the engine will not install its plugin there itself;`);
  });

  test.each([
    ['a folder that passes the engine\'s skip test (an earlier preparation left it marked)', 'UNFINISHED', true],
    ['an empty folder', 'FAILED', false],
  ])('an npm failure in %s says %s', async (_what, kind, prepared) => {
    if (prepared) { marked(); }
    const { deps, calls, notify } = rig({ code: 1, stderr: 'npm ERR! network ETIMEDOUT\n' });
    const cause = 'npm exited with code 1: npm ERR! network ETIMEDOUT';
    const line = kind === 'UNFINISHED' ? ep.LINES.UNFINISHED(cause, dir) : ep.LINES.FAILED(cause);
    expect(await ep.prepareEngine({ notify, env: ON, deps })).toEqual({ state: 'failed', ms: expect.any(Number), cause, folders: [dir] });
    expect(calls.notify).toEqual([ep.LINES.START(dir), line]);
    expect(ep.preparationState({ env: ON }).line).toBe(line);
    expect(JSON.parse(fs.readFileSync(failureFile(), 'utf8'))).toEqual({ at: expect.any(Number), cause, folder: dir, folders: [dir] });
    expect(fs.existsSync(markerOf(dir))).toBe(true); // a failed npm leaves the marker
  });

  test('a ticking clock: a marked folder\'s npm timeout is recorded as before', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
    try {
      marked();
      let t = 1000;
      const { deps, calls, started, notify } = rig({ close: false });
      deps.now = () => (t += 7); // every reading of the clock moves it on
      const pending = ep.prepareEngine({ notify, env: ON, deps });
      await Promise.race([started, pending]); // a run that starts no npm ends here instead of hanging
      expect(calls.spawn).toHaveLength(1);
      t += ep.PREPARE_TIMEOUT_MS;
      jest.advanceTimersByTime(1000);
      const cause = 'npm did not finish within 299 s'; // R10: no lock wait and no npm before it, so recorded
      expect(await pending).toMatchObject({ state: 'failed', cause });
      expect(calls.notify).toEqual([ep.LINES.START(dir), ep.LINES.UNFINISHED(cause, dir)]);
      expect(JSON.parse(fs.readFileSync(failureFile(), 'utf8'))).toEqual({ at: expect.any(Number), cause, folder: dir, folders: [dir] });
      expect(fs.existsSync(markerOf(dir))).toBe(true);
    } finally {
      jest.useRealTimers();
    }
  });
});

/**
 * Ruling R-E7b: a package.json engine-prepare-manifest.js :: declarePlugin refuses (not valid JSON, not a JSON object, a
 * dependencies field that is not an object, unreadable, unwritable) stops the engine's own installer too: it reads the
 * same file. So the line is REFUSED, never FAILED's "the engine will install its plugin itself", and it wins over
 * UNFINISHED. No npm starts; the failure is recorded (the 24-hour back-off), like any npm failure.
 */
describe('a package.json the preparation refuses (ruling R-E7b)', () => {
  const pkgFile = () => path.join(dir, 'package.json');

  test('a folder holding "{": REFUSED with declarePlugin\'s cause, no npm, and the failure recorded', async () => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(pkgFile(), '{');
    const cause = `the folder's package.json (${pkgFile()}) is not valid JSON`;
    const { deps, calls, notify } = rig();
    expect(await ep.prepareEngine({ notify, env: ON, deps })).toEqual({ state: 'failed', ms: expect.any(Number), cause, folders: [dir] });
    expect(calls.spawn).toEqual([]);
    expect(calls.notify).toEqual([ep.LINES.START(dir), ep.LINES.REFUSED(cause)]);
    expect(ep.preparationState({ env: ON }).line).toBe(ep.LINES.REFUSED(cause));
    expect(JSON.parse(fs.readFileSync(failureFile(), 'utf8'))).toEqual({ at: expect.any(Number), cause, folder: dir, folders: [dir] });
    expect(fs.readFileSync(pkgFile(), 'utf8')).toBe('{'); // left as it was
  });

  test('REFUSED wins over UNFINISHED: a marked folder that passes the engine\'s skip test, with dependencies that is not an object', async () => {
    writePrepared(dir);
    fs.writeFileSync(pkgFile(), JSON.stringify({ dependencies: 'x' })); // the engine's skip test reads it as no dependencies
    const { markUnfinished } = require('../../src/utils/engine-prepare-marker');
    expect(markUnfinished(dir)).toEqual({ ok: true });
    expect(require('../../src/utils/engine-prepare-folder').isFolderPrepared(dir)).toBe(true);
    const cause = `the folder's package.json (${pkgFile()}) has a dependencies field that is not an object`;
    const { deps, calls, notify } = rig();
    expect((await ep.prepareEngine({ notify, env: ON, deps })).cause).toBe(cause);
    expect(calls.spawn).toEqual([]);
    expect(calls.notify).toEqual([ep.LINES.START(dir), ep.LINES.REFUSED(cause)]);
  });
});

/**
 * K1 (council round 3): npm makes node_modules before it finishes. A folder whose package-lock.json survived while its
 * node_modules was deleted looks prepared while another amicus is still installing into it, so a folder whose
 * preparation lock a LIVE process holds counts as not prepared (engine-prepare-lock.js :: isLockLive, read-only). The
 * lock is a real lock file for this test's temp folder, removed after each test; the holder's liveness probe
 * (process.kill(pid, 0)) is mocked, so no signal is sent.
 */
describe('a folder another amicus is installing into is not prepared (K1)', () => {
  const HOLDER = 424242;
  let lockFile;
  beforeEach(() => {
    lockFile = lockPathFor(lockKeyOf(dir));
    jest.spyOn(process, 'kill').mockImplementation((pid, sig) => {
      if (![HOLDER, process.pid].includes(pid) || sig !== 0) { throw new Error(`unexpected kill ${pid} ${sig}`); }
      return true; // the holder (or this process) is alive
    });
  });
  afterEach(() => { fs.rmSync(lockFile, { force: true }); });
  const holdLock = (at = Date.now()) => fs.writeFileSync(lockFile, JSON.stringify({ pid: HOLDER, at }));

  test('isEngineReady: false while a live holder has the lock, true once it is released', () => {
    writePrepared(dir);
    holdLock();
    expect(ep.isEngineReady({ env: ON, deps: { engineFolders: () => [dir] } })).toBe(false);
    fs.rmSync(lockFile);
    expect(ep.isEngineReady({ env: ON, deps: { engineFolders: () => [dir] } })).toBe(true);
  });

  test('a stale lock does not block readiness (too old, or its holder gone)', async () => {
    writePrepared(dir);
    holdLock(Date.now() - STALE_MS - 1000);
    expect(ep.isEngineReady({ env: ON, deps: { engineFolders: () => [dir] } })).toBe(true);
    process.kill.mockImplementation(() => { throw Object.assign(new Error('gone'), { code: 'ESRCH' }); });
    holdLock();
    expect(ep.isEngineReady({ env: ON, deps: { engineFolders: () => [dir] } })).toBe(true);
    const { deps, calls, notify } = rig();
    expect(await ep.prepareEngine({ notify, env: ON, deps })).toEqual({ state: 'ready', folders: [dir] });
    expect(calls.notify).toEqual([]);
    expect(fs.existsSync(lockFile)).toBe(true); // read only: the stale lock is left for acquireRepairLock to take over
  });

  test('isEngineReady never writes: the lock check reads through the injected fs only', () => {
    writePrepared(dir);
    holdLock();
    const model = { ...fs, writeFileSync: jest.fn(), rmSync: jest.fn(), unlinkSync: jest.fn(), mkdirSync: jest.fn(), openSync: jest.fn() };
    expect(ep.isEngineReady({ env: ON, deps: { engineFolders: () => [dir], fs: model, isFolderWritable: () => true } })).toBe(false);
    for (const m of ['writeFileSync', 'rmSync', 'unlinkSync', 'mkdirSync', 'openSync']) { expect([m, model[m].mock.calls]).toEqual([m, []]); }
    expect(JSON.parse(fs.readFileSync(lockFile, 'utf8')).pid).toBe(HOLDER);
  });

  test('prepareEngine: WAIT, and not ready until the holder lets go; then the folder is checked again and no npm runs', async () => {
    writePrepared(dir);
    holdLock();
    const order = [];
    let tries = 0;
    const acquire = jest.fn(() => {
      tries += 1;
      order.push(`acquire ${tries}`);
      if (tries <= 2) { throw eexist(); }
      fs.rmSync(lockFile); // the holder released it; this run takes it
      return { release: () => { order.push('release'); } };
    });
    const { deps, calls, notify } = rig({ acquire });
    const r = await ep.prepareEngine({ notify, env: ON, deps });
    order.push(`returned ${r.state}`);
    expect(r).toEqual({ state: 'ready', folders: [dir] });
    expect(calls.notify).toEqual([ep.LINES.WAIT(dir)]);
    expect(order).toEqual(['acquire 1', 'acquire 2', 'acquire 3', 'release', 'returned ready']);
    expect(acquire).toHaveBeenCalledWith({ pkgDir: lockKeyOf(dir), beatMs: 30000 }); // B-ENG-10 (b): engine-prepare-lock.js :: BEAT_MS
    expect(calls.spawn).toEqual([]);
  });

  // L2 (pre-merge): a lock file with this process's pid that this process does not hold (its release failed to remove
  // it) is not another amicus preparing the folder; without L2 every engine start would wait up to 300 s on it.
  test('L2: a lock this process left behind while idle does not block readiness: ready, no WAIT, no npm', async () => {
    writePrepared(dir);
    fs.writeFileSync(lockFile, JSON.stringify({ pid: process.pid, at: Date.now() }));
    expect(ep.isEngineReady({ env: ON, deps: { engineFolders: () => [dir] } })).toBe(true);
    const { deps, calls, notify } = rig();
    expect(await ep.prepareEngine({ notify, env: ON, deps })).toEqual({ state: 'ready', folders: [dir] });
    expect(calls.notify).toEqual([]);
    expect(calls.spawn).toEqual([]);
  });

  test('L2: while this process prepares the folder its own lock is live; the file its release failed to remove is not', async () => {
    const { isLockLive } = require('../../src/utils/engine-prepare-lock');
    // acquireRepairLock's stand-in: the real lock file with this pid; its release leaves the file (an rmSync that failed)
    const acquire = ({ pkgDir }) => {
      fs.writeFileSync(lockPathFor(pkgDir), JSON.stringify({ pid: process.pid, at: Date.now() }));
      return { release: () => {} };
    };
    const { deps, calls, notify } = rig({ acquire });
    let during;
    const spawn = deps.spawn;
    deps.spawn = (...args) => { during = isLockLive(dir); return spawn(...args); };
    expect((await ep.prepareEngine({ notify, env: ON, deps })).state).toBe('prepared');
    expect(during).toBe(true);
    expect(fs.existsSync(lockFile)).toBe(true);
    expect(isLockLive(dir)).toBe(false);
    expect(ep.isEngineReady({ env: ON, deps: { engineFolders: () => [dir] } })).toBe(true);
    expect((await ep.prepareEngine({ notify, env: ON, deps: rig().deps })).state).toBe('ready');
    expect(calls.notify).toEqual([ep.LINES.START(dir), ep.LINES.DONE(1)]);
  });

  // R-L2 follow-up: a lock file with this process's pid on a folder this process does not hold (its release failed to
  // remove it) is taken over at once by takeFolderLock: without it this run would wait on itself until the deadline.
  test('L2: a lock this process left behind on an unprepared folder is taken over at once: no WAIT, no sleep, START and DONE', async () => {
    fs.writeFileSync(lockFile, JSON.stringify({ pid: process.pid, at: Date.now() }));
    let t = 1000;
    const { deps, calls, notify } = rig({ acquire: acquireRepairLock });
    deps.now = () => t;
    deps.sleep = jest.fn(async (ms) => { t += ms; });
    expect((await ep.prepareEngine({ notify, env: ON, deps })).state).toBe('prepared');
    expect(calls.notify).toEqual([ep.LINES.START(dir), ep.LINES.DONE(1)]);
    expect(deps.sleep).not.toHaveBeenCalled();
    expect(calls.spawn).toHaveLength(1);
    expect(fs.existsSync(lockFile)).toBe(false); // this run's own lock, released
  });

  // R7.1: no WAIT line ("another amicus…" would be false: the lock is this process's own) and no wait on itself.
  test('L2: a leftover lock this process cannot remove: FAILED at once with a true cause, no WAIT, no sleep, no npm, no record', async () => {
    fs.writeFileSync(lockFile, JSON.stringify({ pid: process.pid, at: Date.now() }));
    let t = 1000;
    const { deps, calls, notify } = rig({ acquire: acquireRepairLock });
    deps.now = () => t;
    deps.sleep = jest.fn(async (ms) => { t += ms; });
    deps.fs = { ...fs, rmSync: (p, o) => { if (p === lockFile) { throw Object.assign(new Error('busy'), { code: 'EPERM' }); } return fs.rmSync(p, o); } };
    const cause = `the lock this amicus left behind for ${dir} could not be removed (${lockFile}: EPERM)`;
    expect(await ep.prepareEngine({ notify, env: ON, deps })).toEqual({ state: 'failed', ms: 0, cause, folders: [dir] });
    expect(calls.notify).toEqual([ep.LINES.FAILED(cause)]);
    expect(deps.sleep).not.toHaveBeenCalled();
    expect(calls.spawn).toEqual([]);
    expect(fs.existsSync(failureFile())).toBe(false);
  });

  test('L2: a foreign live holder is still waited for: WAIT, and npm only once it lets go', async () => {
    holdLock();
    let t = 1000;
    const { deps, calls, notify } = rig({ acquire: acquireRepairLock });
    deps.now = () => t;
    deps.sleep = jest.fn(async (ms) => { t += ms; if (t >= 31000) { fs.rmSync(lockFile, { force: true }); } }); // it lets go 30 s later
    expect((await ep.prepareEngine({ notify, env: ON, deps })).state).toBe('prepared');
    expect(calls.notify).toEqual([ep.LINES.WAIT(dir), ep.LINES.START(dir), ep.LINES.DONE(30)]);
    expect(deps.sleep).toHaveBeenCalledTimes(30);
    expect(calls.spawn).toHaveLength(1);
  });

  // R2 (ruling): a process that waited the whole limit on ANOTHER process's lock never ran npm. It says FAILED but writes
  // no 24-hour record: the holder records its own outcome. The real acquireRepairLock meets the holder's real lock file.
  test('R2: a live foreign holder for the whole limit: WAIT, then FAILED with the waiter\'s cause, and no failure record', async () => {
    holdLock();
    let t = 1000;
    const { deps, calls, notify } = rig({ acquire: acquireRepairLock });
    deps.now = () => t;
    deps.sleep = async (ms) => { t += ms; };
    const cause = `another amicus was still preparing ${dir} when this preparation's 300 s ran out`;
    expect(await ep.prepareEngine({ notify, env: ON, deps })).toEqual({ state: 'failed', ms: ep.PREPARE_TIMEOUT_MS, cause, folders: [dir] });
    expect(calls.notify).toEqual([ep.LINES.WAIT(dir), ep.LINES.FAILED(cause)]);
    expect(fs.existsSync(failureFile())).toBe(false);
    expect(calls.spawn).toEqual([]);
    expect(ep.preparationState({ env: ON })).toMatchObject({ state: 'failed', line: ep.LINES.FAILED(cause) });
    expect(JSON.parse(fs.readFileSync(lockFile, 'utf8')).pid).toBe(HOLDER); // the holder's lock, untouched
  });

  // R12 (council finding C1): at the deadline a folder that looks prepared while its live holder still has the lock is
  // not prepared (K1). The old rule read it ready and cleared the failure record while the holder's npm still ran.
  // B-ENG-10 (a): it passes the engine's own skip test, so the engine will not install there: UNFINISHED, not FAILED.
  test('R12: a live holder past the deadline on a folder that looks prepared: UNFINISHED with the waiter\'s cause, not ready, the record kept', async () => {
    writePrepared(dir);
    holdLock();
    let t = Date.now();
    const rec = { at: t - 1000, cause: 'offline', folder: dir };
    fs.mkdirSync(getConfigDir(), { recursive: true });
    fs.writeFileSync(failureFile(), JSON.stringify(rec));
    const { deps, calls, notify } = rig({ acquire: acquireRepairLock });
    deps.now = () => t;
    deps.sleep = async (ms) => { t += ms; };
    const cause = `another amicus was still preparing ${dir} when this preparation's 300 s ran out`;
    expect(await ep.prepareEngine({ notify, env: ON, deps })).toEqual({ state: 'failed', ms: ep.PREPARE_TIMEOUT_MS, cause, folders: [dir] });
    expect(calls.notify).toEqual([ep.LINES.WAIT(dir), ep.LINES.UNFINISHED(cause, dir)]);
    expect(calls.spawn).toEqual([]);
    expect(JSON.parse(fs.readFileSync(failureFile(), 'utf8'))).toEqual(rec); // neither cleared nor rewritten
    expect(ep.preparationState({ env: ON }).state).toBe('failed');
  });

  test('prepareEngine: a holder that leaves the folder unprepared: WAIT, then this run installs it', async () => {
    writePrepared(dir);
    holdLock();
    let tries = 0;
    const acquire = () => {
      tries += 1;
      if (tries <= 1) { throw eexist(); }
      fs.rmSync(path.join(dir, 'node_modules'), { recursive: true, force: true }); // its npm was stopped part-way
      fs.rmSync(lockFile);
      return { release: () => {} };
    };
    const { deps, calls, notify } = rig({ acquire });
    expect((await ep.prepareEngine({ notify, env: ON, deps })).state).toBe('prepared');
    expect(calls.notify).toEqual([ep.LINES.WAIT(dir), ep.LINES.START(dir), ep.LINES.DONE(1)]);
    expect(calls.spawn).toHaveLength(1);
  });
});

/**
 * r1 D3: one folder that fails does not stop the others. A run tries every pending folder; a failure (not a stop) is
 * kept and the next folder is tried; the run's result is still the first failure (same line, same fail path), and the
 * folders that succeeded are prepared. The record keeps { at, cause, folder } of the first recorded failure and gains
 * `folders`; inside the 24 h only those folders are skipped, and the record keeps every folder this run skipped for it,
 * so two failing folders are never retried in turn. Two folders, [dir, second]; npm is the rig's fake, per folder.
 */
describe('one folder that fails does not stop the others (r1 D3)', () => {
  const HOUR = 3600000;
  let second;
  beforeEach(() => { second = path.join(tmp, 'second'); });
  const writeRecord = (rec) => {
    fs.mkdirSync(getConfigDir(), { recursive: true });
    fs.writeFileSync(failureFile(), JSON.stringify(rec));
  };
  const stored = () => JSON.parse(fs.readFileSync(failureFile(), 'utf8'));
  const cwds = (calls) => calls.spawn.map((s) => s.opts.cwd);
  const causeOf = (f) => `npm exited with code 1: npm ERR! ${path.basename(f)}`;
  const readyAlone = (f) => ep.isEngineReady({ env: ON, deps: { engineFolders: () => [f] } });

  /** [dir, second]. npm in a folder of `failing` exits 1 (causeOf), in one of `stopping` ends on SIGINT; elsewhere it succeeds. */
  function two({ failing = [], stopping = [] } = {}) {
    const r = rig();
    r.deps.engineFolders = () => [dir, second];
    const succeed = r.deps.spawn;
    r.deps.spawn = (cmd, args, opts) => {
      if (!failing.includes(opts.cwd) && !stopping.includes(opts.cwd)) { return succeed(cmd, args, opts); }
      r.calls.spawn.push({ cmd, args, opts });
      const child = new EventEmitter();
      child.pid = 9100 + r.calls.spawn.length;
      child.stderr = new EventEmitter();
      process.nextTick(() => {
        if (stopping.includes(opts.cwd)) { child.emit('close', null, 'SIGINT'); return; }
        child.stderr.emit('data', Buffer.from(`npm ERR! ${path.basename(opts.cwd)}\n`));
        child.emit('close', 1, null);
      });
      return child;
    };
    return r;
  }

  test('the first folder refused, the second healthy: npm runs for the second, which ends prepared; REFUSED names the first; folders is [first]', async () => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'package.json'), '{');
    const cause = `the folder's package.json (${path.join(dir, 'package.json')}) is not valid JSON`;
    const { deps, calls, notify } = two();
    expect(await ep.prepareEngine({ notify, env: ON, deps })).toEqual({ state: 'failed', ms: expect.any(Number), cause, folders: [dir, second] });
    expect(cwds(calls)).toEqual([second]);
    expect(calls.notify).toEqual([ep.LINES.START(dir), ep.LINES.START(second), ep.LINES.REFUSED(cause)]);
    expect(readyAlone(second)).toBe(true);
    expect(readyAlone(dir)).toBe(false);
    expect(stored()).toEqual({ at: expect.any(Number), cause, folder: dir, folders: [dir] });
  });

  test('the first folder\'s npm failing, the second healthy: the second ends prepared; FAILED names the first; folders is [first]', async () => {
    const { deps, calls, notify } = two({ failing: [dir] });
    const cause = causeOf(dir);
    expect(await ep.prepareEngine({ notify, env: ON, deps })).toEqual({ state: 'failed', ms: expect.any(Number), cause, folders: [dir, second] });
    expect(cwds(calls)).toEqual([dir, second]);
    expect(calls.notify).toEqual([ep.LINES.START(dir), ep.LINES.START(second), ep.LINES.FAILED(cause)]);
    expect(ep.preparationState({ env: ON }).line).toBe(ep.LINES.FAILED(cause));
    expect(readyAlone(second)).toBe(true);
    expect(stored()).toEqual({ at: expect.any(Number), cause, folder: dir, folders: [dir] });
  });

  test('inside the 24 h, a run with both pending skips the recorded first folder and prepares the second; the record stays', async () => {
    const rec = { at: Date.now() - HOUR, cause: 'offline', folder: dir, folders: [dir] };
    writeRecord(rec);
    const { when } = ep.readFailureRecord();
    const { deps, calls, notify } = two();
    expect(await ep.prepareEngine({ notify, env: ON, deps })).toEqual({ state: 'skipped', cause: 'offline', folders: [dir, second] });
    expect(cwds(calls)).toEqual([second]);
    expect(calls.notify).toEqual([ep.LINES.START(second), ep.LINES.SKIPPED(when, 'offline')]);
    expect(readyAlone(second)).toBe(true);
    expect(stored()).toEqual(rec); // the first is still backed off
  });

  test('inside the 24 h, a run where both folders are recorded skips as before: one SKIPPED, no npm', async () => {
    const rec = { at: Date.now() - HOUR, cause: 'offline', folder: dir, folders: [dir, second] };
    writeRecord(rec);
    const { when } = ep.readFailureRecord();
    const { deps, calls, notify } = two();
    expect(await ep.prepareEngine({ notify, env: ON, deps })).toEqual({ state: 'skipped', cause: 'offline', folders: [dir, second] });
    expect(calls.spawn).toEqual([]);
    expect(calls.notify).toEqual([ep.LINES.SKIPPED(when, 'offline')]);
    expect(stored()).toEqual(rec);
  });

  test('inside the 24 h, an old record with no folders still backs off its folder', async () => {
    const rec = { at: Date.now() - HOUR, cause: 'offline', folder: dir };
    writeRecord(rec);
    const { deps, calls, notify } = two();
    expect((await ep.prepareEngine({ notify, env: ON, deps })).state).toBe('skipped');
    expect(cwds(calls)).toEqual([second]);
    expect(stored()).toEqual(rec);
  });

  test('the record names the folder through a link: still that folder (matched by its lock key)', async () => {
    fs.mkdirSync(dir, { recursive: true });
    const link = path.join(tmp, 'link-to-opencode');
    fs.symlinkSync(dir, link, process.platform === 'win32' ? 'junction' : 'dir');
    writeRecord({ at: Date.now() - HOUR, cause: 'offline', folder: link, folders: [link] });
    const { deps, calls, notify } = two();
    expect((await ep.prepareEngine({ notify, env: ON, deps })).state).toBe('skipped');
    expect(cwds(calls)).toEqual([second]);
  });

  test('no ping-pong: two folders that both fail are both recorded, and neither is retried inside the 24 h', async () => {
    const first = two({ failing: [dir, second] });
    expect(await ep.prepareEngine({ notify: first.notify, env: ON, deps: first.deps })).toMatchObject({ state: 'failed', cause: causeOf(dir) });
    expect(first.calls.notify).toEqual([ep.LINES.START(dir), ep.LINES.START(second), ep.LINES.FAILED(causeOf(dir))]);
    expect(stored()).toEqual({ at: expect.any(Number), cause: causeOf(dir), folder: dir, folders: [dir, second] });
    ep._resetForTests(); // a later process
    const later = two({ failing: [dir, second] });
    expect((await ep.prepareEngine({ notify: later.notify, env: ON, deps: later.deps })).state).toBe('skipped');
    expect(later.calls.spawn).toEqual([]);
  });

  test('no ping-pong across runs: a run inside the back-off whose other folder fails keeps the skipped folder in its record', async () => {
    const before = Date.now();
    writeRecord({ at: before - HOUR, cause: 'offline', folder: dir, folders: [dir] });
    const run = two({ failing: [second] });
    expect(await ep.prepareEngine({ notify: run.notify, env: ON, deps: run.deps })).toMatchObject({ state: 'failed', cause: causeOf(second) });
    expect(cwds(run.calls)).toEqual([second]);
    // this run's first failure, dated now (the back-off starts again), and the folder it skipped kept
    expect(stored()).toEqual({ at: expect.any(Number), cause: causeOf(second), folder: second, folders: [second, dir] });
    expect(stored().at).toBeGreaterThanOrEqual(before);
    ep._resetForTests();
    const later = two();
    expect((await ep.prepareEngine({ notify: later.notify, env: ON, deps: later.deps })).state).toBe('skipped');
    expect(later.calls.spawn).toEqual([]);
  });

  test('a stop after another folder failed ends the run there, and the earlier failure is still said and recorded', async () => {
    const { deps, calls, notify } = two({ failing: [dir], stopping: [second] });
    expect(await ep.prepareEngine({ notify, env: ON, deps })).toEqual({ state: 'failed', ms: expect.any(Number), cause: causeOf(dir), folders: [dir, second] });
    expect(calls.notify).toEqual([ep.LINES.START(dir), ep.LINES.START(second), ep.LINES.FAILED(causeOf(dir))]);
    expect(stored()).toEqual({ at: expect.any(Number), cause: causeOf(dir), folder: dir, folders: [dir] });
  });

  test('a stop on the first folder still ends the run at once: the second is not tried, nothing is said or recorded', async () => {
    const { deps, calls, notify } = two({ stopping: [dir] });
    expect((await ep.prepareEngine({ notify, env: ON, deps })).state).toBe('failed');
    expect(cwds(calls)).toEqual([dir]);
    expect(calls.notify).toEqual([ep.LINES.START(dir)]);
    expect(fs.existsSync(failureFile())).toBe(false);
  });

  test('the engine version unread: FAILED, and the record names every folder the run would have tried', async () => {
    const { deps, calls, notify } = two();
    deps.installedEngineVersion = () => undefined;
    deps.declaredVersion = 'latest';
    expect(await ep.prepareEngine({ notify, env: ON, deps })).toMatchObject({ state: 'failed', cause: 'the engine version could not be read' });
    expect(calls.spawn).toEqual([]);
    expect(stored().folders).toEqual([dir, second]);
    ep._resetForTests();
    const later = two();
    expect((await ep.prepareEngine({ notify: later.notify, env: ON, deps: later.deps })).state).toBe('skipped');
    expect(later.calls.spawn).toEqual([]);
  });

  // Ruling (r.skipped): prepareFolder reads the record again once it holds the folder's lock (another amicus may have
  // failed on it while this run waited). It skips the folder only when that record names it, as prepare does.
  test('a record another amicus wrote while this run waited, naming another folder, does not stop this one', async () => {
    const elsewhere = path.join(tmp, 'elsewhere');
    let tries = 0;
    const acquire = () => {
      tries += 1;
      if (tries === 2) { writeRecord({ at: Date.now(), cause: 'offline', folder: elsewhere, folders: [elsewhere] }); }
      if (tries <= 2) { throw eexist(); }
      return { release: () => {} };
    };
    const { deps, calls, notify } = rig({ acquire });
    expect((await ep.prepareEngine({ notify, env: ON, deps })).state).toBe('prepared');
    expect(calls.notify).toEqual([ep.LINES.WAIT(dir), ep.LINES.START(dir), ep.LINES.DONE(1)]);
  });
});

describe('readFailureRecord', () => {
  const write = (text) => { fs.mkdirSync(getConfigDir(), { recursive: true }); fs.writeFileSync(failureFile(), text); };

  test('none, unreadable or invalid: null, never a throw', () => {
    expect(ep.readFailureRecord()).toBeNull();
    for (const text of ['{', 'null', '[]', '{"at":"x","cause":"c","folder":"f"}', '{"at":1,"cause":2,"folder":"f"}', '{"at":1e300,"cause":"c","folder":"f"}']) {
      write(text);
      expect(ep.readFailureRecord()).toBeNull();
    }
  });

  test('a record dated after now is not believed', () => {
    write(JSON.stringify({ at: 2000, cause: 'c', folder: 'f' }));
    expect(ep.readFailureRecord({ now: () => 1000 })).toBeNull();
    expect(ep.readFailureRecord({ now: () => 3000 })).toEqual({ at: 2000, cause: 'c', folder: 'f', folders: ['f'], when: '1970-01-01 00:00 UTC' });
  });

  test('when is YYYY-MM-DD HH:MM UTC, and a hostile cause comes back as one clean line', () => {
    const at = Date.UTC(2026, 11, 12, 9, 30, 59);
    write(JSON.stringify({ at, cause: '\u001b[31mred\u0007\nsecond line', folder: dir }));
    expect(ep.readFailureRecord({ now: () => at + 1 })).toEqual({ at, cause: 'red second line', folder: dir, folders: [dir], when: '2026-12-12 09:30 UTC' });
  });

  // r1 D3: `folders` are the folders the record backs off, as written (paths are matched, never shown, so never collapsed)
  test('folders: as written; a record without a valid folders list reads as [folder]', () => {
    const odd = path.join(tmp, 'two  spaces ');
    write(JSON.stringify({ at: 1000, cause: 'c', folder: dir, folders: [dir, odd] }));
    expect(ep.readFailureRecord({ now: () => 2000 }).folders).toEqual([dir, odd]);
    for (const folders of [undefined, null, 'x', [], [dir, 2], {}]) {
      write(JSON.stringify({ at: 1000, cause: 'c', folder: dir, folders }));
      expect(ep.readFailureRecord({ now: () => 2000 }).folders).toEqual([dir]);
    }
  });
});
