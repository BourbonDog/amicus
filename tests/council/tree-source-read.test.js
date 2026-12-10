// tests/council/tree-source-read.test.js
'use strict';

/**
 * #307 item 13: the copy reads each source file by its identity (src/council/tree-source-read.js): lstat, open (no
 * final link followed where the platform can), fstat, compare device and file id exactly (bigint), then read from the
 * descriptor. The real-fs rows run on every OS CI runs; the two that need what a platform may refuse (a symlink, a
 * rename over an open file) return early there, as each row says.
 *
 * Named mutants (each restored by editing):
 * - IDENTITYSKIPPED: drop the dev/ino comparison: "a file replaced by another between lstat and open ..." reddens.
 * - IDENTITYASNUMBER: compare with Number() in place of BigInt(): "an fstat that agrees only as a double is not-file" reddens.
 * - READBYPATH: fs.readFileSync(file) for fs.readFileSync(fd): "a file replaced after the fstat is read from the
 *   descriptor ..." reddens (where the platform lets a file be renamed over while it is open; not on win32).
 * - FDLEAK: delete the closeSync on the identity-mismatch return: "the descriptor is closed once on every path" reddens.
 */
const fs = require('fs');
const path = require('path');
const { tempRoot } = require('../helpers/temp-root');
const { readSourceFile } = require('../../src/council/tree-source-read');
const { snapshotFromFolder } = require('../../src/council/tree-snapshot');

let scratch;
let src;
let file;
let other;

beforeEach(() => {
  scratch = tempRoot('tree-src-read-');
  src = path.join(scratch, 'src');
  fs.mkdirSync(src);
  file = path.join(src, 'a.txt');
  other = path.join(scratch, 'other.txt'); // outside the source folder, so the walk never copies it
  fs.writeFileSync(file, 'original-bytes');
  fs.writeFileSync(other, 'OTHER-CONTENT');
});
afterEach(() => { fs.rmSync(scratch, { recursive: true, force: true }); });

describe('readSourceFile', () => {
  test('a plain file is read', () => {
    const r = readSourceFile(file, 1e6);
    expect(r.ok).toBe(true);
    expect(r.data.toString()).toBe('original-bytes');
  });

  test('a missing file is missing', () => {
    expect(readSourceFile(path.join(src, 'gone.txt'), 1e6)).toEqual({ ok: false, reason: 'missing' });
  });

  test('a folder is not-file', () => {
    expect(readSourceFile(src, 1e6)).toEqual({ ok: false, reason: 'not-file' });
  });

  test('a file over maxBytes is too-big and is never opened', () => {
    const io = { ...fs, openSync: () => { throw new Error('opened'); } };
    expect(readSourceFile(file, 3, { io })).toEqual({ ok: false, reason: 'too-big' });
  });

  test('a file replaced by another between lstat and open is withheld, counted not-a-file, and the copy goes on', () => {
    const io = { ...fs, openSync: (p, f) => { fs.renameSync(other, p); return fs.openSync(p, f); } };
    expect(readSourceFile(file, 1e6, { io })).toEqual({ ok: false, reason: 'not-file' });

    // Through the copy: the same swap for one of two files.
    fs.writeFileSync(file, 'original-bytes');
    fs.writeFileSync(other, 'OTHER-CONTENT');
    fs.writeFileSync(path.join(src, 'b.txt'), 'kept');
    const tmpRoot = path.join(scratch, 'tmp');
    fs.mkdirSync(tmpRoot);
    const swapIo = { ...fs, openSync: (p, f) => { if (p === file) { fs.renameSync(other, p); } return fs.openSync(p, f); } };
    const r = snapshotFromFolder(src, 'run1', { tmpRoot, io: swapIo });
    expect(r.ok).toBe(true);
    try {
      expect(r.tree.withheld['not-a-file']).toBe(1);
      expect(r.tree.files).toBe(1);
      expect(fs.readFileSync(path.join(r.tree.dir, 'b.txt'), 'utf8')).toBe('kept');
      expect(fs.existsSync(path.join(r.tree.dir, 'a.txt'))).toBe(false);
    } finally { r.tree.release(); }
  });

  test('a link swapped in between lstat and open is not followed', () => {
    const target = path.join(scratch, 'target.txt');
    fs.writeFileSync(target, 'TARGET-CONTENT');
    let linkErr = null;
    const io = { ...fs, openSync: (p, f) => {
      fs.unlinkSync(p);
      try { fs.symlinkSync(target, p); } catch (e) { linkErr = e; fs.writeFileSync(p, 'original-bytes'); }
      return fs.openSync(p, f);
    } };
    const r = readSourceFile(file, 1e6, { io });
    if (linkErr && linkErr.code === 'EPERM') { return; } // the platform or the user may not create a symlink (Windows without Developer Mode)
    if (linkErr) { throw linkErr; }
    expect(r).toEqual({ ok: false, reason: 'not-file' });
  });

  test('a file replaced after the fstat is read from the descriptor: the copy holds the original bytes', () => {
    let renameErr = null;
    const io = { ...fs, fstatSync: (fd, o) => {
      const st = fs.fstatSync(fd, o);
      try { fs.renameSync(other, file); } catch (e) { renameErr = e; }
      return st;
    } };
    const r = readSourceFile(file, 1e6, { io });
    if (renameErr) {
      // Windows refuses a rename over a file that is open (measured: EPERM); the row cannot be staged there.
      if (process.platform === 'win32' && (renameErr.code === 'EPERM' || renameErr.code === 'EBUSY')) { return; }
      throw renameErr;
    }
    expect(r.ok).toBe(true);
    expect(r.data.toString()).toBe('original-bytes');
    expect(r.data.toString()).not.toMatch(/[A-Z]/); // no byte of other's content (all capitals) came through
    expect(fs.readFileSync(file, 'utf8')).toBe('OTHER-CONTENT'); // the swap did happen
  });

  test('an fstat that disagrees with the lstat is not-file', () => {
    const fake = (ino) => ({ isFile: () => true, dev: 7, ino, size: 1 });
    const io = { ...fs, lstatSync: () => fake(1), fstatSync: () => fake(2) };
    expect(readSourceFile(file, 1e6, { io })).toEqual({ ok: false, reason: 'not-file' });
  });

  test('an fstat that agrees only as a double is not-file', () => {
    const fake = (ino) => ({ isFile: () => true, dev: 7n, ino, size: 1n });
    expect(Number(2n ** 60n)).toBe(Number(2n ** 60n + 1n)); // the two ids are equal once turned into numbers
    const io = { ...fs, lstatSync: () => fake(2n ** 60n), fstatSync: () => fake(2n ** 60n + 1n) };
    expect(readSourceFile(file, 1e6, { io })).toEqual({ ok: false, reason: 'not-file' });
  });

  test('the descriptor is closed once on every path', () => {
    const fake = (ino) => ({ isFile: () => true, dev: 7, ino, size: 1 });
    const rows = [
      ['a plain read', {}, {}, true],
      ['the fstat mismatch', { lstatSync: () => fake(1), fstatSync: () => fake(2) }, {}, false],
      ['an fstatSync that throws', { fstatSync: () => { throw Object.assign(new Error('fstat'), { code: 'EIO' }); } }, {}, false],
      ['a read that throws', {}, { readFile: () => { throw Object.assign(new Error('read'), { code: 'EIO' }); } }, false],
    ];
    for (const [name, ioOver, extra, ok] of rows) {
      let closes = 0;
      const io = { ...fs, ...ioOver, closeSync: (fd) => { closes += 1; fs.closeSync(fd); } };
      const r = readSourceFile(file, 1e6, { io, ...extra });
      expect({ name, ok: r.ok, closes }).toEqual({ name, ok, closes: 1 });
    }
  });
});
