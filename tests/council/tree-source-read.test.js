// tests/council/tree-source-read.test.js
'use strict';

/**
 * #307 item 13: the copy reads each source file by its identity (src/council/tree-source-read.js): lstat, open (no
 * final link followed where the platform can), fstat, compare device and file id exactly (bigint), then read from the
 * descriptor. Every row runs on every OS CI runs, except the symlink row, which jest reports as skipped where the
 * platform or the user may not create a symlink (Windows without Developer Mode or the privilege).
 *
 * Named mutants (each restored by editing):
 * - IDENTITYSKIPPED: drop the dev/ino comparison: "a file replaced by another between lstat and open ..." reddens.
 * - IDENTITYASNUMBER: compare with Number() in place of BigInt(): "an fstat that agrees only as a double is not-file" reddens.
 * - READBYPATH: read by the name (fs.readFileSync(file)) in place of the descriptor: "a file replaced after the fstat is read from the
 *   descriptor ..." reddens.
 * - READUNBOUNDED: replace the chunked read with fs.readFileSync(fd): "a file that grows after the lstat is too-big, and no
 *   more than maxBytes plus one chunk is requested" reddens.
 * - FDLEAK: delete the closeSync on the identity-mismatch return: "the descriptor is closed once on every path" reddens.
 * - NOTFILEOPEN: delete `now.isFile() && `: "an fstat that is not a regular file is not-file" reddens.
 * - ZEROID: delete `BigInt(st.ino) !== 0n && `: "a file id of 0 is not-file: there is no identity to check" reddens.
 */
const fs = require('fs');
const path = require('path');
const { tempRoot } = require('../helpers/temp-root');
const { readSourceFile } = require('../../src/council/tree-source-read');
const { snapshotFromFolder } = require('../../src/council/tree-snapshot');

/** Whether this platform and user may create a symlink (probed once, in a folder of its own). */
const linkable = (() => {
  const t = tempRoot('tree-src-read-probe-');
  try { fs.writeFileSync(path.join(t, 'a'), 'x'); fs.symlinkSync(path.join(t, 'a'), path.join(t, 'b')); return true; } catch { return false; } finally { fs.rmSync(t, { recursive: true, force: true }); }
})();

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

  // Skipped (reported by jest) where the platform or the user may not create a symlink (Windows without Developer Mode).
  (linkable ? test : test.skip)('a link swapped in between lstat and open is not followed', () => {
    const target = path.join(scratch, 'target.txt');
    fs.writeFileSync(target, 'TARGET-CONTENT');
    let swapped = false;
    const io = { ...fs, openSync: (p, f) => { fs.unlinkSync(p); fs.symlinkSync(target, p); swapped = true; return fs.openSync(p, f); } };
    expect(readSourceFile(file, 1e6, { io })).toEqual({ ok: false, reason: 'not-file' });
    expect(swapped).toBe(true);
  });

  test('a file replaced after the fstat is read from the descriptor: the copy holds the original bytes', () => {
    // The swap is unlink then rename: Windows refuses a rename OVER a file that is open (measured: EPERM) but allows
    // both steps apart (measured 2026-12-10, Windows 11, NTFS), and POSIX allows them, so the row runs everywhere.
    const io = { ...fs, fstatSync: (fd, o) => {
      const st = fs.fstatSync(fd, o);
      fs.unlinkSync(file);
      fs.renameSync(other, file);
      return st;
    } };
    const r = readSourceFile(file, 1e6, { io });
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

  test('an fstat that is not a regular file is not-file', () => {
    let closes = 0;
    const io = { ...fs, lstatSync: () => ({ isFile: () => true, dev: 7n, ino: 5n, size: 1n }),
      fstatSync: () => ({ isFile: () => false, dev: 7n, ino: 5n, size: 1n }), closeSync: (fd) => { closes += 1; fs.closeSync(fd); } };
    expect(readSourceFile(file, 1e6, { io })).toEqual({ ok: false, reason: 'not-file' });
    expect(closes).toBe(1);
  });

  test('a file id of 0 is not-file: there is no identity to check', () => {
    const zero = () => ({ isFile: () => true, dev: 7n, ino: 0n, size: 1n });
    const io = { ...fs, lstatSync: zero, fstatSync: zero };
    expect(readSourceFile(file, 1e6, { io })).toEqual({ ok: false, reason: 'not-file' });
  });

  test('a comparison that throws is unreadable and the descriptor is closed', () => {
    let closes = 0;
    const io = { ...fs, lstatSync: () => ({ isFile: () => true, dev: 7n, ino: 5n, size: 1n }),
      fstatSync: () => ({ isFile: () => true, dev: undefined, ino: 5n, size: 1n }), closeSync: (fd) => { closes += 1; fs.closeSync(fd); } };
    expect(readSourceFile(file, 1e6, { io })).toEqual({ ok: false, reason: 'unreadable' });
    expect(closes).toBe(1);
  });

  test('a file that grew past maxBytes after the lstat is read, then too-big', () => {
    const readFile = () => Buffer.alloc(100, 'a'); // the lstat saw 14 bytes; the read returns 100
    expect(readSourceFile(file, 50, { readFile })).toEqual({ ok: false, reason: 'too-big' });
  });

  describe('the read is bounded by maxBytes', () => {
    const CHUNK = 64 * 1024;
    const counting = (extra = {}) => {
      const seen = { requested: 0, closes: 0 };
      const io = { ...fs,
        readSync: (fd, buf, off, len, pos) => { seen.requested += len; return fs.readSync(fd, buf, off, len, pos); },
        ...extra,
        closeSync: (fd) => { seen.closes += 1; fs.closeSync(fd); } };
      return { io, seen };
    };

    test('a file that grows after the lstat is too-big, and no more than maxBytes plus one chunk is requested', () => {
      fs.writeFileSync(file, Buffer.alloc(CHUNK * 20, 'g')); // on disk 1.25 MiB; the lstat below says 10 bytes
      // the injected lstat keeps dev and ino, so the identity check passes
      const { io, seen } = counting({ lstatSync: (p, o) => { const s = fs.lstatSync(p, o); return { isFile: () => true, dev: s.dev, ino: s.ino, size: 10n }; } });
      expect(readSourceFile(file, 100, { io })).toEqual({ ok: false, reason: 'too-big' });
      expect(seen.requested).toBeGreaterThan(0); // the read went through io.readSync, in chunks
      expect(seen.requested).toBeLessThanOrEqual(100 + CHUNK);
      expect(seen.closes).toBe(1);
    });

    test('a file of exactly maxBytes is returned whole; one byte more is too-big', () => {
      const exact = Buffer.from(Array.from({ length: 300 }, (_, i) => i % 251));
      fs.writeFileSync(file, exact);
      const r = readSourceFile(file, 300);
      expect(r.ok).toBe(true);
      expect(Buffer.compare(r.data, exact)).toBe(0);
      expect(readSourceFile(file, 299)).toEqual({ ok: false, reason: 'too-big' });
    });

    // B-OTH-4: a short read kept the whole 64 KiB chunk alive behind a subarray.
    test('a short read keeps no more than the bytes read', () => {
      fs.writeFileSync(file, Buffer.alloc(10, 'k'));
      let calls = 0;
      const { io } = counting({ readSync: (fd, buf, off, len, pos) => { calls += 1; return calls === 1 ? fs.readSync(fd, buf, off, 10, pos) : 0; } });
      const spy = jest.spyOn(Buffer, 'concat');
      try {
        const r = readSourceFile(file, CHUNK * 2, { io });
        expect(r.ok).toBe(true);
        expect(r.data.length).toBe(10);
        const parts = spy.mock.calls.flatMap(c => c[0]);
        expect(parts.length).toBeGreaterThan(0);
        for (const part of parts) { expect(part.buffer.byteLength).toBe(part.length); }
      } finally { spy.mockRestore(); }
    });

    test('a zero-byte file is an empty buffer', () => {
      fs.writeFileSync(file, '');
      const r = readSourceFile(file, 10);
      expect(r.ok).toBe(true);
      expect(r.data.length).toBe(0);
    });

    test('a file larger than one chunk and under the cap comes back byte-equal', () => {
      const big = Buffer.from(Array.from({ length: CHUNK * 2 + 123 }, (_, i) => (i * 7) % 256));
      fs.writeFileSync(file, big);
      const r = readSourceFile(file, CHUNK * 3);
      expect(r.ok).toBe(true);
      expect(Buffer.compare(r.data, big)).toBe(0);
    });

    test('a readSync that throws is unreadable and the descriptor is closed once', () => {
      const { io, seen } = counting({ readSync: () => { throw Object.assign(new Error('read'), { code: 'EIO' }); } });
      expect(readSourceFile(file, 1e6, { io })).toEqual({ ok: false, reason: 'unreadable' });
      expect(seen.closes).toBe(1);
    });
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
