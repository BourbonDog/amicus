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
  // its real path (macOS: /var is a link to /private/var), so a folder's lock key (its real path: lockKey, r1 C5) does
  // not change when a test creates the folder
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'engine-prepare-lock-')));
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
    expect(acquire).toHaveBeenCalledWith({ pkgDir: 'c:\\users\\x\\opencode', beatMs: 30000 }); // B-ENG-10 (b): BEAT_MS
    expect(() => release()).not.toThrow();
    release();
    expect(acquire.mock.results[0].value.release).toHaveBeenCalledTimes(1);
    const busy = () => { throw Object.assign(new Error('held'), { code: 'EEXIST' }); };
    expect(() => takeFolderLock(busy, folder)).toThrow('held');
    writeLock({ pid: process.pid, at: Date.now() });
    expect(isLockLive(folder)).toBe(false); // the failed acquire left nothing counted as held
  });
});

/**
 * B-ENG-10 (b), (c): the preparation lock's heartbeat and its read race. takeFolderLock passes BEAT_MS to the lock and
 * refreshes it every beat on an unref'd timer that its release clears; a lock not refreshed for four beats is stale
 * whatever its pid, so a waiter blocked by a reused process id takes the lock before the preparation's deadline; a lock
 * gone when read is not live. The refresh's exact check runs on jest's fake timers at the real BEAT_MS (the timer and
 * Date.now move together); the real clock (a rule decided only on an injected clock has hidden a real-clock bug
 * before) is checked with margins one event-loop stall cannot cross (R-E5): a 250 ms beat checked once more than four
 * beats have passed, timer tests that poll, and a stale check a stall can only make older. The liveness probe is mocked
 * (signal 0 only): no real signal is sent.
 */
describe('the preparation lock\'s heartbeat and its read race (B-ENG-10 (b), (c))', () => {
  const { takeFolderLock, takeLock, lockHeld, BEAT_MS, _resetForTests } = require('../../src/utils/engine-prepare-lock');
  const { lockStatus } = require('../../src/utils/engine-lock');
  const realWait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
  /** Waits on the real clock until `ok()` holds, polling every 10 ms; throws after `capMs`. */
  const until = async (ok, capMs) => {
    const end = Date.now() + capMs;
    while (!ok()) {
      if (Date.now() > end) { throw new Error(`not met within ${capMs} ms`); }
      await realWait(10);
    }
  };
  const read = () => JSON.parse(fs.readFileSync(lockFile, 'utf8'));
  const failWith = (code) => () => { throw Object.assign(new Error(code), { code }); };
  /** The probe answers alive for this process and for HOLDER; anything but signal 0 is refused. */
  const alive = () => jest.spyOn(process, 'kill').mockImplementation((pid, sig) => {
    if (sig !== 0 || (pid !== process.pid && pid !== HOLDER)) { throw new Error(`unexpected kill ${pid} ${sig}`); }
    return true;
  });
  afterEach(() => { _resetForTests(); });

  test('BEAT_MS is 30 s, and takeFolderLock passes it to the lock (a seam lock with no refresh is tolerated)', () => {
    expect(BEAT_MS).toBe(30000);
    const release = jest.fn();
    const acquire = jest.fn(() => ({ release }));
    takeFolderLock(acquire, folder)();
    expect(acquire.mock.calls).toEqual([[{ pkgDir: lockKey(folder), beatMs: 30000 }]]);
    expect(release).toHaveBeenCalledTimes(1);
  });

  test('isLockLive: a lock removed between the existence check and the read is not live', () => {
    const gone = { existsSync: () => true, readFileSync: failWith('ENOENT'), statSync: failWith('ENOENT') };
    expect(isLockLive(folder, { fs: gone })).toBe(false);
    const unreadable = { existsSync: () => true, readFileSync: failWith('EACCES'), statSync: failWith('EACCES') };
    expect(isLockLive(folder, { fs: unreadable })).toBe(true); // there but unreadable: live, as before
  });

  // R-E5 (a): the exact check, at the real BEAT_MS, on jest's modern fake timers: the interval and Date.now advance
  // together, so no event-loop stall can move one without the other.
  test('takeFolderLock refreshes the lock every BEAT_MS while held (fake timers: the timer and the clock move together)', () => {
    alive();
    jest.useFakeTimers();
    try {
      const release = takeFolderLock(acquireRepairLock, folder);
      const first = read();
      expect(first).toEqual({ pid: process.pid, at: Date.now(), beat: BEAT_MS, nonce: expect.stringMatching(/^[0-9a-f]{16}$/) });
      jest.advanceTimersByTime(8 * BEAT_MS);
      expect(read()).toEqual({ ...first, at: first.at + 8 * BEAT_MS }); // the eighth beat's refresh, the same nonce
      expect(Date.now() - first.at).toBeGreaterThan(4 * BEAT_MS); // unrefreshed, it would be stale by now
      expect(isLockLive(folder)).toBe(true);
      release();
      expect(fs.existsSync(lockFile)).toBe(false);
      jest.advanceTimersByTime(2 * BEAT_MS); // the timer is gone: nothing writes the lock again
      expect(fs.existsSync(lockFile)).toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });

  // R-E5 (b): one real-clock run, with margins a stall cannot cross: it is checked once more than four beats have
  // passed since the lock was made; it fails only if no refresh ran in the 1 s before the check.
  test('takeFolderLock refreshes the lock while held, on a real clock', async () => {
    alive();
    const beatMs = 250;
    const release = takeFolderLock(acquireRepairLock, folder, undefined, { beatMs });
    try {
      const first = read();
      expect(first).toEqual({ pid: process.pid, at: expect.any(Number), beat: beatMs, nonce: expect.stringMatching(/^[0-9a-f]{16}$/) });
      await until(() => Date.now() - first.at > 4 * beatMs, 5000);
      expect(isLockLive(folder)).toBe(true); // live only because it was refreshed
      expect(read().at).toBeGreaterThan(first.at);
      expect(read().nonce).toBe(first.nonce);
    } finally {
      release();
    }
    expect(fs.existsSync(lockFile)).toBe(false);
  });

  test('the refresh timer is unref\'d and its release clears it; a failed or throwing refresh is a debug log', async () => {
    const setSpy = jest.spyOn(global, 'setInterval');
    const clearSpy = jest.spyOn(global, 'clearInterval');
    const debug = jest.spyOn(require('../../src/utils/logger').logger, 'debug').mockImplementation(() => {});
    const refresh = jest.fn(() => false);
    const release = takeFolderLock(() => ({ release: () => {}, refresh }), folder, undefined, { beatMs: 20 });
    expect(setSpy).toHaveBeenCalledTimes(1);
    expect(setSpy.mock.calls[0][1]).toBe(20);
    const timer = setSpy.mock.results[0].value;
    expect(timer.hasRef()).toBe(false); // it never keeps the process alive
    await until(() => refresh.mock.calls.length >= 2, 3000); // R-E5 (c): polled, so a stall only delays it
    expect(debug).toHaveBeenCalledWith('engine-prepare: the preparation lock could not be refreshed', { folder });
    release();
    const beats = refresh.mock.calls.length;
    expect(clearSpy).toHaveBeenCalledWith(timer);
    await realWait(100);
    expect(refresh).toHaveBeenCalledTimes(beats); // no refresh after the release (a cleared timer never fires)
    debug.mockClear();
    const throwing = jest.fn(() => { throw new Error('EIO'); });
    const other = path.join(tmp, 'other');
    const releaseOther = takeFolderLock(() => ({ release: () => {}, refresh: throwing }), other, undefined, { beatMs: 20 });
    try {
      await until(() => throwing.mock.calls.length >= 1, 3000);
    } finally {
      releaseOther();
    }
    expect(debug).toHaveBeenCalledWith('engine-prepare: the preparation lock could not be refreshed', { folder: other });
  });

  // A stall can only make the lock older, so this can fail only if a lock four beats old were still live: the live
  // check is made at the record's own time (no clock read between), and the stale one once more than four beats passed.
  test('a holder that stops refreshing goes stale after four beats even with a live pid, on a real clock', async () => {
    alive();
    const at = Date.now();
    writeLock({ pid: HOLDER, at, beat: 50, nonce: 'f'.repeat(16) });
    expect(lockStatus(lockFile, fs, at)).toBe('live');
    await realWait(250);
    await until(() => Date.now() - at > 4 * 50, 5000);
    expect(isLockLive(folder)).toBe(false);
  });

  // R-E5b: lockHeld's probe takes the lock with BEAT_MS (no timer), so its release removes only its own nonce: a beat
  // lock another taker put in the probe's place in the same instant is left in place.
  test('lockHeld probes with BEAT_MS and leaves a beat lock with another nonce in place', () => {
    const setSpy = jest.spyOn(global, 'setInterval');
    const theirs = JSON.stringify({ pid: HOLDER, at: Date.now(), beat: BEAT_MS, nonce: 'f'.repeat(16) });
    const acquire = jest.fn((o) => {
      const lock = acquireRepairLock(o);
      fs.writeFileSync(lockFile, theirs); // another taker's lock took the probe's place
      return lock;
    });
    expect(lockHeld(acquire, folder)).toBe(false);
    expect(acquire.mock.calls).toEqual([[{ pkgDir: lockKey(folder), beatMs: 30000 }]]);
    expect(fs.readFileSync(lockFile, 'utf8')).toBe(theirs); // the probe's release left it
    fs.rmSync(lockFile);
    expect(lockHeld(acquireRepairLock, folder)).toBe(false); // a free lock: taken and released at once
    expect(fs.existsSync(lockFile)).toBe(false);
    expect(setSpy).not.toHaveBeenCalled(); // a probe never refreshes
  });

  test('takeLock: a waiter blocked by a live pid that stopped beating takes the lock before the deadline', async () => {
    alive();
    const T0 = 2000000;
    let t = T0;
    writeLock({ pid: HOLDER, at: T0, beat: BEAT_MS, nonce: 'f'.repeat(16) }); // its last beat was at T0
    const ctx = {
      started: T0,
      deadline: T0 + 300000,
      now: () => t, // ticks: each sleep moves it on
      sleep: jest.fn(async (ms) => { t += ms; }),
      controller: new AbortController(),
      acquire: (o) => acquireRepairLock({ ...o, now: () => t }), // the lock judged on the same clock
      deps: {},
      isPrepared: jest.fn(() => false),
      isLockLive: jest.fn(() => true),
    };
    const onWait = jest.fn();
    const r = await takeLock(ctx, folder, onWait);
    expect(Object.keys(r)).toEqual(['release']); // not the deadline's error
    expect(t).toBe(T0 + 4 * BEAT_MS + 1000); // the first try more than four beats after its last beat: 121 s, not 300
    expect(onWait).toHaveBeenCalledTimes(1);
    expect(read()).toEqual({ pid: process.pid, at: t, beat: BEAT_MS, nonce: expect.stringMatching(/^[0-9a-f]{16}$/) });
    r.release();
    expect(fs.existsSync(lockFile)).toBe(false);
  });
});

/**
 * r1 C5: the lock follows the folder, not its spelling. Two amicus processes whose environments spell one folder
 * differently (XDG_CONFIG_HOME through a dotfiles link in one, unset in the other) must take one lock. A real folder and a
 * link to it: a junction on win32 (no admin rights needed), a symbolic link elsewhere. Lock files are real (the OS temp
 * folder) and removed after each test; the holder is this process, whose liveness probe (signal 0) is real and harmless.
 */
describe('the lock follows the folder, not its spelling (r1 C5)', () => {
  const { takeFolderLock, lockHeld, _resetForTests } = require('../../src/utils/engine-prepare-lock');
  const codeOf = (fn) => { try { fn(); return 'no throw'; } catch (err) { return err.code; } };
  let real;
  let link;
  beforeEach(() => {
    real = path.join(tmp, 'real-opencode');
    link = path.join(tmp, 'link-opencode');
    fs.mkdirSync(real);
    fs.symlinkSync(real, link, process.platform === 'win32' ? 'junction' : 'dir');
  });
  afterEach(() => {
    _resetForTests();
    fs.rmSync(lockPathFor(lockKey(real)), { force: true });
  });

  test('a link to the folder has the folder\'s lock file', () => {
    expect(lockPathFor(lockKey(link))).toBe(lockPathFor(lockKey(real)));
  });

  (process.platform === 'win32' ? test : test.skip)('win32: the folder or the link in another case has the same lock file', () => {
    expect(lockPathFor(lockKey(real.toUpperCase()))).toBe(lockPathFor(lockKey(real)));
    expect(lockPathFor(lockKey(link.toUpperCase()))).toBe(lockPathFor(lockKey(real)));
  });

  test('held through one spelling, the lock is held through the other: takeFolderLock, lockHeld and isLockLive agree', () => {
    const release = takeFolderLock(acquireRepairLock, real);
    try {
      expect(isLockLive(link)).toBe(true);
      expect(lockHeld(acquireRepairLock, link)).toBe(true);
      expect(codeOf(() => takeFolderLock(acquireRepairLock, link))).toBe('EEXIST');
    } finally {
      release();
    }
    expect(isLockLive(link)).toBe(false);
    expect(fs.existsSync(lockPathFor(lockKey(real)))).toBe(false);
  });

  test('a path that does not exist is keyed as given (lower-cased on win32), with no throw', () => {
    const missing = path.join(tmp, 'Missing', 'OpenCode');
    expect(lockKey(missing, 'linux')).toBe(missing);
    expect(lockKey(missing, 'win32')).toBe(missing.toLowerCase());
  });
});
