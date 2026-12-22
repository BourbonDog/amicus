'use strict';
/**
 * Before any open that could block (a FIFO opened for reading or for writing waits for the other end), the in-place
 * writers of a session or run folder and the session lock judge the entry at the name
 * (src/utils/run-file-write.js :: refuseLinkAt): one that exists and is not a regular file (a FIFO, a socket, a
 * device, a directory) is refused, naming it, and nothing is opened. On Linux and macOS the in-place writers also
 * open with O_NONBLOCK, so a FIFO put there after the check cannot block either. Shown on a model io for Linux, macOS
 * and Windows (no FIFO is ever created on this machine), and for the lock through spies on the real fs.
 */
const fs = require('fs');
const path = require('path');
const { tempRoot } = require('./helpers/temp-root');

const rfw = () => require('../src/utils/run-file-write');
const SHAPE = /is not a regular file \(a FIFO, a socket, a device or a directory\), so amicus does not open it/;
const C = { O_RDONLY: 0, O_WRONLY: 1, O_CREAT: 0x40, O_TRUNC: 0x200, O_APPEND: 0x400, O_NONBLOCK: 0x800, O_NOFOLLOW: 0x20000 }; // Linux numbers

/** A model io whose lstat answers `kind` ('file', 'fifo', 'socket', 'dir') at the file; every open or write is recorded. */
function modelIo(platform, kind) {
  const calls = [];
  const stat = { isSymbolicLink: () => false, isFile: () => kind === 'file', isFIFO: () => kind === 'fifo',
    isSocket: () => kind === 'socket', isDirectory: () => kind === 'dir', nlink: 1 };
  return { calls, io: {
    platform, constants: C,
    lstatSync: () => stat,
    openSync: (...a) => { calls.push(['open', ...a]); return 7; },
    writeFileSync: (...a) => { calls.push(['write', ...a]); },
    appendFileSync: (...a) => { calls.push(['append', ...a]); },
  } };
}

const WRITERS = [
  ['writeSessionFile', (f, io) => rfw().writeSessionFile(f, 'x', {}, io)],
  ['appendSessionFile', (f, io) => rfw().appendSessionFile(f, 'x', {}, io)],
  ['writeRunFile', (f, io) => rfw().writeRunFile(f, 'x', {}, io)],
  ['appendRunFile', (f, io) => rfw().appendRunFile(f, 'x', {}, io)],
  ['openRunFileForWrite (a)', (f, io) => rfw().openRunFileForWrite(f, 'a', 'sessions', io)],
];
const FILE = { linux: '/p/s1/conversation.jsonl', darwin: '/p/s1/conversation.jsonl', win32: 'C:\\p\\s1\\conversation.jsonl' };

describe('the in-place writers refuse an entry that is not a regular file, before any open', () => {
  const rows = [];
  for (const [label, write] of WRITERS) {
    for (const platform of Object.keys(FILE)) { for (const kind of ['fifo', 'socket', 'dir']) { rows.push([label, platform, kind, write]); } }
  }
  test.each(rows)('%s on %s: a %s', (_label, platform, kind, write) => {
    const m = modelIo(platform, kind);
    expect(() => write(FILE[platform], m.io)).toThrow(SHAPE);
    expect(m.calls).toEqual([]);
  });
  test.each(WRITERS.flatMap(([label, write]) => Object.keys(FILE).map((p) => [label, p, write])))(
    'positive control: %s on %s writes a plain file once', (_label, platform, write) => {
      const m = modelIo(platform, 'file');
      write(FILE[platform], m.io);
      expect(m.calls).toHaveLength(1);
    });
});

test('fail closed: a stat that cannot say whether it is a regular file is refused, never opened', () => {
  const calls = [];
  const io = { platform: 'linux', constants: C, lstatSync: () => ({ isSymbolicLink: () => false, nlink: 1 }),
    writeFileSync: (...a) => { calls.push(a); }, appendFileSync: (...a) => { calls.push(a); } };
  expect(() => rfw().writeSessionFile(FILE.linux, 'x', {}, io)).toThrow(/cannot be read \(EINVAL\)|does not use it|link to a network, device or unreadable location/);
  expect(calls).toEqual([]);
});

describe('the in-place writers open with O_NONBLOCK on POSIX', () => {
  test.each(['linux', 'darwin'])('%s: a write and an append carry O_NONBLOCK and O_NOFOLLOW', (platform) => {
    expect(rfw().openFlags('w', platform, C)).toBe(C.O_WRONLY | C.O_CREAT | C.O_NOFOLLOW | C.O_NONBLOCK | C.O_TRUNC);
    expect(rfw().openFlags('a', platform, C)).toBe(C.O_WRONLY | C.O_CREAT | C.O_NOFOLLOW | C.O_NONBLOCK | C.O_APPEND);
  });
  test('win32: fs\'s own string flag (Windows has no FIFO in a folder)', () => {
    expect(rfw().openFlags('w', 'win32', C)).toBe('w');
  });
});

describe('the session lock', () => {
  let dir;
  beforeEach(() => { dir = path.join(tempRoot('lock-shape-'), 's1'); fs.mkdirSync(dir); });
  afterEach(() => { jest.restoreAllMocks(); lock().releaseLock(dir); fs.rmSync(path.dirname(dir), { recursive: true, force: true }); });
  const lockPath = () => path.join(dir, 'session.lock');
  const lock = () => require('../src/utils/session-lock');

  test('an existing lock that answers as a FIFO is refused before it is opened or read', () => {
    fs.writeFileSync(lockPath(), '{}');
    const realLstat = fs.lstatSync;
    const touches = [];
    jest.spyOn(fs, 'lstatSync').mockImplementation((p, ...r) => {
      const st = realLstat.call(fs, p, ...r);
      return path.resolve(String(p)) === path.resolve(lockPath())
        ? Object.assign(Object.create(Object.getPrototypeOf(st)), st, { isFile: () => false, isFIFO: () => true }) : st;
    });
    const realOpen = fs.openSync; const realRead = fs.readFileSync;
    jest.spyOn(fs, 'openSync').mockImplementation((p, ...r) => { if (path.resolve(String(p)) === path.resolve(lockPath())) { touches.push('open'); } return realOpen.call(fs, p, ...r); });
    jest.spyOn(fs, 'readFileSync').mockImplementation((p, ...r) => { if (typeof p === 'string' && path.resolve(p) === path.resolve(lockPath())) { touches.push('read'); } return realRead.call(fs, p, ...r); });
    expect(() => lock().acquireLock(dir, 'headless')).toThrow(SHAPE);
    expect(touches).toEqual([]);
  });
  /** Make the lock's lstat answer as `shape` from its `fromCall`-th lstat on (the two refuseLinkAt checks come first). */
  const shapeFrom = (fromCall, shape) => {
    const realLstat = fs.lstatSync; let n = 0;
    jest.spyOn(fs, 'lstatSync').mockImplementation((p, ...r) => {
      const st = realLstat.call(fs, p, ...r);
      if (path.resolve(String(p)) !== path.resolve(lockPath())) { return st; }
      n += 1;
      return n >= fromCall ? Object.assign(Object.create(Object.getPrototypeOf(st)), st, shape) : st;
    });
  };
  const recordLockReads = () => {
    const touches = []; const realRead = fs.readFileSync;
    jest.spyOn(fs, 'readFileSync').mockImplementation((p, ...r) => { if (typeof p === 'string' && path.resolve(p) === path.resolve(lockPath())) { touches.push('read'); } return realRead.call(fs, p, ...r); });
    return touches;
  };
  const liveLock = () => JSON.stringify({ timestamp: new Date().toISOString(), hostname: 'h', mode: 'headless' });

  test('a FIFO put at the lock after both checks is refused by the read, which never opens it bare; the lock is not replaced', () => {
    const text = liveLock();
    fs.writeFileSync(lockPath(), text);
    shapeFrom(3, { isFile: () => false, isFIFO: () => true });
    const touches = recordLockReads();
    expect(() => lock().acquireLock(dir, 'headless')).toThrow(SHAPE);
    expect(touches).toEqual([]);
    jest.restoreAllMocks();
    expect(fs.readFileSync(lockPath(), 'utf8')).toBe(text); // not replaced
  });
  test.each([
    ['a hard link made after both checks', { nlink: 2 }, /is a file shared with another name on disk \(a hard link\)/],
    ['a link made after both checks', { isSymbolicLink: () => true, isFile: () => false }, /is a link inside amicus's sessions directory/],
  ])('%s: refused, and the live lock is not replaced', (_label, shape, sentence) => {
    const text = liveLock();
    fs.writeFileSync(lockPath(), text);
    shapeFrom(3, shape);
    expect(() => lock().acquireLock(dir, 'headless')).toThrow(sentence);
    jest.restoreAllMocks();
    expect(fs.readFileSync(lockPath(), 'utf8')).toBe(text);
  });
  test('a lock that keeps changing while it is read is not replaced: the caller is told it could not be read', () => {
    const text = liveLock();
    fs.writeFileSync(lockPath(), text);
    const realLstat = fs.lstatSync; let ino = 1000;
    jest.spyOn(fs, 'lstatSync').mockImplementation((p, ...r) => {
      const st = realLstat.call(fs, p, ...r);
      return path.resolve(String(p)) === path.resolve(lockPath()) ? Object.assign(Object.create(Object.getPrototypeOf(st)), st, { ino: ino++ }) : st;
    });
    expect(() => lock().acquireLock(dir, 'headless')).toThrow(/session\.lock kept changing while amicus read it, so amicus does not replace it/);
    jest.restoreAllMocks();
    expect(fs.readFileSync(lockPath(), 'utf8')).toBe(text);
  });
  test('positive control: a lock that vanishes between the checks and the read is replaced (it was not held)', () => {
    fs.writeFileSync(lockPath(), liveLock());
    const rfr = require('../src/utils/run-file-read');
    const real = rfr.readSessionFile;
    jest.spyOn(rfr, 'readSessionFile').mockImplementation((f, ...r) => {
      if (path.resolve(String(f)) === path.resolve(lockPath())) { fs.rmSync(lockPath()); }
      return real(f, ...r);
    });
    lock().acquireLock(dir, 'headless');
    expect(JSON.parse(fs.readFileSync(lockPath(), 'utf8')).pid).toBe(process.pid);
  });
  test('a directory at the lock name is refused', () => {
    fs.mkdirSync(lockPath());
    expect(() => lock().acquireLock(dir, 'headless')).toThrow(SHAPE);
  });
  test('positive control: a missing lock is created, and an unreadable old one is replaced', () => {
    lock().acquireLock(dir, 'headless');
    expect(JSON.parse(fs.readFileSync(lockPath(), 'utf8')).pid).toBe(process.pid);
    lock().releaseLock(dir);
    fs.writeFileSync(lockPath(), 'not json');
    lock().acquireLock(dir, 'headless');
    expect(JSON.parse(fs.readFileSync(lockPath(), 'utf8')).pid).toBe(process.pid);
  });
});
