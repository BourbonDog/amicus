// tests/council/tree-git-child-exit.test.js
'use strict';

// Real git children and (for CLI runs) a sweep of the machine's temp folder in every test: under full-suite load a
// single test measured well past jest's 5 s default on Windows (#307 final wave, follow-up). 30 s is the bound the
// repository's other subprocess-spawning unit tests use (tree-snapshot.test.js, findings-lost.test.js).
jest.setTimeout(30000);

/**
 * #307 step 3a, final wave 5b: readBlobs (src/council/tree-git.js) used to settle as soon as it had read the
 * last blob (or was told to stop), while the `git cat-file --batch` child it had just killed was still alive with
 * the repository as its cwd. On Windows that folder cannot be removed until the child exits (EPERM: measured
 * 2026-12-07, 10 of 10 settles had a live child and a failing rmSync), which is what made
 * tests/council/tree-records-sources.test.js fail intermittently in its afterEach. These pin: on every path
 * (done, stop, a cap trip through buildTreeSnapshot, an error) no child is alive when the promise settles.
 *
 * Named mutant CHILDOPENATSETTLE: in readBlobs make `end` call `finish()` right after `child.kill()`: the
 * real-git rows here redden.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const { EventEmitter } = require('events');
const tg = require('../../src/council/tree-git');
const { buildTreeSnapshot } = require('../../src/council/tree-snapshot');

let scratch; let repo; let deps; let children;
const alive = (c) => c.exitCode === null && c.signalCode === null;
function git(args) {
  const r = cp.spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args],
    { cwd: repo, env: { ...process.env, ...deps.childEnv }, encoding: 'utf8' });
  if (r.status !== 0) { throw new Error(`git ${args.join(' ')}: ${r.stderr}`); }
  return r.stdout.trim();
}

beforeEach(() => {
  scratch = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'tree-git-exit-')));
  const empty = path.join(scratch, 'empty.gitconfig');
  fs.writeFileSync(empty, '');
  children = [];
  deps = {
    childEnv: { HOME: scratch, USERPROFILE: scratch, GIT_CONFIG_GLOBAL: empty, GIT_CONFIG_SYSTEM: empty, GIT_CONFIG_NOSYSTEM: '1', GIT_CEILING_DIRECTORIES: scratch },
    tmpRoot: path.join(scratch, 'tmp'),
    spawn: (...a) => { const c = cp.spawn(...a); children.push(c); return c; },
  };
  fs.mkdirSync(deps.tmpRoot);
  repo = path.join(scratch, 'repo');
  fs.mkdirSync(repo);
  git(['init', '-q']);
  for (let i = 0; i < 5; i++) { fs.writeFileSync(path.join(repo, `f${i}.txt`), `body ${i}\n`); }
  git(['add', '-A']);
  git(['commit', '-q', '-m', 'one']);
});
afterEach(() => { delete process.env.AMICUS_TREE_MAX_MB; fs.rmSync(scratch, { recursive: true, force: true }); });

const entries = () => tg.listRef(repo, git(['rev-parse', 'HEAD']), deps);

test('every blob read: the child has exited when the promise settles, and the repository can be removed at once', async () => {
  const r = await tg.readBlobs(repo, entries(), () => null, deps);
  expect(r).toEqual({ ok: true, stopped: false });
  expect(children).toHaveLength(1);
  expect(children.filter(alive)).toEqual([]);
  expect(() => fs.rmSync(repo, { recursive: true })).not.toThrow();
});

test('told to stop: the child has exited when the promise settles', async () => {
  let n = 0;
  const r = await tg.readBlobs(repo, entries(), () => (++n === 2 ? 'stop' : null), deps);
  expect(r).toEqual({ ok: true, stopped: true });
  expect(children.filter(alive)).toEqual([]);
  expect(() => fs.rmSync(repo, { recursive: true })).not.toThrow();
});

test('a byte-cap trip in a ref build: no cat-file child is alive when buildTreeSnapshot settles', async () => {
  fs.writeFileSync(path.join(repo, 'huge.bin'), Buffer.alloc(2 * 1024 * 1024, 'z'));
  git(['add', '-A']);
  git(['commit', '-q', '-m', 'huge']);
  process.env.AMICUS_TREE_MAX_MB = '1';
  const r = await buildTreeSnapshot({ source: 'ref', project: repo, ref: 'HEAD', runId: 'x' }, deps);
  expect(r.ok).toBe(false);
  expect(r.message).toContain('AMICUS_TREE_MAX_MB');
  expect(children.length).toBeGreaterThan(0);
  expect(children.filter(alive)).toEqual([]);
  expect(() => fs.rmSync(repo, { recursive: true })).not.toThrow();
});

test('an error from a started child: the promise waits for its close', async () => {
  let closed = false;
  const fake = () => {
    const child = new EventEmitter();
    child.pid = 4242;
    child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
    child.stdin = Object.assign(new EventEmitter(), { end: () => setImmediate(() => child.emit('error', new Error('boom'))) });
    child.kill = () => { setTimeout(() => { closed = true; child.emit('close', null); }, 30); };
    return child;
  };
  const r = await tg.readBlobs(repo, entries(), () => null, { ...deps, spawn: fake });
  expect(r).toEqual({ ok: false, message: 'boom' });
  expect(closed).toBe(true);
});

// Council round 1 B4. Named mutant NOREKILL (giveUp only finishes): the SIGKILL row reddens.
test('a child that outlives the grace after its kill is killed again with SIGKILL, then given up on', async () => {
  const kills = [];
  const fake = () => {
    const child = new EventEmitter();
    child.pid = 4243;
    child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
    child.stdin = Object.assign(new EventEmitter(), { end: () => setImmediate(() => child.emit('error', new Error('boom'))) });
    child.kill = (sig) => { kills.push(sig === undefined ? 'default' : sig); }; // never reports its exit
    return child;
  };
  const r = await tg.readBlobs(repo, entries(), () => null, { ...deps, spawn: fake, killGraceMs: 20 });
  expect(r).toEqual({ ok: false, message: 'boom' });
  expect(kills).toEqual(['default', 'SIGKILL']);
});

test('a child that never started (no pid) settles at once with its error', async () => {
  const fake = () => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
    child.stdin = Object.assign(new EventEmitter(), { end: () => setImmediate(() => child.emit('error', new Error('spawn git ENOENT'))) });
    child.kill = () => { throw new Error('must not be killed'); };
    return child;
  };
  const r = await tg.readBlobs(repo, entries(), () => null, { ...deps, spawn: fake });
  expect(r).toEqual({ ok: false, message: 'spawn git ENOENT' });
});
