// tests/cli-council-run-tree-step-throws.test.js
'use strict';

// Real git children (the 30 s bound tests/cli-council-run-tree-default.test.js uses).
jest.setTimeout(30000);

/**
 * Council round 1 D1 on PR 326: checkCouncilRunTree never throws for an error in the tree step. The roots step is made to
 * throw (EACCES) through its module export; an untyped default is then skipped with a recorded reason, and a typed --tree
 * or --tree-ref is refused with a reason recordTreeRefusal writes into the MCP pre-seed. Nothing is built in any of them.
 * Named mutant TREESTEPTHROWS (src/cli-council-run-tree.js: return decideTree(ctx, deps) alone) turns all three red.
 */

const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const { tempRoot } = require('./helpers/temp-root');
const { checkCouncilRunTree } = require('../src/cli-council-run-tree');
const roots = require('../src/council/tree-roots');
const runState = require('../src/council/run-state');
const { recordTreeRefusal } = require('../src/council/tree-outcome');

let scratch; let allowed; let snapTmp; let err; let spy;
beforeEach(() => {
  scratch = tempRoot('cli-tree-throws-');
  allowed = path.join(scratch, 'in');
  snapTmp = path.join(scratch, 'tmp');
  fs.mkdirSync(allowed);
  fs.mkdirSync(snapTmp);
  err = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
  spy = jest.spyOn(roots, 'rootsVerdict').mockImplementation(() => {
    throw Object.assign(new Error(`EACCES: permission denied, realpath '${path.join(allowed, 'r')}'`), { code: 'EACCES' });
  });
});
afterEach(() => {
  spy.mockRestore();
  err.mockRestore();
  fs.rmSync(scratch, { recursive: true, force: true });
});

const git = (cwd, ...a) => {
  const r = cp.spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false',
    '-c', 'init.defaultBranch=main', ...a], { cwd, encoding: 'utf8' });
  if (r.status !== 0) { throw new Error(`git ${a.join(' ')} failed: ${r.stderr}`); }
  return r.stdout;
};

function repo() {
  const r = path.join(allowed, 'r');
  fs.mkdirSync(r);
  git(r, 'init', '-q');
  fs.writeFileSync(path.join(r, 'a.txt'), 'a');
  git(r, 'add', 'a.txt');
  git(r, 'commit', '-q', '-m', 'x');
  return r;
}

async function run(args) {
  const build = jest.fn();
  const r = await checkCouncilRunTree({
    args: { ...args, 'tree-roots': JSON.stringify([allowed]) }, project: repo(), intent: 'review', toolIds: [], runId: 'abc123',
  }, { tmpRoot: snapTmp, homedir: () => snapTmp, buildTreeSnapshot: build });
  expect(spy).toHaveBeenCalled(); // the roots step was reached, and threw
  expect(build).not.toHaveBeenCalled();
  expect(fs.readdirSync(snapTmp)).toEqual([]);
  return r;
}

const WHY = 'the check before the copy failed (Error, code EACCES)';

test('the default copy: skipped, with the reason recorded and named in the notice', async () => {
  const r = await run({});
  expect(r.error).toBeNull();
  expect(r.tree).toBeNull();
  expect(r.skipped).toEqual({ reason: WHY });
  await r.around(async () => {});
  expect(err.mock.calls.map((c) => String(c[0])).join('')).toContain(`was skipped (${WHY})`);
});

test.each([
  ['--tree', { tree: true }],
  ['--tree-ref', { 'tree-ref': 'main' }],
])('%s: refused, and the refusal is recorded into the MCP pre-seed', async (_n, args) => {
  const r = await run(args);
  expect(r.error).toEqual({ code: 'BAD_ARGS', message: `Error: the copy of the repository was refused: ${WHY}` });
  const runDir = path.join(scratch, 'council-abc123');
  runState.initRun(runDir, { schemaVersion: 2, type: 'council-run', runId: 'abc123', status: 'running', stages: [], bench: ['a'], chair: 'b' });
  expect(recordTreeRefusal(runDir, 'abc123', r.error)).toBe(true);
  const rec = runState.readRun(runDir);
  expect(rec.status).toBe('error');
  expect(rec.error).toEqual({ code: 'BAD_ARGS', message: `Error: the copy of the repository was refused: ${WHY}`, tree: true });
});

// Task 7 (#307 follow-ups): the thrown message names the project folder; no recorded reason may carry it (run.json
// treeSkipped, the MCP status, a typed refusal). Strings are compared raw: JSON escaping would double a Windows backslash.
// The error without a code is the one the earlier rule recorded by its message, so this test is red without the change.
test("a thrown error's message, path included, is never recorded", async () => {
  const project = path.join(allowed, 'r');
  const seed = (dir) => runState.initRun(dir, { schemaVersion: 2, type: 'council-run', runId: 'abc123', status: 'running', stages: [], bench: ['a'], chair: 'b' });
  const thrown = [
    Object.assign(new Error(`EACCES: permission denied, realpath '${project}'`), { code: 'EACCES' }),
    new Error(`permission denied, realpath '${project}'`),
  ];
  for (const [i, e] of thrown.entries()) {
    spy.mockImplementation(() => { throw e; });
    fs.rmSync(project, { recursive: true, force: true }); // run() makes the repository each time
    const r = await run({});
    expect(r.skipped.reason).not.toContain(project);
    expect(r.skipped.reason).not.toContain('permission denied');
    const runDir = path.join(scratch, `council-default-${i}`);
    seed(runDir);
    runState.checkpoint(runDir, { treeSkipped: r.skipped });
    const status = require('../src/council/tree-outcome').treeStatusOf(runState.readRun(runDir));
    expect(status.state).toBe('skipped');
    expect(status.reason).not.toContain(project);
    expect(status.reason).not.toContain('permission denied');

    fs.rmSync(project, { recursive: true, force: true });
    const typed = await run({ tree: true });
    expect(typed.error.code).toBe('BAD_ARGS');
    expect(typed.error.message).not.toContain(project);
    expect(typed.error.message).not.toContain('permission denied');
    const typedDir = path.join(scratch, `council-typed-${i}`);
    seed(typedDir);
    expect(recordTreeRefusal(typedDir, 'abc123', typed.error)).toBe(true);
    const rec = runState.readRun(typedDir);
    expect(rec.error.message).not.toContain(project);
    expect(rec.error.message).not.toContain('permission denied');
  }
});
