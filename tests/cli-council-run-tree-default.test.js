// tests/cli-council-run-tree-default.test.js
'use strict';

// Real git children and (for CLI runs) a sweep of the machine's temp folder in every test: under full-suite load a
// single test measured well past jest's 5 s default on Windows (#307 final wave, follow-up). 30 s is the bound the
// repository's other subprocess-spawning unit tests use (tree-snapshot.test.js, findings-lost.test.js).
jest.setTimeout(30000);

/**
 * #307 step 3a, Task 5b: a review run inside a git repository gives its seats the working tree by default;
 * --no-tree turns it off. Driven the way tests/cli-council-run-tree.test.js drives the handler (runCouncil mocked).
 *
 * Named mutants (each restored by editing):
 * - DEFAULTONTASK: drop the task-intent guard in cli-council-run-tree.js: "--intent task builds none" reddens.
 * - DEFAULTIGNORESNOTREE: stop reading args['no-tree']: "--no-tree builds none" reddens.
 * - MCPDEFAULTTREE: drop the --no-tree the MCP handler adds: the MCP test in tests/mcp-council-run.test.js reddens.
 * - NOTAREPOREFUSES: turn TREE_NOT_A_REPO into a refusal: "not a repository: proceeds" reddens.
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { tempRoot } = require('./helpers/temp-root');

jest.mock('../src/council/run', () => ({ runCouncil: jest.fn() }));
const { runCouncil } = require('../src/council/run');
const { parseArgs } = require('../src/cli');
const { handleCouncilRun } = require('../src/cli-handlers-council-run');
const { checkCouncilRunTree } = require('../src/cli-council-run-tree');
const text = require('../src/council/tree-text');

let tmp; let out; let err; let briefingFile; let outside;
const git = (...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...a], { cwd: tmp, encoding: 'utf8' });
beforeEach(() => {
  tmp = tempRoot('cli-council-treedef-');
  outside = tempRoot('cli-council-treedef-out-');
  briefingFile = path.join(tmp, 'briefing.md');
  fs.writeFileSync(briefingFile, 'Review this.');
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
  fs.rmSync(outside, { recursive: true, force: true });
});

const argsBase = (extra = {}) => ({ _: ['council', 'run'], json: true, cwd: tmp, 'prompt-file': briefingFile, models: 'gemini,gpt,qwen', ...extra });
const stdout = () => out.mock.calls.map((c) => c[0]).join('');
const stderr = () => err.mock.calls.map((c) => c[0]).join('');
const opts = () => runCouncil.mock.calls[0][0];
const COPY = /Notice: seats can read a copy of (the tracked files of )?the working tree/;
const LOCAL_NOTICE = (what) => require('../src/council/tree-default-text').localToolsSkipped(what);
const typed = (argv, extra = {}) => handleCouncilRun(Object.assign(parseArgs(['council', 'run', ...argv]), { json: true, cwd: tmp, 'prompt-file': briefingFile, models: 'gemini,gpt,qwen', ...extra }));

describe('inside a git repository', () => {
  beforeEach(() => { git('init', '-q'); });

  test('a plain review run builds a working-tree snapshot and says so, default notice first', async () => {
    git('add', 'briefing.md'); // the default copies tracked files only (owner ruling 2026-12-07)
    expect(await handleCouncilRun(argsBase())).toBe(0);
    expect(opts().tree.source).toBe('working-tree');
    const e = stderr();
    expect(e).toContain(text.TREE_DEFAULT_ON);
    expect(e).toMatch(/ Copied: .+ \(\d+ files\)\.\n/); // names the repository top and the file count (I2a)
    expect(e.indexOf(text.TREE_DEFAULT_ON)).toBeLessThan(e.search(COPY));
    expect(e).not.toContain(text.TREE_NOT_A_REPO);
    expect(stdout()).not.toContain('Notice:');
  });

  test('--no-tree builds none, prints neither notice, and the options carry no tree', async () => {
    expect(await typed(['--no-tree'])).toBe(0);
    expect('tree' in opts()).toBe(false);
    expect(stderr()).not.toContain(text.TREE_DEFAULT_ON);
    expect(stderr()).not.toMatch(COPY);
  });

  test('--intent task builds none and prints no tree notice', async () => {
    expect(await handleCouncilRun(argsBase({ intent: 'task' }))).toBe(0);
    expect('tree' in opts()).toBe(false);
    expect(stderr()).not.toContain(text.TREE_DEFAULT_ON);
  });

  test('--agent Build on a task run is accepted', async () => {
    expect(await handleCouncilRun(argsBase({ intent: 'task', agent: 'Build' }))).toBe(0);
  });

  // Council round 4 D4. Named mutant LOCALTOOLSSILENT (cli-council-run-tree.js: return noTreeResult([]) for a
  // local --tools run again, with no notice): reddens. Which runs get a tree is unchanged: none here.
  test('--tools read with an --out-dir outside the project builds none and says once, on stderr, why no copy was made', async () => {
    expect(await handleCouncilRun(argsBase({ tools: 'read', 'out-dir': path.join(outside, 'run') }))).toBe(0);
    expect('tree' in opts()).toBe(false);
    expect(stderr()).not.toContain(text.TREE_DEFAULT_ON);
    expect(stderr()).not.toMatch(COPY);
    expect(LOCAL_NOTICE('--tools read')).toBe('Notice: no read-only copy of this git repository was made for the seats: this run\'s seats use local tools '
      + 'on the live project folder (--tools read), and the two cannot be combined; pass --no-tree to silence this notice.');
    expect(stderr().split(`${LOCAL_NOTICE('--tools read')}\n`).length - 1).toBe(1);
    expect(stdout()).not.toContain('no read-only copy');
  });

  test('--tools read with --no-tree says nothing about the copy', async () => {
    expect(await typed(['--no-tree'], { tools: 'read', 'out-dir': path.join(outside, 'run') })).toBe(0);
    expect(stderr()).not.toContain('no read-only copy');
  });

  // Council round 4 B2/D7: the default path asks git for the repository top once (it asked three times).
  test('the default copy reads the repository top with one git rev-parse --show-toplevel', async () => {
    git('add', 'briefing.md');
    const cp = require('child_process');
    const asked = [];
    const spawn = (cmd, args, o) => { asked.push(args); return cp.spawnSync(cmd, args, o); };
    const r = await checkCouncilRunTree({ args: {}, project: tmp, intent: 'review', toolIds: [], runId: 'one' }, { spawnSync: spawn, tmpRoot: outside });
    try {
      expect(r.tree.files).toBe(1);
      expect(asked.filter((a) => a.includes('--show-toplevel')).length).toBe(1);
    } finally { r.tree.release(); }
  });

  test('--tools webfetch keeps the default tree', async () => {
    git('add', 'briefing.md');
    expect(await handleCouncilRun(argsBase({ tools: 'webfetch' }))).toBe(0);
    expect(opts().tree.source).toBe('working-tree');
  });

  test('an explicit --tree does not print the default notice', async () => {
    expect(await typed(['--tree'])).toBe(0);
    expect(stderr()).not.toContain(text.TREE_DEFAULT_ON);
    expect(stderr()).toMatch(COPY);
  });
});

describe('--no-tree against the explicit flags', () => {
  beforeEach(() => { git('init', '-q'); fs.mkdirSync(path.join(tmp, 'prepared')); });
  const rows = [
    ['--no-tree --tree', ['--no-tree', '--tree']],
    ['--no-tree --tree-ref main', ['--no-tree', '--tree-ref', 'main']],
    ['--no-tree --tree-from prepared', ['--no-tree', '--tree-from', 'prepared']],
    ['--tree=false --tree-ref main', ['--tree=false', '--tree-ref', 'main']],
    ['--tree=false --tree-from prepared', ['--tree=false', '--tree-from', 'prepared']],
    ['--no-tree --tree=true', ['--no-tree', '--tree=true']],
  ];
  test.each(rows)('%s is refused as a contradiction, nothing written', async (_n, argv) => {
    const before = fs.readdirSync(tmp).sort();
    expect(await typed(argv)).toBe(1);
    expect(runCouncil).not.toHaveBeenCalled();
    expect(fs.readdirSync(tmp).sort()).toEqual(before);
    const doc = JSON.parse(stdout());
    expect(doc.error.code).toBe('BAD_ARGS');
    expect(doc.error.message).toMatch(/^Error: .*contradict/);
  });

  test('a stray word after a bare --tree is refused and named', async () => {
    expect(await typed(['--tree', 'main'])).toBe(1);
    expect(runCouncil).not.toHaveBeenCalled();
    expect(JSON.parse(stdout()).error.message).toMatch(/--tree takes no value, but 'main' follows it/);
  });

  test('--no-tree is a known boolean flag and does not swallow the next word', () => {
    const a = parseArgs(['council', 'run', '--no-tree', 'extra']);
    expect(a['no-tree']).toBe(true);
    expect(a._).toContain('extra');
  });

  test('--no-tree keeps an inline value for its handler', () => {
    expect(parseArgs(['council', 'run', '--no-tree=on'])['no-tree']).toBe('on');
  });

  test('--no-tree=yes builds none, as the bare flag does', async () => {
    git('add', 'briefing.md');
    expect(await typed(['--no-tree=yes'])).toBe(0);
    expect('tree' in opts()).toBe(false);
    expect(stderr()).not.toContain(text.TREE_DEFAULT_ON);
    expect(stderr()).not.toMatch(COPY);
  });
});

describe('not inside a git repository', () => {
  test('no snapshot, the not-a-repo notice once, the run proceeds', async () => {
    expect(await handleCouncilRun(argsBase())).toBe(0);
    expect('tree' in opts()).toBe(false);
    expect(stderr().split(text.TREE_NOT_A_REPO).length - 1).toBe(1);
    expect(stderr()).not.toContain(text.TREE_DEFAULT_ON);
  });

  test('--no-tree there prints nothing about trees', async () => {
    expect(await typed(['--no-tree'])).toBe(0);
    expect(stderr()).not.toContain(text.TREE_NOT_A_REPO);
  });

  test('--intent task there prints nothing about trees', async () => {
    expect(await handleCouncilRun(argsBase({ intent: 'task' }))).toBe(0);
    expect(stderr()).not.toContain(text.TREE_NOT_A_REPO);
  });

  test('--tools read there prints nothing about a copy (no default would have been made)', async () => {
    expect(await handleCouncilRun(argsBase({ tools: 'read', 'out-dir': path.join(outside, 'run') }))).toBe(0);
    expect(stderr()).not.toContain('no read-only copy');
    expect(stderr()).not.toContain(text.TREE_NOT_A_REPO);
    expect('treeSkipped' in opts()).toBe(false); // LOCALSKIPOUTSIDEREPO (cli-council-run-tree.js: record the skip whatever `inRepo` says)
  });

  test('git missing from PATH is never a refusal, and is named as such (final wave I2: not "not a git repository")', async () => {
    const r = await checkCouncilRunTree({ args: {}, project: tmp, runId: 'x' }, { commandFor: () => null });
    expect(r.error).toBeNull();
    expect(r.tree).toBeNull();
    await r.around(async () => 0);
    expect(stderr()).toContain('was skipped (git was not found on PATH');
    expect(stderr()).not.toContain(text.TREE_NOT_A_REPO);
  });
});

describe('a skipped default copy is carried as skipped.reason, the same words as its notice (#307 step 3b)', () => {
  const dfl = require('../src/council/tree-default-text');
  const build = (result) => jest.fn(async () => result);
  // Runs the check and prints its notices: the reason must sit inside the printed notice.
  const skip = async (args, deps, ctx = {}) => {
    const r = await checkCouncilRunTree({ args, project: tmp, intent: 'review', toolIds: [], runId: 'x', ...ctx }, { tmpRoot: outside, homedir: () => outside, ...deps });
    expect(r.error).toBeNull();
    await r.around(async () => 0);
    return r;
  };

  test('not a git repository', async () => {
    const r = await skip({}, {});
    expect(r.skipped).toEqual({ reason: 'this folder is not a git repository' });
    expect(stderr()).toContain(r.skipped.reason);
  });

  test('git itself failed: the reason git gave', async () => {
    const r = await skip({}, { commandFor: () => null });
    expect(r.skipped.reason).toContain('git was not found on PATH');
    expect(stderr()).toContain(`(${r.skipped.reason})`);
  });

  describe('inside a repository', () => {
    beforeEach(() => { git('init', '-q'); git('add', 'briefing.md'); });

    test('an unknown home folder', async () => {
      const r = await skip({}, { homedir: () => { throw new Error('no home'); } });
      expect(r.skipped.reason).toBe(dfl.UNKNOWN_HOME_REASON);
      expect(stderr()).toContain(`(${r.skipped.reason})`);
    });

    test('the repository holds the home folder', async () => {
      const r = await skip({}, { homedir: () => tmp });
      expect(r.skipped.reason).toBe(dfl.HOME_REASON);
      expect(stderr()).toContain(`(${r.skipped.reason})`);
    });

    test('an own record holds the whole folder', async () => {
      const r = await skip({ 'out-dir': tmp }, {});
      expect(r.skipped.reason).toBe(dfl.collision('--out-dir'));
      expect(stderr()).toContain(`(${r.skipped.reason})`);
    });

    test('a .git at or above the temp root', async () => {
      const inside = path.join(tmp, 'tmproot');
      fs.mkdirSync(inside);
      const r = await skip({}, { tmpRoot: inside });
      expect(r.skipped.reason).toMatch(/\.git/);
      expect(stderr()).toContain(r.skipped.reason);
    });

    test('a failed build: its message, without the Error: lead', async () => {
      const r = await skip({}, { buildTreeSnapshot: build({ ok: false, message: 'Error: the copy broke' }) });
      expect(r.skipped).toEqual({ reason: 'the copy broke' });
      expect(stderr()).toContain('(the copy broke)');
    });

    test('an empty copy', async () => {
      const release = jest.fn();
      const r = await skip({}, { buildTreeSnapshot: build({ ok: true, tree: { source: 'working-tree', files: 0, bytes: 0, withheld: {}, release } }) });
      expect(r.skipped.reason).toBe(dfl.EMPTY_REASON);
      expect(release).toHaveBeenCalled();
      expect(stderr()).toContain(`(${r.skipped.reason})`);
    });

    test('local tools: the reason in the notice', async () => {
      const r = await skip({}, {}, { toolIds: ['read'] });
      expect(r.skipped.reason).toBe("this run's seats use local tools on the live project folder (--tools read), and the two cannot be combined");
      expect(stderr()).toContain(r.skipped.reason);
    });

    // No door reaches this: a review run with --agent is refused first (cli-council-run-tools.js), so the old skip for
    // --agent is gone. A direct caller is refused with TREE_WITH_AGENT and given no copy.
    test('--agent on a review run, called directly: refused, no copy', async () => {
      const r = await checkCouncilRunTree({ args: {}, project: tmp, intent: 'review', toolIds: [], runId: 'x', agentOverride: 'Build' }, { tmpRoot: outside, homedir: () => outside });
      expect(r.error.message).toContain(text.TREE_WITH_AGENT);
      expect(r.tree).toBeUndefined();
    });

    test('a copy that is made, --no-tree and a task run carry skipped: null', async () => {
      const ok = await checkCouncilRunTree({ args: {}, project: tmp, intent: 'review', toolIds: [], runId: 'x' }, { tmpRoot: outside, homedir: () => outside });
      expect(ok.skipped).toBeNull();
      ok.tree.release();
      expect((await checkCouncilRunTree({ args: { 'no-tree': true }, project: tmp, intent: 'review', toolIds: [], runId: 'x' })).skipped).toBeNull();
      expect((await checkCouncilRunTree({ args: {}, project: tmp, intent: 'task', toolIds: [], runId: 'x' })).skipped).toBeNull();
    });

    test('the handler hands runCouncil treeSkipped, and nothing when the copy is made', async () => {
      expect(await handleCouncilRun(argsBase({ tools: 'read', 'out-dir': path.join(outside, 'run') }))).toBe(0);
      expect(opts().treeSkipped.reason).toContain('(--tools read)');
      runCouncil.mockClear();
      expect(await handleCouncilRun(argsBase())).toBe(0);
      expect('treeSkipped' in opts()).toBe(false);
    });

    test('a refused typed tree is written into the live pre-seed before the error is reported', async () => {
      const runDir = path.join(tmp, 'council-pre');
      fs.mkdirSync(runDir);
      fs.writeFileSync(path.join(runDir, 'run.json'), JSON.stringify({ runId: 'pre', status: 'running' }));
      expect(await typed(['--tree-ref', 'no-such-ref-anywhere'], { 'run-id': 'pre', 'out-dir': runDir })).toBe(1);
      const rec = JSON.parse(fs.readFileSync(path.join(runDir, 'run.json'), 'utf8'));
      const doc = JSON.parse(stdout());
      expect(rec.status).toBe('error');
      expect(rec.exitCode).toBe(1);
      expect(rec.error.code).toBe(doc.error.code);
      expect(rec.error.message).toBe(doc.error.message);
      // The recorded field itself (a JSON dump doubles Windows backslashes, so it could never hold the path): no copy folder.
      expect(rec.error.message).not.toContain(require('../src/council/tree-snapshot').PREFIX);
      expect(rec.error.message).not.toContain(tmp);
      expect('treeSkipped' in rec).toBe(false);
    });
  });
});

// #307 step 3b Task 2: the internal --tree-roots limits the copy to repositories whose top folder is at or below a root.
// Named mutant ROOTSNOTCHECKED (cli-council-run-tree.js: skip the rootsVerdict call): every "outside" test below reddens.
describe('--tree-roots (internal, MCP child)', () => {
  const roots = require('../src/council/tree-roots');
  let top; let sub;
  beforeEach(() => {
    git('init', '-q');
    sub = path.join(tmp, 'sub');
    fs.mkdirSync(sub);
    git('add', 'briefing.md');
    top = tmp;
  });
  const rootsArg = (...list) => JSON.stringify(list);
  const run = (extra, deps = {}) => checkCouncilRunTree({ args: extra, project: sub, intent: 'review', toolIds: [], runId: 'x' }, { tmpRoot: outside, homedir: () => outside, ...deps });
  const spyBuild = () => jest.fn(async () => ({ ok: true, tree: { source: 'working-tree', files: 1, bytes: 1, withheld: {}, release() {} } }));

  test('roots holding the repository top copy as before', async () => {
    const r = await run({ 'tree-roots': rootsArg(top) });
    try { expect(r.tree.source).toBe('working-tree'); expect(r.skipped).toBeNull(); } finally { r.tree.release(); }
  });

  test('roots holding only a subfolder skip the default: no snapshot built, skipped.reason set, one notice', async () => {
    const build = spyBuild();
    const r = await run({ 'tree-roots': rootsArg(sub) }, { buildTreeSnapshot: build });
    expect(r.error).toBeNull();
    expect(r.tree).toBeNull();
    expect(build).not.toHaveBeenCalled();
    // Final wave F6: the recorded reason carries the remedy (an MCP caller reads run.json, never the notice); the notice
    // is unchanged: the reason in brackets, the remedy after it. Named mutant REMEDYUNRECORDED (cli-council-run-tree.js:
    // record the reason alone) reddens the first expectation.
    const reason = roots.OUTSIDE_ROOTS_REASON(require('../src/council/tree-git').gitTopLevel(sub).root);
    expect(r.skipped.reason).toBe(`${reason}; ${roots.OUTSIDE_ROOTS_REMEDY}`);
    await r.around(async () => 0);
    expect(stderr()).toContain(`(${reason}), so the seats`);
    expect(stderr()).toContain(`; ${roots.OUTSIDE_ROOTS_REMEDY}, or pass --no-tree to silence this notice.`);
  });

  test('an empty list skips the default', async () => {
    const build = spyBuild();
    const r = await run({ 'tree-roots': '[]' }, { buildTreeSnapshot: build });
    expect(r.tree).toBeNull();
    expect(build).not.toHaveBeenCalled();
    expect(r.skipped.reason).toMatch(/not inside a folder amicus reads over MCP/);
  });

  test.each([['--tree', { tree: true }], ['--tree-ref HEAD', { 'tree-ref': 'HEAD' }]])('%s outside the roots is refused, nothing built', async (_n, typedArgs) => {
    git('-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'x');
    const build = spyBuild();
    const r = await run({ ...typedArgs, 'tree-roots': rootsArg(sub) }, { buildTreeSnapshot: build });
    expect(r.error.code).toBe('BAD_ARGS');
    expect(r.error.message).toBe(`Error: the copy of the repository was refused: ${roots.OUTSIDE_ROOTS_REASON(require('../src/council/tree-git').gitTopLevel(sub).root)}; ${roots.OUTSIDE_ROOTS_REMEDY}`);
    expect(build).not.toHaveBeenCalled();
  });

  test.each([['not JSON', 'nope'], ['a relative path', '["rel"]'], ['not an array', '{}']])('a malformed value (%s) refuses the run and never prints the value', async (_n, raw) => {
    const r = await run({ 'tree-roots': raw });
    expect(r.error.code).toBe('BAD_ARGS');
    expect(r.error.message).toContain('--tree-roots');
    expect(r.error.message).not.toContain(raw);
  });

  // Named mutant ROOTSNULLROOTOPEN (tree-roots.js: return null when the top is unknown): the first test below reddens.
  // git fails on the first rev-parse --show-toplevel and answers on every later one, as the builder's own call would.
  const flaky = () => { const cp = require('child_process'); let n = 0; return (cmd, a, o) => {
    if (Array.isArray(a) && a.includes('--show-toplevel') && n++ === 0) { return { status: 128, stdout: Buffer.alloc(0), stderr: Buffer.from('fatal: detected dubious ownership'), signal: null }; }
    return cp.spawnSync(cmd, a, o);
  }; };
  test.each([['--tree', { tree: true }], ['--tree-ref HEAD', { 'tree-ref': 'HEAD' }]])('roots given and the top unknown: %s is refused with the git reason and nothing is built', async (_n, typedArgs) => {
    const build = spyBuild();
    const r = await run({ ...typedArgs, 'tree-roots': rootsArg(top) }, { buildTreeSnapshot: build, spawnSync: flaky() });
    expect(r.error.code).toBe('BAD_ARGS');
    expect(r.error.message).toMatch(/^Error: --tree and --tree-ref need a git repository: .*dubious ownership/);
    expect(r.error.message).not.toMatch(/Error: Error:/);
    expect(build).not.toHaveBeenCalled();
  });

  test('the same flaky git without --tree-roots keeps the old behaviour: the builder derives the top', async () => {
    const build = spyBuild();
    const r = await run({ tree: true }, { buildTreeSnapshot: build, spawnSync: flaky() });
    expect(r.error).toBeNull();
    expect(build).toHaveBeenCalledTimes(1);
    r.tree.release();
  });

  test('the home-folder rule still runs first: the home reason, not the roots reason', async () => {
    const r = await run({ 'tree-roots': rootsArg(sub) }, { homedir: () => tmp });
    expect(r.skipped.reason).toBe(require('../src/council/tree-default-text').HOME_REASON);
  });

  test('no flag behaves as before: the default copy is made', async () => {
    const r = await run({});
    try { expect(r.tree.source).toBe('working-tree'); } finally { r.tree.release(); }
  });

  test('through the CLI parser the flag takes the JSON as its value and the run proceeds without a copy', async () => {
    expect(await typed(['--tree-roots', rootsArg(sub)], { cwd: sub })).toBe(0);
    expect('tree' in opts()).toBe(false);
    expect(opts().treeSkipped.reason).toMatch(/not inside a folder amicus reads over MCP/);
  });
});

describe('the tool-seat caution', () => {
  const build = jest.fn(async () => ({ ok: true, tree: { source: 'working-tree', files: 1, bytes: 1, withheld: {}, release() {} } }));
  beforeEach(() => { build.mockClear(); });
  const caution = (a) => text.toolSeatCaution(a);

  test('a bench of gpt,kimi on a tree run names kimi only, and the run goes ahead', async () => {
    const r = await checkCouncilRunTree({ args: { tree: true }, project: tmp, runId: 'x', bench: ['gpt', 'kimi'] }, { buildTreeSnapshot: build });
    expect(r.error).toBeNull();
    await r.around(async () => { r.tree.announce(); return 0; }); // an accepting engine door (A2/C3)
    expect(stderr()).toContain(`${caution(['kimi'])}\n`);
    expect(stderr()).toContain('kimi did poorly as a tool-using seat when measured');
    expect(stderr()).not.toMatch(/gpt did poorly/);
  });

  test('a provider id and a critic outside the list are matched too', async () => {
    const r = await checkCouncilRunTree({ args: { tree: true }, project: tmp, runId: 'x', bench: ['gpt', 'moonshotai/kimi-k2'], critic: 'qwen' }, { buildTreeSnapshot: build });
    await r.around(async () => { r.tree.announce(); return 0; }); // an accepting engine door (A2/C3)
    expect(stderr()).toContain(caution(['moonshotai/kimi-k2']));
  });

  test('with --no-tree it is not printed', async () => {
    const r = await checkCouncilRunTree({ args: { 'no-tree': true }, project: tmp, runId: 'x', bench: ['gpt', 'kimi'] }, { buildTreeSnapshot: build });
    await r.around(async () => 0);
    expect(stderr()).not.toContain('did poorly');
  });

  test('a bench without it prints none', async () => {
    const r = await checkCouncilRunTree({ args: { tree: true }, project: tmp, runId: 'x', bench: ['gpt', 'gemini'] }, { buildTreeSnapshot: build });
    await r.around(async () => { r.tree.announce(); return 0; }); // an accepting engine door (A2/C3)
    expect(stderr()).not.toContain('did poorly');
  });

  test('the typed alias is printed as one clean line', () => {
    expect(text.toolSeatCaution(['kimi\u001b[31m'])).not.toContain('\u001b');
  });
});
