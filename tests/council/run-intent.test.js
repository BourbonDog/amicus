// tests/council/run-intent.test.js — v4.9 W5.3: engine intent plumbing.
//
// The intent channel (spec §5.3 / phasing rulings V9+V12, as amended by the
// W4/W5 plan's emit-when-'task' ruling): DOWNSTREAM of validation `o.intent` is
// 'task' or ABSENT, and every artifact materializes the key ONLY on a task run,
// so a review run's tally-input.json, tally.json, run.json and verdict.json stay
// byte-identical to pre-wave.
// ⚠️ AT THE DOOR the engine also ACCEPTS the third spelling (PR #200 A3): both
// transports strip 'review', but runCouncil is a public entry point too, so it
// normalizes 'review' to absent rather than refusing it — see the flipped pin
// below. Unknown values are still BAD_ARGS pre-spend.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { runCouncil } = require('../../src/council/run');
const { scriptedLaunchers, happyScript, baseOptions, mkLeg, okWave } =
  require('./helpers/fake-launchers');

// v4.9 W7: a TASK chair closes with an `ANSWER:` line, never a `VERDICT:` one
// (src/council/briefings-chair-task.js :: ANSWER_SCALE_ADDENDUM). happyScript's
// chair speaks review mode, so a task run driven with it has no parseable
// terminal line and buys an unscripted ch4 repair — the task runs below answer.
const taskChair = (script) => ({
  ...script,
  'abc123-ch1': () => okWave([mkLeg('deepseek', 'Synthesis.\n\nANSWER: Converged', 'complete', 0.03)]),
});

let tmp;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'council-intent-')); });
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

// Repo idiom for every driver test: inject the ledger + stats + signal seams.
const deps = (launchers) => ({
  launchers, appendRunFn: jest.fn(), statsFn: () => [], installSignalAbortFn: () => () => {},
});

// Launchers that only count — a validation that fires PRE-SPEND never reaches them.
const countingLaunchers = (counter) => ({
  launchWave: async () => { counter.n += 1; return { wave: { legs: [] } }; },
  launchSolo: async () => { counter.n += 1; return { wave: { legs: [] }, leg: null }; },
});

const readDoc = (name) =>
  JSON.parse(fs.readFileSync(path.join(tmp, 'council-abc123', name), 'utf-8'));

describe('v4.9 W5.3: runCouncil intent validation — BAD_ARGS pre-spend', () => {
  test("intent:'bogus' exits 1 BAD_ARGS with zero launches", async () => {
    const counter = { n: 0 };
    const { exitCode, run } = await runCouncil(
      baseOptions(tmp, { intent: 'bogus' }), deps(countingLaunchers(counter)));
    expect(exitCode).toBe(1);
    expect(counter.n).toBe(0);
    expect(run.error.code).toBe('BAD_ARGS');
    expect(run.error.message).toContain("'task'");
    expect(run.error.message).toContain('bogus');
  });

  /**
   * ⚠️ FLIPPED by PR #200 round-3 finding A3 (lead ruling). This pin used to
   * assert `intent:'review'` was BAD_ARGS at the engine, on the reasoning that
   * both transports strip it so the engine can only ever see it by mistake.
   * They do strip it — `--intent review` is accepted and dropped
   * (cli-handlers-council-run.js) and the MCP path forwards only 'task'
   * (mcp-council-run.js) — but runCouncil is a public entry point in its own
   * right, so one spelling meant two different things at two doors: accepted
   * and ignored at the CLI, a hard refusal one layer in.
   *
   * ⚠️ THIS PIN ALSO REFUTES PR #200 round-4 finding C2, which held that the
   * normalization runs after `runState.initCouncilRun` writes run.json's seed and
   * so materializes `intent:'review'` on the artifact. The ORDERING is real
   * (`run.js` seeds ~50 lines before it normalizes) but there is no copy path:
   * `run-state.js :: initCouncilRun`'s seed literal carries no `intent` key at
   * all, and both run.json writers of it (`run.js`'s post-seat checkpoint and
   * `cli-handlers-council-run.js`'s) are `=== 'task'` spreads that 'review'
   * cannot pass. MEASURED with mutant SEEDCOPY — `...(o.intent ? { intent:
   * o.intent } : {})` added to that seed literal — whose red set across this
   * suite is EXACTLY this test, failing on the `'intent' in run.json` assertion
   * below (1 failed, 5 passed). So the run.json line here is load-bearing: it is
   * what would catch the defect C2 described if anything ever introduced it.
   *
   * The ENGINE NORMALIZES instead: 'review' is the default spelled out loud, so
   * it becomes ABSENT — which is exactly what "never materialized" already
   * means everywhere downstream — and the run proceeds as the review run it
   * asked to be. Only a genuinely unknown value is still BAD_ARGS (the pin
   * directly above). What must NOT change is the byte-identity contract: a
   * normalized 'review' has to leave the same artifacts as an omitted intent,
   * which is what the second half of this test measures.
   */
  test("intent:'review' is NORMALIZED to absent, not refused — and materializes nowhere", async () => {
    const { exitCode } = await runCouncil(
      baseOptions(tmp, { intent: 'review' }), deps(scriptedLaunchers(happyScript())));
    expect(exitCode).toBe(0);
    expect('intent' in readDoc('tally-input.json').meta).toBe(false);
    expect('intent' in readDoc('tally.json').meta).toBe(false);
    expect('intent' in readDoc('run.json')).toBe(false);
    expect('intent' in readDoc('verdict.json')).toBe(false);
    for (const name of ['tally-input.json', 'tally.json', 'run.json', 'verdict.json']) {
      expect(fs.readFileSync(path.join(tmp, 'council-abc123', name), 'utf-8'))
        .not.toContain('"intent"');
    }
  });

  test("V12: intent:'task' + claudeReviewFile → BAD_ARGS pre-spend, message names the limitation", async () => {
    // A VALID review file, so the only thing that can refuse is the V12 block.
    const reviewPath = path.join(tmp, 'review-claude.md');
    fs.writeFileSync(reviewPath,
      'Claude review prose.\n```json\n{"overall":"t","findings":[{"id":1,"severity":"major","claim":"c","location":"l","rationale":"r"}]}\n```\n');
    const counter = { n: 0 };
    const { exitCode, run } = await runCouncil(
      baseOptions(tmp, { intent: 'task', claudeReviewFile: reviewPath }),
      deps(countingLaunchers(counter)));
    expect(exitCode).toBe(1);
    expect(counter.n).toBe(0);
    expect(run.error.code).toBe('BAD_ARGS');
    expect(run.error.message).toContain('--claude-review');
    expect(run.error.message).toContain('review N+1');
  });

  // Spec 2026-09-11 §4 (PR 2): the task-intent default (`webfetch`) is still a
  // LOCAL/REMOTE classification, not a waiver of the run-directory placement
  // rule — a task run with an explicit local `--tools read` must be refused
  // exactly like a review run's, mirroring tests/council/run-tools.test.js's
  // "run dir INSIDE the project" case.
  test('intent task + explicit --tools read is BAD_ARGS when the run dir is inside the project — the task default does not waive the placement rule', async () => {
    const counter = { n: 0 };
    const { exitCode, run } = await runCouncil(
      baseOptions(tmp, { intent: 'task', tools: ['read'] }), deps(countingLaunchers(counter)));
    expect(exitCode).toBe(1);
    expect(counter.n).toBe(0);
    expect(run.error.code).toBe('BAD_ARGS');
    expect(run.error.message).toContain('OUTSIDE the project tree');
  });
});

// #339 follow-up (items 7, 9a): the engine refuses an unknown intent, then `agent` on a review run, before any engine
// server starts (src/council/run-early-refusal.js). Named mutants INTENTAFTERAGENT and EARLYAFTERGATE redden these.
describe('#339 follow-up: intent, then agent, refused before any engine server starts', () => {
  const AGENT_MSG = "Error: agent is not available on a review run; review runs use the council agents (an agent is for a task run, intent 'task')";
  const engineDeps = () => ({
    appendRunFn: jest.fn(), statsFn: () => [], installSignalAbortFn: () => () => {},
    startOpenCodeServerFn: jest.fn(), listEngineToolIdsFn: jest.fn(),
  });

  test('an unknown intent wins over an agent: the intent error is reported', async () => {
    const c = { n: 0 };
    const { run } = await runCouncil({ ...baseOptions(tmp), intent: 'bogus', agent: 'Plan' }, deps(countingLaunchers(c)));
    expect(run.error.message).toBe("Error: intent must be 'task' or 'review' (omitted means review); got 'bogus'");
    expect(c.n).toBe(0);
  });

  // Council r1 C2: an intent that cannot be turned into text is refused like any unknown one, never thrown.
  // Named mutant "INTENTCOERCED": restore the bare `${o.intent}` interpolation in run-early-refusal.js; reddens "an intent that cannot be turned into text ...".
  test('an intent that cannot be turned into text is a BAD_ARGS refusal, not a throw', async () => {
    const { earlyRefusal } = require('../../src/council/run-early-refusal');
    expect(earlyRefusal({ intent: 'bogus' }).message).toBe("Error: intent must be 'task' or 'review' (omitted means review); got 'bogus'");
    const bad = { toString() { throw new Error('no'); } };
    for (const intent of [Symbol('x'), bad, null, 7]) {
      let r;
      expect(() => { r = earlyRefusal({ intent }); }).not.toThrow();
      expect(r.code).toBe('BAD_ARGS');
      expect(r.message).toMatch(intent === null ? /; got null$/ : new RegExp(`; got a value of type ${typeof intent}$`));
    }
    expect(earlyRefusal({ intent: {} }).message).toMatch(/; got a value of type object$/);
    expect(earlyRefusal({ intent: 5 }).message).toMatch(/; got a value of type number$/);
    expect(earlyRefusal({ intent: null }).message).toMatch(/; got null$/);
    expect(earlyRefusal({ intent: 'bogus' }).message).toMatch(/; got 'bogus'$/);
    const c = { n: 0 };
    const { exitCode, run } = await runCouncil({ ...baseOptions(tmp), intent: Symbol('x') }, deps(countingLaunchers(c)));
    expect(exitCode).toBe(1);
    expect(run.error.code).toBe('BAD_ARGS');
    expect(c.n).toBe(0);
  });

  test('an unknown intent is refused before any engine server starts', async () => {
    const d = engineDeps();
    const { exitCode } = await runCouncil({ ...baseOptions(tmp), intent: 'bogus' }, d);
    expect(exitCode).toBe(1);
    expect(d.startOpenCodeServerFn).not.toHaveBeenCalled();
  });

  test('an agent on a review run with judges typed on and a default copy: the agent error, not the judge no-copy sentence, and the copy is left to its caller', async () => {
    const d = engineDeps();
    const tree = { dir: tmp, source: 'working-tree', scope: 'tracked', files: 1, bytes: 1, withheld: {}, defaulted: true, release: jest.fn() };
    const { run } = await runCouncil({ ...baseOptions(tmp), agent: 'Plan', treeJudges: true, tree }, d);
    expect(run.error.message).toBe(AGENT_MSG);
    expect(run.error.message).not.toContain('has no copy');
    expect(tree.release).not.toHaveBeenCalled();
    expect(d.startOpenCodeServerFn).not.toHaveBeenCalled();
  });
});

describe("v4.9 W5.3: a task run stamps intent:'task' on meta, run.json and the verdict", () => {
  test('emit-when-task, all four artifacts', async () => {
    const { exitCode } = await runCouncil(
      baseOptions(tmp, { intent: 'task' }), deps(scriptedLaunchers(taskChair(happyScript()))));
    expect(exitCode).toBe(0);
    expect(readDoc('tally-input.json').meta.intent).toBe('task');
    expect(readDoc('tally.json').meta.intent).toBe('task');
    expect(readDoc('run.json').intent).toBe('task');
    expect(readDoc('verdict.json').intent).toBe('task');
  });

  test('meta.intent is a pure TAIL — the shipped six keys keep their order; judgeMaterial (emit-when-true) sits between them and intent', async () => {
    await runCouncil(baseOptions(tmp, { intent: 'task' }),
      deps(scriptedLaunchers(taskChair(happyScript()))));
    expect(Object.keys(readDoc('tally.json').meta)).toEqual(
      ['runId', 'date', 'runType', 'models', 'chair', 'claudeInCouncil', 'judgeMaterial', 'intent']);
  });
});

describe('#307 step 4 (owner decision 12): the tally input carries no judgesRead key', () => {
  const { buildTallyInput } = require('../../src/council/run-assemble');
  const args = { runId: 'r', date: 'd', bench: ['a', 'b', 'c'], chair: 'z', reviews: [], judgeResults: [], chairStats: null };
  test.each([[undefined], [false], [true]])('judgesRead %j passed in: the meta keys are the shipped ones', (v) => {
    expect(Object.keys(buildTallyInput({ ...args, judgeMaterial: true, judgesRead: v }).meta)).toEqual(
      ['runId', 'date', 'runType', 'models', 'chair', 'claudeInCouncil', 'judgeMaterial']);
  });
});

describe('v4.9 W5.3: a review run carries NO intent key ANYWHERE (byte-identity absence pins)', () => {
  test("absent option → no 'intent' key in any artifact, and no such byte sequence at all", async () => {
    const { exitCode } = await runCouncil(baseOptions(tmp), deps(scriptedLaunchers(happyScript())));
    expect(exitCode).toBe(0);
    // ⚠️ `in`, not toBeUndefined: `{intent: undefined}` reads as undefined but
    // still changes JSON output paths — the T10 lesson (verdict.test.js).
    expect('intent' in readDoc('tally-input.json').meta).toBe(false);
    expect('intent' in readDoc('tally.json').meta).toBe(false);
    expect('intent' in readDoc('run.json')).toBe(false);
    expect('intent' in readDoc('verdict.json')).toBe(false);
    for (const name of ['tally-input.json', 'tally.json', 'run.json', 'verdict.json']) {
      expect(fs.readFileSync(path.join(tmp, 'council-abc123', name), 'utf-8'))
        .not.toContain('"intent"');
    }
  });
});
