// tests/council/tree-snapshot-write.test.js
'use strict';

/**
 * #307 step 3a, council round 2 B2: a copied file is whole or absent. writeSnapshotFile writes until every byte is
 * written (a short write is continued) and, when a write fails after the file was created, removes the part file and
 * reports `unreadable` (the folder copy counts it and goes on).
 *
 * Named mutant PARTIALFILEKEPT (tree-snapshot.js: delete the `fs.unlinkSync(target)` line): the "throws mid-write"
 * rows redden (the part file is still there).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { writeSnapshotFile, snapshotFromFolder } = require('../../src/council/tree-snapshot');

let tmp;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tree-snapshot-write-')); });
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

const DATA = Buffer.from('0123456789abcdefghij');

/** A write seam that writes at most `max` bytes per call (a short write), via the real fs. */
const shortWrites = (max) => jest.fn((fd, buf, off, len) => fs.writeSync(fd, buf, off, Math.min(max, len)));
/** A write seam that writes `first` bytes, then throws. */
const throwsAfter = (first) => {
  let calls = 0;
  return jest.fn((fd, buf, off, len) => {
    calls += 1;
    if (calls === 1) { return fs.writeSync(fd, buf, off, Math.min(first, len)); }
    throw Object.assign(new Error('EIO: i/o error, write'), { code: 'EIO' });
  });
};

test('short writes are continued until the whole file is written', () => {
  const counters = { files: 0, bytes: 0 };
  const seam = shortWrites(3);
  const r = writeSnapshotFile(tmp, 'sub/a.txt', DATA, counters, { writeSync: seam });
  expect(r).toEqual({ ok: true });
  expect(fs.readFileSync(path.join(tmp, 'sub', 'a.txt'))).toEqual(DATA);
  expect(seam.mock.calls.length).toBe(7); // 20 bytes, 3 at a time
  expect(counters).toEqual({ files: 1, bytes: DATA.length });
});

test('a write that makes no progress is a failure, and the part file is removed', () => {
  const counters = { files: 0, bytes: 0 };
  const r = writeSnapshotFile(tmp, 'a.txt', DATA, counters, { writeSync: jest.fn(() => 0) });
  expect(r).toEqual({ ok: false, reason: 'unreadable' });
  expect(fs.existsSync(path.join(tmp, 'a.txt'))).toBe(false);
  expect(counters).toEqual({ files: 0, bytes: 0 });
});

test('a write that throws mid-file: the part file is removed, reported unreadable, nothing counted', () => {
  const counters = { files: 0, bytes: 0 };
  const r = writeSnapshotFile(tmp, 'sub/a.txt', DATA, counters, { writeSync: throwsAfter(5) });
  expect(r).toEqual({ ok: false, reason: 'unreadable' });
  expect(fs.existsSync(path.join(tmp, 'sub', 'a.txt'))).toBe(false);
  expect(counters).toEqual({ files: 0, bytes: 0 });
});

test('a folder copy whose write throws mid-file counts it unreadable and goes on with the rest', () => {
  const src = path.join(tmp, 'src');
  fs.mkdirSync(src);
  fs.writeFileSync(path.join(src, 'a.txt'), DATA);
  fs.writeFileSync(path.join(src, 'b.txt'), 'bee');
  const roots = path.join(tmp, 'roots');
  fs.mkdirSync(roots);
  let failOnce = true;
  const writeSync = jest.fn((fd, buf, off, len) => {
    if (failOnce && len === DATA.length) { failOnce = false; fs.writeSync(fd, buf, off, 4); throw new Error('EIO'); }
    return fs.writeSync(fd, buf, off, len);
  });
  const r = snapshotFromFolder(src, 'r1', { tmpRoot: roots, writeSync });
  try {
    expect(r.ok).toBe(true);
    expect(fs.readdirSync(r.tree.dir)).toEqual(['b.txt']);
    expect(r.tree.withheld.unreadable).toBe(1);
    expect(r.tree.files).toBe(1);
  } finally { r.tree.release(); }
});

/** Council round 2 review M6: the descriptor is closed exactly once on every path. Named mutant DOUBLECLOSE: in the
 *  catch, call close(fd) again without the `if (open)` guard: the "close throws" row reddens. */
describe('the descriptor is closed once', () => {
  const counting = (throwOnFirst) => {
    const calls = [];
    const closeSync = jest.fn((fd) => {
      calls.push(fd);
      fs.closeSync(fd);
      if (throwOnFirst && calls.length === 1) { throw Object.assign(new Error('EIO: close'), { code: 'EIO' }); }
    });
    return { calls, closeSync };
  };

  test('a whole write closes once', () => {
    const { calls, closeSync } = counting(false);
    expect(writeSnapshotFile(tmp, 'a.txt', DATA, { files: 0, bytes: 0 }, { closeSync })).toEqual({ ok: true });
    expect(calls).toHaveLength(1);
  });

  test('a write that throws closes once, then removes the file', () => {
    const { calls, closeSync } = counting(false);
    expect(writeSnapshotFile(tmp, 'a.txt', DATA, { files: 0, bytes: 0 }, { closeSync, writeSync: throwsAfter(3) })).toEqual({ ok: false, reason: 'unreadable' });
    expect(calls).toHaveLength(1);
    expect(fs.existsSync(path.join(tmp, 'a.txt'))).toBe(false);
  });

  test('a close that throws after a whole write is not retried; the file is removed and reported unreadable', () => {
    const { calls, closeSync } = counting(true);
    expect(writeSnapshotFile(tmp, 'a.txt', DATA, { files: 0, bytes: 0 }, { closeSync })).toEqual({ ok: false, reason: 'unreadable' });
    expect(calls).toHaveLength(1);
    expect(fs.existsSync(path.join(tmp, 'a.txt'))).toBe(false);
  });
});
