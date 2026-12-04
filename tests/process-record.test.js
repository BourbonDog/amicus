'use strict';
/**
 * The user-level process record (src/utils/process-record.js, src/utils/process-record-io.js): one small
 * file per process amicus started, under the user-level amicus folder (getConfigDir), named by a hash.
 * Abort signals only a pid found here. Every liveness probe below goes through an injected `kill`; no
 * real process is signalled or probed by these tests.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { tempRoot } = require('./helpers/temp-root');

jest.mock('../src/utils/logger', () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));
const { logger } = require('../src/utils/logger');
const rec = require('../src/utils/process-record');
const io = require('../src/utils/process-record-io');
const { getConfigDir } = require('../src/utils/config');

const ALIVE = () => true;
const dead = () => { const e = new Error('ESRCH'); e.code = 'ESRCH'; throw e; };
const eperm = () => { const e = new Error('EPERM'); e.code = 'EPERM'; throw e; };
const BOOT = 1_700_000_000_000; const HOST = 'host-a';
const base = { kill: ALIVE, readStart: () => null, bootTime: () => BOOT, hostname: () => HOST };

let project; let decoy;
beforeEach(() => {
  project = tempRoot('prec-proj-');
  decoy = null;
  fs.rmSync(rec.recordsDir(), { recursive: true, force: true });
});
afterEach(() => {
  try { const st = fs.lstatSync(rec.recordsDir()); if (st.isSymbolicLink()) { fs.unlinkSync(rec.recordsDir()); } } catch { /* absent */ }
  if (decoy) { fs.rmSync(decoy, { recursive: true, force: true }); }
  fs.rmSync(project, { recursive: true, force: true });
});

describe('where the record lives', () => {
  test('under the user-level amicus folder, which the test run pins to a hermetic folder', () => {
    expect(rec.recordsDir()).toBe(path.join(getConfigDir(), 'process-records'));
    expect(path.resolve(process.env.AMICUS_CONFIG_DIR)).toBe(getConfigDir());
    const home = process.env.HOME || process.env.USERPROFILE;
    expect(rec.recordsDir().startsWith(path.join(home, '.config'))).toBe(false);
  });

  test('a record file is named by a hash, never by the project or id text', () => {
    rec.recordProcess({ kind: 'session', id: 'abcd1234', project, pid: 4242 }, base);
    const names = fs.readdirSync(rec.recordsDir()).filter((n) => n.endsWith('.json'));
    expect(names).toHaveLength(1);
    expect(names[0]).toMatch(/^[0-9a-f]{40}\.json$/);
    expect(names[0]).not.toContain('abcd1234');
    const physical = rec.physicalProject(project);
    const want = crypto.createHash('sha256').update(`v2\0${physical}\0session\0abcd1234`).digest('hex').slice(0, 40);
    expect(names[0]).toBe(`${want}.json`);
  });

  test('the record holds pid, kind, id, the physical project, when, the start identity, the boot time and the host', () => {
    rec.recordProcess({ kind: 'wave', id: 'w1', project, pid: 4242 }, { ...base, readStart: () => 'proc:77' });
    const r = JSON.parse(fs.readFileSync(rec.recordFilePath(project, 'wave', 'w1'), 'utf-8'));
    expect(r).toMatchObject({ v: 2, pid: 4242, kind: 'wave', id: 'w1', project: rec.physicalProject(project), start: 'proc:77', boot: BOOT, host: HOST });
    expect(typeof r.recordedAt).toBe('string');
  });

  (process.platform === 'win32' ? test.skip : test)('POSIX: folder 0700, file 0600', () => {
    rec.recordProcess({ kind: 'session', id: 's1', project, pid: 4242 }, base);
    expect(fs.statSync(rec.recordsDir()).mode & 0o777).toBe(0o700);
    expect(fs.statSync(rec.recordFilePath(project, 'session', 's1')).mode & 0o777).toBe(0o600);
  });

  test('an invalid pid, kind or id is never recorded', () => {
    expect(rec.recordProcess({ kind: 'session', id: 's1', project, pid: process.pid + 0.5 }, base)).toBe(false);
    expect(rec.recordProcess({ kind: 'other', id: 's1', project, pid: 4242 }, base)).toBe(false);
    expect(rec.recordProcess({ kind: 'session', id: '', project, pid: 4242 }, base)).toBe(false);
    expect(fs.existsSync(rec.recordsDir()) ? fs.readdirSync(rec.recordsDir()).filter((n) => n.endsWith('.json')) : []).toEqual([]);
  });
});

describe('lookup', () => {
  const look = (deps, kind = 'session', id = 's1', p = project) => rec.lookupRecord({ project: p, kind, id }, { ...base, ...deps });

  test('no folder, or no file: none', () => {
    expect(look({})).toEqual({ state: 'none' });
    rec.recordProcess({ kind: 'session', id: 'other', project, pid: 4242 }, base);
    expect(look({})).toEqual({ state: 'none' });
  });

  test('a matching live record: ok, with its pid', () => {
    rec.recordProcess({ kind: 'session', id: 's1', project, pid: 4242 }, base);
    expect(look({})).toEqual({ state: 'ok', pid: 4242 });
    expect(look({ kill: eperm })).toEqual({ state: 'ok', pid: 4242 }); // exists, not ours to probe: alive
  });

  test('the key includes the project and the kind', () => {
    rec.recordProcess({ kind: 'session', id: 's1', project, pid: 4242 }, base);
    const other = tempRoot('prec-other-');
    try {
      expect(look({}, 'session', 's1', other)).toEqual({ state: 'none' });
      expect(look({}, 'wave', 's1')).toEqual({ state: 'none' });
    } finally { fs.rmSync(other, { recursive: true, force: true }); }
  });

  test('a record whose process is gone: gone, and the file is removed', () => {
    rec.recordProcess({ kind: 'session', id: 's1', project, pid: 4242 }, base);
    expect(look({ kill: dead })).toEqual({ state: 'gone' });
    expect(fs.existsSync(rec.recordFilePath(project, 'session', 's1'))).toBe(false);
  });

  test('a start identity that no longer matches (pid reuse): mismatch, file removed', () => {
    rec.recordProcess({ kind: 'session', id: 's1', project, pid: 4242 }, { ...base, readStart: () => 'proc:1' });
    expect(look({ readStart: () => 'proc:2' })).toEqual({ state: 'mismatch' });
    expect(fs.existsSync(rec.recordFilePath(project, 'session', 's1'))).toBe(false);
  });

  test('a recorded identity that can no longer be read: mismatch', () => {
    rec.recordProcess({ kind: 'session', id: 's1', project, pid: 4242 }, { ...base, readStart: () => 'proc:1' });
    expect(look({ readStart: () => null })).toEqual({ state: 'mismatch' });
  });

  test('a record from another boot of this machine: gone, file removed (the tolerance is BOOT_TOLERANCE_MS)', () => {
    rec.recordProcess({ kind: 'session', id: 's1', project, pid: 4242 }, base);
    expect(look({ bootTime: () => BOOT + rec.BOOT_TOLERANCE_MS - 1 })).toEqual({ state: 'ok', pid: 4242 });
    expect(look({ bootTime: () => BOOT - rec.BOOT_TOLERANCE_MS + 1 })).toEqual({ state: 'ok', pid: 4242 });
    expect(look({ bootTime: () => BOOT + rec.BOOT_TOLERANCE_MS + 1 })).toEqual({ state: 'gone' });
    expect(fs.existsSync(rec.recordFilePath(project, 'session', 's1'))).toBe(false);
  });

  test('a record made on another machine (host name differs): gone', () => {
    rec.recordProcess({ kind: 'session', id: 's1', project, pid: 4242 }, base);
    expect(look({ hostname: () => 'host-b' })).toEqual({ state: 'gone' });
  });

  test('a record older than MAX_AGE_MS at lookup: overAge, file removed, even when its process is alive', () => {
    const t0 = Date.parse('2026-01-01T00:00:00Z');
    rec.recordProcess({ kind: 'session', id: 's1', project, pid: 4242 }, { ...base, now: () => t0 });
    expect(look({ now: () => t0 + rec.MAX_AGE_MS - 1 })).toEqual({ state: 'ok', pid: 4242 });
    expect(look({ now: () => t0 + rec.MAX_AGE_MS + 1 })).toEqual({ state: 'overAge' });
    expect(fs.existsSync(rec.recordFilePath(project, 'session', 's1'))).toBe(false);
    expect(rec.MAX_AGE_MS).toBe(24 * 60 * 60 * 1000);
  });

  test('Linux: a record written while the identity cannot be read logs one warning', () => {
    logger.warn.mockClear();
    rec.recordProcess({ kind: 'session', id: 's1', project, pid: 4242 }, { ...base, platform: 'linux', readStart: () => null });
    expect(logger.warn).toHaveBeenCalledTimes(1);
    rec.recordProcess({ kind: 'session', id: 's2', project, pid: 4242 }, { ...base, platform: 'win32', readStart: () => null });
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  test('a matching identity: ok', () => {
    rec.recordProcess({ kind: 'session', id: 's1', project, pid: 4242 }, { ...base, readStart: () => 'proc:1' });
    expect(look({ readStart: () => 'proc:1' })).toEqual({ state: 'ok', pid: 4242 });
  });

  test.each([
    ['another kind', { kind: 'wave' }],
    ['another id', { id: 's2' }],
    ['another project', { project: '/elsewhere' }],
    ['a pid that is not a valid target', { pid: -1 }],
    ['a string pid', { pid: '4242' }],
    ['another version', { v: 1 }],
    ['a non-string identity', { start: 5 }],
    ['no boot time', { boot: 'x' }],
    ['no host', { host: 5 }],
  ])('a record with %s is malformed: refused', (_n, patch) => {
    rec.recordProcess({ kind: 'session', id: 's1', project, pid: 4242 }, base);
    const file = rec.recordFilePath(project, 'session', 's1');
    const r = JSON.parse(fs.readFileSync(file, 'utf-8'));
    fs.writeFileSync(file, JSON.stringify({ ...r, ...patch }), { mode: 0o600 });
    expect(look({})).toEqual({ state: 'refused', reason: 'malformed' });
  });

  test('a record naming this process is returned as it is (the bridge refuses to signal it)', () => {
    rec.recordProcess({ kind: 'session', id: 's1', project, pid: process.pid }, base);
    expect(look({})).toEqual({ state: 'ok', pid: process.pid });
  });

  test('a record file that does not parse: refused', () => {
    rec.recordProcess({ kind: 'session', id: 's1', project, pid: 4242 }, base);
    fs.writeFileSync(rec.recordFilePath(project, 'session', 's1'), '{nope', { mode: 0o600 });
    expect(look({})).toEqual({ state: 'refused', reason: 'malformed' });
  });

  test('a record folder that is a file: refused', () => {
    fs.mkdirSync(path.dirname(rec.recordsDir()), { recursive: true });
    fs.writeFileSync(rec.recordsDir(), 'x');
    try { expect(look({})).toEqual({ state: 'refused', reason: 'notFolder' }); }
    finally { fs.rmSync(rec.recordsDir(), { force: true }); }
  });

  test('a record folder that is a link (a junction on Windows) to a local decoy: refused, even with a valid record inside', () => {
    decoy = tempRoot('prec-decoy-');
    rec.recordProcess({ kind: 'session', id: 's1', project, pid: 4242 }, base);
    fs.cpSync(rec.recordsDir(), decoy, { recursive: true });
    fs.rmSync(rec.recordsDir(), { recursive: true, force: true });
    fs.symlinkSync(decoy, rec.recordsDir(), 'junction');
    expect(look({})).toEqual({ state: 'refused', reason: 'link' });
  });

  test('a record file that is a hard link: refused', () => {
    rec.recordProcess({ kind: 'session', id: 's1', project, pid: 4242 }, base);
    const file = rec.recordFilePath(project, 'session', 's1');
    const twin = path.join(project, 'twin.json');
    fs.linkSync(file, twin);
    expect(look({})).toEqual({ state: 'refused', reason: 'link' });
  });

  test('POSIX owner and mode (injected stat): another owner or a group/other bit is refused', () => {
    rec.recordProcess({ kind: 'session', id: 's1', project, pid: 4242 }, base);
    const fakeStat = (uid, mode) => ({ uid, mode, nlink: 1, isSymbolicLink: () => false, isDirectory: () => true, isFile: () => true });
    const fsWith = (uid, mode) => ({ ...fs, lstatSync: () => fakeStat(uid, mode), readFileSync: fs.readFileSync });
    expect(look({ platform: 'linux', getuid: () => 1000, fs: fsWith(1001, 0o40700) })).toEqual({ state: 'refused', reason: 'owner' });
    expect(look({ platform: 'linux', getuid: () => 1000, fs: fsWith(1000, 0o40755) })).toEqual({ state: 'refused', reason: 'mode' });
  });
});

describe('stale records and the folder bound', () => {
  test('prune removes records whose process is gone, malformed records, and records past the age bound; keeps live ones', () => {
    rec.recordProcess({ kind: 'session', id: 'live', project, pid: 4242 }, base);
    rec.recordProcess({ kind: 'session', id: 'dead', project, pid: 4343 }, base);
    rec.recordProcess({ kind: 'session', id: 'old', project, pid: 4444 }, base);
    fs.writeFileSync(path.join(rec.recordsDir(), `${'0'.repeat(40)}.json`), '{bad', { mode: 0o600 });
    const oldFile = rec.recordFilePath(project, 'session', 'old');
    const r = JSON.parse(fs.readFileSync(oldFile, 'utf-8'));
    fs.writeFileSync(oldFile, JSON.stringify({ ...r, recordedAt: new Date(Date.now() - rec.MAX_AGE_MS - 1000).toISOString() }), { mode: 0o600 });
    const kill = (pid) => { if (pid === 4343) { dead(); } return true; };
    expect(rec.pruneRecords({ ...base, kill })).toBe(3);
    const left = fs.readdirSync(rec.recordsDir()).filter((n) => n.endsWith('.json'));
    expect(left).toEqual([path.basename(rec.recordFilePath(project, 'session', 'live'))]);
  });

  test('over MAX_RECORDS: prune drops only dead, mismatched or over-age records; live matching ones are all kept and one warning is logged', () => {
    const t0 = 1_000_000_000_000;
    for (let i = 0; i < rec.MAX_RECORDS + 3; i++) {
      rec.recordProcess({ kind: 'session', id: `s${i}`, project, pid: 5000 + i }, { ...base, now: () => t0 + i * 1000 });
    }
    rec.recordProcess({ kind: 'session', id: 'gone1', project, pid: 4343 }, { ...base, now: () => t0 });
    logger.warn.mockClear();
    const kill = (pid) => { if (pid === 4343) { dead(); } return true; };
    expect(rec.pruneRecords({ ...base, kill, now: () => t0 + rec.MAX_RECORDS * 1000 })).toBe(1);
    const left = fs.readdirSync(rec.recordsDir()).filter((n) => n.endsWith('.json'));
    expect(left).toHaveLength(rec.MAX_RECORDS + 3);
    expect(fs.existsSync(rec.recordFilePath(project, 'session', 's0'))).toBe(true);
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  test('a record write prunes at most once per interval (a stamp file in the folder)', () => {
    const kill = jest.fn(ALIVE);
    rec.recordProcess({ kind: 'session', id: 'a', project, pid: 4242 }, { ...base, kill });
    const first = kill.mock.calls.length;
    rec.recordProcess({ kind: 'session', id: 'b', project, pid: 4343 }, { ...base, kill });
    expect(kill.mock.calls.length).toBe(first); // no second prune inside the interval
    expect(kill.mock.calls.every((c) => c[1] === 0)).toBe(true); // only probes, never a signal
  });
});

describe('a process records itself and removes the record when it ends', () => {
  test('recordOwn writes this process, and the exit step removes it', () => {
    rec.recordOwn('council', 'r1', project, base);
    const file = rec.recordFilePath(project, 'council', 'r1');
    expect(JSON.parse(fs.readFileSync(file, 'utf-8')).pid).toBe(process.pid);
    rec.removeOwnRecords();
    expect(fs.existsSync(file)).toBe(false);
  });

  test('removeOwnRecord: a finished leg or sub-wave drops only its own record, at once', () => {
    rec.recordOwn('session', 'leg1', project, base);
    rec.recordOwn('session', 'leg2', project, base);
    rec.removeOwnRecord('session', 'leg1', project);
    expect(fs.existsSync(rec.recordFilePath(project, 'session', 'leg1'))).toBe(false);
    expect(fs.existsSync(rec.recordFilePath(project, 'session', 'leg2'))).toBe(true);
    rec.recordProcess({ kind: 'session', id: 'leg3', project, pid: 4242 }, base); // not this process: never removed by it
    rec.removeOwnRecord('session', 'leg3', project);
    expect(fs.existsSync(rec.recordFilePath(project, 'session', 'leg3'))).toBe(true);
  });

  test('a record renamed into place while the exit step runs is kept (the step moves the file aside before reading it)', () => {
    rec.recordOwn('council', 'r3', project, base);
    const file = rec.recordFilePath(project, 'council', 'r3');
    const realRename = fs.renameSync;
    const spy = jest.spyOn(fs, 'renameSync').mockImplementation((a, b) => {
      realRename(a, b);
      if (a === file) { rec.recordProcess({ kind: 'council', id: 'r3', project, pid: 4242 }, base); } // lands right after the move
    });
    try { rec.removeOwnRecords(); } finally { spy.mockRestore(); }
    expect(JSON.parse(fs.readFileSync(file, 'utf-8')).pid).toBe(4242);
  });

  test('a record renamed into place while the exit step reads is kept', () => {
    rec.recordOwn('council', 'r4', project, base);
    const file = rec.recordFilePath(project, 'council', 'r4');
    const realRead = io.readRecordFile;
    let landed = false;
    const spy = jest.spyOn(io, 'readRecordFile').mockImplementation((...a) => {
      const out = realRead(...a);
      if (!landed) { landed = true; rec.recordProcess({ kind: 'council', id: 'r4', project, pid: 4242 }, base); } // lands between the read and the removal
      return out;
    });
    try { rec.removeOwnRecords(); } finally { spy.mockRestore(); }
    expect(JSON.parse(fs.readFileSync(file, 'utf-8')).pid).toBe(4242);
  });

  test('the exit step leaves a record another process has since replaced', () => {
    rec.recordOwn('council', 'r2', project, base);
    const file = rec.recordFilePath(project, 'council', 'r2');
    rec.recordProcess({ kind: 'council', id: 'r2', project, pid: 4242 }, base);
    rec.removeOwnRecords();
    expect(JSON.parse(fs.readFileSync(file, 'utf-8')).pid).toBe(4242);
  });
});

describe('a record file swapped between the check and the read', () => {
  test('the open handle must be the file that was checked: refused', () => {
    rec.recordProcess({ kind: 'session', id: 's1', project, pid: 4242 }, base);
    const swapped = { ...fs, fstatSync: (fd) => { const st = fs.fstatSync(fd); return Object.assign(Object.create(Object.getPrototypeOf(st)), st, { ino: -1 }); } };
    expect(rec.lookupRecord({ project, kind: 'session', id: 's1' }, { ...base, fs: swapped })).toEqual({ state: 'refused', reason: 'link' });
  });
});

describe('start identity', () => {
  test('Linux: field 22 of /proc/<pid>/stat, a name with spaces and parentheses included', () => {
    const stat = '4242 (a (b) c) S 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 98765 0 0';
    const fakeFs = { readFileSync: (p) => { expect(p).toBe('/proc/4242/stat'); return stat; } };
    expect(io.readStartIdentity(4242, { platform: 'linux', fs: fakeFs })).toBe('proc:98765');
  });

  test('macOS and Windows keep none that can be read without starting a program: null', () => {
    expect(io.readStartIdentity(4242, { platform: 'darwin' })).toBeNull();
    expect(io.readStartIdentity(4242, { platform: 'win32' })).toBeNull();
  });
});
