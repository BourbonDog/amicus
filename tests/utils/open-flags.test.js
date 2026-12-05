'use strict';
/**
 * The open flags of the link-refusing writers (utils/run-file-write.js) come from Node's own table of the
 * platform's numbers, never from the `fs` object a test replaces or a caller injects. This file replaces
 * `fs` with an object that has no `constants` (the shape of a partial jest fs mock), and runs the POSIX
 * branch on every host by injecting the platform and a POSIX table, so the branch is exercised on Windows
 * too.
 */

jest.mock('fs', () => {
  const real = jest.requireActual('fs');
  const out = {};
  for (const k of ['lstatSync', 'writeFileSync', 'appendFileSync', 'openSync', 'closeSync', 'existsSync', 'mkdirSync',
    'readFileSync', 'realpathSync', 'readlinkSync', 'readdirSync', 'statSync']) { out[k] = real[k]; }
  return out; // no `constants`: the shape a partial mock has
});

/** Linux x86-64's numbers (asm-generic/fcntl.h): what a POSIX host would hand the writer. */
const LINUX = { O_RDONLY: 0, O_WRONLY: 1, O_CREAT: 0o100, O_TRUNC: 0o1000, O_APPEND: 0o2000, O_NONBLOCK: 0o4000, O_NOFOLLOW: 0o400000 };
const enoent = () => { const e = new Error('ENOENT'); e.code = 'ENOENT'; throw e; };

const rfw = () => require('../../src/utils/run-file-write');

test('the fs in use has no constants (the condition under test)', () => {
  expect(require('fs').constants).toBeUndefined();
});

test('POSIX: a write opens with O_NOFOLLOW, from the injected table, though fs has no constants', () => {
  const writeFileSync = jest.fn();
  rfw().writeRunFile('/r/run.json', 'x', { mode: 0o600 }, { lstatSync: enoent, writeFileSync, platform: 'linux', constants: LINUX });
  expect(writeFileSync).toHaveBeenCalledWith('/r/run.json', 'x',
    { mode: 0o600, flag: LINUX.O_WRONLY | LINUX.O_CREAT | LINUX.O_NOFOLLOW | LINUX.O_NONBLOCK | LINUX.O_TRUNC });
});

test('POSIX: an append opens with O_NOFOLLOW and O_APPEND', () => {
  const appendFileSync = jest.fn();
  rfw().appendSessionFile('/s/log.jsonl', 'x', {}, { lstatSync: enoent, appendFileSync, platform: 'linux', constants: LINUX });
  expect(appendFileSync).toHaveBeenCalledWith('/s/log.jsonl', 'x',
    { flag: LINUX.O_WRONLY | LINUX.O_CREAT | LINUX.O_NOFOLLOW | LINUX.O_NONBLOCK | LINUX.O_APPEND });
});

test('POSIX: a descriptor open carries the same flags', () => {
  const openSync = jest.fn(() => 7);
  expect(rfw().openRunFileForWrite('/r/debug.log', 'a', 'run', { lstatSync: enoent, openSync, platform: 'darwin', constants: LINUX })).toBe(7);
  expect(openSync).toHaveBeenCalledWith('/r/debug.log', LINUX.O_WRONLY | LINUX.O_CREAT | LINUX.O_NOFOLLOW | LINUX.O_NONBLOCK | LINUX.O_APPEND);
});

test('POSIX: a read (utils/run-file-read.js) opens read-only with O_NOFOLLOW and O_NONBLOCK; Windows keeps the string flag', () => {
  expect(rfw().openFlags('r', 'linux', LINUX)).toBe(LINUX.O_RDONLY | LINUX.O_NOFOLLOW | LINUX.O_NONBLOCK);
  expect(rfw().openFlags('r', 'darwin', LINUX)).toBe(LINUX.O_RDONLY | LINUX.O_NOFOLLOW | LINUX.O_NONBLOCK);
  expect(rfw().openFlags('r', 'win32', LINUX)).toBe('r');
});

test('POSIX with no table injected: the platform table is read, never the replaced fs (no throw)', () => {
  const appendFileSync = jest.fn();
  expect(() => rfw().appendSessionFile('/s/log.jsonl', 'x', {}, { lstatSync: enoent, appendFileSync, platform: 'linux' })).not.toThrow();
  const { constants } = require('fs/promises'); // Node's own table on this host
  const opts = appendFileSync.mock.calls[0][2];
  if (typeof constants.O_NOFOLLOW === 'number') {
    expect(opts.flag & constants.O_NOFOLLOW).toBe(constants.O_NOFOLLOW); // eslint-disable-line no-bitwise
  } else {
    expect(opts).toEqual({}); // a host table without the flag (Windows): fs's own default flag
  }
});

test('Windows: fs\'s own string flag, whatever the table holds', () => {
  const writeFileSync = jest.fn();
  rfw().writeRunFile('C:\\r\\run.json', 'x', { mode: 0o600 }, { lstatSync: enoent, writeFileSync, platform: 'win32', constants: LINUX });
  expect(writeFileSync).toHaveBeenCalledWith('C:\\r\\run.json', 'x', { mode: 0o600 });
});

test('openFlags: a table without O_NOFOLLOW gives the string flag; a missing table does not throw', () => {
  const { openFlags } = rfw();
  expect(openFlags('w', 'linux', { O_WRONLY: 1 })).toBe('w');
  expect(openFlags('a', 'linux', LINUX)).toBe(LINUX.O_WRONLY | LINUX.O_CREAT | LINUX.O_NOFOLLOW | LINUX.O_NONBLOCK | LINUX.O_APPEND);
  expect(() => openFlags('w', 'linux')).not.toThrow();
});

test('POSIX: a process record is read through one handle opened with O_NOFOLLOW, from the injected table', () => {
  const st = { isSymbolicLink: () => false, isFile: () => true, nlink: 1, uid: 501, mode: 0o100600, ino: 9, dev: 3 };
  const openSync = jest.fn(() => 5);
  const model = { lstatSync: () => st, openSync, fstatSync: () => st, readFileSync: () => '{"id":"r1"}', closeSync: () => {} };
  const io = require('../../src/utils/process-record-io');
  expect(io.readRecordFile('/rec/r1.json', { fs: model, platform: 'linux', getuid: () => 501, constants: LINUX })).toEqual({ record: { id: 'r1' } });
  expect(openSync).toHaveBeenCalledWith('/rec/r1.json', LINUX.O_RDONLY | LINUX.O_NOFOLLOW);
});

test('the table the writers use is Node\'s own (fs/promises), present though fs is replaced', () => {
  const t = rfw().platformConstants();
  expect(t).toBe(require('fs/promises').constants);
  expect(typeof t.O_WRONLY).toBe('number');
});
