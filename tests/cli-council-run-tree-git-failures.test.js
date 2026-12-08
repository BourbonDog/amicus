// tests/cli-council-run-tree-git-failures.test.js
'use strict';

/**
 * #307 step 3a, final wave I2 + item 4: the default copy's git failures are named for what they are, and an
 * unknown home folder is no crash.
 * - "this folder is not a git repository" only when git ran and said so; git missing, a .cmd shim, dubious
 *   ownership or a timeout skip the default with that reason; a typed --tree refuses with it.
 * - an unknown home folder (os.homedir() throwing or empty) skips the default copy (council round 4 A4); a typed --tree goes on.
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

// Council round 4 A4 (ruling): an unknown home folder no longer fails open. The DEFAULT copy is skipped with a plain
// reason; a typed --tree is unaffected. Named mutant UNKNOWNHOMECOPIES (cli-council-run-tree.js: drop the unknown-home
// skip, so an unknown home is "not the home folder" again): the default rows redden.
const UNKNOWN_HOME_NOTICE = 'Notice: the working-tree copy a review run makes by default was skipped (amicus could not determine your home folder, '
  + 'so it cannot rule out that this repository contains it), so the seats have no read access this run and see the briefing only; '
  + 'pass --tree to make the copy a hard requirement, or --no-tree to silence this notice.\n';
const topIsTmp = () => ({ commandFor: (n, a) => realGit(a), spawnSync: () => ({ status: 0, stdout: Buffer.from(`${tmp}\n`) }) });

test.each([
  ['os.homedir throws (a container with no HOME and no passwd entry)', () => { throw new Error('ENOENT: no such file or directory, uv_os_homedir'); }],
  ['os.homedir answers an empty string', () => ''],
])('an unknown home folder (%s): the default copy is skipped with its own reason, nothing is built', async (_label, homedir) => {
  const build = jest.fn().mockResolvedValue({ ok: false, code: 'BAD_ARGS', message: 'Error: stop here' });
  const r = await checkCouncilRunTree(ctx(), { ...topIsTmp(), homedir, buildTreeSnapshot: build });
  expect(r.error).toBeNull();
  expect(r.tree).toBeNull();
  expect(build).not.toHaveBeenCalled();
  await r.around(async () => 0);
  expect(said()).toBe(UNKNOWN_HOME_NOTICE);
});

test('an unknown home folder does not affect a typed --tree: it goes on to the build', async () => {
  const build = jest.fn().mockResolvedValue({ ok: false, code: 'BAD_ARGS', message: 'Error: stop here' });
  const homedir = () => { throw new Error('ENOENT: no such file or directory, uv_os_homedir'); };
  const r = await checkCouncilRunTree(ctx({ tree: true }), { ...topIsTmp(), homedir, buildTreeSnapshot: build, tmpRoot: tmp });
  expect(build).toHaveBeenCalledTimes(1);
  expect(r.error.message).toContain('stop here');
});
