// tests/council/tree-git.test.js
'use strict';

// Real git children and (for CLI runs) a sweep of the machine's temp folder in every test: under full-suite load a
// single test measured well past jest's 5 s default on Windows (#307 final wave, follow-up). 30 s is the bound the
// repository's other subprocess-spawning unit tests use (tree-snapshot.test.js, findings-lost.test.js).
jest.setTimeout(30000);

/**
 * #307 step 3a: the git sources of a tree snapshot (src/council/tree-git.js and buildTreeSnapshot).
 * Real repositories are made in a scratch folder; the developer's own git config is shut out with
 * GIT_CONFIG_GLOBAL / GIT_CONFIG_SYSTEM pointing at an empty file. Ref cases read objects only.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { buildTreeSnapshot } = require('../../src/council/tree-snapshot');
const tg = require('../../src/council/tree-git');

const HAS_GIT = spawnSync('git', ['--version'], { stdio: 'ignore' }).status === 0;
if (!HAS_GIT) { console.warn('skipping the git-source suites: git is not on PATH'); }
const d = HAS_GIT ? describe : describe.skip; // skipped only when git is not on PATH (named in the warning above)

let scratch;
let repo;
let env;
let deps;

function git(args, cwd = repo, input) {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false',
    '-c', 'core.autocrlf=false', '-c', 'init.defaultBranch=main', ...args], { cwd, env: { ...process.env, ...env }, input, encoding: 'utf8' });
  if (r.status !== 0) { throw new Error(`git ${args.join(' ')}: ${r.stderr}`); }
  return r.stdout.trim();
}
const write = (rel, text) => {
  const p = path.join(repo, ...rel.split('/'));
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
};
const listAll = (dir) => {
  const out = [];
  const walk = (abs, rel) => {
    for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) { walk(path.join(abs, e.name), r); } else { out.push(r); }
    }
  };
  walk(dir, '');
  return out.sort();
};

beforeEach(() => {
  scratch = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'tree-git-')));
  const empty = path.join(scratch, 'empty.gitconfig');
  fs.writeFileSync(empty, '');
  env = { HOME: scratch, USERPROFILE: scratch, XDG_CONFIG_HOME: scratch, GIT_CONFIG_GLOBAL: empty, GIT_CONFIG_SYSTEM: empty, GIT_CONFIG_NOSYSTEM: '1', GIT_CEILING_DIRECTORIES: scratch };
  deps = { childEnv: env, tmpRoot: path.join(scratch, 'tmp') };
  fs.mkdirSync(deps.tmpRoot);
  repo = path.join(scratch, 'repo');
  fs.mkdirSync(repo);
  git(['init', '-q']);
});
afterEach(() => {
  delete process.env.AMICUS_TREE_MAX_FILES;
  delete process.env.AMICUS_TREE_MAX_MB;
  fs.rmSync(scratch, { recursive: true, force: true });
});

/** Try a real symlink to a file outside the repo; false (with a named reason) where the OS refuses it. */
function tryLink(rel, target) {
  try { fs.symlinkSync(target, path.join(repo, rel), 'file'); return true; } catch (err) {
    if (err.code === 'EPERM' || err.code === 'EACCES') { console.warn(`skipping the symlink assertions: ${err.code} creating a symlink on this machine`); return false; }
    throw err;
  }
}

d('buildTreeSnapshot, source working-tree', () => {
  test('holds tracked and untracked files, leaves out ignored, deleted, linked and withheld ones, and counts them', async () => {
    write('tracked.txt', 'one');
    write('gone.txt', 'will be deleted');
    write('-rf.txt', 'dash');
    write('with space.txt', 'space');
    write('prod.env', 'SECRET=1');
    write('AGENTS.md', 'x');
    write('.gitignore', 'ignored.log\n');
    const outside = path.join(scratch, 'outside.txt');
    fs.writeFileSync(outside, 'outside');
    const linked = tryLink('link.txt', outside);
    git(['add', '-A']);
    git(['commit', '-q', '-m', 'init']);
    fs.rmSync(path.join(repo, 'gone.txt'));
    write('untracked.txt', 'new');
    write('ignored.log', 'noise');
    const r = await buildTreeSnapshot({ source: 'working-tree', project: repo, runId: 'r1' }, deps);
    expect(r.ok).toBe(true);
    const { tree } = r;
    try {
      expect(tree.source).toBe('working-tree');
      expect(listAll(tree.dir)).toEqual(['-rf.txt', '.gitignore', 'tracked.txt', 'untracked.txt', 'with space.txt']);
      expect(fs.readFileSync(path.join(tree.dir, 'tracked.txt'), 'utf8')).toBe('one');
      expect(tree.files).toBe(5);
      expect(tree.withheld).toMatchObject({ secret: 1, instructions: 1, 'not-a-file': linked ? 2 : 1 });
    } finally { tree.release(); }
  });

  test('started from a subfolder it still snapshots the whole repository', async () => {
    write('top.txt', 'top');
    write('sub/inner.txt', 'inner');
    git(['add', '-A']);
    git(['commit', '-q', '-m', 'init']);
    const r = await buildTreeSnapshot({ source: 'working-tree', project: path.join(repo, 'sub'), runId: 'r2' }, deps);
    expect(r.ok).toBe(true);
    try { expect(listAll(r.tree.dir)).toEqual(['sub/inner.txt', 'top.txt']); } finally { r.tree.release(); }
  });

  test('outside a repository it refuses and names --tree-from', async () => {
    const plain = path.join(scratch, 'plain');
    fs.mkdirSync(plain);
    const r = await buildTreeSnapshot({ source: 'working-tree', project: plain, runId: 'r3' }, deps);
    expect(r).toMatchObject({ ok: false, code: 'BAD_ARGS' });
    expect(r.message).toMatch(/^Error: /);
    expect(r.message).toContain('--tree-from');
    expect(r.message).toMatch(/not inside a git repository/);
  });

  test('a file cap trips with a refusal and leaves no folder behind', async () => {
    write('a.txt', '1');
    write('b.txt', '2');
    git(['add', '-A']);
    process.env.AMICUS_TREE_MAX_FILES = '1';
    const r = await buildTreeSnapshot({ source: 'working-tree', project: repo, runId: 'r4' }, deps);
    expect(r.ok).toBe(false);
    expect(r.message).toContain('AMICUS_TREE_MAX_FILES');
    expect(fs.readdirSync(deps.tmpRoot)).toEqual([]);
  });
});

d('buildTreeSnapshot, source working-tree: paths and environment', () => {
  test('a tracked file below a folder replaced by a link to an outside folder is not copied', async () => {
    write('d/f.txt', 'inside');
    write('keep.txt', 'k');
    git(['add', '-A']);
    git(['commit', '-q', '-m', 'init']);
    const outside = path.join(scratch, 'outside-dir');
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, 'f.txt'), 'SECRET OUTSIDE');
    fs.rmSync(path.join(repo, 'd'), { recursive: true, force: true });
    try { fs.symlinkSync(outside, path.join(repo, 'd'), 'junction'); } catch (err) {
      if (err.code === 'EPERM') { console.warn('skipping: this machine refuses to create a link'); return; }
      throw err;
    }
    const r = await buildTreeSnapshot({ source: 'working-tree', project: repo, runId: 'r10' }, deps);
    expect(r.ok).toBe(true);
    try {
      expect(listAll(r.tree.dir)).toEqual(['keep.txt']);
      // The tracked d/f.txt is refused on every platform. Off Windows the link itself is also
      // listed by git as an untracked entry `d` (a symlink) and refused; a Windows junction is not listed.
      expect(r.tree.withheld['not-a-file']).toBe(process.platform === 'win32' ? 1 : 2);
    } finally { r.tree.release(); }
  });

  test('an ambient GIT_DIR or GIT_INDEX_FILE pointing at another repository changes nothing', async () => {
    write('mine.txt', 'mine');
    git(['add', '-A']);
    git(['commit', '-q', '-m', 'init']);
    const other = path.join(scratch, 'other');
    fs.mkdirSync(other);
    git(['init', '-q'], other);
    fs.writeFileSync(path.join(other, 'theirs.txt'), 'theirs');
    git(['add', '-A'], other);
    git(['commit', '-q', '-m', 'o'], other);
    const saved = { dir: process.env.GIT_DIR, index: process.env.GIT_INDEX_FILE };
    process.env.GIT_DIR = path.join(other, '.git');
    process.env.GIT_INDEX_FILE = path.join(other, '.git', 'index');
    let r;
    try { r = await buildTreeSnapshot({ source: 'working-tree', project: path.join(repo), runId: 'r11' }, deps); } finally {
      if (saved.dir === undefined) { delete process.env.GIT_DIR; } else { process.env.GIT_DIR = saved.dir; }
      if (saved.index === undefined) { delete process.env.GIT_INDEX_FILE; } else { process.env.GIT_INDEX_FILE = saved.index; }
    }
    expect(r.ok).toBe(true);
    try { expect(listAll(r.tree.dir)).toEqual(['mine.txt']); } finally { r.tree.release(); }
  });

  test('git runs with no inherited GIT_ variable, no lazy fetch, no locks and no prompts', () => {
    const seen = [];
    const savedSsh = process.env.GIT_SSH_COMMAND;
    process.env.GIT_SSH_COMMAND = 'evil';
    try {
      tg.runGit(repo, ['status'], { ...deps, spawnSync: (c, a, o) => { seen.push(o.env); return { status: 0, stdout: Buffer.from('') }; } });
    } finally { if (savedSsh === undefined) { delete process.env.GIT_SSH_COMMAND; } else { process.env.GIT_SSH_COMMAND = savedSsh; } }
    expect(seen[0].GIT_SSH_COMMAND).toBeUndefined();
    expect(seen[0]).toMatchObject({ GIT_NO_LAZY_FETCH: '1', GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_GLOBAL: env.GIT_CONFIG_GLOBAL });
  });

  test('GIT_CEILING_DIRECTORIES (the user own safety setting) is passed through; other GIT_ variables are not', () => {
    const seen = [];
    const saved = process.env.GIT_CEILING_DIRECTORIES;
    process.env.GIT_CEILING_DIRECTORIES = scratch;
    try {
      tg.runGit(repo, ['status'], { spawnSync: (c, a, o) => { seen.push(o.env); return { status: 0, stdout: Buffer.from('') }; } });
    } finally { if (saved === undefined) { delete process.env.GIT_CEILING_DIRECTORIES; } else { process.env.GIT_CEILING_DIRECTORIES = saved; } }
    expect(seen[0].GIT_CEILING_DIRECTORIES).toBe(scratch);
    expect(seen[0].GIT_DIR).toBeUndefined();
  });
});

d('buildTreeSnapshot, source ref', () => {
  function history() {
    write('a.txt', 'old a');
    write('dir/b.txt', 'old b');
    write('big.bin', Buffer.alloc(200 * 1024, 'x\n').toString('latin1'));
    write('empty.txt', '');
    write('prod.env', 'S=1');
    const blob = git(['hash-object', '-w', '--stdin'], repo, 'target.txt');
    git(['add', '-A']);
    git(['update-index', '--add', '--cacheinfo', `120000,${blob},link.txt`]);
    git(['commit', '-q', '-m', 'one']);
    write('a.txt', 'new a');
    write('later.txt', 'later');
    git(['add', '-A']);
    git(['commit', '-q', '-m', 'two']);
  }

  test('reads each file as it was at the ref, leaves links and later files out, and checks nothing out', async () => {
    history();
    const before = git(['status', '--porcelain']);
    const r = await buildTreeSnapshot({ source: 'ref', project: repo, ref: 'HEAD~1', runId: 'r5' }, deps);
    expect(r.ok).toBe(true);
    const { tree } = r;
    try {
      expect(tree.source).toBe('ref');
      expect(tree.ref).toBe('HEAD~1');
      expect(tree.commit).toBe(git(['rev-parse', 'HEAD~1']));
      expect(tree.commit).toMatch(/^[0-9a-f]{40}$/);
      expect(listAll(tree.dir)).toEqual(['a.txt', 'big.bin', 'dir/b.txt', 'empty.txt']);
      expect(fs.readFileSync(path.join(tree.dir, 'a.txt'), 'utf8')).toBe('old a');
      expect(fs.readFileSync(path.join(tree.dir, 'big.bin')).length).toBe(200 * 1024);
      expect(fs.readFileSync(path.join(tree.dir, 'empty.txt')).length).toBe(0);
      expect(tree.withheld.secret).toBe(1);
      expect(fs.readFileSync(path.join(repo, 'a.txt'), 'utf8')).toBe('new a'); // nothing checked out
      expect(git(['status', '--porcelain'])).toBe(before);
    } finally { tree.release(); }
  });

  test('a ref that does not resolve refuses with git\'s first stderr line', async () => {
    history();
    const r = await buildTreeSnapshot({ source: 'ref', project: repo, ref: 'no-such-ref', runId: 'r6' }, deps);
    expect(r).toMatchObject({ ok: false, code: 'BAD_ARGS' });
    expect(r.message).toMatch(/^Error: --tree-ref no-such-ref does not name a commit \(git: fatal: /);
    expect(fs.readdirSync(deps.tmpRoot)).toEqual([]);
  });

  test('a ref typed as an option refuses, and --end-of-options stands directly before it in git\'s argv', async () => {
    history();
    const calls = [];
    const r = await buildTreeSnapshot({ source: 'ref', project: repo, ref: '--upload-pack=x', runId: 'r7' },
      { ...deps, spawnSync: (c, a, o) => { calls.push(a); return spawnSync(c, a, o); } });
    expect(r.ok).toBe(false);
    expect(calls.filter((a) => !a.includes('--version')).every((a) => a.includes('rev-parse'))).toBe(true); // nothing after the refusal: no ls-tree, no cat-file
    expect(fs.readdirSync(deps.tmpRoot)).toEqual([]);
    const seen = [];
    const spy = { ...deps, spawnSync: (cmd, args, o) => { seen.push(args); return spawnSync(cmd, args, o); } };
    tg.resolveRef(repo, '--upload-pack=x', spy);
    const args = seen[0];
    const at = args.indexOf('--end-of-options');
    expect(at).toBeGreaterThan(-1);
    expect(args[at + 1]).toBe('--upload-pack=x^{commit}');
  });

  test('a blob over the byte cap is refused from its header: its content never reaches onBlob', async () => {
    write('huge.bin', Buffer.alloc(2 * 1024 * 1024, 'z').toString('latin1'));
    git(['add', '-A']);
    git(['commit', '-q', '-m', 'huge']);
    process.env.AMICUS_TREE_MAX_MB = '1';
    const received = [];
    const spy = (root, entries, onBlob, d2) => tg.readBlobs(root, entries, (e, buf, meta) => {
      received.push({ size: meta.size, held: buf ? buf.length : 0 });
      return onBlob(e, buf, meta);
    }, d2);
    const r = await buildTreeSnapshot({ source: 'ref', project: repo, ref: 'HEAD', runId: 'r8' }, { ...deps, readBlobs: spy });
    expect(r.ok).toBe(false);
    expect(r.message).toContain('AMICUS_TREE_MAX_MB');
    expect(received.filter((x) => x.held >= 1024 * 1024)).toEqual([]); // no over-cap content was ever held
    expect(fs.readdirSync(deps.tmpRoot)).toEqual([]);
  });

  test('readBlobs skips content unread when wantBlob says false, and stops when it says stop', async () => {
    write('a.txt', 'aaaa');
    write('b.txt', 'bbbbbbbb');
    write('c.txt', 'cc');
    git(['add', '-A']);
    git(['commit', '-q', '-m', 'three']);
    const entries = tg.listRef(repo, git(['rev-parse', 'HEAD']), deps);
    const got = [];
    const r = await tg.readBlobs(repo, entries, (e, buf, meta) => { got.push([e.path, buf && buf.toString(), meta.size]); }, { ...deps, wantBlob: (e, size) => size !== 8 });
    expect(r).toEqual({ ok: true, stopped: false });
    expect(got).toEqual([['a.txt', 'aaaa', 4], ['b.txt', null, 8], ['c.txt', 'cc', 2]]);
    const seen = [];
    const s = await tg.readBlobs(repo, entries, (e) => { seen.push(e.path); }, { ...deps, wantBlob: (e) => (e.path === 'b.txt' ? 'stop' : true) });
    expect(s).toEqual({ ok: true, stopped: true });
    expect(seen).toEqual(['a.txt']);
  });

  // Council round 1 C2: counted as `missing` (never 'not-a-file'), named in the notice, carried by the record; the run goes on.
  // Named mutant MISSINGASNOTAFILE (tree-snapshot-git.js): the `missing` rows below redden.
  test('an object git reports as missing (a partial clone with lazy fetch off) is counted as missing, not fetched', async () => {
    write('a.txt', 'a');
    git(['add', '-A']);
    git(['commit', '-q', '-m', 'one']);
    const { EventEmitter } = require('events');
    const fake = () => {
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.stdin = Object.assign(new EventEmitter(), { end: () => setImmediate(() => { child.stdout.emit('data', Buffer.from(`${'0'.repeat(40)} missing\n`)); }) });
      child.kill = () => {};
      return child;
    };
    const r = await buildTreeSnapshot({ source: 'ref', project: repo, ref: 'HEAD', runId: 'r12' },
      { ...deps, readBlobs: (root, entries, onBlob, d2) => tg.readBlobs(root, entries, onBlob, { ...d2, spawn: fake }) });
    expect(r.ok).toBe(true);
    try {
      expect(r.tree.files).toBe(0);
      expect(r.tree.withheld.missing).toBe(1);
      expect(r.tree.withheld['not-a-file']).toBe(0);
      expect(require('../../src/council/tree-text').treeNotice(r.tree)).toContain('withheld: 1 missing from this clone (git has no content for it here)');
      expect(require('../../src/council/seat-dir').treeRecord(r.tree).missing).toBe(1);
    } finally { r.tree.release(); }
  });

  test('A6: the stop onBlob returns is honoured on a missing object too', async () => {
    write('a.txt', 'a');
    write('b.txt', 'b');
    git(['add', '-A']);
    git(['commit', '-q', '-m', 'two']);
    const { EventEmitter } = require('events');
    const fake = () => {
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.stdin = Object.assign(new EventEmitter(), { end: () => setImmediate(() => { child.stdout.emit('data', Buffer.from(`${'0'.repeat(40)} missing\n`)); }) });
      child.kill = () => {};
      return child;
    };
    const entries = tg.listRef(repo, git(['rev-parse', 'HEAD']), deps);
    const seen = [];
    const r = await tg.readBlobs(repo, entries, (e, buf, meta) => { seen.push([e.path, meta.missing]); return 'stop'; }, { ...deps, spawn: fake });
    expect(r).toEqual({ ok: true, stopped: true });
    expect(seen).toEqual([['a.txt', true]]);
  });

  test('listRef keeps modes 100644 and 100755 only', () => {
    write('p.txt', 'p');
    write('x.sh', 'x');
    const blob = git(['hash-object', '-w', '--stdin'], repo, 't');
    git(['add', '-A']);
    git(['update-index', '--chmod=+x', 'x.sh']);
    git(['update-index', '--add', '--cacheinfo', `120000,${blob},l`]);
    git(['commit', '-q', '-m', 'm']);
    const got = tg.listRef(repo, git(['rev-parse', 'HEAD']), deps).map((e) => e.path).sort();
    expect(got).toEqual(['p.txt', 'x.sh']);
  });
});

describe('how git is started and what a listing may hold', () => {
  const root = path.join(os.tmpdir(), 'tree-git-fake-root');
  const fakeGit = path.join(os.tmpdir(), 'abs', 'git-resolved');

  test('git is started by the absolute path commandFor returned, with the fixed options, cwd and env', () => {
    const calls = [];
    const r = tg.runGit(root, ['status'], {
      commandFor: (name, args) => { calls.push(name); return { command: fakeGit, args, shell: false }; },
      spawnSync: (command, args, opts) => { calls.push({ command, args, opts }); return { status: 0, stdout: Buffer.from('') }; },
    });
    expect(r.ok).toBe(true);
    expect(calls[0]).toBe('git');
    expect(calls[1].command).toBe(fakeGit);
    expect(calls[1].args).toEqual(['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=', 'status']);
    expect(calls[1].opts).toMatchObject({ cwd: root, shell: false, timeout: 60000 });
    expect(calls[1].opts.env).toMatchObject({ GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' });
    expect(calls[1].opts.stdio).toEqual(['ignore', 'pipe', 'pipe']);
  });

  test('a shell form (.cmd shim) is refused, and git missing from PATH is refused, naming --tree-from', () => {
    const shell = tg.gitTopLevel(root, { commandFor: () => ({ command: '"C:\\x\\git.cmd" a', args: [], shell: true }), spawnSync: () => { throw new Error('must not run'); } });
    expect(shell.ok).toBe(false);
    expect(shell.message).toMatch(/real program on PATH/);
    const none = tg.gitTopLevel(root, { commandFor: () => null });
    expect(none.ok).toBe(false);
    expect(none.message).toMatch(/not found on PATH/);
    expect(none.message).toContain('--tree-from');
  });

  test('a git path with a backslash, colon or bad UTF-8 is refused and counted, never written below an unverified folder', async () => {
    const listing = Buffer.concat([Buffer.from('a\\b.txt\0c:d.txt\0ok.txt\0sub/ok2.txt\0'), Buffer.from([0x62, 0xff, 0x2e, 0x74, 0x78, 0x74, 0])]);
    const fake = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'tree-git-fake-')));
    const tmpRoot = path.join(fake, 'tmp');
    fs.mkdirSync(tmpRoot);
    fs.mkdirSync(path.join(fake, 'sub'));
    fs.writeFileSync(path.join(fake, 'ok.txt'), 'ok');
    fs.writeFileSync(path.join(fake, 'sub', 'ok2.txt'), 'ok2');
    const spawn = (cmd, args) => (args.includes('--show-toplevel')
      ? { status: 0, stdout: Buffer.from(`${fake}\n`) } : { status: 0, stdout: listing });
    try {
      const r = await buildTreeSnapshot({ source: 'working-tree', project: fake, runId: 'r9' },
        { tmpRoot, gitVersion: 'git version 2.50.0', commandFor: (n, a) => ({ command: 'git-fake', args: a, shell: false }), spawnSync: spawn });
      expect(r.ok).toBe(true);
      try {
        expect(listAll(r.tree.dir)).toEqual(['ok.txt', 'sub/ok2.txt']);
        expect(r.tree.withheld['unsafe-name']).toBe(3);
      } finally { r.tree.release(); }
    } finally { fs.rmSync(fake, { recursive: true, force: true }); }
  });
});

// #307 follow-ups Task 7, fix round 1 (I2): a catch in the copy of a git source names the error's type and code, never
// its message, which can hold the repository's path and would reach run.json and the MCP status. Strings are compared
// raw (JSON would double a Windows backslash). Named mutant "SNAPSHOTMESSAGESAID" in tree-snapshot-git.js: the rows
// "the listing step" and "the copy step" redden.
d('a failure while a git source is copied records no part of the error message', () => {
  const leak = () => new Error(`EACCES: permission denied, lstat '${path.join(repo, 'secret.txt')}'`);
  const clean = (message) => {
    expect(message).not.toContain(repo);
    expect(message).not.toContain(path.basename(scratch));
    expect(message).not.toContain('permission denied');
  };

  test('the listing step (an uncoded throw before any folder is made)', async () => {
    write('a.txt', 'a');
    const exclude = { filter: () => { throw leak(); } }; // read first inside the listing step's try (makeExcluder)
    const r = await buildTreeSnapshot({ source: 'working-tree', project: repo, runId: 'm1', exclude }, deps);
    expect(r).toEqual({ ok: false, code: 'BAD_ARGS', message: 'Error: the snapshot failed (Error).' });
    clean(r.message);
  });

  test('the snapshot folder (an uncoded throw while it is made)', async () => {
    write('a.txt', 'a');
    const r = await buildTreeSnapshot({ source: 'working-tree', project: repo, runId: 'm2' }, { ...deps, get now() { throw leak(); } });
    expect(r).toEqual({ ok: false, code: 'BAD_ARGS', message: 'Error: cannot create the snapshot folder (Error).' });
    clean(r.message);
  });

  test('the copy step (a coded and an uncoded throw while the files are read)', async () => {
    write('a.txt', 'a');
    git(['add', '-A']);
    git(['commit', '-q', '-m', 'one']);
    for (const [err, said] of [[leak(), 'Error'], [Object.assign(leak(), { code: 'EACCES' }), 'Error, code EACCES']]) {
      const r = await buildTreeSnapshot({ source: 'ref', project: repo, ref: 'HEAD', runId: 'm3' }, { ...deps, readBlobs: async () => { throw err; } });
      expect(r).toEqual({ ok: false, code: 'BAD_ARGS', message: `Error: the snapshot failed (${said}).` });
      clean(r.message);
      expect(fs.readdirSync(deps.tmpRoot).filter((n) => n.startsWith('amicus-tree-'))).toEqual([]);
    }
  });
});
