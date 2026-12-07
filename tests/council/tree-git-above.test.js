// tests/council/tree-git-above.test.js
'use strict';

// Real git children and (for CLI runs) a sweep of the machine's temp folder in every test: under full-suite load a
// single test measured well past jest's 5 s default on Windows (#307 final wave, follow-up). 30 s is the bound the
// repository's other subprocess-spawning unit tests use (tree-snapshot.test.js, findings-lost.test.js).
jest.setTimeout(30000);

/**
 * #307 step 3a, final wave C1: a `.git` at or above the copy widens a seat to that whole repository
 * (measured with scripts/probe-seat-layouts.js), so the engine door refuses such a tree and the CLI checks
 * the temp root before any copy is made: a typed tree refuses with a hint, the untyped default is skipped.
 *
 * Named mutant GITABOVECOPY: make gitAncestorOf return null at once — every "holds .git" test here reddens.
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { tempRoot } = require('../helpers/temp-root');
const ga = require('../../src/council/tree-git-above');
const sd = require('../../src/council/seat-dir');
const { checkCouncilRunTree } = require('../../src/cli-council-run-tree');

let P; let other;
beforeEach(() => { P = tempRoot('tree-git-above-'); other = tempRoot('tree-git-above-other-'); });
afterEach(() => { for (const d of [P, other]) { fs.rmSync(d, { recursive: true, force: true }); } });

const enoent = () => { const e = new Error('nope'); e.code = 'ENOENT'; throw e; };

describe('gitAncestorOf', () => {
  test('a .git folder in the parent is found and named', () => {
    fs.mkdirSync(path.join(P, '.git'));
    fs.mkdirSync(path.join(P, 'a', 'b'), { recursive: true });
    expect(ga.gitAncestorOf(path.join(P, 'a', 'b'))).toBe(P);
  });

  test('a .git FILE (a worktree or submodule pointer) counts too, and the folder itself is checked', () => {
    fs.writeFileSync(path.join(P, '.git'), 'gitdir: elsewhere\n');
    expect(ga.gitAncestorOf(P)).toBe(P);
  });

  test('the nearest one wins', () => {
    fs.mkdirSync(path.join(P, '.git'));
    fs.mkdirSync(path.join(P, 'in', '.git'), { recursive: true });
    fs.mkdirSync(path.join(P, 'in', 'deep'));
    expect(ga.gitAncestorOf(path.join(P, 'in', 'deep'))).toBe(path.join(P, 'in'));
  });

  test('nothing anywhere above: null (walks to the filesystem root)', () => {
    const seen = [];
    const lstat = (p) => { seen.push(p); return enoent(); };
    expect(ga.gitAncestorOf(path.join(P, 'x'), { lstat, realpath: (p) => p })).toBeNull();
    expect(seen[seen.length - 1]).toBe(path.join(path.parse(P).root, '.git'));
  });

  test('a .git that cannot be checked (not ENOENT) counts as present: fails closed', () => {
    const lstat = () => { const e = new Error('denied'); e.code = 'EACCES'; throw e; };
    expect(ga.gitAncestorOf(P, { lstat, realpath: (p) => p })).toBe(P);
  });

  test('an unreadable folder is reported as unsure; a real .git is not', () => {
    const lstat = () => { const e = new Error('denied'); e.code = 'EACCES'; throw e; };
    expect(ga.gitAncestorCheck(P, { lstat, realpath: (p) => p })).toEqual({ dir: P, unsure: true });
    fs.mkdirSync(path.join(P, '.git'));
    expect(ga.gitAncestorCheck(P)).toEqual({ dir: P, unsure: false });
    fs.rmSync(path.join(P, '.git'), { recursive: true });
    expect(ga.gitAncestorCheck(P, { lstat: enoent, realpath: (p) => p })).toBeNull();
  });

  test('the physical spelling is walked as well as the given one', () => {
    const real = path.join(P, 'real');
    fs.mkdirSync(path.join(real, 'copy'), { recursive: true });
    fs.mkdirSync(path.join(real, '.git'));
    // the given spelling has no .git above it; its physical spelling does
    const lstat = (p) => (p.startsWith(real) ? fs.lstatSync(p) : enoent());
    expect(ga.gitAncestorOf(path.join(other, 'copy'), { lstat, realpath: () => path.join(real, 'copy') })).toBe(real);
  });
});

describe('the engine door refuses a copy under a .git', () => {
  test('treeRefusal names the folder and says why', () => {
    fs.mkdirSync(path.join(P, '.git'));
    const snap = path.join(P, 'amicus-tree-x');
    fs.mkdirSync(snap);
    const project = path.join(other, 'proj'); const runDir = path.join(other, 'run');
    fs.mkdirSync(project); fs.mkdirSync(runDir);
    const msg = sd.treeRefusal({ tree: { dir: snap, source: 'working-tree' }, project, runDir });
    expect(msg).toBe(`${ga.gitAboveReason(P)}; nothing was launched`);
    expect(msg).toContain(`(${P} holds .git)`);
    expect(msg).toContain('the engine would treat that whole repository as the seats\' project, so the seats would not be confined to the copy');
    // the same layout with no .git is allowed
    fs.rmSync(path.join(P, '.git'), { recursive: true });
    expect(sd.treeRefusal({ tree: { dir: snap, source: 'working-tree' }, project, runDir })).toBeNull();
  });

  test('an unreadable folder is not claimed to hold .git', () => {
    const msg = ga.gitAboveReason(P, true);
    expect(msg).not.toContain('holds .git');
    expect(msg).toContain(`amicus could not check for a .git (${P}), so it cannot show that the seats would be confined to the copy`);
    expect(ga.gitAboveReason('/tmp/a[31mb', true)).not.toContain('');
  });

  test('the named folder is sanitised (no escape sequence reaches the terminal)', () => {
    expect(ga.gitAboveReason('/tmp/a\u001b[31mb')).not.toContain('\u001b');
  });
});

describe('the CLI checks the temp root before any copy', () => {
  const git = (cwd, ...a) => spawnSync('git', ['init', '-q', ...a], { cwd, encoding: 'utf8' });
  const ctx = (args, project) => ({ args: { _: ['council', 'run'], ...args }, project, intent: 'review', toolIds: [], runId: 'r1' });

  test('a typed tree refuses with the reason and a hint, and nothing is built', async () => {
    fs.mkdirSync(path.join(P, '.git'));
    const from = path.join(other, 'from'); fs.mkdirSync(from); fs.writeFileSync(path.join(from, 'a.txt'), 'a');
    const build = jest.fn();
    const r = await checkCouncilRunTree(ctx({ 'tree-from': from }, other), { tmpRoot: P, buildTreeSnapshot: build });
    expect(r.error.code).toBe('BAD_ARGS');
    expect(r.error.message).toBe(`Error: ${ga.gitAboveReason(P)}`);
    expect(r.error.hint).toBe(ga.GIT_ABOVE_HINT);
    expect(r.error.hint).toMatch(/TMPDIR/);
    expect(build).not.toHaveBeenCalled();
  });

  test('the untyped default is skipped with the reason, and nothing is built', async () => {
    fs.mkdirSync(path.join(P, '.git'));
    const project = path.join(other, 'repo'); fs.mkdirSync(project); git(project);
    fs.writeFileSync(path.join(project, 'a.txt'), 'a');
    const build = jest.fn();
    const err = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      const r = await checkCouncilRunTree(ctx({}, project), { tmpRoot: P, buildTreeSnapshot: build, homedir: () => path.join(P, 'home') });
      expect(r.error).toBeNull();
      expect(r.tree).toBeNull();
      await r.around(async () => 0);
      const said = err.mock.calls.map((c) => c[0]).join('');
      expect(said).toContain('the working-tree copy a review run makes by default was skipped (the folder for the copy sits inside a git repository');
      expect(said).toContain(ga.GIT_ABOVE_HINT);
      expect(said).toContain('or pass --no-tree to silence this notice.');
      expect(said).not.toContain('--tree to make the copy a hard requirement');
      expect(said).not.toMatch(/pass --tree/);
      expect(build).not.toHaveBeenCalled();
    } finally { err.mockRestore(); }
  });

  test('a temp root with no .git above it goes on to the build', async () => {
    const from = path.join(other, 'from'); fs.mkdirSync(from);
    const build = jest.fn().mockResolvedValue({ ok: false, code: 'BAD_ARGS', message: 'Error: stop here' });
    const r = await checkCouncilRunTree(ctx({ 'tree-from': from }, other), { tmpRoot: P, buildTreeSnapshot: build });
    expect(build).toHaveBeenCalledTimes(1);
    expect(r.error.message).toContain('stop here');
  });
});
