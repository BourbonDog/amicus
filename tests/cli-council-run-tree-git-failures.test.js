// tests/cli-council-run-tree-git-failures.test.js
'use strict';

/**
 * #307 step 3a, final wave I2 + item 4: the default copy's git failures are named for what they are, and an
 * unknown home folder is no crash.
 * - "this folder is not a git repository" only when git ran and said so; git missing, a .cmd shim, dubious
 *   ownership or a timeout skip the default with that reason; a typed --tree refuses with it.
 * - os.homedir() throwing (a container with no HOME and no passwd entry) is "not the home folder".
 *
 * Named mutant ALLNOTAREPO: in tree-git.js :: gitTopLevel make `const notRepo = true;`: the four
 * "is named" rows redden.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { checkCouncilRunTree } = require('../src/cli-council-run-tree');
const text = require('../src/council/tree-text');

let tmp; let err;
beforeEach(() => {
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'cli-tree-gitfail-')));
  err = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
});
afterEach(() => { err.mockRestore(); fs.rmSync(tmp, { recursive: true, force: true }); });

const said = () => err.mock.calls.map((c) => c[0]).join('');
const ctx = (args = {}) => ({ args: { _: ['council', 'run'], ...args }, project: tmp, intent: 'review', toolIds: [], runId: 'r1' });
const realGit = (cmd) => ({ command: 'git-fake', args: cmd, shell: false });
const failing = (r) => ({ commandFor: (n, a) => realGit(a), spawnSync: () => r });

const CLASSES = [
  ['git is not on PATH', { commandFor: () => null }, 'git was not found on PATH'],
  ['only a .cmd shim', { commandFor: () => ({ command: 'git.cmd x', args: [], shell: true }) }, 'a .cmd or .bat shim is not run'],
  ['dubious ownership', failing({ status: 128, stdout: Buffer.from(''), stderr: Buffer.from("fatal: detected dubious ownership in repository at 'X'\n") }), 'detected dubious ownership'],
  ['a timeout', failing({ error: Object.assign(new Error('spawnSync git ETIMEDOUT'), { code: 'ETIMEDOUT' }) }), 'git timed out'],
];

describe.each(CLASSES)('default copy, %s', (label, deps, words) => {
  test('is named in the skip notice, not called "not a git repository"', async () => {
    const build = jest.fn();
    const r = await checkCouncilRunTree(ctx(), { ...deps, buildTreeSnapshot: build });
    expect(r.error).toBeNull();
    expect(r.tree).toBeNull();
    await r.around(async () => 0);
    expect(said()).toContain('the working-tree copy a review run makes by default was skipped (');
    expect(said()).toContain(words);
    expect(said()).not.toContain(text.TREE_NOT_A_REPO);
    expect(build).not.toHaveBeenCalled();
  });

  test('a typed --tree refuses with it', async () => {
    const r = await checkCouncilRunTree(ctx({ tree: true }), { ...deps, tmpRoot: tmp });
    expect(r.error.code).toBe('BAD_ARGS');
    expect(r.error.message).toContain(words);
    expect(r.error.message).toMatch(/^Error: --tree and --tree-ref need a git repository: /);
  });
});

test('git saying "not a git repository" keeps the not-a-repository notice', async () => {
  const deps = failing({ status: 128, stdout: Buffer.from(''), stderr: Buffer.from('fatal: not a git repository (or any of the parent directories): .git\n') });
  const r = await checkCouncilRunTree(ctx(), deps);
  await r.around(async () => 0);
  expect(said()).toBe(`${text.TREE_NOT_A_REPO}\n`);
});

test('an unknown home folder (os.homedir throws) is not the home folder: the default goes on to the build, no crash', async () => {
  const deps = { commandFor: (n, a) => realGit(a), spawnSync: () => ({ status: 0, stdout: Buffer.from(`${tmp}\n`) }) };
  const build = jest.fn().mockResolvedValue({ ok: false, code: 'BAD_ARGS', message: 'Error: stop here' });
  const homedir = () => { throw new Error('ENOENT: no such file or directory, uv_os_homedir'); };
  const r = await checkCouncilRunTree(ctx(), { ...deps, homedir, buildTreeSnapshot: build });
  expect(build).toHaveBeenCalledTimes(1);
  expect(r.error).toBeNull();
  await r.around(async () => 0);
  expect(said()).toContain('was skipped (stop here)');
});

test('an empty home answer is not the home folder either', async () => {
  const deps = { commandFor: (n, a) => realGit(a), spawnSync: () => ({ status: 0, stdout: Buffer.from(`${tmp}\n`) }) };
  const build = jest.fn().mockResolvedValue({ ok: false, code: 'BAD_ARGS', message: 'Error: stop here' });
  await checkCouncilRunTree(ctx(), { ...deps, homedir: () => '', buildTreeSnapshot: build });
  expect(build).toHaveBeenCalledTimes(1);
});
