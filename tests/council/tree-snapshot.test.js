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
      secret: 1, 'engine-config': 1, instructions: 1, git: 1, 'not-a-file': linked ? 1 : 0, unreadable: 0,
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

  test('a withheld folder is skipped whole and counted once, at any depth', () => {
    const src = path.join(scratch, 'src2');
    fs.mkdirSync(path.join(src, '.git', 'objects'), { recursive: true });
    for (let i = 0; i < 50; i++) { fs.writeFileSync(path.join(src, '.git', 'objects', `o${i}`), 'x'); }
    fs.mkdirSync(path.join(src, 'sub', '.OpenCode'), { recursive: true });
    fs.writeFileSync(path.join(src, 'sub', '.OpenCode', 'x.md'), 'x');
    fs.writeFileSync(path.join(src, 'sub', '.OpenCode', 'y.md'), 'x');
    fs.writeFileSync(path.join(src, 'sub', 'keep.txt'), 'k');
    const r = snapshotFromFolder(src, 'run1', { tmpRoot });
    expect(r.ok).toBe(true);
    expect(r.tree.withheld.git).toBe(1);
    expect(r.tree.withheld['engine-config']).toBe(1);
    expect(r.tree.files).toBe(1);
    r.tree.release();
  });

  test('a regular file that cannot be read is counted as unreadable, not as not-a-file', () => {
    const src = buildSource();
    const readFile = () => { throw Object.assign(new Error('denied'), { code: 'EACCES' }); };
    const r = snapshotFromFolder(src, 'run1', { tmpRoot, readFile });
    expect(r.ok).toBe(true);
    expect(r.tree.withheld.unreadable).toBe(2);
    expect(r.tree.withheld['not-a-file']).toBe(0);
    expect(r.tree.files).toBe(0);
    r.tree.release();
  });

  // Council round 4 B1. Named mutant UNREADABLESECRETFAILS (tree-snapshot.js :: fillFromFolder: delete the line that
  // skips a folder the rules withhold whole): the unreadable rows redden (the whole copy fails). "Unreadable" is stood in
  // by the walker's readdir seam (no chmod: it means nothing on Windows), matched by the folder's own name.
  const unreadable = (names) => {
    const calls = [];
    const readdirSync = (p, o) => {
      calls.push(path.basename(p));
      if (names.includes(path.basename(p))) { throw Object.assign(new Error('denied'), { code: 'EACCES' }); }
      return fs.readdirSync(p, o);
    };
    return { readdirSync, calls };
  };
  const secretSource = () => {
    const src = path.join(scratch, 'home');
    for (const f of [['.ssh', 'id_rsa'], ['.ssh', 'known_hosts'], ['.gnupg', 'pubring.kbx'], ['.config', 'gcloud', 'creds.db'], ['.config', 'git', 'config'], ['work', 'a.txt']]) {
      fs.mkdirSync(path.join(src, ...f.slice(0, -1)), { recursive: true });
      fs.writeFileSync(path.join(src, ...f), 'x');
    }
    return src;
  };

  test('an unreadable folder the rules withhold whole (.ssh, .gnupg, .config/gcloud) is skipped and counted, not fatal', () => {
    const src = secretSource();
    const seam = unreadable(['.ssh', '.gnupg', 'gcloud']);
    const r = snapshotFromFolder(src, 'run1', { tmpRoot, readdirSync: seam.readdirSync });
    expect(r.ok).toBe(true);
    expect(r.tree.files).toBe(2); // .config/git/config, work/a.txt
    expect(r.tree.withheld.secret).toBe(3); // one per withheld folder
    expect(r.tree.withheld.unreadable).toBe(0);
    r.tree.release();
  });

  test('a readable folder withheld whole is not entered either: counted once, its listing never read', () => {
    const src = secretSource();
    const seam = unreadable([]);
    const r = snapshotFromFolder(src, 'run1', { tmpRoot, readdirSync: seam.readdirSync });
    expect(r.ok).toBe(true);
    expect(r.tree.withheld.secret).toBe(3);
    expect(seam.calls).not.toContain('.ssh');
    expect(seam.calls).not.toContain('.gnupg');
    expect(seam.calls).not.toContain('gcloud');
    expect(seam.calls).toContain('git'); // .config/git is an ordinary folder: read and copied
    r.tree.release();
  });

  test('an unreadable folder that is NOT withheld keeps today\'s behaviour: the whole copy fails, naming it, nothing left behind', () => {
    const src = secretSource();
    const seam = unreadable(['work']);
    const r = snapshotFromFolder(src, 'run1', { tmpRoot, readdirSync: seam.readdirSync });
    expect(r).toMatchObject({ ok: false, code: 'BAD_ARGS' });
    expect(r.message).toMatch(/^Error: --tree-from cannot read .*work \(EACCES\)\.$/);
    expect(fs.readdirSync(tmpRoot)).toEqual([]);
  });

  test('a file over the byte cap is refused from its size, before any read', () => {
    process.env.AMICUS_TREE_MAX_MB = '1';
    const src = path.join(scratch, 'src3');
    fs.mkdirSync(src);
    fs.writeFileSync(path.join(src, 'big.bin'), Buffer.alloc(1024 * 1024 + 1));
    const readFile = jest.fn(() => Buffer.alloc(0));
    const r = snapshotFromFolder(src, 'run1', { tmpRoot, readFile });
    expect(r).toMatchObject({ ok: false, code: 'BAD_ARGS' });
    expect(r.message).toContain('more than 1 MB');
    expect(r.message).toContain('AMICUS_TREE_MAX_FILES');
    expect(r.message).not.toContain('--tree');
    expect(readFile).not.toHaveBeenCalled();
    expect(fs.readdirSync(tmpRoot)).toEqual([]);
  });

  test('a read that fails as too large counts against the byte cap, not as a path', () => {
    const src = path.join(scratch, 'src4');
    fs.mkdirSync(src);
    fs.writeFileSync(path.join(src, 'f.bin'), 'x');
    const readFile = () => { throw Object.assign(new Error('big'), { code: 'ERR_FS_FILE_TOO_LARGE' }); };
    const r = snapshotFromFolder(src, 'run1', { tmpRoot, readFile });
    expect(r).toMatchObject({ ok: false, code: 'BAD_ARGS' });
    expect(r.message).toContain('AMICUS_TREE_MAX_MB');
  });

  test('a snapshot folder that cannot be created is BAD_ARGS naming the temp folder and the code', () => {
    const missing = path.join(scratch, 'no-such-tmp');
    const r = snapshotFromFolder(buildSource(), 'run1', { tmpRoot: missing });
    expect(r).toMatchObject({ ok: false, code: 'BAD_ARGS' });
    expect(r.message).toContain(missing);
    expect(r.message).toContain('ENOENT');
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

  test('many files below remembered parents are all written below dir', () => {
    const { dir, release } = createSnapshotDir('r', { tmpRoot });
    const counters = { files: 0, bytes: 0 };
    for (let i = 0; i < 30; i++) { expect(writeSnapshotFile(dir, `d/e/f${i}.txt`, Buffer.from('x'), counters).ok).toBe(true); }
    expect(fs.readdirSync(path.join(dir, 'd', 'e')).length).toBe(30);
    expect(writeSnapshotFile(dir, 'd/e/f1.txt', Buffer.from('y'), counters)).toEqual({ ok: false, reason: 'path' });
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
  // The sweep's own conditions are pinned in tree-sweep.test.js (council round 1: A4, C1, D3).
  test('a new folder gets its owner marker beside it, and release removes both', () => {
    const { dir, release } = createSnapshotDir('r', { tmpRoot });
    const marker = JSON.parse(fs.readFileSync(dir + '.owner.json', 'utf8'));
    expect(marker.pid).toBe(process.pid);
    expect(Math.abs(Date.now() - marker.started)).toBeLessThan(60000);
    expect(path.dirname(dir)).toBe(fs.realpathSync.native(tmpRoot)); // the seat folder is still a direct child of the temp root
    release();
    expect(fs.readdirSync(tmpRoot)).toEqual([]);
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

describe('the verified-parents cache and links', () => {
  test('a parent already verified and then swapped for a link is refused on the next write, and nothing lands outside', () => {
    const { dir, release } = createSnapshotDir('r', { tmpRoot });
    const outside = path.join(scratch, 'outside');
    fs.mkdirSync(outside);
    const counters = { files: 0, bytes: 0 };
    try {
      expect(writeSnapshotFile(dir, 'a/x.txt', Buffer.from('x'), counters).ok).toBe(true);
      expect(writeSnapshotFile(dir, 'a/b/x.txt', Buffer.from('x'), counters).ok).toBe(true);
      fs.rmSync(path.join(dir, 'a'), { recursive: true, force: true });
      try { fs.symlinkSync(outside, path.join(dir, 'a'), 'junction'); } catch (err) {
        if (err.code === 'EPERM') { console.warn('skipping: this machine refuses to create a link'); return; }
        throw err;
      }
      fs.mkdirSync(path.join(outside, 'b')); // so the deeper cached parent exists below the link, too
      // the already-verified parent itself, a NEW parent below it, and a deeper cached parent whose ancestor was swapped
      for (const rel of ['a/z.txt', 'a/c/y.txt', 'a/b/z.txt']) {
        expect(writeSnapshotFile(dir, rel, Buffer.from('y'), counters)).toEqual({ ok: false, reason: 'path' });
      }
      expect(fs.readdirSync(outside)).toEqual(['b']);
      expect(fs.readdirSync(path.join(outside, 'b'))).toEqual([]);
    } finally { release(); }
  });

  test('an escaping, absolute or empty-part path is never written, whatever the cache holds', () => {
    const { dir, release } = createSnapshotDir('r', { tmpRoot });
    const counters = { files: 0, bytes: 0 };
    try {
      expect(writeSnapshotFile(dir, 'a/x.txt', Buffer.from('x'), counters).ok).toBe(true);
      for (const bad of ['a/../../escape.txt', '../escape.txt', '/abs.txt', 'a//c.txt', 'a/./c.txt']) {
        expect(writeSnapshotFile(dir, bad, Buffer.from('z'), counters)).toEqual({ ok: false, reason: 'path' });
      }
      expect(fs.existsSync(path.join(path.dirname(dir), 'escape.txt'))).toBe(false);
    } finally { release(); }
  });
});
