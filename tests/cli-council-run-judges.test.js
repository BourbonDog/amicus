// tests/cli-council-run-judges.test.js
'use strict';

jest.setTimeout(30000);

/**
 * #307 step 4, Task 5: `council run --tree-judges | --no-tree-judges`, on all three surfaces of a flag:
 * accepted by the parser, validated before the engine starts, forwarded to runCouncil. The handler is driven the
 * way tests/cli-council-run-tree.test.js drives it (runCouncil mocked).
 *
 * Named mutant NOTYPEDOFF: in cli-council-run-judges.js make `--no-tree-judges` fall through to `{}` instead of
 * `{ treeJudges: false }`; reddens "--no-tree-judges is forwarded as treeJudges: false".
 * Named mutant NOFLAGVALUEDROPPED (#307 council r3 item 3): drop 'no-tree-judges' from cli.js INLINE_VALUE_BOOLEANS (its
 * inline value discarded again); reddens "--no-tree-judges with a bad value" and "--no-tree-judges=false: BAD_ARGS,
 * exact sentence, runCouncil never called".
 */

const fs = require('fs');
const path = require('path');
const { tempRoot } = require('./helpers/temp-root');

jest.mock('../src/council/run', () => ({ runCouncil: jest.fn() }));
const { runCouncil } = require('../src/council/run');
const { parseArgs, getUsage } = require('../src/cli');
const { handleCouncilRun } = require('../src/cli-handlers-council-run');
const { unknownFlags } = require('../src/utils/known-flags');
const text = require('../src/council/tree-text');

let tmp; let out; let err; let briefingFile;
beforeEach(() => {
  tmp = tempRoot('cli-council-judges-');
  briefingFile = path.join(tmp, 'briefing.md');
  fs.writeFileSync(briefingFile, 'Review this.');
  fs.mkdirSync(path.join(tmp, 'prepared'));
  fs.writeFileSync(path.join(tmp, 'prepared', 'a.txt'), 'alpha');
  out = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
  err = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
  runCouncil.mockReset();
  runCouncil.mockImplementation(async () => ({ exitCode: 0, run: { runId: 'r', status: 'complete', exitCode: 0 } }));
});
afterEach(() => { out.mockRestore(); err.mockRestore(); fs.rmSync(tmp, { recursive: true, force: true }); });

const stdout = () => out.mock.calls.map((c) => c[0]).join('');
const run = (argv, extra = {}) => handleCouncilRun(Object.assign(parseArgs(['council', 'run', ...argv]), { json: true, cwd: tmp, 'prompt-file': briefingFile, models: 'gemini,gpt,qwen', ...extra }));
const forwarded = () => runCouncil.mock.calls[0][0];

describe('accepted by the parser', () => {
  test('--tree-judges does not swallow a following positional briefing path', () => {
    const a = parseArgs(['council', 'run', '--tree-judges', 'brief.md']);
    expect(a['tree-judges']).toBe(true);
    expect(a._).toContain('brief.md');
  });
  test('--no-tree-judges does not swallow a positional either', () => {
    const a = parseArgs(['council', 'run', '--no-tree-judges', 'brief.md']);
    expect(a['no-tree-judges']).toBe(true);
    expect(a._).toContain('brief.md');
  });
  test('--tree-judges=false keeps its value; a repeat is kept as an array', () => {
    expect(parseArgs(['council', 'run', '--tree-judges=false'])['tree-judges']).toBe('false');
    expect(parseArgs(['council', 'run', '--tree-judges', '--tree-judges'])['tree-judges']).toEqual([true, true]);
  });
  // #307 council r3 item 3: before, parseArgs dropped an inline value of --no-tree-judges, so `=false` and `=banana`
  // both turned judge reading off without a word.
  test('--no-tree-judges=false keeps its value; a repeat is kept as an array', () => {
    expect(parseArgs(['council', 'run', '--no-tree-judges=false'])['no-tree-judges']).toBe('false');
    expect(parseArgs(['council', 'run', '--no-tree-judges', '--no-tree-judges'])['no-tree-judges']).toEqual([true, true]);
  });
  test('the unknown-flag gate knows both flags and still rejects --tree-judgez', () => {
    expect(unknownFlags(parseArgs(['council', 'run', '--tree-judges', '--no-tree-judges']), 'council run')).toEqual([]);
    expect(unknownFlags(parseArgs(['council', 'run', '--tree-judgez']), 'council run')).toEqual(['tree-judgez']);
  });
  test('the usage text names the flag pair and its sentence', () => {
    const usage = getUsage();
    expect(usage).toContain('[--tree-judges | --no-tree-judges]');
    expect(usage).toContain('--tree-judges    require judge reading; refused if the run has no copy.');
    expect(usage).toContain('--no-tree-judges judges and debate legs get no tools.');
    expect(usage).not.toContain('off unless given');
  });
});

describe('forwarded to runCouncil', () => {
  test('--tree-judges is forwarded as treeJudges: true', async () => {
    expect(await run(['--tree-judges'], { 'tree-from': 'prepared' })).toBe(0);
    expect(forwarded().treeJudges).toBe(true);
  });
  test.each([['--tree-judges=false'], ['--tree-judges=0'], ['--no-tree-judges'], ['--no-tree-judges=true']])('%s is forwarded as treeJudges: false', async (flag) => {
    expect(await run([flag])).toBe(0);
    expect(forwarded().treeJudges).toBe(false);
  });
  test('--tree-judges=true and a repeated --tree-judges are typed on', async () => {
    expect(await run(['--tree-judges=true'], { 'tree-from': 'prepared' })).toBe(0);
    expect(forwarded().treeJudges).toBe(true);
    runCouncil.mockClear();
    expect(await run(['--tree-judges', '--tree-judges'], { 'tree-from': 'prepared' })).toBe(0);
    expect(forwarded().treeJudges).toBe(true);
  });
  test('neither flag typed: the key is absent', async () => {
    await run([]);
    expect('treeJudges' in forwarded()).toBe(false);
  });
});

describe('typed off is never a refusal', () => {
  test.each([
    ['--no-tree', ['--no-tree', '--no-tree-judges'], {}],
    ['a task run', ['--no-tree-judges'], { intent: 'task' }],
    ['a local tool', ['--no-tree-judges'], { tools: 'read' }],
    ['--tree-judges=false', ['--tree-judges=false'], { tools: 'read' }],
    ['--no-tree-judges=yes', ['--no-tree-judges=yes'], {}],
  ])('with %s the run goes ahead with treeJudges: false', async (_n, argv, extra) => {
    expect(await run(argv, extra)).toBe(0);
    expect(forwarded().treeJudges).toBe(false);
  });
});

describe('validated before the engine starts', () => {
  const refusals = [
    ['both flags', ['--tree-judges', '--no-tree-judges'], {}, text.TREE_JUDGES_CONFLICT],
    ['both flags, typed off by value', ['--tree-judges=false', '--no-tree-judges'], {}, text.TREE_JUDGES_BOTH_OFF('false')],
    ['on and off by value', ['--tree-judges', '--tree-judges=false'], {}, text.TREE_JUDGES_ON_OFF],
    ['a bad value', ['--tree-judges=banana'], {}, text.TREE_JUDGES_BAD_VALUE],
    ['a spaced value', ['--tree-judges', 'false'], {}, text.TREE_JUDGES_SPACED_VALUE],
    ['--no-tree-judges with a bad value', ['--no-tree-judges=banana'], {}, text.NO_TREE_JUDGES_BAD_VALUE],
    ['--no-tree-judges with a spaced value', ['--no-tree-judges', 'false'], {}, text.NO_TREE_JUDGES_SPACED_VALUE],
    ['--no-tree-judges=false', ['--no-tree-judges=false'], {}, text.NO_TREE_JUDGES_FALSE_VALUE('false')],
    ['--no-tree-judges on and off by value', ['--no-tree-judges', '--no-tree-judges=false'], {}, text.NO_TREE_JUDGES_FALSE_VALUE('false')],
    ['--no-tree-judges=false with --no-tree', ['--no-tree-judges=false', '--no-tree'], {}, text.NO_TREE_JUDGES_FALSE_VALUE('false')],
    ['--no-tree-judges=false with --tree-judges', ['--tree-judges', '--no-tree-judges=false'], {}, text.NO_TREE_JUDGES_FALSE_VALUE('false')],
    ['--no-tree=false', ['--no-tree=false'], {}, text.NO_TREE_FALSE_VALUE('false')],
    ['--no-tree=banana', ['--no-tree=banana'], {}, text.NO_TREE_BAD_VALUE],
    ['--no-tree with a spaced value', ['--no-tree', 'off'], {}, text.NO_TREE_SPACED_VALUE],
    ['typed on with --no-tree=yes', ['--tree-judges', '--no-tree=yes'], {}, text.TREE_JUDGES_NO_COPY('--no-tree was given')],
    ['typed on with --no-tree', ['--tree-judges', '--no-tree'], {}, text.TREE_JUDGES_NO_COPY('--no-tree was given')],
    ['typed on with --tree=false', ['--tree-judges', '--tree=false'], {}, text.TREE_JUDGES_NO_COPY('--tree=false was given')],
    ['typed on with --tree=no', ['--tree-judges', '--tree=no'], {}, text.TREE_JUDGES_NO_COPY('--tree=no was given')],
    ['typed on with a task run', ['--tree-judges'], { intent: 'task' }, text.TREE_JUDGES_NO_COPY('a task run makes no copy')],
    ['typed on with a local tool', ['--tree-judges'], { tools: 'read,webfetch' }, text.TREE_JUDGES_NO_COPY('a local tool (read) reads the live folder, not a copy')],
  ];
  test.each(refusals)('%s: BAD_ARGS, exact sentence, runCouncil never called', async (_n, argv, extra, sentence) => {
    const code = await run(argv, extra);
    expect(code).toBe(1);
    expect(runCouncil).not.toHaveBeenCalled();
    const doc = JSON.parse(stdout());
    expect(doc.error.code).toBe('BAD_ARGS');
    expect(doc.error.message).toBe(`Error: ${sentence}`);
  });

  test('the sentences read as the brief says', () => {
    expect(text.TREE_JUDGES_CONFLICT).toBe('--tree-judges and --no-tree-judges contradict each other; give one');
    expect(text.TREE_JUDGES_NO_COPY('x')).toContain('(x)');
    expect(text.NO_TREE_JUDGES_BAD_VALUE).toBe('--no-tree-judges takes no value (or true): write --no-tree-judges alone to turn judge reading off, or --tree-judges to require it');
    expect(text.NO_TREE_JUDGES_SPACED_VALUE).toBe('--no-tree-judges does not take a separate value: write --no-tree-judges alone to turn judge reading off, or --tree-judges to require it');
    expect(text.NO_TREE_JUDGES_SPACED_VALUE).not.toContain('=false');
  });

  // Review Focus 3: the negated flags refuse a false word end to end, before anything is launched.
  test('a false word on a negated flag is refused and runCouncil never runs', async () => {
    for (const argv of [['--no-tree=false'], ['--no-tree-judges=0']]) {
      out.mockClear();
      runCouncil.mockClear();
      const code = await run(argv);
      expect(code).toBe(1);
      expect(runCouncil).not.toHaveBeenCalled();
      const message = JSON.parse(stdout()).error.message;
      expect(message.startsWith('Error: --no-tree')).toBe(true);
      expect(message).toContain('does not take a false value');
    }
  });

  test('a refusal over a prepared copy launches nothing and reports the conflict', async () => {
    await run(['--tree-judges', '--no-tree-judges'], { 'tree-from': 'prepared' });
    expect(runCouncil).not.toHaveBeenCalled();
    expect(JSON.parse(stdout()).error.message).toBe(`Error: ${text.TREE_JUDGES_CONFLICT}`);
  });

  test('typed on and a skipped copy: refused with the skip reason', async () => {
    // tmp is not a git repository, so the automatic copy is skipped and says why.
    const code = await run(['--tree-judges']);
    expect(code).toBe(1);
    expect(runCouncil).not.toHaveBeenCalled();
    expect(JSON.parse(stdout()).error.message).toMatch(/^Error: --tree-judges lets judges read the copy the seats read, but this run has no copy \(.+\); nothing was launched$/);
  });
});

describe('checkTreeJudges releases a copy it refuses over', () => {
  const { checkTreeJudges } = require('../src/cli-council-run-judges');
  test('a refusal runs tr.around once; an accepted run does not', async () => {
    const around = jest.fn(async (fn) => fn());
    const tr = { tree: { dir: 'x' }, skipped: null, around };
    const bad = await checkTreeJudges({ 'tree-judges': true, 'no-tree-judges': true }, { tr });
    expect(bad.error.message).toBe(`Error: ${text.TREE_JUDGES_CONFLICT}`);
    expect(around).toHaveBeenCalledTimes(1);
    around.mockClear();
    expect(await checkTreeJudges({ 'tree-judges': true }, { tr })).toEqual({ treeJudges: true });
    expect(around).not.toHaveBeenCalled();
  });
  test('a refusal on a tr that holds no copy does not call around (it would re-print the skip notices)', async () => {
    const around = jest.fn(async (fn) => fn());
    const bad = await checkTreeJudges({ 'tree-judges': true, 'no-tree-judges': true }, { tr: { tree: null, skipped: { reason: 'r' }, around } });
    expect(bad.error.message).toBe(`Error: ${text.TREE_JUDGES_CONFLICT}`);
    expect(around).not.toHaveBeenCalled();
  });
});

// B-OTH-6: the --no-tree=false refusal names the briefing-only option too.
describe('NO_TREE_FALSE_VALUE wording', () => {
  test('names --tree, --no-tree alone (briefing-only) and dropping the flag', () => {
    expect(text.NO_TREE_FALSE_VALUE('false')).toBe('--no-tree does not take a false value (--no-tree=false): write --tree to require the copy, --no-tree alone to stay briefing-only, or drop --no-tree for the default');
  });
});
