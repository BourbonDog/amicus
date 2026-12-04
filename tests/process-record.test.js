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

const rec = require('../src/utils/process-record');
const io = require('../src/utils/process-record-io');
const { getConfigDir } = require('../src/utils/config');

const ALIVE = () => true;
const dead = () => { const e = new Error('ESRCH'); e.code = 'ESRCH'; throw e; };
const eperm = () => { const e = new Error('EPERM'); e.code = 'EPERM'; throw e; };
const base = { kill: ALIVE, readStart: () => null };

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
    const want = crypto.createHash('sha256').update(`v1\0${physical}\0session\0abcd1234`).digest('hex').slice(0, 40);
    expect(names[0]).toBe(`${want}.json`);
  });

  test('the record holds pid, kind, id, the physical project, when, and the start identity', () => {
    rec.recordProcess({ kind: 'wave', id: 'w1', project, pid: 4242 }, { ...base, readStart: () => 'proc:77' });
    const r = JSON.parse(fs.readFileSync(rec.recordFilePath(project, 'wave', 'w1'), 'utf-8'));
    expect(r).toMatchObject({ v: 1, pid: 4242, kind: 'wave', id: 'w1', project: rec.physicalProject(project), start: 'proc:77' });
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

  test('a start identity that no longer matches (pid reuse): gone, file removed', () => {
    rec.recordProcess({ kind: 'session', id: 's1', project, pid: 4242 }, { ...base, readStart: () => 'proc:1' });
    expect(look({ readStart: () => 'proc:2' })).toEqual({ state: 'gone' });
    expect(fs.existsSync(rec.recordFilePath(project, 'session', 's1'))).toBe(false);
  });

  test('a recorded identity that can no longer be read: gone', () => {
    rec.recordProcess({ kind: 'session', id: 's1', project, pid: 4242 }, { ...base, readStart: () => 'proc:1' });
    expect(look({ readStart: () => null })).toEqual({ state: 'gone' });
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
    ['another version', { v: 2 }],
    ['a non-string identity', { start: 5 }],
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

  test('prune keeps at most MAX_RECORDS, dropping the oldest', () => {
    for (let i = 0; i < rec.MAX_RECORDS + 3; i++) {
      rec.recordProcess({ kind: 'session', id: `s${i}`, project, pid: 5000 + i }, { ...base, now: () => 1_000_000_000_000 + i * 1000 });
    }
    rec.pruneRecords({ ...base, now: () => 1_000_000_000_000 + rec.MAX_RECORDS * 1000 });
    const left = fs.readdirSync(rec.recordsDir()).filter((n) => n.endsWith('.json'));
    expect(left).toHaveLength(rec.MAX_RECORDS);
    expect(fs.existsSync(rec.recordFilePath(project, 'session', 's0'))).toBe(false);
    expect(fs.existsSync(rec.recordFilePath(project, 'session', `s${rec.MAX_RECORDS + 2}`))).toBe(true);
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

  test('the exit step leaves a record another process has since replaced', () => {
    rec.recordOwn('council', 'r2', project, base);
    const file = rec.recordFilePath(project, 'council', 'r2');
    rec.recordProcess({ kind: 'council', id: 'r2', project, pid: 4242 }, base);
    rec.removeOwnRecords();
    expect(JSON.parse(fs.readFileSync(file, 'utf-8')).pid).toBe(4242);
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
