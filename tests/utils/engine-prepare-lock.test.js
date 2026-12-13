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
const { lockPathFor, STALE_MS, CREATE_GRACE_MS } = require('../../src/utils/engine-lock');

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
    expect(reads).toEqual([file, file]);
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
