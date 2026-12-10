// tests/council/tree-snapshot-folder-guards.test.js
'use strict';

/**
 * #307 step 3a, final wave m5 + m6: the folder source (--tree-from) never copies its own snapshot into itself
 * when the source holds the temp root, and releases the snapshot folder on every throw.
 *
 * Named mutants: COPYINTOSELF (drop `dir` from the excluder in tree-snapshot.js :: fillFromFolder): the first row
 * reddens. FOLDERTHROWKEEPS (rethrow instead of release in snapshotFromFolder): the second row reddens.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { snapshotFromFolder } = require('../../src/council/tree-snapshot');

let scratch;
beforeEach(() => { scratch = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'tree-folder-guard-'))); });
afterEach(() => { fs.rmSync(scratch, { recursive: true, force: true }); });

const listAll = (dir, rel = '') => fs.readdirSync(path.join(dir, rel), { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? listAll(dir, `${rel}${e.name}/`) : [`${rel}${e.name}`])).sort();

test('m5: a source folder that holds the temp root copies its files, never the snapshot being written', () => {
  fs.writeFileSync(path.join(scratch, 'a.txt'), 'a');
  fs.writeFileSync(path.join(scratch, 'b.txt'), 'b');
  const tmpRoot = path.join(scratch, 'tmp'); // the temp root sits INSIDE the source
  fs.mkdirSync(tmpRoot);
  const r = snapshotFromFolder(scratch, 'x', { tmpRoot });
  expect(r.ok).toBe(true);
  try {
    expect(listAll(r.tree.dir)).toEqual(['a.txt', 'b.txt']);
    expect(r.tree.files).toBe(2);
  } finally { r.tree.release(); }
});

test('m6: a throw after the snapshot folder exists releases it and is reported as a refusal', () => {
  fs.writeFileSync(path.join(scratch, 'a.txt'), 'a');
  const tmpRoot = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'tree-folder-guard-tmp-')));
  try {
    // createSnapshotDir reads only tmpRoot/now; the first read of `platform` is inside the copy, after the folder exists
    const deps = { tmpRoot, get platform() { throw new RangeError('Maximum call stack size exceeded'); } };
    const r = snapshotFromFolder(scratch, 'x', deps);
    expect(r).toEqual({ ok: false, code: 'BAD_ARGS', message: `Error: the copy of --tree-from ${scratch} failed (RangeError).` });
    expect(fs.readdirSync(tmpRoot)).toEqual([]);
  } finally { fs.rmSync(tmpRoot, { recursive: true, force: true }); }
});

// #307 follow-ups Task 7, fix round 1 (I2): an error's message is never said, only its type and code (the folder the
// user typed and the temp root are named on purpose, outside the brackets). Named mutant "FOLDERMESSAGESAID" in
// tree-snapshot.js: the copy row reddens.
test("a throw while a --tree-from copy is made or filled says the error's type and code, never its message", () => {
  fs.writeFileSync(path.join(scratch, 'a.txt'), 'a');
  const secret = path.join(os.homedir(), 'private-folder', 'secret.txt');
  const leak = () => new Error(`EACCES: permission denied, lstat '${secret}'`);
  const tmpRoot = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'tree-folder-guard-tmp-')));
  try {
    const copy = snapshotFromFolder(scratch, 'x', { tmpRoot, get platform() { throw Object.assign(leak(), { code: 'EACCES' }); } });
    expect(copy).toEqual({ ok: false, code: 'BAD_ARGS', message: `Error: the copy of --tree-from ${scratch} failed (Error, code EACCES).` });
    const made = snapshotFromFolder(scratch, 'x', { tmpRoot, get now() { throw leak(); } });
    expect(made).toEqual({ ok: false, code: 'BAD_ARGS', message: `Error: cannot create the snapshot folder under ${tmpRoot} (Error).` });
    for (const r of [copy, made]) {
      expect(r.message).not.toContain('private-folder');
      expect(r.message).not.toContain('permission denied');
    }
    expect(fs.readdirSync(tmpRoot)).toEqual([]);
  } finally { fs.rmSync(tmpRoot, { recursive: true, force: true }); }
});

// Council round 1 C3. Named mutant FOLDERSWAPFOLLOWED (folderStillPlain returns its path unchecked): this row reddens.
test('C3: a folder swapped for a link after the listing is refused and counted, and nothing behind the link is copied', () => {
  const src = path.join(scratch, 'src');
  const outside = path.join(scratch, 'outside');
  fs.mkdirSync(path.join(src, 'sub'), { recursive: true });
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(src, 'top.txt'), 't');
  fs.writeFileSync(path.join(src, 'sub', 'inner.txt'), 'i');
  fs.writeFileSync(path.join(outside, 'secret-outside.txt'), 'must not be copied');
  const tmpRoot = path.join(scratch, 'tmp');
  fs.mkdirSync(tmpRoot);
  let swapped = false;
  const readdirSync = (p, o) => {
    const entries = fs.readdirSync(p, o);
    if (!swapped && path.resolve(p) === path.resolve(src)) { // the listing is taken; now the folder becomes a link
      swapped = true;
      fs.rmSync(path.join(src, 'sub'), { recursive: true });
      fs.symlinkSync(outside, path.join(src, 'sub'), 'junction'); // 'junction' is ignored off Windows
    }
    return entries;
  };
  const r = snapshotFromFolder(src, 'x', { tmpRoot, readdirSync });
  expect(swapped).toBe(true);
  expect(r.ok).toBe(true);
  try {
    expect(listAll(r.tree.dir)).toEqual(['top.txt']);
    expect(r.tree.withheld['not-a-file']).toBe(1);
  } finally { r.tree.release(); }
});
