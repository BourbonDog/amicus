// tests/utils/engine-lock.test.js
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  acquireRepairLock, isStaleLock, lockPathFor, STALE_MS, CREATE_GRACE_MS,
} = require('../../src/utils/engine-lock');

describe('engine-lock (stale-aware single-flight)', () => {
  let pkgDir;
  let lockPath;

  beforeEach(() => {
    pkgDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amicus-engine-lock-test-'));
    lockPath = lockPathFor(pkgDir);
  });

  afterEach(() => {
    try { fs.rmSync(lockPath, { force: true }); } catch { /* ignore */ }
    try { fs.rmSync(pkgDir, { recursive: true, force: true }); } catch { /* ignore */ }
    jest.restoreAllMocks();
  });

  const writeLock = (obj) => fs.writeFileSync(lockPath, typeof obj === 'string' ? obj : JSON.stringify(obj));
  /** An empty or corrupt lock left long ago (H2: a young one is a lock being written, so live). */
  const writeOrphan = (text) => {
    writeLock(text);
    const old = new Date(Date.now() - CREATE_GRACE_MS - 60000);
    fs.utimesSync(lockPath, old, old);
  };

  it('derives distinct lock paths for distinct installs that share a path prefix', () => {
    const a = path.join('C:', 'Users', 'me', 'AppData', 'Roaming', 'npm', 'node_modules', 'amicus');
    const b = path.join('C:', 'Users', 'me', 'AppData', 'Local', 'npm-cache', '_npx', 'abc123', 'node_modules', 'amicus');
    expect(lockPathFor(a)).not.toBe(lockPathFor(b));
  });

  describe('isStaleLock', () => {
    it('an empty / corrupt lockfile older than the creation grace is stale', () => {
      writeOrphan('');
      expect(isStaleLock(lockPath, fs)).toBe(true);
      writeOrphan('not json {{{');
      expect(isStaleLock(lockPath, fs)).toBe(true);
    });

    it('a too-old lock is stale even if its pid is alive', () => {
      writeLock({ pid: process.pid, at: Date.now() - STALE_MS - 1000 });
      expect(isStaleLock(lockPath, fs)).toBe(true);
    });

    it('a recent lock held by THIS live process is NOT stale', () => {
      writeLock({ pid: process.pid, at: Date.now() });
      expect(isStaleLock(lockPath, fs)).toBe(false);
    });

    it('a recent lock whose holder is GONE (ESRCH) is stale', () => {
      jest.spyOn(process, 'kill').mockImplementation(() => {
        const e = new Error('gone'); e.code = 'ESRCH'; throw e;
      });
      writeLock({ pid: 424242, at: Date.now() });
      expect(isStaleLock(lockPath, fs)).toBe(true);
    });

    it('a recent lock whose holder is alive-but-unsignalable (EPERM) is NOT stale', () => {
      jest.spyOn(process, 'kill').mockImplementation(() => {
        const e = new Error('operation not permitted'); e.code = 'EPERM'; throw e;
      });
      writeLock({ pid: 424242, at: Date.now() });
      expect(isStaleLock(lockPath, fs)).toBe(false);
    });

    it('an absent lockfile is not stale', () => {
      expect(isStaleLock(lockPath, fs)).toBe(false);
    });
  });

  describe('acquireRepairLock', () => {
    it('acquires when none exists (records pid+at) and releases cleanly', () => {
      const lock = acquireRepairLock({ pkgDir, fs });
      expect(fs.existsSync(lockPath)).toBe(true);
      const meta = JSON.parse(fs.readFileSync(lockPath, 'utf-8'));
      expect(meta.pid).toBe(process.pid);
      expect(typeof meta.at).toBe('number');
      lock.release();
      expect(fs.existsSync(lockPath)).toBe(false);
    });

    it('STEALS an orphaned empty lock and acquires', () => {
      writeOrphan('');
      const lock = acquireRepairLock({ pkgDir, fs });
      expect(JSON.parse(fs.readFileSync(lockPath, 'utf-8')).pid).toBe(process.pid);
      lock.release();
    });

    it('STEALS a lock whose holder process is dead (ESRCH)', () => {
      jest.spyOn(process, 'kill').mockImplementation((pid) => {
        if (pid === 424242) { const e = new Error('gone'); e.code = 'ESRCH'; throw e; }
        return true;
      });
      writeLock({ pid: 424242, at: Date.now() });
      const lock = acquireRepairLock({ pkgDir, fs });
      expect(fs.existsSync(lockPath)).toBe(true);
      lock.release();
    });

    /**
     * H2 (council round 2 on PR 354): the lock is written with flag 'wx', so the file exists for an instant before
     * its JSON is in it. A contender in that instant must not take it: empty or unparseable and younger than
     * CREATE_GRACE_MS is a lock being created (live); older than the grace it is stale, as before. The fs and the
     * clock are injected: `stat` answers the lock's mtime, and only the lock file is ever read or written.
     */
    describe('a lock being created (H2)', () => {
      const T = 5000000;
      const model = (mtimeMs) => {
        const files = new Map([[lockPath, '']]);
        const eexist = () => Object.assign(new Error('EEXIST: file already exists'), { code: 'EEXIST' });
        return {
          files,
          readFileSync: jest.fn((p) => { if (!files.has(p)) { throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); } return files.get(p); }),
          statSync: jest.fn((p) => { if (!files.has(p)) { throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); } return { mtimeMs }; }),
          writeFileSync: jest.fn((p, data, opts) => { if (opts && opts.flag === 'wx' && files.has(p)) { throw eexist(); } files.set(p, data); }),
          rmSync: jest.fn((p) => { files.delete(p); }),
        };
      };

      it('the grace is 10 s', () => { expect(CREATE_GRACE_MS).toBe(10000); });

      it('empty and young: live, so EEXIST, and the lock is left alone', () => {
        const m = model(T - CREATE_GRACE_MS + 1);
        expect(isStaleLock(lockPath, m, T)).toBe(false);
        let err;
        try { acquireRepairLock({ pkgDir, fs: m, now: () => T }); } catch (e) { err = e; }
        expect(err && err.code).toBe('EEXIST');
        expect(m.rmSync).not.toHaveBeenCalled();
        expect(m.files.get(lockPath)).toBe('');
      });

      it('unparseable and young: live too', () => {
        const m = model(T - 1);
        m.files.set(lockPath, '{"pid":');
        expect(isStaleLock(lockPath, m, T)).toBe(false);
      });

      it('empty and older than the grace: stale, taken over with this process\'s pid and the injected time', () => {
        const m = model(T - CREATE_GRACE_MS);
        expect(isStaleLock(lockPath, m, T)).toBe(true);
        const lock = acquireRepairLock({ pkgDir, fs: m, now: () => T });
        expect(JSON.parse(m.files.get(lockPath))).toEqual({ pid: process.pid, at: T });
        lock.release();
        expect(m.files.has(lockPath)).toBe(false);
      });

      // J4 (re-review): content that parses to null or any non-object used to throw a TypeError out of
      // acquireRepairLock (`meta.at`). It is treated exactly as unparseable content: live inside the grace, then stale.
      it.each(['null', '42', '"text"', 'true', '[]'])('content %s: live (EEXIST, no TypeError) while young, stale after the grace', (text) => {
        const young = model(T - 1);
        young.files.set(lockPath, text);
        expect(isStaleLock(lockPath, young, T)).toBe(false);
        let err;
        try { acquireRepairLock({ pkgDir, fs: young, now: () => T }); } catch (e) { err = e; }
        expect(err && err.code).toBe('EEXIST');
        expect(young.files.get(lockPath)).toBe(text);
        const old = model(T - CREATE_GRACE_MS);
        old.files.set(lockPath, text);
        expect(isStaleLock(lockPath, old, T)).toBe(true);
        acquireRepairLock({ pkgDir, fs: old, now: () => T }).release();
        expect(old.files.has(lockPath)).toBe(false);
      });

      it('a lock that vanishes between the read and the stat is not stale (it is gone)', () => {
        const m = model(T);
        m.statSync.mockImplementation(() => { throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); });
        expect(isStaleLock(lockPath, m, T)).toBe(false);
      });
    });

    it('THROWS EEXIST when a live, recent process holds the lock', () => {
      writeLock({ pid: process.pid, at: Date.now() });
      let err;
      try { acquireRepairLock({ pkgDir, fs }); } catch (e) { err = e; }
      expect(err).toBeDefined();
      expect(err.code).toBe('EEXIST');
      expect(fs.existsSync(lockPath)).toBe(true);
    });
  });
});
