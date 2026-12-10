// tests/cli-council-run-tree.test.js
'use strict';

// Real git children and (for CLI runs) a sweep of the machine's temp folder in every test: under full-suite load a
// single test measured well past jest's 5 s default on Windows (#307 final wave, follow-up). 30 s is the bound the
// repository's other subprocess-spawning unit tests use (tree-snapshot.test.js, findings-lost.test.js).
jest.setTimeout(30000);

/**
 * #307 step 3a, Task 4: `council run --tree | --tree-ref <ref> | --tree-from <dir>` at the CLI door.
 * The handler is driven the way tests/cli-council-run-flags.test.js drives it (runCouncil mocked).
 *
 * Named mutant TREELATE: build the snapshot AFTER runCouncil has started (move the checkCouncilRunTree
 * call below the runCouncil call in cli-handlers-council-run.js). Every "refused before anything is
 * written" test below reddens, because runCouncil is then called for a refused combination.
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { tempRoot } = require('./helpers/temp-root');

jest.mock('../src/council/run', () => ({ runCouncil: jest.fn() }));
const { runCouncil } = require('../src/council/run');
const { parseArgs } = require('../src/cli');
const { handleCouncilRun } = require('../src/cli-handlers-council-run');
const { treeNotice } = require('../src/council/tree-text');
const { checkCouncilRunTree } = require('../src/cli-council-run-tree');
const text = require('../src/council/tree-text');

let tmp; let out; let err; let briefingFile; let folder;
beforeEach(() => {
  tmp = tempRoot('cli-council-tree-');
  briefingFile = path.join(tmp, 'briefing.md');
  fs.writeFileSync(briefingFile, 'Review this.');
  folder = path.join(tmp, 'prepared');
  fs.mkdirSync(path.join(folder, 'sub'), { recursive: true });
  fs.writeFileSync(path.join(folder, 'a.txt'), 'alpha');
  fs.writeFileSync(path.join(folder, 'sub', 'b.txt'), 'beta!');
  fs.writeFileSync(path.join(folder, '.env'), 'SECRET=1');
  out = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
  err = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
  runCouncil.mockReset();
  // Council round 2 A2/C3: the engine door announces an accepted copy; the mock stands in for an accepting door.
  runCouncil.mockImplementation(async (o) => { if (o.tree && o.tree.announce) { o.tree.announce(); } return { exitCode: 0, run: { runId: 'r', status: 'complete', exitCode: 0 } }; });
});
afterEach(() => {
  delete process.env.AMICUS_TREE_MAX_FILES;
  out.mockRestore(); err.mockRestore();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const argsBase = (extra = {}) => ({
  _: ['council', 'run'], json: true, cwd: tmp,
  'prompt-file': briefingFile, models: 'gemini,gpt,qwen', ...extra,
});
const stdout = () => out.mock.calls.map((c) => c[0]).join('');
const stderr = () => err.mock.calls.map((c) => c[0]).join('');
const listing = () => fs.readdirSync(tmp).sort();

describe('parseArgs', () => {
  test('--tree is boolean and does not swallow the next token; the other two take a value', () => {
    const a = parseArgs(['council', 'run', '--tree', 'extra']);
    expect(a.tree).toBe(true);
    expect(a._).toContain('extra');
    const b = parseArgs(['council', 'run', '--tree-ref', 'main', '--tree-from', 'dir']);
    expect(b['tree-ref']).toBe('main');
    expect(b['tree-from']).toBe('dir');
  });
});

describe('refused before anything is written', () => {
  const cases = [
    ['two of the three flags', { tree: true, 'tree-ref': 'main' }, /at most one/],
    ['all three flags', { tree: true, 'tree-ref': 'main', 'tree-from': folder }, /at most one/],
    ['--tree-ref with no value (true)', { 'tree-ref': true }, /--tree-ref requires a value/],
    ['--tree-from with no value (true)', { 'tree-from': true }, /--tree-from requires a value/],
    ['--tree-ref typed twice (array)', { 'tree-ref': ['a', 'b'] }, /--tree-ref requires a value/],
    ['--tree-ref empty', { 'tree-ref': '' }, /--tree-ref requires a value/],
    ['--tree with --agent Build', { tree: true, agent: 'Build' }, /^Error: --agent is not available on a review run$/], // #307 step 4 part 2: the review-run refusal wins
    ['--tree with --tools read', { tree: true, tools: 'read' }, /--tools read/],
    ['--tree with --tools webfetch,grep', { tree: true, tools: 'webfetch,grep' }, /--tools grep/],
    ['--tree with --intent task', { tree: true, intent: 'task' }, /review only/],
    ['--tree-from naming a file', { 'tree-from': 'briefing.md' }, /--tree-from 'briefing.md' is not a folder/],
    ['--tree-from naming a missing path', { 'tree-from': 'no-such-dir' }, /--tree-from 'no-such-dir' is not a folder/],
  ];
  test.each(cases)('%s: BAD_ARGS, exit 1, runCouncil never called, nothing created', async (_n, extra, re) => {
    const before = listing();
    const code = await handleCouncilRun(argsBase(extra));
    expect(code).toBe(1);
    expect(runCouncil).not.toHaveBeenCalled();
    expect(listing()).toEqual(before);
    const doc = JSON.parse(stdout());
    expect(doc.error.code).toBe('BAD_ARGS');
    expect(doc.error.message).toMatch(/^Error: /);
    expect(doc.error.message).toMatch(re);
  });

  test('without --json the refusal is the plain Error line on stderr', async () => {
    const code = await handleCouncilRun(argsBase({ json: false, tree: true, intent: 'task' }));
    expect(code).toBe(1);
    expect(runCouncil).not.toHaveBeenCalled();
    expect(stderr()).toMatch(/Error: .*review only/);
  });

  test('a cap refusal names the flag it came from', async () => {
    process.env.AMICUS_TREE_MAX_FILES = '1';
    const before = listing();
    const code = await handleCouncilRun(argsBase({ 'tree-from': 'prepared' }));
    expect(code).toBe(1);
    expect(runCouncil).not.toHaveBeenCalled();
    expect(listing()).toEqual(before);
    expect(JSON.parse(stdout()).error.message).toMatch(/ \(from --tree-from\)$/);
  });
});

describe('refusals judged by the flag itself', () => {
  const run = (argv, extra = {}) => handleCouncilRun(Object.assign(parseArgs(['council', 'run', ...argv]), { json: true, cwd: tmp, 'prompt-file': briefingFile, models: 'gemini,gpt,qwen', ...extra }));

  test.each(['--tree=main', '--tree=', '--tree=maybe'])('%s is refused and names --tree-ref and --tree-from', async (flag) => {
    expect(await run([flag])).toBe(1);
    expect(runCouncil).not.toHaveBeenCalled();
    expect(JSON.parse(stdout()).error.message).toMatch(/--tree-ref <ref>.*--tree-from <dir>/);
  });
  test('--tree=true and a bare --tree ask for the working tree; --tree=false (any false word, any case) asks for nothing', async () => {
    spawnSync('git', ['init', '-q'], { cwd: tmp });
    expect(await run(['--tree=true'])).toBe(0);
    expect(runCouncil.mock.calls[0][0].tree.source).toBe('working-tree');
    for (const w of ['false', '0', 'no', 'OFF', 'N']) {
      runCouncil.mockClear();
      expect(await run([`--tree=${w}`])).toBe(0);
      expect('tree' in runCouncil.mock.calls[0][0]).toBe(false);
    }
  });
  test('--tree=false still meets the other conflicts as no tree at all (no refusal)', async () => {
    expect(await run(['--tree=false', '--agent', 'Build', '--intent', 'task'])).toBe(0);
  });
  test('--tree=true --tree=false is refused as a conflict', async () => {
    expect(await run(['--tree=true', '--tree=false'])).toBe(1);
    expect(JSON.parse(stdout()).error.message).toMatch(/both on and off/);
    expect(runCouncil).not.toHaveBeenCalled();
  });
  test('a bare --tree followed by a boolean-looking word is refused', async () => {
    expect(await run(['--tree', 'false'])).toBe(1);
    expect(JSON.parse(stdout()).error.message).toMatch(/does not take a separate value/);
    expect(runCouncil).not.toHaveBeenCalled();
  });
});

describe('no snapshot is built for a refusal (BUILDTHENREFUSE)', () => {
  // Named mutant BUILDTHENREFUSE: in cli-council-run-tree.js move the buildTreeSnapshot call above the
  // --agent / local tool / --intent task checks (refuse after building): the --agent, local tool and --intent rows redden at
  // `expect(build).not.toHaveBeenCalled()`, while the refusal tests above still pass.
  const rows = [
    ['two sources', { args: { tree: true, 'tree-ref': 'main' } }],
    ['--agent', { args: { tree: true }, agentOverride: 'Build' }],
    ['a local --tools id', { args: { tree: true }, toolIds: ['read'] }],
    ['--intent task', { args: { tree: true }, intent: 'task' }],
  ];
  test.each(rows)('%s', async (_n, ctx) => {
    const build = jest.fn(async () => ({ ok: true, tree: { release() {} } }));
    const r = await checkCouncilRunTree({ project: tmp, runId: 'x', ...ctx }, { buildTreeSnapshot: build });
    expect(r.error.code).toBe('BAD_ARGS');
    expect(build).not.toHaveBeenCalled();
  });
});

describe('a passed-through refusal is one clean line', () => {
  test('an escape sequence in a ref reaches neither stderr nor the --json error document', async () => {
    spawnSync('git', ['init', '-q'], { cwd: tmp });
    const bad = 'x]0;pwnedy';
    const code = await handleCouncilRun(argsBase({ 'tree-ref': bad }));
    expect(code).toBe(1);
    expect(runCouncil).not.toHaveBeenCalled();
    expect(stdout()).not.toContain('');
    expect(stderr()).not.toContain('');
    expect(JSON.parse(stdout()).error.message).toMatch(/^Error: --tree-ref xy does not name a commit/);
  });
});

describe('the copy is released when something between the build and the run throws', () => {
  test('a throw while the notice is written releases it', async () => {
    const release = jest.fn();
    const build = jest.fn(async () => ({ ok: true, tree: { source: 'working-tree', files: 1, bytes: 0, withheld: {}, release } }));
    const r = await checkCouncilRunTree({ args: { tree: true }, project: tmp, runId: 'x' }, { buildTreeSnapshot: build });
    err.mockImplementation(() => { throw new Error('EPIPE'); });
    await expect(r.around(async () => { r.tree.announce(); return 0; })).rejects.toThrow('EPIPE');
    expect(release).toHaveBeenCalledTimes(1);
  });
});

describe('accepted', () => {
  test('--tree-from a folder: runCouncil gets a live tree, the notice is on stderr only, the copy is released after', async () => {
    let dirDuring;
    runCouncil.mockImplementation(async (o) => {
      dirDuring = o.tree.dir;
      o.tree.announce();
      expect(fs.existsSync(path.join(o.tree.dir, 'a.txt'))).toBe(true);
      return { exitCode: 0, run: { runId: 'r', status: 'complete', exitCode: 0 } };
    });
    const code = await handleCouncilRun(argsBase({ 'tree-from': 'prepared' }));
    expect(code).toBe(0);
    const opts = runCouncil.mock.calls[0][0];
    expect(opts.tree.source).toBe('folder');
    expect(fs.existsSync(dirDuring)).toBe(false);
    expect(stderr()).toContain('Notice: seats can read a copy of the folder prepared (2 files, 10 bytes; withheld: 1 secret) with read, glob and grep; it is removed when the run ends.\n');
    expect(stdout()).not.toContain('Notice:');
    expect(stdout()).not.toContain(dirDuring);
  });

  test('the copy is released when runCouncil throws', async () => {
    let dirDuring;
    runCouncil.mockImplementation(async (o) => { dirDuring = o.tree.dir; throw new Error('boom'); });
    await expect(handleCouncilRun(argsBase({ 'tree-from': 'prepared' }))).rejects.toThrow('boom');
    expect(fs.existsSync(dirDuring)).toBe(false);
  });

  test('--tree-from also takes an absolute folder under the temp root', async () => {
    const code = await handleCouncilRun(argsBase({ 'tree-from': folder }));
    expect(code).toBe(0);
    expect(stderr()).toContain(`the folder ${folder} (`);
  });

  test('--tree with --tools webfetch, and with an --out-dir inside the project, is accepted', async () => {
    const git = (...a) => spawnSync('git', a, { cwd: tmp, encoding: 'utf8' });
    git('init', '-q');
    const code = await handleCouncilRun(argsBase({ tree: true, tools: 'webfetch', 'out-dir': 'run-here' }));
    expect(code).toBe(0);
    const o = runCouncil.mock.calls[0][0];
    expect(o.tree.source).toBe('working-tree');
    expect(o.tools).toEqual(['webfetch']);
    expect(stderr()).toMatch(/Notice: seats can read a copy of the working tree \(untracked files included\) \(\d+ files, \d+ bytes; (nothing withheld|withheld: .*)\) with read, glob and grep/);
  });

  test('--tree-ref 1234 as the CLI parses it (text) names a tag 1234 and its commit', async () => {
    const git = (...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...a], { cwd: tmp, encoding: 'utf8' });
    git('init', '-q');
    git('add', 'briefing.md');
    git('commit', '-q', '-m', 'one');
    git('tag', '1234');
    const commit = git('rev-parse', 'HEAD').stdout.trim();
    const code = await handleCouncilRun(argsBase({ 'tree-ref': parseArgs(['council', 'run', '--tree-ref', '1234'])['tree-ref'] }));
    expect(code).toBe(0);
    expect(runCouncil.mock.calls[0][0].tree.ref).toBe('1234');
    expect(stderr()).toContain(`a copy of 1234 (${commit.slice(0, 12)}) (1 files,`);
  });

  test('no tree flag: no tree key on the options, no tree notice', async () => {
    const code = await handleCouncilRun(argsBase({}));
    expect(code).toBe(0);
    expect('tree' in runCouncil.mock.calls[0][0]).toBe(false);
    expect(stderr()).not.toContain('a copy of');
  });
});

describe('the sentences (council/tree-text.js)', () => {
  const tree = (withheld, extra = {}) => ({ source: 'working-tree', files: 3, bytes: 42, withheld, ...extra });
  test('nothing withheld when every counter is zero', () => {
    expect(treeNotice(tree({ secret: 0, 'engine-config': 0, instructions: 0, git: 0, 'not-a-file': 0, unreadable: 0 })))
      .toBe('Notice: seats can read a copy of the working tree (3 files, 42 bytes; nothing withheld) with read, glob and grep; it is removed when the run ends.');
  });
  test('non-zero categories only, in the fixed order, with the unsafe-name key when present', () => {
    const w = { 'unsafe-name': 1, unreadable: 6, 'not-a-file': 5, git: 4, instructions: 3, 'engine-config': 2, secret: 1 };
    expect(treeNotice(tree(w)))
      .toContain('withheld: 1 secret, 2 engine-config, 3 instruction, 4 git, 5 not regular files, 6 unreadable, 1 unsafe names)');
  });
  test('amicus records are named after git, singular and plural', () => {
    expect(treeNotice(tree({ git: 1, 'amicus-records': 1 }))).toContain('withheld: 1 git, 1 amicus record)');
    expect(treeNotice(tree({ 'amicus-records': 9, 'not-a-file': 2 }))).toContain('withheld: 9 amicus records, 2 not regular files)');
  });
  test('a ref names its first 12 commit characters; ref and folder text are sanitised and cut to 200', () => {
    const t = tree({}, { source: 'ref', ref: 'v\u001b[31m1\u0007x', commit: 'abcdef0123456789abcdef' });
    expect(treeNotice(t)).toContain('a copy of v1 x (abcdef012345) (');
    const long = treeNotice(tree({}, { source: 'folder' }), `${'d'.repeat(300)}‮`);
    expect(long).toContain(`the folder ${'d'.repeat(199)}… (`);
    expect(long).not.toContain('‮');
  });
  test('the refusals start without Error: and say what to drop', () => {
    for (const s of [text.TREE_ONE_SOURCE, text.TREE_WITH_AGENT, text.TREE_NEEDS_REVIEW, text.TREE_WITH_LOCAL_TOOL(['read'])]) {
      expect(s).not.toMatch(/^Error/);
      expect(s).toMatch(/drop|give at most one/);
    }
  });
});
