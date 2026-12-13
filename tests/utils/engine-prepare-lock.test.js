// tests/utils/engine-prepare-lock.test.js
'use strict';

/**
 * src/utils/engine-prepare-lock.js :: isLockLive (K1, council round 3): the read-only check that a live process holds
 * a folder's preparation lock. The lock files are in the OS temp folder (engine-lock.js :: lockPathFor), keyed by a
 * temp folder of this test, and removed after each test. No real signal is sent: the holder's liveness probe
 * (process.kill(pid, 0) in engine-lock.js :: isStaleLock) is mocked.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { isLockLive, lockKey } = require('../../src/utils/engine-prepare-lock');
const { lockPathFor, STALE_MS, CREATE_GRACE_MS, acquireRepairLock } = require('../../src/utils/engine-lock');

const HOLDER = 424242; // never this process: its liveness comes from the process.kill mock only
let tmp;
let folder;
let lockFile;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-prepare-lock-'));
  folder = path.join(tmp, 'opencode');
  lockFile = lockPathFor(lockKey(folder));
});
afterEach(() => {
  jest.restoreAllMocks();
  fs.rmSync(lockFile, { force: true });
  fs.rmSync(tmp, { recursive: true, force: true });
});

/** The holder answers the liveness probe as alive (no throw), gone (ESRCH) or alive but not ours (EPERM). */
function holder(answer) {
  return jest.spyOn(process, 'kill').mockImplementation((pid, sig) => {
    if (pid !== HOLDER || sig !== 0) { throw new Error(`unexpected kill ${pid} ${sig}`); }
    if (answer === 'alive') { return true; }
    throw Object.assign(new Error(answer), { code: answer });
  });
}

const writeLock = (meta) => fs.writeFileSync(lockFile, typeof meta === 'string' ? meta : JSON.stringify(meta));

describe('isLockLive (K1)', () => {
  test('no lock file: false', () => {
    expect(isLockLive(folder)).toBe(false);
  });

  test('a recent lock whose holder is alive (or alive but not ours, EPERM): true', () => {
    writeLock({ pid: HOLDER, at: Date.now() });
    holder('alive');
    expect(isLockLive(folder)).toBe(true);
    jest.restoreAllMocks();
    holder('EPERM');
    expect(isLockLive(folder)).toBe(true);
  });

  test('a stale lock is not live: too old, its holder gone, or an empty lock left long ago', () => {
    writeLock({ pid: HOLDER, at: Date.now() - STALE_MS - 1000 });
    holder('alive');
    expect(isLockLive(folder)).toBe(false);
    jest.restoreAllMocks();
    writeLock({ pid: HOLDER, at: Date.now() });
    holder('ESRCH');
    expect(isLockLive(folder)).toBe(false);
    writeLock('');
    const old = new Date(Date.now() - CREATE_GRACE_MS - 60000);
    fs.utimesSync(lockFile, old, old);
    expect(isLockLive(folder)).toBe(false);
  });

  test('a lock being created (empty, within the grace) is live, as acquireRepairLock counts it', () => {
    writeLock('');
    expect(isLockLive(folder)).toBe(true);
  });

  test('the key is the lock\'s own: lower-cased on win32, so another spelling of the folder finds the same lock', () => {
    const upper = folder.toUpperCase();
    const file = lockPathFor(upper.toLowerCase());
    const reads = [];
    const model = {
      existsSync: (p) => { reads.push(p); return p === file; },
      readFileSync: (p) => { reads.push(p); return JSON.stringify({ pid: HOLDER, at: Date.now() }); },
      statSync: (p) => { throw Object.assign(new Error(`unexpected stat ${p}`), { code: 'ENOENT' }); },
    };
    holder('alive');
    expect(isLockLive(upper, { fs: model, platform: 'win32' })).toBe(true);
    expect(reads[0]).toBe(file);
    expect(new Set(reads)).toEqual(new Set([file])); // every read is that one lock file
    expect(isLockLive(upper, { fs: model, platform: 'linux' })).toBe(false); // POSIX: case is kept, another key
  });

  test('read-only: it never creates, writes or removes the lock (every fs call goes through the injected fs)', () => {
    writeLock({ pid: HOLDER, at: Date.now() });
    holder('alive');
    const used = new Set();
    const model = new Proxy(fs, { get(target, key) { used.add(key); return target[key]; } });
    expect(isLockLive(folder, { fs: model })).toBe(true);
    writeLock({ pid: HOLDER, at: Date.now() - STALE_MS - 1000 });
    expect(isLockLive(folder, { fs: model })).toBe(false);
    fs.rmSync(lockFile, { force: true });
    expect(isLockLive(folder, { fs: model })).toBe(false);
    expect([...used].sort()).toEqual(['existsSync', 'readFileSync']);
  });

  test('never throws: a file system that throws counts as no live holder', () => {
    const model = { existsSync: () => { throw new Error('EIO'); } };
    expect(isLockLive(folder, { fs: model })).toBe(false);
  });
});

/**
 * takeLock (moved here from engine-prepare.js): the wait for a folder's lock ends at the preparation's one deadline
 * (ctx.deadline, engine-prepare.js :: context), never at a fresh limit of its own. The branches at the deadline: the
 * holder prepared the folder and let go at the last moment, it still holds the lock over a folder that looks prepared
 * (R12), or the folder is unprepared. The clock and the sleep are injected; the lock is a seam that is always busy, so
 * no lock file is made, and whether a live process holds it is the injected ctx.isLockLive.
 */
describe('takeLock: the wait ends at the preparation\'s deadline', () => {
  const { takeLock } = require('../../src/utils/engine-prepare-lock');
  const T0 = 2000000;
  const waiterCause = (f) => `another amicus was still preparing ${f} when this preparation's 300 s ran out`;
  /** A wait that begins 100 s into the preparation, so 200 s remain. `live`: a live process holds the lock at the end. */
  function waiting({ prepared, live = true }) {
    let t = T0;
    const ctx = {
      started: T0 - 100000,
      deadline: T0 - 100000 + 300000,
      now: () => t,
      sleep: jest.fn(async (ms) => { t += ms; }),
      controller: new AbortController(),
      acquire: jest.fn(() => { throw Object.assign(new Error('held'), { code: 'EEXIST' }); }),
      deps: {},
      isPrepared: jest.fn(() => prepared),
      isLockLive: jest.fn(() => live),
    };
    return { ctx, onWait: jest.fn(), clock: () => t };
  }

  // R12 (council finding C1): this changed. The old rule returned `prepared` on isPrepared alone, though the last try
  // had just met a live holder; a folder can look prepared before that holder's npm finishes (K1), as preparedNow knows.
  test('the deadline reached with the folder looking prepared while a live process still holds its lock: the waiter\'s cause, not prepared (R12, K1)', async () => {
    const { ctx, onWait, clock } = waiting({ prepared: true, live: true });
    expect(await takeLock(ctx, folder, onWait)).toEqual({ error: waiterCause(folder), noRecord: true });
    expect(clock()).toBe(ctx.deadline);
    expect(onWait).toHaveBeenCalledTimes(1);
    expect(ctx.isLockLive.mock.calls).toEqual([[folder]]);
  });

  test('the deadline reached with the folder prepared and no live holder left (it finished at the last moment): prepared (R12)', async () => {
    const { ctx, onWait, clock } = waiting({ prepared: true, live: false });
    expect(await takeLock(ctx, folder, onWait)).toEqual({ prepared: true });
    expect(clock()).toBe(ctx.deadline);
    expect(onWait).toHaveBeenCalledTimes(1);
    expect(ctx.isPrepared.mock.calls).toEqual([[folder, { fs: undefined }]]); // asked once, at the deadline
    expect(ctx.isLockLive.mock.calls).toEqual([[folder]]);
  });

  test('the deadline reached with the folder still unprepared: the waiter\'s cause, which names the limit, not a waited time, and is not recorded (R2, R4)', async () => {
    const { ctx, onWait, clock } = waiting({ prepared: false });
    // R4: the wait was only the 200 s left of the preparation's 300 s, so the cause names the limit that ran out.
    // `noRecord`: engine-prepare.js :: fail writes no record for it; the holder records its own outcome (R2).
    expect(await takeLock(ctx, folder, onWait)).toEqual({ error: waiterCause(folder), noRecord: true });
    expect(clock()).toBe(ctx.deadline);
    expect(ctx.acquire).toHaveBeenCalledTimes(201); // at the start, then once a second to the deadline
    expect(onWait).toHaveBeenCalledTimes(1);
  });

  // R6 with an injected clock; since R13 the production clock (engine-prepare.js :: context) never goes back at all.
  test('a wall clock that jumps back an hour during the wait never makes it longer than the time left when it began (R6)', async () => {
    const { ctx, onWait } = waiting({ prepared: false });
    const now = ctx.now;
    let back = 0;
    ctx.now = () => now() - back;
    const acquire = ctx.acquire;
    ctx.acquire = jest.fn((o) => { if (ctx.acquire.mock.calls.length === 2) { back = 3600000; } return acquire(o); });
    expect(await takeLock(ctx, folder, onWait)).toMatchObject({ error: expect.stringContaining('another amicus was still preparing') });
    const slept = ctx.sleep.mock.calls.reduce((sum, [ms]) => sum + ms, 0);
    expect(slept).toBe(200000); // the 200 s left at the start, not 200 s plus the hour the clock went back
  });
});

/**
 * L2 (pre-merge): this process's own lock never makes a folder look "being prepared" unless this process holds it
 * right now. A lock file with this process's pid that it does not hold is one it failed to remove (the release
 * swallows a failed rmSync); isStaleLock alone would call it live for up to STALE_MS, because its pid is alive.
 * The liveness probe is mocked (signal 0 only, any pid alive): no real signal is sent.
 */
describe('isLockLive and this process\'s own lock (L2)', () => {
  const { takeFolderLock, _resetForTests } = require('../../src/utils/engine-prepare-lock');
  let probes;
  beforeEach(() => {
    probes = [];
    jest.spyOn(process, 'kill').mockImplementation((pid, sig) => {
      if (sig !== 0) { throw new Error(`unexpected kill ${pid} ${sig}`); }
      probes.push(pid);
      return true;
    });
  });
  afterEach(() => { _resetForTests(); });
  /** acquireRepairLock's stand-in: writes the lock file with this pid; its release leaves it (an rmSync that failed). */
  const acquireLeaving = ({ pkgDir }) => {
    fs.writeFileSync(lockPathFor(pkgDir), JSON.stringify({ pid: process.pid, at: Date.now() }));
    return { release: () => {} };
  };

  test('a lock with this process\'s pid that this process does not hold: not live, and no liveness probe', () => {
    writeLock({ pid: process.pid, at: Date.now() });
    expect(isLockLive(folder)).toBe(false);
    expect(probes).toEqual([]);
  });

  test('while this process holds the folder\'s lock (takeFolderLock) it is live; once released, the file it left is not', () => {
    const release = takeFolderLock(acquireLeaving, folder);
    expect(isLockLive(folder)).toBe(true);
    release();
    expect(fs.existsSync(lockFile)).toBe(true);
    expect(isLockLive(folder)).toBe(false);
  });

  test('holding one folder\'s lock does not make a lock this process left on another folder live', () => {
    const other = path.join(tmp, 'other');
    const otherFile = lockPathFor(lockKey(other));
    try {
      fs.writeFileSync(otherFile, JSON.stringify({ pid: process.pid, at: Date.now() }));
      const release = takeFolderLock(acquireLeaving, folder);
      expect(isLockLive(other)).toBe(false);
      expect(isLockLive(folder)).toBe(true);
      release();
    } finally {
      fs.rmSync(otherFile, { force: true });
    }
  });

  test('a foreign live pid is live, as before, whatever this process holds', () => {
    writeLock({ pid: HOLDER, at: Date.now() });
    expect(isLockLive(folder)).toBe(true);
    expect(probes).toEqual([HOLDER]);
  });

  // R-L2 follow-up: the real acquireRepairLock counts a lock with this process's (live) pid as held, so without a
  // takeover this process would wait on its own leftover until the preparation's deadline.
  const codeOf = (fn) => { try { fn(); return 'no throw'; } catch (err) { return err.code; } };

  test('takeFolderLock takes over a lock this process left behind (its pid, not held) at once: a fresh lock, live while held', () => {
    const at = Date.now() - 60000;
    writeLock({ pid: process.pid, at });
    const release = takeFolderLock(acquireRepairLock, folder);
    const meta = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
    expect(meta.pid).toBe(process.pid);
    expect(meta.at).toBeGreaterThan(at); // this run's own lock, not the leftover
    expect(isLockLive(folder)).toBe(true);
    release();
    expect(fs.existsSync(lockFile)).toBe(false);
  });

  // R7.1: if the leftover cannot be removed, the second acquire would say EEXIST and the caller would wait on itself.
  test('takeFolderLock: a leftover lock this process cannot remove fails at once, naming the folder, the lock file and the error', () => {
    writeLock({ pid: process.pid, at: Date.now() });
    const model = { ...fs, rmSync: (p, o) => { if (p === lockFile) { throw Object.assign(new Error('busy'), { code: 'EPERM' }); } return fs.rmSync(p, o); } };
    let thrown;
    try { takeFolderLock(acquireRepairLock, folder, undefined, { fs: model }); } catch (err) { thrown = err; }
    expect(thrown.code).toBe('ELEFTBEHIND');
    expect(thrown.message).toBe(`the lock this amicus left behind for ${folder} could not be removed (${lockFile}: EPERM)`);
    expect(JSON.parse(fs.readFileSync(lockFile, 'utf8')).pid).toBe(process.pid); // still there, and not held
    expect(isLockLive(folder)).toBe(false);
  });

  test('takeFolderLock never takes over a foreign live holder\'s lock, nor one this process holds right now', () => {
    writeLock({ pid: HOLDER, at: Date.now() });
    expect(codeOf(() => takeFolderLock(acquireRepairLock, folder))).toBe('EEXIST');
    expect(JSON.parse(fs.readFileSync(lockFile, 'utf8')).pid).toBe(HOLDER); // untouched
    fs.rmSync(lockFile);
    const release = takeFolderLock(acquireRepairLock, folder);
    const held = fs.readFileSync(lockFile, 'utf8');
    expect(codeOf(() => takeFolderLock(acquireRepairLock, folder))).toBe('EEXIST');
    expect(fs.readFileSync(lockFile, 'utf8')).toBe(held); // still the lock this process holds
    release();
  });

  test('takeFolderLock: the key is lockKey\'s, an acquire that throws is passed on, and the release runs once and never throws', () => {
    const acquire = jest.fn(() => ({ release: jest.fn(() => { throw new Error('EPERM'); }) }));
    const release = takeFolderLock(acquire, 'C:\\Users\\X\\OpenCode', 'win32');
    expect(acquire).toHaveBeenCalledWith({ pkgDir: 'c:\\users\\x\\opencode' });
    expect(() => release()).not.toThrow();
    release();
    expect(acquire.mock.results[0].value.release).toHaveBeenCalledTimes(1);
    const busy = () => { throw Object.assign(new Error('held'), { code: 'EEXIST' }); };
    expect(() => takeFolderLock(busy, folder)).toThrow('held');
    writeLock({ pid: process.pid, at: Date.now() });
    expect(isLockLive(folder)).toBe(false); // the failed acquire left nothing counted as held
  });
});
