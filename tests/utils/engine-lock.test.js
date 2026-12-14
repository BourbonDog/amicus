// tests/utils/engine-lock.test.js
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  acquireRepairLock, isStaleLock, lockStatus, lockPathFor, STALE_MS, CREATE_GRACE_MS,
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

  /**
   * B-ENG-10 (b), (c): a preparation lock (acquireRepairLock with beatMs) records { pid, at, beat, nonce }; its holder
   * rewrites `at` every beat, and the lock is stale once `at` is more than four beats old, whatever its pid (a process
   * id another process reused no longer holds it). Only the holder's own nonce is refreshed or released, but a release checks the nonce
   * and then removes the file by path, so a successor's lock made in the instant between can still go. A lock without
   * `beat` (the engine self-heal's) is judged exactly as before. The liveness probe is mocked (signal 0 only).
   */
  describe('a preparation lock\'s heartbeat (B-ENG-10 (b))', () => {
    const T = 5000000;
    const BEAT = 30000;
    const HOLDER = 424242;
    const OTHER = 'f'.repeat(16); // another holder's nonce
    const read = () => JSON.parse(fs.readFileSync(lockPath, 'utf-8'));
    const failWith = (code) => () => { throw Object.assign(new Error(code), { code }); };
    /** The probe answers 'alive', 'ESRCH' or 'EPERM' for any pid; anything but signal 0 is refused. */
    const probe = (answer) => jest.spyOn(process, 'kill').mockImplementation((pid, sig) => {
      if (sig !== 0) { throw new Error(`unexpected kill ${pid} ${sig}`); }
      if (answer === 'alive') { return true; }
      throw Object.assign(new Error(answer), { code: answer });
    });
    /** A file system holding only the lock file: `wx` honoured, the mtime fixed. */
    const model = (mtimeMs = T) => {
      const files = new Map();
      return {
        files,
        readFileSync: jest.fn((p) => { if (!files.has(p)) { failWith('ENOENT')(); } return files.get(p); }),
        statSync: jest.fn((p) => { if (!files.has(p)) { failWith('ENOENT')(); } return { mtimeMs }; }),
        writeFileSync: jest.fn((p, data, opts) => { if (opts && opts.flag === 'wx' && files.has(p)) { failWith('EEXIST')(); } files.set(p, data); }),
        rmSync: jest.fn((p) => { files.delete(p); }),
      };
    };
    /**
     * A POSIX-like file system for the lock file: a path names a file, and a descriptor keeps the file it opened after
     * the path is given to another file (an unlinked file's descriptor still reads and writes it). `replaceNext`: a
     * successor's record that takes the path just after the next path-level read or open, as when a holder that lost
     * its lock while it slept wakes and refreshes.
     */
    const posixModel = () => {
      const paths = new Map(); // path -> { bytes }
      const fds = new Map(); // descriptor -> the file it opened
      let nextFd = 10;
      const writeAt = (file, text, pos) => {
        const b = Buffer.from(text);
        const out = Buffer.alloc(Math.max(file.bytes.length, pos + b.length));
        file.bytes.copy(out);
        b.copy(out, pos);
        file.bytes = out;
        return b.length;
      };
      const m = {
        paths,
        replaceNext: null,
        text: (p) => paths.get(p).bytes.toString('utf-8'),
        openCount: () => fds.size,
        readFileSync: jest.fn((p) => {
          if (!paths.has(p)) { failWith('ENOENT')(); }
          const text = m.text(p);
          m.takeOver(p);
          return text;
        }),
        statSync: jest.fn((p) => { if (!paths.has(p)) { failWith('ENOENT')(); } return { mtimeMs: T }; }),
        writeFileSync: jest.fn((p, data, opts) => {
          const flag = opts && opts.flag;
          if (flag === 'wx' && paths.has(p)) { failWith('EEXIST')(); }
          if (flag === 'r+') { if (!paths.has(p)) { failWith('ENOENT')(); } writeAt(paths.get(p), data, 0); return; }
          paths.set(p, { bytes: Buffer.from(data) });
        }),
        rmSync: jest.fn((p) => { paths.delete(p); }),
        openSync: jest.fn((p, flags) => {
          if (flags !== 'r+') { throw new Error(`unexpected open flags ${flags}`); }
          if (!paths.has(p)) { failWith('ENOENT')(); }
          const fd = nextFd;
          nextFd += 1;
          fds.set(fd, paths.get(p));
          m.takeOver(p);
          return fd;
        }),
        readSync: jest.fn((fd, buf, off, len, pos) => {
          const file = fds.get(fd);
          const n = Math.max(0, Math.min(len, file.bytes.length - pos));
          file.bytes.copy(buf, off, pos, pos + n);
          return n;
        }),
        writeSync: jest.fn((fd, text, pos) => writeAt(fds.get(fd), text, pos)),
        closeSync: jest.fn((fd) => { fds.delete(fd); }),
        takeOver: (p) => {
          if (m.replaceNext === null) { return; }
          paths.set(p, { bytes: Buffer.from(m.replaceNext) }); // a new file at the path; an open descriptor keeps the old
          m.replaceNext = null;
        },
      };
      return m;
    };

    it('the beat rule: live at exactly 4 beats, stale one millisecond later, with a live pid', () => {
      probe('alive');
      writeLock({ pid: HOLDER, at: T, beat: BEAT, nonce: OTHER });
      expect(isStaleLock(lockPath, fs, T + 4 * BEAT)).toBe(false);
      expect(lockStatus(lockPath, fs, T + 4 * BEAT)).toBe('live');
      expect(process.kill).toHaveBeenCalledWith(HOLDER, 0); // live at 4 beats because its pid answered
      expect(isStaleLock(lockPath, fs, T + 4 * BEAT + 1)).toBe(true);
      expect(lockStatus(lockPath, fs, T + 4 * BEAT + 1)).toBe('stale');
    });

    // The ticking variant: every read of the clock is a millisecond later, and the holder refreshes once a beat. The
    // lock stays live long past four beats from its creation, and is stale four beats after its LAST refresh's `at`.
    it('the beat rule on a ticking clock: a holder that keeps refreshing stays live; four beats after its last refresh it is stale', () => {
      probe('alive');
      let t = T;
      const now = () => { t += 1; return t; };
      const lock = acquireRepairLock({ pkgDir, fs, now, beatMs: BEAT });
      for (let i = 0; i < 10; i += 1) {
        t += BEAT;
        expect(lock.refresh()).toBe(true);
        expect(isStaleLock(lockPath, fs, now())).toBe(false);
      }
      const last = read().at;
      expect(last).toBeGreaterThan(T + 10 * BEAT); // ten beats on: the last refresh's time, not the creation's
      expect(isStaleLock(lockPath, fs, last + 4 * BEAT)).toBe(false);
      expect(isStaleLock(lockPath, fs, last + 4 * BEAT + 1)).toBe(true);
      expect(lock.release()).toBe(true);
    });

    it('a lock without beat is judged as today', () => {
      const cases = [ // [record, now, the probe's answer, stale]
        [{ pid: HOLDER, at: T }, T + 4 * BEAT + 1, 'alive', false], // four beats mean nothing without `beat`
        [{ pid: HOLDER, at: T }, T + STALE_MS, 'alive', false],
        [{ pid: HOLDER, at: T }, T + STALE_MS + 1, 'alive', true], // too old, even with a live pid
        [{ pid: HOLDER, at: T }, T, 'ESRCH', true], // its holder is gone
        [{ pid: HOLDER, at: T }, T, 'EPERM', false], // alive, but not this user's
        [{ pid: 'x', at: T }, T, 'alive', true], // no process id: stale, as before
        // a `beat` that is not a positive number, or one with no numeric `at`, is no beat
        ...[0, -BEAT, String(BEAT), null].map((beat) => [{ pid: HOLDER, at: T, beat }, T + 4 * BEAT + 1, 'alive', false]),
        [{ pid: HOLDER, at: String(T), beat: BEAT }, T + 4 * BEAT + 1, 'alive', false],
      ];
      for (const [record, now, answer, stale] of cases) {
        jest.restoreAllMocks();
        probe(answer);
        writeLock(record);
        expect([record, now, answer, isStaleLock(lockPath, fs, now)]).toEqual([record, now, answer, stale]);
        expect(lockStatus(lockPath, fs, now)).toBe(stale ? 'stale' : 'live');
      }
    });

    it('acquire with beatMs writes { pid, at, beat, nonce }', () => {
      const random = jest.spyOn(require('crypto'), 'randomBytes').mockReturnValue(Buffer.from('0123456789abcdef', 'hex'));
      const lock = acquireRepairLock({ pkgDir, fs, now: () => T, beatMs: BEAT });
      expect(random).toHaveBeenCalledWith(8);
      expect(fs.readFileSync(lockPath, 'utf-8')).toBe(JSON.stringify({ pid: process.pid, at: T, beat: BEAT, nonce: '0123456789abcdef' }));
      expect(lock.release()).toBe(true);
      expect(fs.existsSync(lockPath)).toBe(false);
      random.mockRestore();
      const nonces = [1, 2].map(() => {
        const l = acquireRepairLock({ pkgDir, fs, beatMs: BEAT });
        const { nonce } = read();
        l.release();
        return nonce;
      });
      expect(nonces[0]).toMatch(/^[0-9a-f]{16}$/);
      expect(nonces[1]).toMatch(/^[0-9a-f]{16}$/);
      expect(nonces[0]).not.toBe(nonces[1]); // a fresh nonce for every lock
    });

    it('without beatMs the record is exactly { pid, at }', () => {
      const random = jest.spyOn(require('crypto'), 'randomBytes');
      const plain = acquireRepairLock({ pkgDir, fs, now: () => T });
      const record = JSON.stringify({ pid: process.pid, at: T });
      expect(fs.readFileSync(lockPath, 'utf-8')).toBe(record);
      expect(random).not.toHaveBeenCalled();
      expect(plain.refresh()).toBe(false); // a no-op
      expect(fs.readFileSync(lockPath, 'utf-8')).toBe(record);
      writeLock({ pid: HOLDER, at: T, beat: BEAT, nonce: OTHER });
      plain.release(); // today's release: it removes the file whatever it holds
      expect(fs.existsSync(lockPath)).toBe(false);
    });

    it('read-back: a nonce that differs after create throws EEXIST and removes nothing', () => {
      const m = model();
      const theirs = JSON.stringify({ pid: HOLDER, at: T, beat: BEAT, nonce: OTHER });
      const take = () => { try { acquireRepairLock({ pkgDir, fs: m, now: () => T, beatMs: BEAT }); return 'taken'; } catch (e) { return e.code; } };
      m.readFileSync.mockImplementationOnce(() => theirs); // another process took it in the same instant
      expect(take()).toBe('EEXIST');
      expect(m.writeFileSync).toHaveBeenCalledTimes(1); // created once, then stood down
      expect(m.rmSync).not.toHaveBeenCalled();
      expect(m.files.has(lockPath)).toBe(true);
      // after taking over a stale lock too: the one removal is the stale lock's
      const old = model(T - CREATE_GRACE_MS);
      old.files.set(lockPath, '');
      old.readFileSync.mockImplementationOnce(() => '').mockImplementationOnce(() => theirs); // staleness read, then read-back
      expect((() => { try { acquireRepairLock({ pkgDir, fs: old, now: () => T, beatMs: BEAT }); return 'taken'; } catch (e) { return e.code; } })()).toBe('EEXIST');
      expect(old.rmSync).toHaveBeenCalledTimes(1);
      // a lock gone at the read-back is not this process's either
      m.files.clear();
      m.readFileSync.mockImplementationOnce(failWith('ENOENT'));
      expect(take()).toBe('EEXIST');
      expect(m.rmSync).not.toHaveBeenCalled();
      // the read-back that finds its own nonce: taken
      m.files.clear();
      expect(take()).toBe('taken');
      expect(JSON.parse(m.files.get(lockPath)).pid).toBe(process.pid);
    });

    it('refresh rewrites at only while the file holds our nonce; never recreates a removed file', () => {
      let t = T;
      const lock = acquireRepairLock({ pkgDir, fs, now: () => t, beatMs: BEAT });
      const mine = read();
      t = T + BEAT;
      expect(lock.refresh()).toBe(true);
      expect(read()).toEqual({ ...mine, at: T + BEAT }); // only `at` moved
      t = 999999; // a shorter record (a clock set back past a power of ten) leaves none of the longer one's bytes
      expect(lock.refresh()).toBe(true);
      expect(read()).toEqual({ ...mine, at: 999999 });
      const theirs = JSON.stringify({ pid: HOLDER, at: T, beat: BEAT, nonce: OTHER });
      writeLock(theirs);
      t = T + 2 * BEAT;
      expect(lock.refresh()).toBe(false); // another holder's lock is left as it is
      expect(fs.readFileSync(lockPath, 'utf-8')).toBe(theirs);
      fs.rmSync(lockPath);
      expect(lock.refresh()).toBe(false); // a removed lock is not made again
      expect(fs.existsSync(lockPath)).toBe(false);
      // ...nor one removed while the refresh has it open (its write goes to the file it opened, never to the path)
      let removeOnOpen = false;
      const racing = { ...fs, openSync: (p, flags) => { const fd = fs.openSync(p, flags); if (removeOnOpen) { fs.rmSync(p); } return fd; } };
      const raced = acquireRepairLock({ pkgDir, fs: racing, now: () => t, beatMs: BEAT });
      removeOnOpen = true;
      raced.refresh();
      expect(fs.existsSync(lockPath)).toBe(false);
    });

    // R-E5b: the check and the write go through one descriptor, so a holder that wakes after losing its lock never
    // writes its record over its successor's (the POSIX model: the path now names the successor's file).
    it('refresh reads, checks and writes through one descriptor: a successor that took the lock meanwhile is never overwritten', () => {
      const m = posixModel();
      const lock = acquireRepairLock({ pkgDir, fs: m, now: () => T + BEAT, beatMs: BEAT });
      const theirs = JSON.stringify({ pid: HOLDER, at: T, beat: BEAT, nonce: OTHER });
      m.replaceNext = theirs; // this holder slept; a successor took the lock as it woke to refresh
      lock.refresh();
      expect(m.text(lockPath)).toBe(theirs);
      expect(lock.refresh()).toBe(false); // the next refresh finds the successor's nonce
      expect(m.text(lockPath)).toBe(theirs);
      expect(m.openCount()).toBe(0); // every descriptor closed
    });

    it('a refresh whose file now holds another nonce writes nothing, through one descriptor it always closes', () => {
      const m = posixModel();
      const lock = acquireRepairLock({ pkgDir, fs: m, now: () => T, beatMs: BEAT });
      const mine = m.text(lockPath);
      const theirs = JSON.stringify({ pid: HOLDER, at: T, beat: BEAT, nonce: OTHER });
      m.paths.set(lockPath, { bytes: Buffer.from(theirs) });
      m.readFileSync.mockClear();
      m.writeFileSync.mockClear();
      expect(lock.refresh()).toBe(false);
      expect(m.openSync.mock.calls).toEqual([[lockPath, 'r+']]);
      const fd = m.openSync.mock.results[0].value;
      expect(m.readSync.mock.calls.map(([d]) => d)).toEqual(expect.arrayContaining([fd]));
      expect(m.readSync.mock.calls.every(([d]) => d === fd)).toBe(true);
      expect(m.writeSync).not.toHaveBeenCalled();
      expect(m.closeSync.mock.calls).toEqual([[fd]]);
      expect(m.readFileSync).not.toHaveBeenCalled(); // no read or write by path
      expect(m.writeFileSync).not.toHaveBeenCalled();
      expect(m.text(lockPath)).toBe(theirs);
      // its own record: written at position 0 through the descriptor it read, then closed
      m.paths.set(lockPath, { bytes: Buffer.from(mine) });
      expect(lock.refresh()).toBe(true);
      const own = m.openSync.mock.results[1].value;
      expect(m.writeSync.mock.calls.map(([d, , pos]) => [d, pos])).toEqual([[own, 0]]);
      expect(m.closeSync).toHaveBeenLastCalledWith(own);
      // a read that fails: false, and the descriptor is still closed
      m.readSync.mockImplementationOnce(failWith('EIO'));
      expect(lock.refresh()).toBe(false);
      expect(m.closeSync).toHaveBeenLastCalledWith(m.openSync.mock.results[2].value);
      expect(m.openCount()).toBe(0);
    });

    it('release removes the file only while it holds our nonce', () => {
      const lock = acquireRepairLock({ pkgDir, fs, now: () => T, beatMs: BEAT });
      const theirs = JSON.stringify({ pid: HOLDER, at: T, beat: BEAT, nonce: OTHER });
      writeLock(theirs); // a successor's lock, after this holder lost its own
      expect(lock.release()).toBe(false);
      expect(fs.readFileSync(lockPath, 'utf-8')).toBe(theirs);
      fs.rmSync(lockPath);
      expect(lock.release()).toBe(false); // nothing left to remove, and no throw
      const own = acquireRepairLock({ pkgDir, fs, now: () => T, beatMs: BEAT });
      expect(own.release()).toBe(true);
      expect(fs.existsSync(lockPath)).toBe(false);
    });

    // Review Focus 4: a refresh rewrites the file in place, so a reader can catch it empty or half-written. With a
    // fresh mtime that is a lock being written (live), never one that is gone (absent) or stale.
    it('lockStatus: absent on ENOENT, live on EACCES, live for an empty file with a fresh mtime (a rewrite caught mid-write), stale for an old empty file', () => {
      const status = (read, stat = () => ({ mtimeMs: T - 1 })) => {
        const m = { readFileSync: jest.fn(read), statSync: jest.fn(stat) };
        const s = lockStatus(lockPath, m, T);
        expect(isStaleLock(lockPath, m, T)).toBe(s === 'stale'); // isStaleLock is lockStatus === 'stale'
        return s;
      };
      const half = JSON.stringify({ pid: HOLDER, at: T, beat: BEAT, nonce: OTHER }).slice(0, 20);
      expect(status(failWith('ENOENT'))).toBe('absent');
      expect(status(failWith('EACCES'))).toBe('live');
      expect(status(failWith('EBUSY'))).toBe('live');
      expect(status(() => '')).toBe('live');
      expect(status(() => half)).toBe('live');
      expect(status(() => '', () => ({ mtimeMs: T - CREATE_GRACE_MS }))).toBe('stale');
      expect(status(() => half, () => ({ mtimeMs: T - CREATE_GRACE_MS }))).toBe('stale');
      expect(status(() => '', failWith('ENOENT'))).toBe('absent'); // gone between the read and the stat
      expect(status(() => '', failWith('EACCES'))).toBe('live');
      expect(lockStatus(lockPath, fs)).toBe('absent'); // and on the real file system
      writeLock('');
      expect(lockStatus(lockPath, fs)).toBe('live');
      writeOrphan('');
      expect(lockStatus(lockPath, fs)).toBe('stale');
    });
  });
});
