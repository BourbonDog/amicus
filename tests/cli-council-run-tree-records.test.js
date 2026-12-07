// tests/cli-council-run-tree-records.test.js
'use strict';

/**
 * #307 step 3a, Task 5b fix round 1.
 * C1: no tree snapshot holds amicus's own records. I1: a default tree that cannot be built is skipped with a
 * notice, a typed one is refused. I2: the default is skipped when the repository holds the home folder.
 *
 * Named mutants (each restored by editing):
 * - OWNRECORDSCOPIED: replace the condition `excluded(path.join(rootPhys, e.path))` in tree-snapshot-git.js
 *   with `false`: "this run's own files are not in the copy" reddens.
 * - RUNFOLDERCOPIED: delete `RUN_FOLDER.test(f) ||` in tree-withheld.js: "an earlier run folder is withheld" reddens.
 * - DEFAULTFAILREFUSES: make the `if (defaulted)` branch after a failed build refuse: the "proceeds" rows redden.
 * - TYPEDFAILPROCEEDS: make that branch `if (true)`: the "refused" rows redden.
 * - HOMEREPODEFAULT: replace the `coversHome(...)` condition with `false`: the home rows redden.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { tempRoot } = require('./helpers/temp-root');

jest.mock('../src/council/run', () => ({ runCouncil: jest.fn() }));
const { runCouncil } = require('../src/council/run');
const { handleCouncilRun } = require('../src/cli-handlers-council-run');
const { checkCouncilRunTree } = require('../src/cli-council-run-tree');
const text = require('../src/council/tree-text');
const dflt = require('../src/council/tree-default-text');
const { buildTreeSnapshot } = require('../src/council/tree-snapshot');

let tmp; let spare; let out; let err; let briefingFile;
const git = (...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...a], { cwd: tmp, encoding: 'utf8' });
const put = (rel, body = 'x') => { const f = path.join(tmp, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); return f; };
const stderr = () => err.mock.calls.map((c) => c[0]).join('');
const listFiles = (dir, rel = '') => fs.readdirSync(path.join(dir, rel), { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? listFiles(dir, `${rel}${e.name}/`) : [`${rel}${e.name}`])).sort();

beforeEach(() => {
  tmp = tempRoot('cli-council-treerec-');
  spare = tempRoot('cli-council-treerec-spare-');
  briefingFile = put('briefing.md', 'Review this.');
  out = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
  err = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
  runCouncil.mockReset();
  runCouncil.mockResolvedValue({ exitCode: 0, run: { runId: 'r', status: 'complete', exitCode: 0 } });
  git('init', '-q');
});
afterEach(() => {
  delete process.env.AMICUS_TREE_MAX_FILES;
  out.mockRestore(); err.mockRestore();
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.rmSync(spare, { recursive: true, force: true });
});

const argsBase = (extra = {}) => ({ _: ['council', 'run'], json: true, cwd: tmp, 'prompt-file': briefingFile, models: 'gemini,gpt,qwen', ...extra });

/** Run the handler and capture what the seats could read (the copy exists only while runCouncil runs). */
async function seen(extra) {
  let files = null; let withheld = null;
  runCouncil.mockImplementation(async (o) => {
    if (o.tree) { files = listFiles(o.tree.dir); withheld = o.tree.withheld; }
    return { exitCode: 0, run: { runId: 'r', status: 'complete', exitCode: 0 } };
  });
  const code = await handleCouncilRun(argsBase(extra));
  return { code, files, withheld };
}

describe('C1: the copy leaves out amicus\'s own records', () => {
  const fill = () => {
    put('src.js');
    put('review-claude.md', 'Claude review');
    put('cov.json', '{}');
    put('myout/notes.md'); put('myout/briefing.md');
    put('council-0123abcd/run.json', '{}');
    put('council-notes/x.txt');
    put('.claude/amicus_sessions/s.json');
    put('myreview-council/run.json', '{}'); put('myreview-council/y.md');
    put('plain-council/z.txt');
  };

  test('a working tree: this run\'s own files, earlier run folders and the session store are not in the copy', async () => {
    fill();
    const r = await seen({ 'claude-review': path.join(tmp, 'review-claude.md'), 'out-dir': path.join(tmp, 'myout'), coverage: path.join(tmp, 'cov.json') });
    expect(r.code).toBe(0);
    expect(r.files).toEqual(['council-notes/x.txt', 'plain-council/z.txt', 'src.js']);
    // review, 2 in --out-dir, coverage, briefing, council-0123abcd/run.json, the session file, 2 in myreview-council
    expect(r.withheld['amicus-records']).toBe(9);
  });

  test('a user folder named council-notes IS copied, and so is a *-council folder holding no run record', async () => {
    fill();
    const r = await seen({});
    expect(r.files).toContain('council-notes/x.txt');
    expect(r.files).toContain('plain-council/z.txt');
    expect(r.files).not.toContain('council-0123abcd/run.json');
    expect(r.files).not.toContain('myreview-council/y.md');
    expect(r.files).not.toContain('.claude/amicus_sessions/s.json');
  });

  test('an earlier run folder is withheld by its generated name', async () => {
    put('src.js'); put('council-deadbeef/verdict.json', '{}'); put('a/council-deadbeef/x.md');
    const r = await seen({});
    expect(r.files).toEqual(['src.js']);
  });

  test('--tree-from: the same paths and names are left out of a prepared folder', async () => {
    const prep = (rel, body = 'x') => { const f = path.join(tmp, 'prepared', rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); };
    prep('src.js'); prep('review-claude.md'); prep('council-0123abcd/run.json'); prep('council-notes/x.txt');
    prep('.claude/amicus_sessions/s.json'); prep('myreview-council/run.json'); prep('myout/notes.md');
    const r = await seen({ 'tree-from': 'prepared', 'claude-review': path.join(tmp, 'prepared', 'review-claude.md'), 'out-dir': path.join(tmp, 'prepared', 'myout') });
    expect(r.files).toEqual(['council-notes/x.txt', 'src.js']);
    expect(r.withheld['amicus-records']).toBe(5);
  });

  test('--tree-ref: the committed copy leaves them out by path and by name', async () => {
    fill();
    git('add', '-A'); git('commit', '-q', '-m', 'one');
    const r = await seen({ 'tree-ref': 'HEAD', 'claude-review': path.join(tmp, 'review-claude.md'), 'out-dir': path.join(tmp, 'myout') });
    expect(r.files).toEqual(['council-notes/x.txt', 'cov.json', 'plain-council/z.txt', 'src.js']);
  });

  test('the exclusion is a folder boundary, not a prefix: --out-dir myout leaves myout-two alone', async () => {
    put('src.js'); put('myout/notes.md'); put('myout-two/keep.txt');
    const r = await seen({ 'out-dir': path.join(tmp, 'myout') });
    expect(r.files).toEqual(['myout-two/keep.txt', 'src.js']);
  });
});

describe('I1: a default tree that cannot be built is skipped, a typed one is refused', () => {
  const realSpawn = require('child_process').spawnSync;
  const classes = [
    ['the cap', () => { process.env.AMICUS_TREE_MAX_FILES = '1'; put('a.txt'); put('b.txt'); return { tmpRoot: spare }; }, /more than 1 files/],
    ['git older than 2.45 on a partial clone', () => ({ buildTreeSnapshot: async () => ({ ok: false, code: 'BAD_ARGS', message: `Error: ${text.treeOldGitPartialClone()}` }) }), /older than 2\.45/],
    ['a git listing error', () => ({ tmpRoot: spare, spawnSync: (c, a, o) => (a.includes('ls-files') ? { status: 1, stderr: Buffer.from('fatal: boom'), stdout: Buffer.from('') } : realSpawn(c, a, o)) }), /boom/],
    ['a temp folder that cannot be made', () => { put('a.txt'); return { tmpRoot: path.join(spare, 'no-such-folder') }; }, /snapshot folder/],
  ];

  test.each(classes)('%s: default proceeds with one notice and no tree; typed is refused', async (_n, setup, re) => {
    const deps = setup();
    const d = await checkCouncilRunTree({ args: {}, project: tmp, runId: 'x' }, deps);
    expect(d.error).toBeNull();
    expect(d.tree).toBeNull();
    await d.around(async () => 0);
    const e = stderr();
    expect(e.split('was skipped').length - 1).toBe(1);
    expect(e).toMatch(re);
    expect(e).toContain('seats have no read access this run');
    expect(e).toContain('--tree to make the copy a hard requirement');
    expect(e).toContain('--no-tree to silence this notice');
    expect(e).not.toContain('Error: ');
    expect(e).not.toContain(text.TREE_DEFAULT_ON);
    expect(fs.readdirSync(spare).filter((n) => n.startsWith('amicus-tree-'))).toEqual([]); // nothing partial is left behind
    const t = await checkCouncilRunTree({ args: { tree: true }, project: tmp, runId: 'x' }, deps);
    expect(t.error.code).toBe('BAD_ARGS');
    expect(t.error.message).toMatch(/^Error: /);
    expect(t.error.message).toMatch(re);
  });

  test('through the handler: the cap on a default run reaches runCouncil with no tree and exit 0', async () => {
    process.env.AMICUS_TREE_MAX_FILES = '1'; put('a.txt'); put('b.txt');
    expect(await handleCouncilRun(argsBase())).toBe(0);
    expect('tree' in runCouncil.mock.calls[0][0]).toBe(false);
    expect(stderr()).toContain('was skipped');
  });

  test('through the handler: the same cap on a typed --tree refuses and runCouncil never runs', async () => {
    process.env.AMICUS_TREE_MAX_FILES = '1'; put('a.txt'); put('b.txt');
    expect(await handleCouncilRun(argsBase({ tree: true }))).toBe(1);
    expect(runCouncil).not.toHaveBeenCalled();
  });

  test('a builder that throws is also skipped, not a crash', async () => {
    const d = await checkCouncilRunTree({ args: {}, project: tmp, runId: 'x' }, { buildTreeSnapshot: async () => { throw new Error('kaput'); } });
    expect(d.error).toBeNull();
    await d.around(async () => 0);
    expect(stderr()).toMatch(/was skipped \(the copy failed \(kaput\)\)/);
  });
});

describe('I2: the default is skipped when the repository holds the home folder', () => {
  const real = { buildTreeSnapshot };
  test.each([
    ['the top is the home folder', () => tmp],
    ['the top is above the home folder', () => path.join(tmp, 'sub', 'deeper')],
  ])('%s', async (_n, home) => {
    put('a.txt'); fs.mkdirSync(path.join(tmp, 'sub', 'deeper'), { recursive: true });
    const build = jest.fn(real.buildTreeSnapshot);
    const d = await checkCouncilRunTree({ args: {}, project: tmp, runId: 'x' }, { homedir: home, buildTreeSnapshot: build });
    expect(d.tree).toBeNull();
    expect(build).not.toHaveBeenCalled();
    await d.around(async () => 0);
    expect(stderr()).toContain(dflt.HOME_REASON);
    expect(stderr()).toContain('was skipped');
  });

  test('a home folder outside the repository does not stop the default', async () => {
    put('a.txt');
    const d = await checkCouncilRunTree({ args: {}, project: tmp, runId: 'x' }, { homedir: () => spare });
    expect(d.tree.source).toBe('working-tree');
    d.tree.release();
  });

  test('a typed --tree in such a repository still works', async () => {
    put('a.txt');
    const d = await checkCouncilRunTree({ args: { tree: true }, project: tmp, runId: 'x' }, { homedir: () => tmp });
    expect(d.tree.source).toBe('working-tree');
    d.tree.release();
  });

  test('the real home folder is read through os.homedir', async () => {
    put('a.txt');
    const spy = jest.spyOn(os, 'homedir').mockReturnValue(tmp);
    try {
      const d = await checkCouncilRunTree({ args: {}, project: tmp, runId: 'x' });
      expect(d.tree).toBeNull();
    } finally { spy.mockRestore(); }
  });
});
