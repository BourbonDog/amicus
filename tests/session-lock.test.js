'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');

describe('SessionLock', () => {
  let acquireLock, releaseLock, isLockStale;
  let tmpDir;

  beforeAll(() => {
    ({ acquireLock, releaseLock, isLockStale } = require('../src/utils/session-lock'));
  });

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sidecar-lock-test-'));
  });

  afterEach(() => {
    releaseLock(tmpDir); // stops the refresh timer of a lock a test left held
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('acquireLock creates lock file with correct contents', () => {
    acquireLock(tmpDir, 'headless');
    const lockPath = path.join(tmpDir, 'session.lock');
    expect(fs.existsSync(lockPath)).toBe(true);
    const contents = JSON.parse(fs.readFileSync(lockPath, 'utf-8'));
    expect(contents.pid).toBe(process.pid);
    expect(contents.mode).toBe('headless');
    expect(contents.hostname).toBe(os.hostname());
    expect(typeof contents.timestamp).toBe('string');
  });

  test('acquireLock throws if lock already held by live process', () => {
    acquireLock(tmpDir, 'headless');
    expect(() => acquireLock(tmpDir, 'headless')).toThrow(/already active/i);
  });

  test('acquireLock succeeds if existing lock is stale (dead PID)', () => {
    const lockPath = path.join(tmpDir, 'session.lock');
    fs.writeFileSync(lockPath, JSON.stringify({
      pid: 999999999,
      timestamp: new Date().toISOString(),
      hostname: os.hostname(),
      mode: 'headless',
    }));
    expect(() => acquireLock(tmpDir, 'headless')).not.toThrow();
  });

  test('acquireLock succeeds if lock file is corrupt', () => {
    const lockPath = path.join(tmpDir, 'session.lock');
    fs.writeFileSync(lockPath, 'not json{{{');
    expect(() => acquireLock(tmpDir, 'headless')).not.toThrow();
  });

  test.each(['EBUSY', 'EPERM', 'EACCES'])('a lock that cannot be read (%s) may be live: it is kept, and the caller is told', (code) => {
    const lockPath = path.join(tmpDir, 'session.lock');
    const theirs = JSON.stringify({ pid: process.ppid, timestamp: new Date().toISOString(), hostname: os.hostname(), mode: 'headless' });
    fs.writeFileSync(lockPath, theirs);
    const real = fs.openSync.bind(fs);
    const spy = jest.spyOn(fs, 'openSync').mockImplementation((p, flags, ...rest) => {
      if (p === lockPath && flags !== 'wx') { throw Object.assign(new Error(`${code}: injected`), { code }); }
      return real(p, flags, ...rest);
    });
    try { expect(() => acquireLock(tmpDir, 'headless')).toThrow(new RegExp(`could not be read \\(${code}\\).*does not replace it`)); } finally { spy.mockRestore(); }
    expect(fs.readFileSync(lockPath, 'utf-8')).toBe(theirs);
  });

  test('releaseLock deletes lock file', () => {
    acquireLock(tmpDir, 'headless');
    releaseLock(tmpDir);
    expect(fs.existsSync(path.join(tmpDir, 'session.lock'))).toBe(false);
  });

  test('releaseLock is safe when no lock exists', () => {
    expect(() => releaseLock(tmpDir)).not.toThrow();
  });

  test('isLockStale returns true for dead PID', () => {
    const result = isLockStale({
      pid: 999999999,
      timestamp: new Date().toISOString(),
      mode: 'headless',
    });
    expect(result).toBe(true);
  });

  test('isLockStale returns false for live PID within time window', () => {
    const result = isLockStale({
      pid: process.pid,
      timestamp: new Date().toISOString(),
      mode: 'headless',
    });
    expect(result).toBe(false);
  });

  test('isLockStale returns true for live PID but very old timestamp', () => {
    const result = isLockStale({
      pid: process.pid,
      timestamp: new Date(Date.now() - 4 * 60 * 60 * 1000).toISOString(),
      mode: 'headless',
    });
    expect(result).toBe(true);
  });

  test('isLockStale returns false when the owner answers EPERM (alive, but not ours to signal)', () => {
    const kill = jest.spyOn(process, 'kill').mockImplementation(() => { throw Object.assign(new Error('EPERM'), { code: 'EPERM' }); });
    try {
      expect(isLockStale({ pid: 4242, timestamp: new Date().toISOString(), mode: 'headless' })).toBe(false);
    } finally { kill.mockRestore(); }
  });

  describe('a held lock is refreshed', () => {
    const MIN = 60 * 1000;
    const lockPath = () => path.join(tmpDir, 'session.lock');
    const onDisk = () => fs.readFileSync(lockPath(), 'utf-8');
    const otherLock = () => JSON.stringify({ pid: 4242, timestamp: new Date().toISOString(), hostname: 'h', mode: 'headless' });
    let stderr;

    beforeEach(() => {
      jest.useFakeTimers();
      stderr = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
    });
    afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); });

    test.each([['headless', 31], ['interactive', 121]])('%s: still fresh past twice its timeout', (mode, minutes) => {
      acquireLock(tmpDir, mode);
      const before = JSON.parse(onDisk());
      jest.advanceTimersByTime(minutes * MIN);
      const after = JSON.parse(onDisk());
      expect(isLockStale(after)).toBe(false);
      expect(after).toEqual({ ...before, timestamp: after.timestamp });
      expect(() => acquireLock(tmpDir, mode)).toThrow(/already active/i);
      expect(fs.readdirSync(tmpDir)).toEqual(['session.lock']);
      releaseLock(tmpDir);
      expect(fs.existsSync(lockPath())).toBe(false); // a refreshed lock is still its owner's to remove
    });

    test('the refresh stops after release', () => {
      acquireLock(tmpDir, 'headless');
      expect(jest.getTimerCount()).toBe(1);
      releaseLock(tmpDir);
      expect(jest.getTimerCount()).toBe(0);
      jest.advanceTimersByTime(5 * MIN);
      expect(fs.existsSync(lockPath())).toBe(false);
    });

    test('once the lock is another process\'s, the refresh stops, says so, and neither it nor release touches that lock', () => {
      acquireLock(tmpDir, 'headless');
      const other = otherLock();
      fs.writeFileSync(lockPath(), other);
      jest.advanceTimersByTime(5 * MIN);
      expect(onDisk()).toBe(other);
      expect(jest.getTimerCount()).toBe(0);
      expect(stderr.mock.calls.map(([s]) => s).join('')).toMatch(/^Notice: .*another amicus process/);
      releaseLock(tmpDir);
      expect(onDisk()).toBe(other);
    });

    test('release leaves another owner\'s lock when no refresh ran in between', () => {
      acquireLock(tmpDir, 'headless');
      const other = otherLock();
      fs.writeFileSync(lockPath(), other);
      releaseLock(tmpDir);
      expect(onDisk()).toBe(other);
      expect(jest.getTimerCount()).toBe(0);
    });

    test('a lock file that is gone is not created again', () => {
      acquireLock(tmpDir, 'headless');
      fs.unlinkSync(lockPath());
      jest.advanceTimersByTime(5 * MIN);
      expect(fs.existsSync(lockPath())).toBe(false);
      expect(jest.getTimerCount()).toBe(0);
    });

    test('a refresh that fails does not throw, is said once per outage, and the next one is tried', () => {
      acquireLock(tmpDir, 'headless');
      const first = onDisk();
      const failRenames = () => jest.spyOn(fs, 'renameSync').mockImplementation(() => { throw Object.assign(new Error('no space'), { code: 'ENOSPC' }); });
      const rename = failRenames();
      jest.advanceTimersByTime(3 * MIN);
      expect(onDisk()).toBe(first);
      expect(stderr).toHaveBeenCalledTimes(1);
      rename.mockRestore();
      jest.advanceTimersByTime(MIN);
      expect(onDisk()).not.toBe(first);
      failRenames();
      jest.advanceTimersByTime(2 * MIN);
      expect(stderr).toHaveBeenCalledTimes(2); // the second outage is said too, once
      expect(stderr.mock.calls[1][0]).toMatch(/^Notice: .*\(ENOSPC\).*another amicus process may be able to take over this session.*disk space.*permissions.*\n$/);
    });
  });

  describe('isHeldHere: does this process hold the session lock?', () => {
    const { isHeldHere } = require('../src/utils/session-lock');

    test('true while held, false once released, false with no lock', () => {
      expect(isHeldHere(tmpDir)).toBe(false);
      acquireLock(tmpDir, 'mcp');
      expect(isHeldHere(tmpDir)).toBe(true);
      releaseLock(tmpDir);
      expect(isHeldHere(tmpDir)).toBe(false);
      expect(isHeldHere(path.join(tmpDir, 'missing'))).toBe(false);
    });

    test('false for another process\'s lock, and for a folder whose lock was replaced by one', () => {
      const other = JSON.stringify({ pid: process.ppid, timestamp: new Date().toISOString(), hostname: os.hostname(), mode: 'mcp' });
      fs.writeFileSync(path.join(tmpDir, 'session.lock'), other);
      expect(isHeldHere(tmpDir)).toBe(false);
      fs.unlinkSync(path.join(tmpDir, 'session.lock'));
      acquireLock(tmpDir, 'mcp');
      fs.writeFileSync(path.join(tmpDir, 'session.lock'), other);
      expect(isHeldHere(tmpDir)).toBe(false);
    });

    test('true through another path to the same folder', () => {
      const alias = `${tmpDir}-alias`;
      fs.symlinkSync(tmpDir, alias, process.platform === 'win32' ? 'junction' : 'dir');
      try {
        acquireLock(tmpDir, 'mcp');
        expect(isHeldHere(alias)).toBe(true);
      } finally { fs.unlinkSync(alias); }
    });
  });

  test('the refresh timer never keeps the process alive', () => {
    const spy = jest.spyOn(global, 'setInterval');
    try {
      acquireLock(tmpDir, 'headless');
      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy.mock.results[0].value.hasRef()).toBe(false);
    } finally { spy.mockRestore(); }
  });
});
