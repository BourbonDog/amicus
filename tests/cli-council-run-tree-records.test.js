// tests/cli-council-run-tree-records.test.js
'use strict';

// Real git children and (for CLI runs) a sweep of the machine's temp folder in every test: under full-suite load a
// single test measured well past jest's 5 s default on Windows (#307 final wave, follow-up). 30 s is the bound the
// repository's other subprocess-spawning unit tests use (tree-snapshot.test.js, findings-lost.test.js).
jest.setTimeout(30000);

/**
 * #307 step 3a, Task 5b fix round 1.
 * C1: no tree snapshot holds amicus's own records. I1: a default tree that cannot be built is skipped with a
 * notice, a typed one is refused. I2: the default is skipped when the repository holds the home folder.
 *
 * Named mutants (each restored by editing):
 * - OWNRECORDSCOPIED: replace the condition `excluded(path.join(rootPhys, e.path))` in tree-snapshot-git.js
 *   with `false`: "this run's own files are not in the copy" reddens.
 * - RUNFOLDERBYNAME (tree-records.js, council round 2 C2: a council-<8 hex> folder is a record folder by its name alone):
 *   the "only when it holds a record" rows redden.
 * - DEFAULTFAILREFUSES: make the `if (defaulted)` branch after a failed build refuse: the "proceeds" rows redden.
 * - TYPEDFAILPROCEEDS: make that branch `if (true)`: the "refused" rows redden.
 * - RECORDBYNAMEONLY (round 2): in tree-records.js :: detectRecords drop `!isRecordContent(name, read(p))` (any run.json/verdict.json
 *   counts) and add folders only when their name ends in `-council`: the content rows (data/run.json kept, reviews/q3 withheld) redden.
 * - ROOTRECORDWIPESALL: make the root branch add every listed path to `files`: "a root verdict.json is withheld with the writers' sibling files" reddens.
 * - EMPTYCOPYSILENT: delete the `tree.files === 0` branch in cli-council-run-tree.js: the empty-copy rows redden.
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
  // Council round 2 A2/C3: the engine door announces an accepted copy; the mock stands in for an accepting door.
  runCouncil.mockImplementation(async (o) => { if (o.tree && o.tree.announce) { o.tree.announce(); } return { exitCode: 0, run: { runId: 'r', status: 'complete', exitCode: 0 } }; });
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
    if (o.tree) { files = listFiles(o.tree.dir); withheld = o.tree.withheld; o.tree.announce(); }
    return { exitCode: 0, run: { runId: 'r', status: 'complete', exitCode: 0 } };
  });
  git('add', '-A'); // the default copies tracked files only (owner ruling 2026-12-07); what git ignores stays untracked
  const code = await handleCouncilRun(argsBase(extra));
  return { code, files, withheld };
}

const RUN = JSON.stringify({ schemaVersion: 2, type: 'council-run', runId: 'abc', status: 'complete', stages: [] });
const VERDICT = JSON.stringify({ overallVerdict: 'accept', decisions: [] });

describe('C1: the copy leaves out amicus\'s own records', () => {
  const fill = (put) => {
    put('src.js');
    put('review-claude.md', 'Claude review');
    put('cov.json', '{}');
    put('myout/notes.md'); put('myout/briefing.md');
    put('council-0123abcd/run.json', RUN);
    put('council-notes/x.txt');
    put('.claude/amicus_sessions/s.json');
    put('myreview-council-2/run.json', RUN); put('myreview-council-2/y.md');
    put('reviews/q3/run.json', RUN); put('reviews/q3/report.md');
    put('council-myrun/run.json', RUN); put('council-myrun/stage.md');
    put('notes-council/review-gpt.md');
    put('notes-council-3/review-x.md');
    put('plain-council/z.txt');
    put('data/run.json', '{"rows": 1}');
    put('misc/verdict.json', '{"ok": true}');
    put('verdict.json', VERDICT);
  };
  const KEPT = ['council-notes/x.txt', 'data/run.json', 'misc/verdict.json', 'plain-council/z.txt', 'src.js'];
  const own = () => ({ 'claude-review': path.join(tmp, 'review-claude.md'), 'out-dir': path.join(tmp, 'myout'), coverage: path.join(tmp, 'cov.json') });

  test('a working tree: this run\'s own files, earlier records under any name and the session store are not in the copy', async () => {
    fill(put);
    const r = await seen(own());
    expect(r.code).toBe(0);
    expect(r.files).toEqual(KEPT);
    // review, coverage, 2 in --out-dir, council-0123abcd/run.json, the session file, 2 + 2 + 2 in the three record
    // folders, 1 + 1 manual folders, the root verdict.json and its writer's sibling briefing.md (the rest is copied)
    expect(r.withheld['amicus-records']).toBe(16);
  });

  test.each([
    ['a numbered skill folder <stem>-council-2/ with run.json', 'myreview-council-2/y.md'],
    ['a custom-named reviews/q3/ holding an amicus run.json', 'reviews/q3/report.md'],
    ['council-myrun/ (a custom --run-id)', 'council-myrun/stage.md'],
    ['a manual notes-council/ with only review-gpt.md', 'notes-council/review-gpt.md'],
    ['a manual notes-council-3/ with only a review file', 'notes-council-3/review-x.md'],
  ])('%s is not in the copy', async (_n, file) => {
    fill(put);
    const r = await seen({});
    expect(r.files).not.toContain(file);
  });

  test('a root verdict.json (amicus) is withheld with the council writers sibling files; the rest of the project is copied', async () => {
    put('src.js'); put('verdict.json', VERDICT);
    const r = await seen({});
    expect(r.files).toEqual(['src.js']); // briefing.md is a file the council writers put beside a record
    expect(r.withheld['amicus-records']).toBe(2);
  });

  test('a user data/run.json that is not an amicus record, and a verdict.json without overallVerdict, are copied', async () => {
    put('data/run.json', '{"type": "other", "runId": 7}'); put('misc/verdict.json', '{"ok": true}'); put('bad/run.json', 'not json');
    const r = await seen({});
    expect(r.files).toEqual(['bad/run.json', 'briefing.md', 'data/run.json', 'misc/verdict.json']);
    expect(r.withheld['amicus-records']).toBeUndefined();
  });

  test('a user folder named council-notes IS copied, and so is a *-council folder holding no record', async () => {
    fill(put);
    const r = await seen({});
    expect(r.files).toContain('council-notes/x.txt');
    expect(r.files).toContain('plain-council/z.txt');
    expect(r.files).not.toContain('.claude/amicus_sessions/s.json');
  });

  // Council round 2 C2: a folder named as amicus names a run folder is withheld only when it holds a record.
  test('a council-<8 hex> folder holding only notes is copied; one holding a writer file or an amicus run.json is not', async () => {
    put('src.js'); put('council-deadbeef/notes.txt', 'mine'); put('a/council-deadbeef/x.md');
    put('council-0badf00d/review-glm.md', 'r'); put('council-0badf00d/stage.md', 's');
    put('council-c0ffee00/run.json', RUN); put('council-c0ffee00/stage.md', 's');
    const r = await seen({});
    expect(r.files).toEqual(['a/council-deadbeef/x.md', 'briefing.md', 'council-deadbeef/notes.txt', 'src.js']);
  });

  test('--tree-from: an empty council-<8 hex> folder and one holding only notes.txt withhold nothing; one holding an amicus run.json is withheld', async () => {
    fs.mkdirSync(path.join(tmp, 'prepared', 'council-deadbeef'), { recursive: true });
    put('prepared/council-feedbeef/notes.txt', 'mine');
    put('prepared/council-c0ffee00/run.json', RUN); put('prepared/council-c0ffee00/stage.md', 's');
    put('prepared/keep.js');
    const r = await seen({ 'tree-from': 'prepared' });
    expect(r.files).toEqual(['council-feedbeef/notes.txt', 'keep.js']);
    expect(r.withheld['amicus-records']).toBe(1); // the record folder, counted once
  });

  test('--tree-from: the same records are left out of a prepared folder (a record folder counts once)', async () => {
    const prep = (rel, body = 'x') => put(path.join('prepared', rel), body);
    fill(prep);
    const r = await seen({ 'tree-from': 'prepared', 'claude-review': path.join(tmp, 'prepared', 'review-claude.md'), 'out-dir': path.join(tmp, 'prepared', 'myout'), coverage: path.join(tmp, 'prepared', 'cov.json') });
    expect(r.files).toEqual(KEPT);
    // review, coverage, myout/, council-0123abcd/, sessions/, 3 record folders, 2 manual folders, root verdict.json
    expect(r.withheld['amicus-records']).toBe(11);
  });

  test('--tree-ref: the committed copy leaves them out too, a candidate read from the committed blob', async () => {
    fill(put);
    git('add', '-A'); git('commit', '-q', '-m', 'one');
    const r = await seen({ 'tree-ref': 'HEAD', ...own() });
    expect(r.files).toEqual(KEPT);
    expect(r.withheld['amicus-records']).toBe(16);
  });

  test('the exclusion is a folder boundary, not a prefix: --out-dir myout leaves myout-two alone', async () => {
    put('src.js'); put('myout/notes.md'); put('myout-two/keep.txt');
    const r = await seen({ 'out-dir': path.join(tmp, 'myout') });
    expect(r.files).toEqual(['briefing.md', 'myout-two/keep.txt', 'src.js']);
  });

  test('the briefing file is NOT excluded: it may be the material under review', async () => {
    const r = await seen({});
    expect(r.files).toEqual(['briefing.md']);
  });
});

describe('I-R2: an exclude that holds the whole source', () => {
  test('--out-dir . on the default: skipped with a notice naming it', async () => {
    put('src.js');
    expect(await handleCouncilRun(argsBase({ 'out-dir': tmp }))).toBe(0);
    expect('tree' in runCouncil.mock.calls[0][0]).toBe(false);
    expect(stderr()).toMatch(/was skipped \(--out-dir holds the whole folder/);
  });

  test('--tree-from review/material --out-dir review/material: refused, naming both flags, nothing run', async () => {
    put('review/material/a.txt');
    expect(await handleCouncilRun(argsBase({ 'tree-from': 'review/material', 'out-dir': path.join(tmp, 'review', 'material') }))).toBe(1);
    expect(runCouncil).not.toHaveBeenCalled();
    const m = JSON.parse(out.mock.calls.map((c) => c[0]).join('')).error.message;
    expect(m).toMatch(/^Error: --out-dir names a folder that holds all of what --tree-from would copy/);
  });

  test('--tree-from review/material with --out-dir review/run (a sibling of the material, outside it) is fine', async () => {
    put('review/material/a.txt');
    expect(await handleCouncilRun(argsBase({ 'tree-from': 'review/material', 'out-dir': path.join(tmp, 'review', 'run') }))).toBe(0);
    expect(runCouncil.mock.calls[0][0].tree.files).toBe(1);
  });

  test('a copy with no files at all: refused when typed, skipped on the default, never announced as readable', async () => {
    const build = jest.fn(async () => ({ ok: true, tree: { source: 'working-tree', files: 0, bytes: 0, withheld: {}, release: jest.fn() } }));
    const d = await checkCouncilRunTree({ args: {}, project: tmp, runId: 'x' }, { buildTreeSnapshot: build });
    expect(d.tree).toBeNull();
    await d.around(async () => 0);
    expect(stderr()).toContain('the copy would hold no files');
    expect(stderr()).not.toContain('seats can read a copy');
    const t = await checkCouncilRunTree({ args: { tree: true }, project: tmp, runId: 'x' }, { buildTreeSnapshot: build });
    expect(t.error.message).toMatch(/^Error: --tree would give the seats a copy with no files/);
  });

  test('an empty prepared folder is refused for real', async () => {
    fs.mkdirSync(path.join(tmp, 'empty'));
    expect(await handleCouncilRun(argsBase({ 'tree-from': 'empty' }))).toBe(1);
    expect(runCouncil).not.toHaveBeenCalled();
  });
});

describe('I1: a default tree that cannot be built is skipped, a typed one is refused', () => {
  const realSpawn = require('child_process').spawnSync;
  const classes = [
    ['the cap', () => { process.env.AMICUS_TREE_MAX_FILES = '1'; put('a.txt'); put('b.txt'); git('add', '-A'); return { tmpRoot: spare }; }, /more than 1 files/],
    ['git older than 2.45 on a partial clone', () => ({ buildTreeSnapshot: async () => ({ ok: false, code: 'BAD_ARGS', message: `Error: ${text.treeOldGitPartialClone()}` }) }), /older than 2\.45/],
    ['a git listing error', () => ({ tmpRoot: spare, spawnSync: (c, a, o) => (a.includes('ls-files') ? { status: 1, stderr: Buffer.from('fatal: boom'), stdout: Buffer.from('') } : realSpawn(c, a, o)) }), /boom/],
    ['a temp folder that cannot be made', () => { put('a.txt'); git('add', '-A'); return { tmpRoot: path.join(spare, 'no-such-folder') }; }, /snapshot folder/],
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

  // #307 follow-ups Task 7, fix round 1 (M2): the refusal's own `--tree-from` advice is not the typed flag, so the
  // refusal still names --tree. Named mutant "FLAGINSIDEWORD": test `msg.includes(flag)` again; reddens this test.
  test('a typed --tree refused for old git names --tree, though its advice says --tree-from', async () => {
    const deps = { buildTreeSnapshot: async () => ({ ok: false, code: 'BAD_ARGS', message: `Error: ${text.treeOldGitPartialClone()}` }) };
    const t = await checkCouncilRunTree({ args: { tree: true }, project: tmp, runId: 'x' }, deps);
    expect(t.error).toEqual({ code: 'BAD_ARGS', message: "Error: this git is older than 2.45 and the repository is a partial clone, so amicus cannot stop git fetching from its remote (which would run commands from the repository's own config); use --tree-from <dir> on a prepared folder, or upgrade git to 2.45 or later (from --tree)" });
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
    expect(stderr()).toMatch(/was skipped \(the copy failed \(Error\)\)/);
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
    git('add', '-A');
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
