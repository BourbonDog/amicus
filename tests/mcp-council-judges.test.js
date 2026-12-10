// tests/mcp-council-judges.test.js
'use strict';

/**
 * #307 step 4, Task 9: amicus_council_run's `treeJudges` input. It maps to the child's `--tree-judges` /
 * `--no-tree-judges` (src/mcp-council-tree.js :: resolveMcpTree), is refused before anything is written where the CLI
 * would refuse it, is said as an MCP input in the child's sentences (mcpTreeWording), and its outcome shows in the
 * `tree` field of amicus_status / amicus_wait (council/tree-outcome.js :: treeStatusOf).
 *
 * Named mutants: see the comments beside the guarded lines in src/mcp-council-tree.js (JUDGESFALSEREFUSED, JUDGESOFFUNREWRITTEN)
 * and src/council/tree-outcome.js (SKIPHIDESJUDGES).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const text = require('../src/council/tree-text');
const { resolveMcpTree, mcpTreeWording } = require('../src/mcp-council-tree');
const { treeStatusOf } = require('../src/council/tree-outcome');
const { handleCouncilRunTool } = require('../src/mcp-council-run');
const { judgeChildArgv } = require('../src/mcp-child-argv');

let tmp; let ctx; let briefingFile;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-council-judges-'));
  ctx = { project: tmp, clientRoots: [tmp] };
  briefingFile = path.join(tmp, 'briefing.md');
  fs.writeFileSync(briefingFile, 'Review this.');
});
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

const launch = async (extra) => {
  const spawnCalls = [];
  const res = await handleCouncilRunTool({ briefingFile, models: ['gemini', 'gpt', 'qwen'], ...extra }, tmp,
    { spawnFn: (args, dir) => { spawnCalls.push({ args, dir }); }, clientName: 'cowork' });
  return { res, spawnCalls, argv: spawnCalls.length ? judgeChildArgv(spawnCalls[0].args) : null };
};

describe('treeJudges on the child argv', () => {
  test('true puts --tree-judges once; false puts --no-tree-judges once; omitted puts neither', async () => {
    const on = (await launch({ treeJudges: true })).argv;
    expect(on.filter((a) => a === '--tree-judges')).toHaveLength(1);
    expect(on).not.toContain('--no-tree-judges');
    const off = (await launch({ treeJudges: false })).argv;
    expect(off.filter((a) => a === '--no-tree-judges')).toHaveLength(1);
    expect(off).not.toContain('--tree-judges');
    const none = (await launch({})).argv;
    expect(none).not.toContain('--tree-judges');
    expect(none).not.toContain('--no-tree-judges');
    expect((await launch({ treeJudges: null })).argv).not.toContain('--tree-judges');
  });

  test('resolveMcpTree: the flag follows the tree flags; the default copy keeps its roots', () => {
    const base = resolveMcpTree({}, ctx);
    expect(resolveMcpTree({ treeJudges: true }, ctx)).toEqual({ args: [...base.args, '--tree-judges'], requested: 'default', treeJudges: true });
    expect(resolveMcpTree({ treeJudges: false }, ctx)).toEqual({ args: [...base.args, '--no-tree-judges'], requested: 'default', treeJudges: false });
    expect(resolveMcpTree({ treeJudges: true, tree: 'working' }, ctx).args).toEqual(['--tree', '--tree-roots', base.args[1], '--tree-judges']);
    expect(resolveMcpTree({ treeJudges: true, treeRef: 'main' }, ctx).args.slice(-1)).toEqual(['--tree-judges']);
    expect(resolveMcpTree({}, ctx)).toEqual({ args: base.args, requested: 'default' }); // untouched when omitted
  });

  test('treeJudges: false is never refused (no copy, agent, task, local)', () => {
    expect(resolveMcpTree({ treeJudges: false, tree: 'none' }, ctx)).toEqual({ args: ['--no-tree', '--no-tree-judges'], requested: 'none', treeJudges: false });
    expect(resolveMcpTree({ treeJudges: false, agent: 'Build' }, ctx).error).toBeUndefined();
    expect(resolveMcpTree({ treeJudges: false, intent: 'task' }, ctx).error).toBeUndefined();
  });

  test('the launch result says what was asked, only when it was typed', async () => {
    const body = (r) => JSON.parse(r.res.content[0].text.match(/\{[\s\S]*\}/)[0]);
    expect(body(await launch({ treeJudges: true })).tree).toEqual({ requested: 'default', treeJudges: true });
    expect(body(await launch({ treeJudges: false })).tree).toEqual({ requested: 'default', treeJudges: false });
    expect(body(await launch({})).tree).toEqual({ requested: 'default' });
  });
});

describe('treeJudges: true refused on the server, before anything is written', () => {
  const wording = (why) => mcpTreeWording(text.TREE_JUDGES_NO_COPY(why));
  test('the sentences, as an MCP caller sees them', () => {
    expect(resolveMcpTree({ treeJudges: true, tree: 'none' }, ctx)).toEqual({ error: wording(text.TREE_JUDGES_WHY.noTree) });
    expect(resolveMcpTree({ treeJudges: true, tree: 'none' }, ctx).error)
      .toBe('treeJudges: true lets judges read the copy the seats read, but this run has no copy (tree: "none" was given); nothing was launched');
        expect(resolveMcpTree({ treeJudges: true, agent: 'Build' }, ctx).error)
      .toBe("treeJudges: true lets judges read the copy the seats read, but this run has no copy (agent runs every leg on the engine's own agent, not on a copy); nothing was launched");
    expect(resolveMcpTree({ treeJudges: true, intent: 'task' }, ctx)).toEqual({ error: wording(text.TREE_JUDGES_WHY.task) });
  });

  test('none of the sentences names a CLI flag', () => {
    for (const extra of [{ tree: 'none' }, { agent: 'Plan' }, { intent: 'task' }]) {
      expect(resolveMcpTree({ treeJudges: true, ...extra }, ctx).error).not.toMatch(/--/);
    }
  });

  test.each([[{ tree: 'none' }], [{ agent: 'Build' }], [{ intent: 'task' }]])('the handler spawns nothing and writes nothing for %j', async (extra) => {
    const before = fs.readdirSync(tmp).sort();
    const r = await launch({ treeJudges: true, ...extra });
    expect(r.res.isError).toBe(true);
    expect(r.spawnCalls).toEqual([]);
    expect(fs.readdirSync(tmp).sort()).toEqual(before);
    expect(fs.existsSync(path.join(tmp, '.claude'))).toBe(false);
  });
});

describe('mcpTreeWording and the judge flags', () => {
  test('each judge flag is its own input name', () => {
    expect(mcpTreeWording('use --tree-judges here')).toBe('use treeJudges: true here');
    expect(mcpTreeWording('use --no-tree-judges here')).toBe('use treeJudges: false here');
  });
  test('a judge flag next to a tree flag: each rewrites to its own name, in both directions', () => {
    expect(mcpTreeWording('--tree-judges needs --tree')).toBe('treeJudges: true needs tree: "working"');
    expect(mcpTreeWording('--tree and --tree-judges.')).toBe('tree: "working" and treeJudges: true.');
    expect(mcpTreeWording('--no-tree-judges or --no-tree')).toBe('treeJudges: false or tree: "none"');
    expect(mcpTreeWording('--no-tree, --no-tree-judges')).toBe('tree: "none", treeJudges: false');
  });
  test('all four in one sentence', () => {
    expect(mcpTreeWording('--no-tree-judges, --tree-judges, --no-tree and --tree end.'))
      .toBe('treeJudges: false, treeJudges: true, tree: "none" and tree: "working" end.');
    expect(mcpTreeWording('--tree, --no-tree, --tree-judges and --no-tree-judges end.'))
      .toBe('tree: "working", tree: "none", treeJudges: true and treeJudges: false end.');
  });
  test('the child\'s own refusal sentence comes back reworded', () => {
    expect(mcpTreeWording(`Error: ${text.TREE_JUDGES_NO_COPY(text.TREE_JUDGES_WHY.noTree)}`))
      .toBe('Error: treeJudges: true lets judges read the copy the seats read, but this run has no copy (tree: "none" was given); nothing was launched');
  });
});

describe('the child\'s refusal reaches amicus_status reworded', () => {
  test('a recorded --tree-judges refusal reads treeJudges: true', async () => {
    jest.resetModules();
    const runState = require('../src/council/run-state');
    const runDir = path.join(tmp, 'council-abc123');
    runState.initRun(runDir, { schemaVersion: 2, type: 'council-run', runId: 'abc123', status: 'running', bench: ['gemini', 'gpt'], chair: 'deepseek',
      options: { outDir: runDir }, usage: null, createdAt: new Date().toISOString() });
    runState.writePointer(tmp, 'abc123', runDir);
    const reason = 'the default copy was skipped';
    expect(require('../src/council/tree-outcome').recordTreeRefusal(runDir, 'abc123',
      { code: 'BAD_ARGS', message: `Error: ${require('../src/council/tree-text').TREE_JUDGES_NO_COPY(reason)}` })).toBe(true);
    const { handlers } = require('../src/mcp-server');
    const body = JSON.parse((await handlers.amicus_status({ taskId: 'abc123' }, tmp)).content[0].text);
    expect(body.status).toBe('error');
    expect(body.reason).toBe(`BAD_ARGS: Error: treeJudges: true lets judges read the copy the seats read, but this run has no copy (${reason}); nothing was launched`);
    expect(body.reason).not.toContain('--tree-judges');
  });
});

describe('a recorded judge drop reaches amicus_status reworded', () => {
  test('tree.judgesSkipped says treeJudges: true where the record says --tree-judges', async () => {
    jest.resetModules();
    const runState = require('../src/council/run-state');
    const runDir = path.join(tmp, 'council-abc123');
    runState.initRun(runDir, { schemaVersion: 2, type: 'council-run', runId: 'abc123', status: 'complete', stages: [], bench: ['gemini', 'gpt'], chair: 'deepseek',
      options: { outDir: runDir }, usage: null, createdAt: new Date().toISOString(),
      tree: { source: 'working', files: 3, bytes: 30 }, treeJudgesSkipped: { reason: 'pass --tree-judges to make it a requirement' } });
    runState.writePointer(tmp, 'abc123', runDir);
    const { handlers } = require('../src/mcp-server');
    const body = JSON.parse((await handlers.amicus_status({ taskId: 'abc123' }, tmp)).content[0].text);
    expect(body.tree.state).toBe('copied');
    expect(body.tree.judgesSkipped).toBe('pass treeJudges: true to make it a requirement');
  });

  test('a run whose judges read and then lost the copy reports both judges: true and judgesSkipped', async () => {
    jest.resetModules();
    const runState = require('../src/council/run-state');
    const runDir = path.join(tmp, 'council-abc123');
    runState.initRun(runDir, { schemaVersion: 2, type: 'council-run', runId: 'abc123', status: 'complete', stages: [], bench: ['gemini', 'gpt'], chair: 'deepseek',
      options: { outDir: runDir }, usage: null, createdAt: new Date().toISOString(),
      tree: { source: 'working', files: 3, bytes: 30 }, treeJudges: true, treeJudgesSkipped: { reason: 'the copy was gone when the debate round started' } });
    runState.writePointer(tmp, 'abc123', runDir);
    const { handlers } = require('../src/mcp-server');
    const body = JSON.parse((await handlers.amicus_status({ taskId: 'abc123' }, tmp)).content[0].text);
    expect(body.tree.judges).toBe(true);
    expect(body.tree.judgesSkipped).toBe('the copy was gone when the debate round started');
  });
});

describe('treeStatusOf: judges and judgesSkipped', () => {
  const copy = { source: 'working', files: 3, bytes: 30 };
  const COPIED = { state: 'copied', source: 'working', files: 3, bytes: 30 };
  test('a record without the two keys gives exactly what it gave before', () => {
    expect(treeStatusOf({ tree: copy })).toStrictEqual(COPIED);
    expect(treeStatusOf({ tree: { ...copy, scope: 's', ref: 'r', notRegular: 2 } })).toStrictEqual({ ...COPIED, scope: 's', ref: 'r', notRegular: 2 });
    expect(treeStatusOf({ treeSkipped: { reason: 'x' } })).toStrictEqual({ state: 'skipped', reason: 'x' });
    expect(treeStatusOf({ status: 'complete' })).toStrictEqual({ state: 'none' });
    expect(treeStatusOf({ status: 'running' })).toStrictEqual({ state: 'pending' });
  });
  test('treeJudges: true on a copied run adds judges: true', () => {
    expect(treeStatusOf({ tree: copy, treeJudges: true })).toStrictEqual({ ...COPIED, judges: true });
  });
  test('treeJudgesSkipped adds judgesSkipped: <reason>', () => {
    expect(treeStatusOf({ tree: copy, treeJudgesSkipped: { reason: 'it went away' } })).toStrictEqual({ ...COPIED, judgesSkipped: 'it went away' });
  });
  // Council round 1, item 2: both are recorded when a judge wave read the copy and the copy was lost later; both are true.
  test('both recorded: judges: true and judgesSkipped, both reported', () => {
    expect(treeStatusOf({ tree: copy, treeJudges: true, treeJudgesSkipped: { reason: 'gone' } })).toStrictEqual({ ...COPIED, judges: true, judgesSkipped: 'gone' });
  });
  test('a malformed skip is ignored; treeJudges other than true is ignored', () => {
    expect(treeStatusOf({ tree: copy, treeJudgesSkipped: { reason: 5 } })).toStrictEqual(COPIED);
    expect(treeStatusOf({ tree: copy, treeJudgesSkipped: {} })).toStrictEqual(COPIED);
    expect(treeStatusOf({ tree: copy, treeJudges: false })).toStrictEqual(COPIED);
    expect(treeStatusOf({ tree: copy, treeJudges: 'yes' })).toStrictEqual(COPIED);
  });
  test('the other states never carry the keys', () => {
    const k = { treeJudges: true, treeJudgesSkipped: { reason: 'r' } };
    expect(treeStatusOf({ ...k, treeSkipped: { reason: 'x' } })).toStrictEqual({ state: 'skipped', reason: 'x' });
    expect(treeStatusOf({ ...k, status: 'complete' })).toStrictEqual({ state: 'none' });
    expect(treeStatusOf({ ...k, status: 'running' })).toStrictEqual({ state: 'pending' });
  });
});
