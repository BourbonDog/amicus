// tests/cli-council-run-tree-git-data.test.js
'use strict';

// Real git children in every test (the 30 s bound tests/cli-council-run-tree-default.test.js uses).
jest.setTimeout(30000);

/**
 * #307 step 3b, final wave F1: with the internal --tree-roots, a ref copy is made only when the repository's git data
 * lies inside the roots too (src/council/tree-roots.js :: gitDataOutside): the git folder, the common folder, and no
 * alternates file. git reports the top of a folder holding a `.git` pointer file as that folder, while the ref's objects
 * are read from wherever the pointer leads. Without --tree-roots nothing changes. No symlinks: pointer files are
 * written with path helpers, in git's own forward-slash spelling.
 *
 * Named mutants (src/council/tree-roots.js, each restored by editing):
 * - GITDIROUTSIDE (delete the git-folder check): "a git folder outside, its common folder inside" reddens.
 * - COMMONDIROUTSIDE (delete the common-folder check): "a git folder inside, its common folder outside" reddens.
 * - ALTERNATESALLOWED (the alternates check returns false): "a clone with an alternates file" reddens.
 * - GITDATAUNCHECKED (drop the gitDataOutside call): every "is refused" test reddens.
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { tempRoot } = require('./helpers/temp-root');
const { checkCouncilRunTree } = require('../src/cli-council-run-tree');
const roots = require('../src/council/tree-roots');

let allowed; let ext; let snapTmp; let err;
beforeEach(() => {
  allowed = tempRoot('cli-tree-gitdata-in-');
  ext = tempRoot('cli-tree-gitdata-ext-');
  snapTmp = tempRoot('cli-tree-gitdata-tmp-');
  err = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
});
afterEach(() => {
  err.mockRestore();
  for (const d of [allowed, ext, snapTmp]) { fs.rmSync(d, { recursive: true, force: true }); }
});

const git = (cwd, ...a) => {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...a], { cwd, encoding: 'utf8' });
  if (r.status !== 0) { throw new Error(`git ${a.join(' ')} failed: ${r.stderr}`); }
  return r.stdout;
};
/** git's own spelling of a path inside a pointer file: forward slashes on every platform. */
const gitPath = (p) => p.split(path.sep).join('/');
/** A repository at `dir` with one committed file. */
const repo = (dir, name = 'a.txt', body = 'committed') => {
  fs.mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q');
  fs.writeFileSync(path.join(dir, name), body);
  git(dir, 'add', name);
  git(dir, 'commit', '-q', '-m', 'x');
  return dir;
};
const spyBuild = () => jest.fn(async () => ({ ok: true, tree: { source: 'ref', files: 1, bytes: 1, withheld: {}, release() {} } }));
const run = (project, withRoots, deps = {}) => checkCouncilRunTree({
  args: { 'tree-ref': 'HEAD', ...(withRoots ? { 'tree-roots': JSON.stringify([allowed]) } : {}) },
  project, intent: 'review', toolIds: [], runId: 'x',
}, { tmpRoot: snapTmp, homedir: () => snapTmp, ...deps });
const REFUSAL = `Error: ${roots.GIT_DATA_OUTSIDE}`;

/** Refused with the one sentence, which names no path of the git data, and nothing built. */
async function expectRefused(project) {
  const build = spyBuild();
  const r = await run(project, true, { buildTreeSnapshot: build });
  expect(r.error.code).toBe('BAD_ARGS');
  expect(r.error.message).toBe(REFUSAL);
  expect(build).not.toHaveBeenCalled();
}
/** The real builder copies the one committed file. */
async function expectCopied(project, withRoots) {
  const r = await run(project, withRoots);
  expect(r.error).toBeNull();
  try { expect(r.tree.source).toBe('ref'); expect(r.tree.files).toBe(1); } finally { r.tree.release(); }
}

test('the refusal sentence', () => {
  expect(REFUSAL).toBe("Error: the copy of the repository was refused: this folder's git data is not inside a folder amicus reads over MCP "
    + "(a linked worktree, a .git pointer file or a shared object store); use the working tree, or open the main repository's folder "
    + 'in the MCP client or add it to AMICUS_PROJECT_ROOTS');
});

describe('a forged .git pointer file inside the roots, to a repository outside them', () => {
  let x;
  beforeEach(() => {
    repo(path.join(ext, 'secret'));
    x = path.join(allowed, 'x');
    fs.mkdirSync(x);
    fs.writeFileSync(path.join(x, '.git'), `gitdir: ${gitPath(path.join(ext, 'secret', '.git'))}\n`);
  });

  test('git names the pointer folder as the top (the hole), and the ref copy is refused', async () => {
    const top = require('../src/council/tree-git').gitTopLevel(x);
    expect(top.ok).toBe(true);
    expect(roots.outsideRoots(top.root, [allowed])).toBe(false); // the top-folder check alone lets it through
    await expectRefused(x);
  });

  test('without --tree-roots it copies as before', async () => { await expectCopied(x, false); });
});

describe('a real linked worktree (git worktree add)', () => {
  test('its main repository outside the roots: refused', async () => {
    const main = repo(path.join(ext, 'main'));
    const wt = path.join(allowed, 'wt');
    git(main, 'worktree', 'add', '-q', '--detach', wt);
    await expectRefused(wt);
  });

  test('its main repository inside the roots: copied', async () => {
    const main = repo(path.join(allowed, 'main'));
    const wt = path.join(allowed, 'wt');
    git(main, 'worktree', 'add', '-q', '--detach', wt);
    await expectCopied(wt, true);
  });

  test('its main repository outside the roots, without --tree-roots: copied as before', async () => {
    const main = repo(path.join(ext, 'main'));
    const wt = path.join(allowed, 'wt');
    git(main, 'worktree', 'add', '-q', '--detach', wt);
    await expectCopied(wt, false);
  });
});

/**
 * A worktree whose own git folder (git's admin folder for it) is moved to `adminAt`, with its `commondir` naming the main
 * repository's .git by absolute path and the worktree's `.git` file pointing at the moved folder.
 */
function movedWorktree(main, wt, adminAt) {
  git(main, 'worktree', 'add', '-q', '--detach', wt);
  const admin = path.join(main, '.git', 'worktrees', path.basename(wt));
  fs.cpSync(admin, adminAt, { recursive: true });
  fs.rmSync(admin, { recursive: true, force: true });
  fs.writeFileSync(path.join(adminAt, 'commondir'), `${gitPath(path.join(main, '.git'))}\n`);
  // Removed first: git for Windows marks the pointer file hidden, and Windows refuses to overwrite a hidden file (EPERM).
  fs.rmSync(path.join(wt, '.git'), { force: true });
  fs.writeFileSync(path.join(wt, '.git'), `gitdir: ${gitPath(adminAt)}\n`);
}

test('a git folder outside, its common folder inside: refused (check 2)', async () => {
  const main = repo(path.join(allowed, 'main'));
  const wt = path.join(allowed, 'wt');
  movedWorktree(main, wt, path.join(ext, 'admin'));
  await expectRefused(wt);
});

test('a git folder inside, its common folder outside: refused (check 3)', async () => {
  const main = repo(path.join(ext, 'main'));
  const wt = path.join(allowed, 'wt');
  movedWorktree(main, wt, path.join(allowed, 'admin'));
  await expectRefused(wt);
});

describe('a clone with an alternates file (git clone --shared)', () => {
  let alt;
  beforeEach(() => {
    const src = repo(path.join(ext, 'src'));
    alt = path.join(allowed, 'alt');
    git(allowed, 'clone', '-q', '--shared', src, alt);
    expect(fs.existsSync(path.join(alt, '.git', 'objects', 'info', 'alternates'))).toBe(true);
  });

  test('refused (check 4), though its git folder and common folder are inside', async () => { await expectRefused(alt); });

  test('without --tree-roots it copies as before', async () => { await expectCopied(alt, false); });
});

test('a plain repository inside the roots, from a subfolder: copied', async () => {
  const main = repo(path.join(allowed, 'plain'));
  const sub = path.join(main, 'sub');
  fs.mkdirSync(sub);
  await expectCopied(sub, true);
});

test('a git failure on the git-data question refuses (fail closed); the working tree is not asked it', async () => {
  const main = repo(path.join(allowed, 'plain'));
  const cp = require('child_process');
  const failing = (cmd, a, o) => (Array.isArray(a) && a.includes('--absolute-git-dir')
    ? { status: 128, stdout: Buffer.alloc(0), stderr: Buffer.from('fatal: no'), signal: null } : cp.spawnSync(cmd, a, o));
  const build = spyBuild();
  const r = await run(main, true, { buildTreeSnapshot: build, spawnSync: failing });
  expect(r.error.message).toBe(REFUSAL);
  expect(build).not.toHaveBeenCalled();
  const asked = [];
  const spy = (cmd, a, o) => { asked.push(a); return cp.spawnSync(cmd, a, o); };
  const w = await checkCouncilRunTree({ args: { tree: true, 'tree-roots': JSON.stringify([allowed]) }, project: main, intent: 'review', toolIds: [], runId: 'x' },
    { tmpRoot: snapTmp, buildTreeSnapshot: spyBuild(), spawnSync: spy });
  expect(w.error).toBeNull();
  expect(asked.some((a) => a.includes('--absolute-git-dir'))).toBe(false);
});
