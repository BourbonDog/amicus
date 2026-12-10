// tests/council/agent-review-refusal.test.js
'use strict';

/**
 * #307 step 4 part 2, Task 14: `--agent` (MCP `agent`) is refused on a review run, before any launch or spend, on both
 * doors. Task mode keeps it. The two messages that used to offer `--agent` as a way out stop doing so on a review run.
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const { tempRoot } = require('../helpers/temp-root');

jest.mock('../../src/council/run', () => ({ runCouncil: jest.fn() }));
const { runCouncil } = require('../../src/council/run');
const { handleCouncilRun } = require('../../src/cli-handlers-council-run');
const { handleCouncilRunTool } = require('../../src/mcp-council-run');
const { renderMismatchMessage } = require('../../src/council/launch-check-text');
const { validateSeatToolsAgainstEngine, preflightSeatTools } = require('../../src/council/run-seat-tools');

const CLI_MESSAGE = 'Error: --agent is not available on a review run';
const CLI_HINT = "Review runs use the council agents. To let seats use more tools, pass --tools; judges read the copy by default (--no-tree-judges turns that off); for a run on the engine's own agent, use task mode (--intent task).";
const MCP_TEXT = "agent is not available on a review run. Review runs use the council agents. To let seats use more tools, pass tools; judges read the copy by default (treeJudges: false turns that off); for a run on the engine's own agent, use task mode (intent: \"task\").";

describe('CLI door', () => {
  let tmp; let out; let err; let briefingFile;
  beforeEach(() => {
    tmp = tempRoot('agent-review-cli-');
    briefingFile = path.join(tmp, 'briefing.md');
    fs.writeFileSync(briefingFile, 'Review this.');
    out = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
    err = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
    runCouncil.mockReset();
    runCouncil.mockResolvedValue({ exitCode: 0, run: { runId: 'r', status: 'complete', exitCode: 0 } });
  });
  afterEach(() => { out.mockRestore(); err.mockRestore(); fs.rmSync(tmp, { recursive: true, force: true }); });
  const argsBase = (extra = {}) => ({ _: ['council', 'run'], json: true, cwd: tmp, 'prompt-file': briefingFile, models: 'gemini,gpt,qwen', ...extra });
  const errorOf = () => JSON.parse(out.mock.calls.map((c) => c[0]).join('')).error;

  test.each([['Plan'], ['build'], ['Chat'], [{ x: 1 }]])('a review run with --agent %p is refused with the exact message and hint, zero launches', async (agent) => {
    const code = await handleCouncilRun(argsBase({ agent }));
    expect(code).toBe(1);
    const e = errorOf();
    expect(e.code).toBe('BAD_ARGS');
    expect(e.message).toBe(CLI_MESSAGE);
    expect(e.hint).toBe(CLI_HINT);
    expect(runCouncil).not.toHaveBeenCalled();
  });

  test('an explicit --intent review is a review run', async () => {
    expect(await handleCouncilRun(argsBase({ agent: 'Plan', intent: 'review' }))).toBe(1);
    expect(errorOf().message).toBe(CLI_MESSAGE);
  });

  test('--tools together with --agent on a review run: the new refusal wins over the conflict message', async () => {
    expect(await handleCouncilRun(argsBase({ agent: 'Build', tools: 'webfetch' }))).toBe(1);
    expect(errorOf().message).toBe(CLI_MESSAGE);
    expect(runCouncil).not.toHaveBeenCalled();
  });

  test('--tree-judges with --agent on a review run: the new refusal wins over the judge-tree refusal', async () => {
    expect(await handleCouncilRun(argsBase({ agent: 'Plan', 'tree-judges': true }))).toBe(1);
    expect(errorOf().message).toBe(CLI_MESSAGE);
    expect(runCouncil).not.toHaveBeenCalled();
  });

  test('a review run without --agent (absent or null) is not refused', async () => {
    expect(await handleCouncilRun(argsBase({}))).toBe(0);
    expect(await handleCouncilRun(argsBase({ agent: null }))).toBe(0);
    expect(runCouncil).toHaveBeenCalledTimes(2);
  });

  test.each([['Plan'], ['Build']])('task mode still accepts --agent %s', async (agent) => {
    expect(await handleCouncilRun(argsBase({ agent, intent: 'task' }))).toBe(0);
    expect(runCouncil.mock.calls[0][0].agent).toBe(agent);
  });

  // Proof that the judge-tree "--agent" sentence is unreachable through this door: a review run is refused above, and a task run names the task reason first.
  test('--tree-judges with --agent on a task run names the task reason, never the agent one', async () => {
    expect(await handleCouncilRun(argsBase({ agent: 'Plan', intent: 'task', 'tree-judges': true }))).toBe(1);
    expect(errorOf().message).toContain('a task run makes no copy');
    expect(errorOf().message).not.toContain("--agent runs every leg");
  });

  test('task mode keeps the existing conflict and validation messages', async () => {
    expect(await handleCouncilRun(argsBase({ agent: 'Build', tools: 'webfetch', intent: 'task' }))).toBe(1);
    expect(errorOf().message).toContain('--tools cannot be combined with --agent');
    out.mockClear();
    expect(await handleCouncilRun(argsBase({ agent: 'Chat', intent: 'task' }))).toBe(1);
    expect(errorOf().message).toBe("Error: --agent must be Plan or Build; got 'Chat'");
  });
});

describe('MCP door', () => {
  let tmp; let briefingFile;
  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-review-mcp-'));
    briefingFile = path.join(tmp, 'briefing.md');
    fs.writeFileSync(briefingFile, 'Review this.');
  });
  afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });
  const helpers = (calls) => ({ spawnFn: (args) => { calls.push(args); }, clientName: 'cowork' });
  const input = (extra = {}) => ({ briefingFile, models: ['gemini', 'gpt', 'qwen'], ...extra });

  test('a review run with agent is refused with the exact text, nothing spawned or written', async () => {
    const calls = []; const before = fs.readdirSync(tmp);
    const res = await handleCouncilRunTool(input({ agent: 'Plan' }), tmp, helpers(calls));
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toBe(MCP_TEXT);
    expect(calls).toHaveLength(0);
    expect(fs.readdirSync(tmp)).toEqual(before);
  });

  test('intent "review" spelled out is a review run; a non-enum value is refused the same', async () => {
    for (const extra of [{ agent: 'Build', intent: 'review' }, { agent: 'Chat' }]) {
      const calls = [];
      const res = await handleCouncilRunTool(input(extra), tmp, helpers(calls));
      expect(res.isError).toBe(true);
      expect(res.content[0].text).toBe(MCP_TEXT);
      expect(calls).toHaveLength(0);
    }
  });

  test('tools together with agent on a review run: the new refusal wins over the conflict message', async () => {
    const calls = [];
    const res = await handleCouncilRunTool(input({ agent: 'Plan', tools: ['webfetch'] }), tmp, helpers(calls));
    expect(res.content[0].text).toBe(MCP_TEXT);
    expect(calls).toHaveLength(0);
  });

  test('treeJudges with agent on a review run: the new refusal wins over the judge-tree refusal', async () => {
    const calls = [];
    const res = await handleCouncilRunTool(input({ agent: 'Plan', treeJudges: true }), tmp, helpers(calls));
    expect(res.content[0].text).toBe(MCP_TEXT);
    expect(calls).toHaveLength(0);
  });

  test('treeJudges with agent on a task run names the task reason, never the agent one', async () => {
    const calls = [];
    const res = await handleCouncilRunTool(input({ agent: 'Plan', intent: 'task', treeJudges: true }), tmp, helpers(calls));
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('a task run makes no copy');
    expect(res.content[0].text).not.toContain('runs every leg');
    expect(calls).toHaveLength(0);
  });

  test('a review run without agent spawns, and its argv has no --agent', async () => {
    const calls = [];
    const res = await handleCouncilRunTool(input(), tmp, helpers(calls));
    expect(res.isError).toBeFalsy();
    expect(calls[0]).not.toContain('--agent');
  });

  test.each([['Plan'], ['Build']])('a task run still forwards agent %s', async (agent) => {
    const calls = [];
    const res = await handleCouncilRunTool(input({ agent, intent: 'task' }), tmp, helpers(calls));
    expect(res.isError).toBeFalsy();
    expect(calls[0][calls[0].indexOf('--agent') + 1]).toBe(agent);
  });

  test('a task run keeps the existing agent + tools conflict message', async () => {
    const calls = [];
    const res = await handleCouncilRunTool(input({ agent: 'Plan', tools: ['webfetch'], intent: 'task' }), tmp, helpers(calls));
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('cannot be combined');
    expect(calls).toHaveLength(0);
  });
});

describe('the two messages that offered --agent', () => {
  const REVIEW_TAIL = "remove those entries, or run with --no-trust-project-config when it is the project's file. Nothing was launched.";
  const TASK_TAIL = "remove those entries, or run with --no-trust-project-config when it is the project's file, or with --agent Plan to use the engine's own agent knowingly (v4.9.7 behaviour). Nothing was launched.";

  test('the render-mismatch message: a review run stops offering --agent, a task run is unchanged', () => {
    const review = renderMismatchMessage('no wildcard deny', '/r', 'council-seat', 'council-seat', 'review');
    const dflt = renderMismatchMessage('no wildcard deny', '/r', 'council-seat', 'council-seat');
    const task = renderMismatchMessage('no wildcard deny', '/r', 'council-seat', 'council-seat', 'task');
    expect(review).not.toContain('--agent');
    expect(review.endsWith(REVIEW_TAIL)).toBe(true);
    expect(dflt).toBe(review); // an absent intent is a review run
    expect(task).toContain('--agent Plan');
    expect(task.endsWith(TASK_TAIL)).toBe(true);
  });

  test('the unverifiable-agent-list message: review drops --agent, task is byte-identical', async () => {
    const run = async (intent) => (await validateSeatToolsAgainstEngine({ intent, tools: [], seatTools: [], seatToolsLocal: false, councilAgents: {}, runDir: os.tmpdir(), project: os.tmpdir() },
      { serverClient: {} }, { listEngineAgentsFn: async () => null })).error.message;
    const head = "Error: the council agents could not be verified against the run's engine (the shared server answered without an agent list); nothing was launched";
    expect(await run('task')).toBe(`${head}; --agent Plan runs every leg on the engine's own Plan agent as v4.9.7 did (reads, searches and shell allowed; edits denied), knowingly and without the allowlist`);
    const review = await run(undefined);
    expect(review).not.toContain('--agent');
    expect(review.startsWith(head)).toBe(true);
    expect(await run('review')).toBe(review);
  });
});

// Fix round 1: the permanently-refused tool ids (edit, write, task, ...) used to point at `--agent Build` on every run.
describe('the tools refusal', () => {
  const OLD = (id, why) => `--tools: ${id} (${why}) — refused for council seats; --agent Build runs every leg on the engine's full Build agent instead`;
  const { REFUSED_TOOL_IDS } = require('../../src/council/seat-tools');
  const cliMessage = (tools, intent) => preflightSeatTools({ tools, intent, runDir: os.tmpdir(), project: os.tmpdir() }).error.message;

  test.each([['edit'], ['task']])('CLI door, %s: a review run does not offer --agent Build as a way out and names task mode; a task run is byte-identical', (id) => {
    const task = cliMessage([id], 'task');
    expect(task).toBe('Error: ' + OLD(id, REFUSED_TOOL_IDS[id]));
    for (const intent of [undefined, 'review']) {
      const review = cliMessage([id], intent);
      expect(review).toContain('use a task run (--intent task, with --agent Build)');
      expect(review).not.toContain('runs every leg');
      expect(review.startsWith('Error: --tools: ' + id)).toBe(true);
    }
  });

  describe('MCP door', () => {
    let tmp;
    beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-review-tools-')); fs.writeFileSync(path.join(tmp, 'briefing.md'), 'Review this.'); });
    afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });
    const textOf = async (tools, extra) => {
      const calls = [];
      const res = await handleCouncilRunTool({ briefingFile: path.join(tmp, 'briefing.md'), models: ['gemini', 'gpt', 'qwen'], tools, ...extra }, tmp, { spawnFn: (a) => { calls.push(a); }, clientName: 'cowork' });
      expect(res.isError).toBe(true);
      expect(calls).toHaveLength(0);
      return res.content[0].text;
    };
    test.each([['edit'], ['write']])('%s: review run names task mode in MCP wording, no agent offer; task run unchanged', async (id) => {
      const review = await textOf([id]);
      expect(review).toContain('use a task run (intent: "task", with agent: "Build")');
      expect(review).not.toContain('--');
      expect(review).not.toContain('runs every leg');
      const task = await textOf([id], { intent: 'task' });
      expect(task).toBe(`tools: ${id} (${REFUSED_TOOL_IDS[id]}) — refused for council seats; agent: "Build" runs every leg on the engine's full Build agent instead`);
    });
  });
});
