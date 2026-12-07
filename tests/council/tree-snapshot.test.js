// tests/council/tree-snapshot.test.js
'use strict';

/**
 * #307 step 3a: the snapshot folder (src/council/tree-snapshot.js). Every folder these tests make
 * lives under one private scratch root, so the sweep never touches the machine's real temp leftovers.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const {
  createSnapshotDir, writeSnapshotFile, snapshotFromFolder, resolveCaps, TREE_CAPS,
} = require('../../src/council/tree-snapshot');

const MODULE = path.join(__dirname, '..', '..', 'src', 'council', 'tree-snapshot.js');
let scratch;
let tmpRoot;

beforeEach(() => {
  scratch = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'tree-test-')));
  tmpRoot = path.join(scratch, 'tmp');
  fs.mkdirSync(tmpRoot);
});
afterEach(() => {
  delete process.env.AMICUS_TREE_MAX_FILES;
  delete process.env.AMICUS_TREE_MAX_MB;
  fs.rmSync(scratch, { recursive: true, force: true });
});

function buildSource() {
  const src = path.join(scratch, 'src');
  fs.mkdirSync(path.join(src, 'nested'), { recursive: true });
  fs.mkdirSync(path.join(src, 'empty'));
  fs.mkdirSync(path.join(src, '.git'));
  fs.writeFileSync(path.join(src, 'a.txt'), 'alpha');
  fs.writeFileSync(path.join(src, 'nested', 'b.txt'), Buffer.from([1, 2, 3, 4]));
  fs.writeFileSync(path.join(src, '.env'), 'SECRET=1');
  fs.writeFileSync(path.join(src, 'opencode.json'), '{}');
  fs.writeFileSync(path.join(src, 'CLAUDE.md'), 'x');
  fs.writeFileSync(path.join(src, '.git', 'HEAD'), 'ref');
  return src;
}

/** A link at `link` leading outside: a file symlink, else (Windows without the privilege) a junction. */
function tryLink(outsideFile, outsideDir, link) {
  try { fs.symlinkSync(outsideFile, link, 'file'); return true; } catch { /* try a junction */ }
  try { fs.symlinkSync(outsideDir, link, 'junction'); return true; } catch { return false; }
}

describe('snapshotFromFolder', () => {
  test('copies exactly the regular, non-withheld files and counts what it leaves out', () => {
    const src = buildSource();
    const outside = path.join(scratch, 'outside.txt');
    fs.writeFileSync(outside, 'outside');
    const outsideDir = path.join(scratch, 'outside-dir');
    fs.mkdirSync(outsideDir);
    fs.writeFileSync(path.join(outsideDir, 'leak.txt'), 'leak');
    const linked = tryLink(outside, outsideDir, path.join(src, 'link.txt'));
    const r = snapshotFromFolder(src, 'run1', { tmpRoot });
    expect(r.ok).toBe(true);
    const { tree } = r;
    expect(fs.readFileSync(path.join(tree.dir, 'a.txt'), 'utf8')).toBe('alpha');
    expect([...fs.readFileSync(path.join(tree.dir, 'nested', 'b.txt'))]).toEqual([1, 2, 3, 4]);
    const all = [];
    const walk = (d, rel) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => {
      const r2 = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) { walk(path.join(d, e.name), r2); } else { all.push(r2); }
    });
    walk(tree.dir, '');
    expect(all.sort()).toEqual(['a.txt', 'nested/b.txt']);
    expect(tree.source).toBe('folder');
    expect(tree.files).toBe(2);
    expect(tree.bytes).toBe(9);
    expect(tree.withheld).toEqual({
      secret: 1, 'engine-config': 1, instructions: 1, git: 1, 'not-a-file': linked ? 1 : 0,
    });
    if (!linked) { console.warn('symlink creation refused on this platform: link assertions skipped'); }
    expect(fs.realpathSync(tree.dir).startsWith(fs.realpathSync(tmpRoot))).toBe(true);
    expect(fs.realpathSync(tree.dir).startsWith(fs.realpathSync(src))).toBe(false);
    tree.release();
  });

  test('release removes the folder and a second release does not throw', () => {
    const r = snapshotFromFolder(buildSource(), 'run1', { tmpRoot });
    expect(fs.existsSync(r.tree.dir)).toBe(true);
    r.tree.release();
    expect(fs.existsSync(r.tree.dir)).toBe(false);
    expect(() => r.tree.release()).not.toThrow();
  });

  test('a file cap of 1 refuses with the count, the cap and both env names, and leaves no folder', () => {
    process.env.AMICUS_TREE_MAX_FILES = '1';
    const r = snapshotFromFolder(buildSource(), 'run1', { tmpRoot });
    expect(r.ok).toBe(false);
    expect(r.code).toBe('BAD_ARGS');
    expect(r.message).toMatch(/^Error: /);
    expect(r.message).toContain('more than 1 files (2 found so far)');
    expect(r.message).toContain('AMICUS_TREE_MAX_FILES');
    expect(r.message).toContain('AMICUS_TREE_MAX_MB');
    expect(fs.readdirSync(tmpRoot)).toEqual([]);
  });

  test('a folder that does not exist is BAD_ARGS and creates nothing', () => {
    const r = snapshotFromFolder(path.join(scratch, 'nope'), 'run1', { tmpRoot });
    expect(r).toMatchObject({ ok: false, code: 'BAD_ARGS' });
    expect(fs.readdirSync(tmpRoot)).toEqual([]);
  });
});

describe('caps', () => {
  test('defaults, and env values that are not positive integers are ignored', () => {
    expect(resolveCaps({})).toEqual({ files: TREE_CAPS.files, bytes: TREE_CAPS.bytes });
    expect(resolveCaps({ AMICUS_TREE_MAX_FILES: '5', AMICUS_TREE_MAX_MB: '2' })).toEqual({ files: 5, bytes: 2 * 1024 * 1024 });
    for (const bad of ['0', '-3', '1.5', 'abc', '']) {
      expect(resolveCaps({ AMICUS_TREE_MAX_FILES: bad, AMICUS_TREE_MAX_MB: bad })).toEqual(resolveCaps({}));
    }
  });
});

describe('writeSnapshotFile', () => {
  test('writes below dir, counts, and refuses an escaping path and a byte cap', () => {
    const { dir, release } = createSnapshotDir('r', { tmpRoot });
    const counters = { files: 0, bytes: 0 };
    expect(writeSnapshotFile(dir, 'x/y/z.txt', Buffer.from('hi'), counters)).toEqual({ ok: true });
    expect(fs.readFileSync(path.join(dir, 'x', 'y', 'z.txt'), 'utf8')).toBe('hi');
    expect(counters).toEqual({ files: 1, bytes: 2 });
    for (const bad of ['../out.txt', 'a/../../out.txt', '/abs.txt']) {
      expect(writeSnapshotFile(dir, bad, Buffer.from('x'), counters)).toEqual({ ok: false, reason: 'path' });
    }
    expect(fs.existsSync(path.join(path.dirname(dir), 'out.txt'))).toBe(false);
    process.env.AMICUS_TREE_MAX_FILES = '1';
    expect(writeSnapshotFile(dir, 'more.txt', Buffer.from('x'), counters)).toEqual({ ok: false, reason: 'cap-files' });
    delete process.env.AMICUS_TREE_MAX_FILES;
    process.env.AMICUS_TREE_MAX_MB = '1';
    const big = Buffer.alloc(1024 * 1024);
    expect(writeSnapshotFile(dir, 'big.bin', big, counters)).toEqual({ ok: false, reason: 'cap-bytes' });
    release();
  });

  test('refuses to write through a link inside the snapshot', () => {
    const { dir, release } = createSnapshotDir('r', { tmpRoot });
    const outside = path.join(scratch, 'outdir');
    fs.mkdirSync(outside);
    let linked = true;
    try { fs.symlinkSync(outside, path.join(dir, 'lnk'), 'junction'); } catch { linked = false; }
    if (!linked) { console.warn('SKIPPED: directory link creation refused on this platform'); release(); return; }
    const res = writeSnapshotFile(dir, 'lnk/f.txt', Buffer.from('x'), { files: 0, bytes: 0 });
    expect(res).toEqual({ ok: false, reason: 'path' });
    expect(fs.readdirSync(outside)).toEqual([]);
    release();
  });
});

describe('createSnapshotDir', () => {
  test('sweeps amicus-tree-* folders older than 24 hours and keeps a recent one', () => {
    const old = path.join(tmpRoot, 'amicus-tree-old');
    const recent = path.join(tmpRoot, 'amicus-tree-recent');
    const other = path.join(tmpRoot, 'unrelated-old');
    for (const d of [old, recent, other]) { fs.mkdirSync(d); }
    const twoDays = new Date(Date.now() - 48 * 3600 * 1000);
    const anHour = new Date(Date.now() - 3600 * 1000);
    fs.utimesSync(old, twoDays, twoDays);
    fs.utimesSync(other, twoDays, twoDays);
    fs.utimesSync(recent, anHour, anHour);
    const { release } = createSnapshotDir('r', { tmpRoot });
    expect(fs.existsSync(old)).toBe(false);
    expect(fs.existsSync(recent)).toBe(true);
    expect(fs.existsSync(other)).toBe(true);
    release();
  });

  test('a forced process.exit without release still removes the folder', () => {
    const script = path.join(scratch, 'child.js');
    fs.writeFileSync(script, [
      "const { createSnapshotDir } = require(process.argv[2]);",
      "const { dir } = createSnapshotDir('r');",
      "require('fs').writeFileSync(require('path').join(dir, 'f.txt'), 'x');",
      "process.stdout.write(dir);",
      "process.exit(0);",
    ].join('\n'));
    const env = { ...process.env, TEMP: tmpRoot, TMP: tmpRoot, TMPDIR: tmpRoot };
    const r = spawnSync(process.execPath, [script, MODULE], { env, encoding: 'utf8', timeout: 20000 });
    expect(r.status).toBe(0);
    expect(r.stdout.startsWith(fs.realpathSync.native(tmpRoot))).toBe(true);
    expect(fs.existsSync(r.stdout)).toBe(false);
    expect(fs.readdirSync(tmpRoot)).toEqual([]);
  }, 30000);
});
