// tests/council/tree-cap-before-copy.test.js
'use strict';

// Real git children and (for CLI runs) a sweep of the machine's temp folder in every test: under full-suite load a
// single test measured well past jest's 5 s default on Windows (#307 final wave, follow-up). 30 s is the bound the
// repository's other subprocess-spawning unit tests use (tree-snapshot.test.js, findings-lost.test.js).
jest.setTimeout(30000);

/**
 * #307 step 3a, final wave I1: a git source over a cap is refused from its listing, before any snapshot folder is
 * made or any file copied (it used to copy up to the cap, then delete it all, on every default run).
 * The temp root here does not exist: a build that reached createSnapshotDir would fail with "cannot create the
 * snapshot folder", so the cap message alone proves nothing was created; the read seam proves nothing was copied.
 *
 * Named mutant CAPAFTERCOPY: in tree-snapshot-git.js make the `if (over)` `if (false)`: every row here reddens.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { buildTreeSnapshot } = require('../../src/council/tree-snapshot');

let scratch; let repo; let deps; let reads;
function git(args) {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args],
    { cwd: repo, env: { ...process.env, ...deps.childEnv }, encoding: 'utf8' });
  if (r.status !== 0) { throw new Error(`git ${args.join(' ')}: ${r.stderr}`); }
  return r.stdout.trim();
}
beforeEach(() => {
  scratch = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'tree-cap-pre-')));
  const empty = path.join(scratch, 'empty.gitconfig');
  fs.writeFileSync(empty, '');
  reads = 0;
  deps = {
    childEnv: { HOME: scratch, USERPROFILE: scratch, GIT_CONFIG_GLOBAL: empty, GIT_CONFIG_SYSTEM: empty, GIT_CONFIG_NOSYSTEM: '1', GIT_CEILING_DIRECTORIES: scratch },
    tmpRoot: path.join(scratch, 'no-such-temp-root'),
    readFile: (p) => { reads += 1; return fs.readFileSync(p); },
  };
  repo = path.join(scratch, 'repo');
  fs.mkdirSync(repo);
  git(['init', '-q']);
  for (const n of ['a.txt', 'b.txt', 'c.txt']) { fs.writeFileSync(path.join(repo, n), `${n}\n`); }
});
afterEach(() => {
  delete process.env.AMICUS_TREE_MAX_FILES; delete process.env.AMICUS_TREE_MAX_MB;
  fs.rmSync(scratch, { recursive: true, force: true });
});

test('working tree over the file cap: refused from the listing, nothing created or copied', async () => {
  process.env.AMICUS_TREE_MAX_FILES = '2';
  const r = await buildTreeSnapshot({ source: 'working-tree', project: repo, runId: 'x' }, deps);
  expect(r).toEqual({ ok: false, code: 'BAD_ARGS', message: expect.stringContaining('more than 2 files (3 listed)') });
  expect(reads).toBe(0);
  expect(fs.existsSync(deps.tmpRoot)).toBe(false);
});

test('working tree over the byte cap (summed lstat sizes): refused from the listing', async () => {
  fs.writeFileSync(path.join(repo, 'big.bin'), Buffer.alloc(1024 * 1024 + 10, 'z'));
  process.env.AMICUS_TREE_MAX_MB = '1';
  const r = await buildTreeSnapshot({ source: 'working-tree', project: repo, runId: 'x' }, deps);
  expect(r.ok).toBe(false);
  expect(r.message).toMatch(/more than 1 MB \(\d+ bytes listed\)/);
  expect(reads).toBe(0);
});

test('a ref over the file cap: refused from the listing', async () => {
  git(['add', '-A']); git(['commit', '-q', '-m', 'one']);
  process.env.AMICUS_TREE_MAX_FILES = '2';
  const r = await buildTreeSnapshot({ source: 'ref', ref: 'HEAD', project: repo, runId: 'x' }, deps);
  expect(r.ok).toBe(false);
  expect(r.message).toContain('more than 2 files (3 listed)');
});

test('at the cap exactly, the build goes on (and here meets the missing temp root)', async () => {
  process.env.AMICUS_TREE_MAX_FILES = '3';
  const r = await buildTreeSnapshot({ source: 'working-tree', project: repo, runId: 'x' }, deps);
  expect(r.ok).toBe(false);
  expect(r.message).toContain('cannot create the snapshot folder');
});
