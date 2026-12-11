// tests/council/run-launch.test.js
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const { createLaunchers, materializeReviews, materializeDebate } = require('../../src/council/run-launch');
const { buildSeats } = require('../../src/council/seats');

let tmp;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'council-launch-')); });
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

let legSeq = 0;
const mkLeg = (model, summary, status = 'complete') => ({
  taskId: `${model}-${++legSeq}`, model, modelInput: model, status, summary,
  durationMs: 1000, usage: { cost: { amount: 0.01, source: 'reported' } },
});

describe('launchWave (DI over runFanout)', () => {
  test('forwards council defaults: agent Plan, no context, quiet, verbose summaries', async () => {
    const seen = [];
    const fanoutFn = async (opts) => {
      seen.push(opts);
      return { wave: { waveId: opts.waveId, status: 'complete', legs: [] }, exitCode: 0 };
    };
    const { launchWave } = createLaunchers({ fanoutFn });
    const { exitCode } = await launchWave({
      models: ['gemini', 'gpt'], prompt: 'briefing text', project: tmp,
      waveId: 'abc123-s1', timeout: 10, gateway: 'auto', noValidateModel: false,
    });
    expect(exitCode).toBe(0);
    expect(seen[0].models).toBe('gemini,gpt');       // runFanout takes the comma string
    expect(seen[0].agent).toBe('Plan');              // engine default (fanout.js:184 is 'build')
    expect(seen[0].includeContext).toBe(false);      // self-contained briefings
    expect(seen[0].quiet).toBe(true);
    expect(seen[0].json).toBe(false);
    expect(seen[0].summaryLength).toBe('verbose');
    expect(seen[0].timeout).toBe(10);
    expect(seen[0].waveId).toBe('abc123-s1');
    expect(seen[0].project).toBe(tmp);
  });

  // Spec §6 judge isolation: a tool-capable judge leg must not be able to read
  // the de-anonymized review-*.md files or the plaintext labelMap in run.json.
  // The transport enforces this via `directory` (pins the OpenCode tool-exec
  // cwd) and `noMcp` (strips inherited MCP servers) — launchWave must forward
  // both on every council call (reviewers, judges, critic, lenses, chair).
  test('pins tool-exec directory to the run scope and disables MCP (spec §6 isolation)', async () => {
    const seen = [];
    const fanoutFn = async (opts) => {
      seen.push(opts);
      return { wave: { waveId: opts.waveId, status: 'complete', legs: [] }, exitCode: 0 };
    };
    const { launchWave } = createLaunchers({ fanoutFn });
    await launchWave({
      models: ['gemini', 'gpt'], prompt: 'briefing text', project: tmp,
      waveId: 'abc123-s2',
    });
    expect(seen[0].directory).toBe(tmp);
    expect(seen[0].noMcp).toBe(true);
  });

  /**
   * v4.4 (diagnosis §9, final paragraph): the council's `--max-cost` was NEVER
   * threaded into the per-wave pre-flight estimate. launchWave passed
   * `noCostGate` but no `maxCost`, so src/sidecar/fanout.js fell back to
   * `cfg.maxCost` — a key that does not exist in src/utils/config.js. Result:
   * for council runs the src/sidecar/budget.js SOFT ceiling was inert, and
   * src/council/run.js's post-hoc `overBudget()` was the ONLY ceiling, which by
   * construction can only refuse AFTER money has already been spent.
   *
   * The value threaded is REMAINING budget (ceiling − known spend), not the raw
   * ceiling: a mid-run wave must be measured against what is left, not against
   * the whole allowance it has already partly consumed.
   */
  test('threads the REMAINING budget into the fanout pre-flight cost gate', async () => {
    const seen = [];
    const fanoutFn = async (opts) => {
      seen.push(opts);
      return { wave: { waveId: opts.waveId, status: 'complete', legs: [] }, exitCode: 0 };
    };
    const { launchWave } = createLaunchers({ fanoutFn, remainingBudget: () => 0.42 });
    await launchWave({ models: ['gemini'], prompt: 'p', project: tmp, waveId: 'abc123-s2' });
    expect(seen[0].maxCost).toBeCloseTo(0.42, 6);
  });

  test('omits maxCost entirely when no budget provider is wired (non-council callers unchanged)', async () => {
    const seen = [];
    const fanoutFn = async (opts) => {
      seen.push(opts);
      return { wave: { waveId: opts.waveId, status: 'complete', legs: [] }, exitCode: 0 };
    };
    const { launchWave } = createLaunchers({ fanoutFn });
    await launchWave({ models: ['gemini'], prompt: 'p', project: tmp, waveId: 'abc123-s1' });
    expect(seen[0].maxCost).toBeUndefined();
  });

  test('a null/undefined remaining budget (no ceiling set) forwards nothing', async () => {
    const seen = [];
    const fanoutFn = async (opts) => {
      seen.push(opts);
      return { wave: { waveId: opts.waveId, status: 'complete', legs: [] }, exitCode: 0 };
    };
    const { launchWave } = createLaunchers({ fanoutFn, remainingBudget: () => null });
    await launchWave({ models: ['gemini'], prompt: 'p', project: tmp, waveId: 'abc123-s1' });
    expect(seen[0].maxCost).toBeUndefined();
  });

  test('with council agents: stage-1 role gets council-seat, everything else council-support, and the agents ride to fanout (spec §4)', async () => {
    const seen = [];
    const fanoutFn = async (opts) => { seen.push(opts); return { wave: { waveId: opts.waveId, status: 'complete', legs: [] }, exitCode: 0 }; };
    const agents = { 'council-seat': { mode: 'primary', tools: { '*': false } }, 'council-support': { mode: 'primary', tools: { '*': false } } };
    const { launchWave, launchSolo } = createLaunchers({ fanoutFn, councilAgents: () => agents });
    await launchWave({ models: ['gemini', 'gpt'], prompt: 'p', project: tmp, waveId: 'r-s1', role: 'seat' });
    await launchWave({ models: ['gemini', 'gpt'], prompt: 'p', project: tmp, waveId: 'r-s2' });
    await launchSolo({ model: 'deepseek', prompt: 'p', project: tmp, waveId: 'r-ch1' });
    expect(seen.map((o) => o.agent)).toEqual(['council-seat', 'council-support', 'council-support']);
    expect(seen.every((o) => o.serverAgents === agents)).toBe(true);
  });

  test('the --agent override wins over the computed agents (spec §4 escape hatch)', async () => {
    const seen = [];
    const fanoutFn = async (opts) => { seen.push(opts); return { wave: { waveId: opts.waveId, status: 'complete', legs: [] }, exitCode: 0 }; };
    // Real agents (not null): the agent NAME and the serverAgents CONFIG are
    // two independent things in the code (run-launch.js:120-134) — `agent` is
    // `opts.agent || agentOverride() || (agents ? … : 'Plan')`, so the override
    // wins the name regardless of `agents`; `serverAgents` is forwarded
    // whenever `agents` itself is truthy, with no dependency on how `agent`
    // resolved. So passing a real `agents` object here (rather than null)
    // actually pins override-over-computed, instead of a vacuous case where
    // there was nothing to be overridden.
    const agents = { 'council-seat': { mode: 'primary', tools: { '*': false } }, 'council-support': { mode: 'primary', tools: { '*': false } } };
    const { launchWave } = createLaunchers({ fanoutFn, councilAgents: () => agents, agentOverride: () => 'Build' });
    await launchWave({ models: ['gemini'], prompt: 'p', project: tmp, waveId: 'r-s1', role: 'seat' });
    expect(seen[0].agent).toBe('Build');
    // The launcher DOES still forward them under an override: `...(agents ? {
    // serverAgents: agents } : {})` is gated only on `agents`, never on how
    // `agent` resolved (verified against run-launch.js:120-134, then here).
    expect(seen[0].serverAgents).toBe(agents);
  });

  // #309 Task 2. RED-at-HEAD. Named mutant "SHAREDWITHBUDGET": keep the shared
  // spread when a budget is set (drop `&& !opts.outputBudget` at the `shared` read).
  test('outputBudget launches on an owned engine: no shared server is passed and the budget is', async () => {
    const seen = [];
    const fanoutFn = async (opts) => { seen.push(opts); return { wave: { waveId: opts.waveId, status: 'complete', legs: [] }, exitCode: 0 }; };
    const sharedServer = () => ({ serverClient: { tag: 'c' }, server: { tag: 's' } });
    const { launchWave } = createLaunchers({ fanoutFn, sharedServer });
    await launchWave({ models: ['gemini'], prompt: 'p', project: tmp, waveId: 'r-s1', outputBudget: 64000 });
    expect(seen[0].outputBudget).toBe(64000);
    expect(seen[0]).not.toHaveProperty('serverClient');
    expect(seen[0]).not.toHaveProperty('server');
  });

  // GREEN-at-HEAD preservation. Named mutant "BUDGETKEYALWAYS": send
  // `outputBudget: opts.outputBudget` unconditionally (drop the spread guard).
  test('without outputBudget the shared server still rides and no outputBudget key is sent', async () => {
    const seen = [];
    const fanoutFn = async (opts) => { seen.push(opts); return { wave: { waveId: opts.waveId, status: 'complete', legs: [] }, exitCode: 0 }; };
    const shared = { serverClient: { tag: 'c' }, server: { tag: 's' } };
    const { launchWave } = createLaunchers({ fanoutFn, sharedServer: () => shared });
    await launchWave({ models: ['gemini'], prompt: 'p', project: tmp, waveId: 'r-s1' });
    expect(seen[0].serverClient).toBe(shared.serverClient);
    expect(seen[0].server).toBe(shared.server);
    expect(seen[0]).not.toHaveProperty('outputBudget');
  });

  // #309 owner ruling 2026-12-05. RED-at-HEAD. Named mutant "ENGINEIGNORED": drop
  // `opts.engine ||` at the `shared` read (the launch then owns its own engine again).
  test('opts.engine is injected as serverClient/server in place of the shared engine, and the budget is still sent', async () => {
    const seen = [];
    const fanoutFn = async (opts) => { seen.push(opts); return { wave: { waveId: opts.waveId, status: 'complete', legs: [] }, exitCode: 0 }; };
    const shared = { serverClient: { tag: 'run-c' }, server: { tag: 'run-s' } };
    const engine = { serverClient: { tag: 'retry-c' }, server: { tag: 'retry-s' } };
    const { launchWave } = createLaunchers({ fanoutFn, sharedServer: () => shared });
    await launchWave({ models: ['gemini'], prompt: 'p', project: tmp, waveId: 'r-s1o1', outputBudget: 64000, engine });
    expect(seen[0].serverClient).toBe(engine.serverClient);
    expect(seen[0].server).toBe(engine.server);
    expect(seen[0].outputBudget).toBe(64000);
    expect(seen[0]).not.toHaveProperty('engine');
  });

  // GREEN-at-HEAD: without opts.engine nothing changes (the shared engine, or none with a budget).
  test('without opts.engine a launch with no budget still rides the shared engine', async () => {
    const seen = [];
    const fanoutFn = async (opts) => { seen.push(opts); return { wave: { waveId: opts.waveId, status: 'complete', legs: [] }, exitCode: 0 }; };
    const shared = { serverClient: { tag: 'run-c' }, server: { tag: 'run-s' } };
    const { launchWave } = createLaunchers({ fanoutFn, sharedServer: () => shared });
    await launchWave({ models: ['gemini'], prompt: 'p', project: tmp, waveId: 'r-s1' });
    expect(seen[0].server).toBe(shared.server);
    expect(seen[0]).not.toHaveProperty('engine');
  });

  // RED-at-HEAD (no outputBudget handling at all, so serverAgents is the only key it
  // would already carry; the assertion pairs it with the budget).
  test('the council agents still reach an owned engine', async () => {
    const seen = [];
    const fanoutFn = async (opts) => { seen.push(opts); return { wave: { waveId: opts.waveId, status: 'complete', legs: [] }, exitCode: 0 }; };
    const agents = { 'council-seat': { mode: 'primary', tools: { '*': false } } };
    const { launchWave } = createLaunchers({ fanoutFn, councilAgents: () => agents, sharedServer: () => ({ serverClient: {}, server: {} }) });
    await launchWave({ models: ['gemini'], prompt: 'p', project: tmp, waveId: 'r-s1', role: 'seat', outputBudget: 64000 });
    expect(seen[0].serverAgents).toBe(agents);
    expect(seen[0].outputBudget).toBe(64000);
    expect(seen[0]).not.toHaveProperty('server');
  });

  test('directory can differ from project: a local-tools seat is scoped to the project tree while its metadata stays in the run dir', async () => {
    const seen = [];
    const fanoutFn = async (opts) => { seen.push(opts); return { wave: { waveId: opts.waveId, status: 'complete', legs: [] }, exitCode: 0 }; };
    const { launchWave } = createLaunchers({ fanoutFn });
    const projectTree = path.join(tmp, 'tree');
    // role: 'seat' is required (P2-R11 review): the directory override is gated to seat
    // launches only, so a local-tools seat is the only caller that can point tool-exec
    // cwd anywhere but opts.project — see the two tests below for the gate itself.
    await launchWave({ models: ['gemini'], prompt: 'p', project: tmp, directory: projectTree, waveId: 'r-s1', role: 'seat' });
    expect(seen[0].project).toBe(tmp);
    expect(seen[0].directory).toBe(projectTree);
  });

  // P2-R11 (review round 1): `directory` used to ride through unconditionally, which
  // falsified this file's own §6 isolation proof — ANY launchWave/launchSolo caller
  // (judge, debate, chair legs included) could redirect the OpenCode tool-exec cwd
  // away from `_scratch`/the run dir. The escape hatch is now gated to `role: 'seat'`.
  test('a non-seat launch ignores opts.directory — spec §6 isolation cannot be escaped (P2-R11)', async () => {
    const seen = [];
    const fanoutFn = async (opts) => { seen.push(opts); return { wave: { waveId: opts.waveId, status: 'complete', legs: [] }, exitCode: 0 }; };
    const { launchWave } = createLaunchers({ fanoutFn });
    await launchWave({ models: ['gemini'], prompt: 'p', project: tmp, directory: '/elsewhere', waveId: 'r-s1' });
    expect(seen[0].directory).toBe(tmp);
  });

  test('a seat-role launch honors opts.directory — the local-tools escape hatch still works (P2-R11)', async () => {
    const seen = [];
    const fanoutFn = async (opts) => { seen.push(opts); return { wave: { waveId: opts.waveId, status: 'complete', legs: [] }, exitCode: 0 }; };
    const { launchWave } = createLaunchers({ fanoutFn });
    await launchWave({ models: ['gemini'], prompt: 'p', project: tmp, directory: '/elsewhere', waveId: 'r-s1', role: 'seat' });
    expect(seen[0].directory).toBe('/elsewhere');
  });

  // #307 step 4 Task 3. GREEN-at-HEAD for the fallback and override cases (they already ran as
  // council-support / the override in project); RED-at-HEAD for the registered council-judge case.
  describe('a judge-role launch (#307 step 4)', () => {
    const run = async (agents, extra = {}, deps = {}) => {
      const seen = [];
      const fanoutFn = async (opts) => { seen.push(opts); return { wave: { waveId: opts.waveId, status: 'complete', legs: [] }, exitCode: 0 }; };
      const { launchWave } = createLaunchers({ fanoutFn, councilAgents: () => agents, ...deps });
      await launchWave({ models: ['gemini'], prompt: 'p', project: tmp, directory: '/copy', waveId: 'r-j1', role: 'judge', ...extra });
      return seen[0];
    };
    const base = { mode: 'primary', tools: { '*': false } };

    test('with council-judge registered it runs as council-judge in opts.directory', async () => {
      const o = await run({ 'council-seat': base, 'council-support': base, 'council-judge': base });
      expect(o.agent).toBe('council-judge');
      expect(o.directory).toBe('/copy');
    });

    test('with only two agents registered it runs as council-support in opts.project', async () => {
      const o = await run({ 'council-seat': base, 'council-support': base });
      expect(o.agent).toBe('council-support');
      expect(o.directory).toBe(tmp);
    });

    test('under an --agent override it keeps the override agent and opts.project', async () => {
      const o = await run({ 'council-seat': base, 'council-support': base, 'council-judge': base }, {}, { agentOverride: () => 'Build' });
      expect(o.agent).toBe('Build');
      expect(o.directory).toBe(tmp);
    });
  });
});

describe('launchSolo (single-leg wave)', () => {
  test('wraps one model and returns the leg', async () => {
    const fanoutFn = async (opts) => ({
      wave: { waveId: opts.waveId, status: 'complete', legs: [mkLeg('deepseek', 'chair says hi')] },
      exitCode: 0,
    });
    const { launchSolo } = createLaunchers({ fanoutFn });
    const { leg } = await launchSolo({ model: 'deepseek', prompt: 'p', project: tmp, waveId: 'abc123-ch1' });
    expect(leg.model).toBe('deepseek');
    expect(leg.summary).toBe('chair says hi');
  });

  test('a wave with no legs yields leg null (routing failure surface)', async () => {
    const fanoutFn = async () => ({ wave: { status: 'error', legs: [] }, exitCode: 1 });
    const { launchSolo } = createLaunchers({ fanoutFn });
    const { leg, exitCode } = await launchSolo({ model: 'x', prompt: 'p', project: tmp, waveId: 'w' });
    expect(leg).toBeNull();
    expect(exitCode).toBe(1);
  });

  test('inherits the spec §6 isolation knobs from launchWave (critic/lens/chair legs)', async () => {
    const seen = [];
    const fanoutFn = async (opts) => {
      seen.push(opts);
      return { wave: { waveId: opts.waveId, status: 'complete', legs: [mkLeg('deepseek', 'x')] }, exitCode: 0 };
    };
    const { launchSolo } = createLaunchers({ fanoutFn });
    await launchSolo({ model: 'deepseek', prompt: 'p', project: tmp, waveId: 'abc123-ch1' });
    expect(seen[0].directory).toBe(tmp);
    expect(seen[0].noMcp).toBe(true);
  });

  // v4.8 R5 T4.1 Step 6: launchSolo sets no explicit `seats` key of its own —
  // `{ ...opts }` (src/council/run-launch.js :: launchSolo) is what has to
  // carry it through to launchWave and on to fanoutFn. Proven by EXECUTION here
  // rather than by reading the spread, per the brief.
  test('forwards seats through to the transport via the opts spread (v4.8 R5)', async () => {
    const seen = [];
    const fanoutFn = async (opts) => {
      seen.push(opts);
      return { wave: { waveId: opts.waveId, status: 'complete', legs: [mkLeg('deepseek', 'x')] }, exitCode: 0 };
    };
    const { launchSolo } = createLaunchers({ fanoutFn });
    const seats = [{ id: 'deepseek', alias: 'deepseek', role: 'critic', lens: null, position: 1 }];
    await launchSolo({ model: 'deepseek', prompt: 'p', project: tmp, waveId: 'abc123-c1', seats });
    expect(seen[0].seats).toBe(seats);
  });
});

describe('materializeReviews', () => {
  test('writes review-<modelInput>.md for completed legs, skips dead/empty legs', () => {
    const legs = [
      mkLeg('gemini', 'gemini review text'),
      mkLeg('gpt', '', 'complete'),            // empty summary → skipped
      mkLeg('deepseek', 'x', 'error'),         // dead leg → skipped
    ];
    const out = materializeReviews(tmp, legs);
    expect(out).toHaveLength(1);
    expect(out[0].model).toBe('gemini');
    expect(fs.readFileSync(path.join(tmp, 'review-gemini.md'), 'utf-8')).toBe('gemini review text');
    expect(fs.existsSync(path.join(tmp, 'review-gpt.md'))).toBe(false);
  });

  test('sanitizes provider/model ids in filenames', () => {
    const out = materializeReviews(tmp, [mkLeg('openrouter/deepseek/deepseek-chat', 'text')]);
    expect(path.basename(out[0].file)).toBe('review-openrouter-deepseek-deepseek-chat.md');
  });

  /**
   * #257 — the council's decision, and the ONE gate that makes it.
   *
   * A promoted leg is `complete` and carries text, so every test before this one
   * passes it: the text is the model's own deliberation, promoted to output by
   * conversation-mirror.js because no answer text part ever arrived. Rejecting it
   * HERE is the whole mechanism — run-stages.js's `deadLegs0` is "every leg
   * materializeReviews rejected", so this skip is what routes the seat into the
   * once-only retry, and run-retry.js:186's `usable` set is this same function
   * over the retry wave, so it is also the retry's own heal test.
   *
   * Named mutant PROMOTEDKEPT: delete `if (isPromotedLeg(leg)) { continue; }`
   * from src/council/run-launch.js :: materializeReviews. Red set: the first test
   * below, plus the Stage-1 tripwire in tests/council/run-stages.test.js
   * ('the reviews handed onward carry no promoted leg and no reasoning text').
   */
  test('a complete leg carrying promoted: true is SKIPPED and no review file is written — its text is not a review (#257)', () => {
    const legs = [
      mkLeg('gemini', 'gemini review text'),
      { ...mkLeg('gpt', 'Let me carefully analyze the diff before I answer.'),
        promoted: true, finish: 'stop', usage: { tokens: { reasoning: 40332, output: 1 } } },
    ];
    const out = materializeReviews(tmp, legs);
    expect(out.map(m => m.model)).toEqual(['gemini']);
    expect(out.some(m => m.leg.promoted === true)).toBe(false);
    expect(fs.existsSync(path.join(tmp, 'review-gpt.md'))).toBe(false);
  });

  test('a leg with promoted: false, "true" or 1 is still materialized (the literal-true discipline, #257)', () => {
    const legs = [
      { ...mkLeg('gemini', 'gemini review text'), promoted: false },
      { ...mkLeg('gpt', 'gpt review text'), promoted: 'true' },
      { ...mkLeg('qwen', 'qwen review text'), promoted: 1 },
    ];
    expect(materializeReviews(tmp, legs).map(m => m.model)).toEqual(['gemini', 'gpt', 'qwen']);
  });
});

/**
 * #257 R-X30 — the debate half of the same decision.
 *
 * Round 1 gated the debate PARSE and deliberately KEPT the real leg document, so a
 * promoted defence/re-vote still owns its runStats row and that row carries the cause
 * (`promoted: true`). The consequence the council named in round 2: materializeDebate
 * writes `leg.summary` for every kept leg, so the promoted seat's deliberation landed in
 * `rebuttal-<seat>.md` / `revote-<seat>.md` — a rebuttal deliverable made of reasoning.
 * The reasoning is not lost by skipping: it stays in the leg's own session summary.md
 * and in wave.json.
 *
 * Named mutant DEBATEPROMOTEDMATERIALIZED: delete
 * `if (leg.promoted === true) { continue; }` from
 * src/council/run-launch.js :: materializeDebate. Red set: the first test below, plus the
 * two end-to-end assertions in tests/council/run-debate.test.js (the promoted-defence and
 * promoted-re-vote describes).
 */
describe('materializeDebate', () => {
  const entry = (model, summary, extra) => ({ model, summary, seat: null, ...extra });

  test('a promoted entry writes NO file and is absent from the return — its text is not a rebuttal (#257)', () => {
    const out = materializeDebate(tmp, [
      entry('gemini', 'gemini rebuttal text'),
      entry('gpt', 'Let me think about whether to defend A1 before I answer.', { promoted: true }),
    ], 'rebuttal');
    expect(out.map(m => m.model)).toEqual(['gemini']);
    expect(out.some(m => m.file.includes('gpt'))).toBe(false);
    expect(fs.existsSync(path.join(tmp, 'rebuttal-gpt.md'))).toBe(false);
    // The non-promoted control is BYTE-IDENTICAL to what it was before the skip existed.
    expect(fs.readFileSync(path.join(tmp, 'rebuttal-gemini.md'), 'utf-8')).toBe('gemini rebuttal text');
  });

  test('the same skip applies to the revote prefix — both debate waves share one materializer (#257)', () => {
    const out = materializeDebate(tmp, [
      entry('gpt', 'reasoning that happens to contain a re-vote', { promoted: true }),
      entry('qwen', 'qwen revote text'),
    ], 'revote');
    expect(out.map(m => m.model)).toEqual(['qwen']);
    expect(fs.existsSync(path.join(tmp, 'revote-gpt.md'))).toBe(false);
    expect(fs.readFileSync(path.join(tmp, 'revote-qwen.md'), 'utf-8')).toBe('qwen revote text');
  });

  test('an entry with promoted: false, "true" or 1 is still materialized (the literal-true discipline, #257)', () => {
    const out = materializeDebate(tmp, [
      entry('gemini', 'a', { promoted: false }),
      entry('gpt', 'b', { promoted: 'true' }),
      entry('qwen', 'c', { promoted: 1 }),
    ], 'rebuttal');
    expect(out.map(m => m.model)).toEqual(['gemini', 'gpt', 'qwen']);
    expect(out.map(m => path.basename(m.file)))
      .toEqual(['rebuttal-gemini.md', 'rebuttal-gpt.md', 'rebuttal-qwen.md']);
  });

  test('a bench with no promoted entry is byte-identical — the skip adds nothing to today (spec R6)', () => {
    const seats = buildSeats(['deepseek', 'deepseek'], null, null);
    const out = materializeDebate(tmp, [
      { model: 'deepseek', summary: 'first', seat: seats[0] },
      { model: 'deepseek', summary: 'second', seat: seats[1] },
    ], 'rebuttal');
    expect(out.map(m => path.basename(m.file)))
      .toEqual(['rebuttal-deepseek-1.md', 'rebuttal-deepseek-2.md']);
    expect(fs.readFileSync(out[0].file, 'utf8')).toBe('first');
    expect(fs.readFileSync(out[1].file, 'utf8')).toBe('second');
  });
});

describe('materializeReviews seat naming', () => {
  test('a bound seat names the file via artifactName; twins no longer clobber', () => {
    const seats = buildSeats(['deepseek', 'deepseek'], null, null);
    const legs = [{ modelInput: 'deepseek', status: 'complete', summary: 'first' },
      { modelInput: 'deepseek', status: 'complete', summary: 'second' }];
    const seatOf = new Map([[legs[0], seats[0]], [legs[1], seats[1]]]);
    const out = materializeReviews(tmp, legs, seatOf);
    expect(out.map(m => path.basename(m.file)))
      .toEqual(['review-deepseek-1.md', 'review-deepseek-2.md']);
    expect(fs.readFileSync(out[0].file, 'utf8')).toBe('first');
    expect(fs.readFileSync(out[1].file, 'utf8')).toBe('second');
    expect(out.map(m => m.seat.id)).toEqual(['deepseek#1', 'deepseek#2']);
  });

  test('a unique-alias bench is BYTE-IDENTICAL with or without a seat', () => {
    const seats = buildSeats(['gpt'], null, null);
    const legs = [{ modelInput: 'gpt', status: 'complete', summary: 'r' }];
    const withSeat = materializeReviews(tmp, legs, new Map([[legs[0], seats[0]]]));
    const without = materializeReviews(tmp, legs);
    expect(path.basename(withSeat[0].file)).toBe('review-gpt.md');
    expect(path.basename(without[0].file)).toBe('review-gpt.md');
  });

  test('an unbound (orphan) leg keeps its alias filename and reports seat null', () => {
    const legs = [{ modelInput: 'zzz', status: 'complete', summary: 'r' }];
    const out = materializeReviews(tmp, legs, new Map());
    expect(path.basename(out[0].file)).toBe('review-zzz.md');
    expect(out[0].seat).toBeNull();
  });

  test('a bound but DEAD leg is still rejected — bound does not mean usable', () => {
    const seats = buildSeats(['gpt'], null, null);
    const legs = [{ modelInput: 'gpt', status: 'timeout', summary: 'r' }];
    expect(materializeReviews(tmp, legs, new Map([[legs[0], seats[0]]]))).toEqual([]);
  });
});

describe('retryOfWaveId passthrough (SL-2)', () => {
  test('launchWave forwards retryOfWaveId to the transport when present', async () => {
    const fanoutFn = jest.fn().mockResolvedValue({ wave: { waveId: 'r-s1r1', legs: [] }, exitCode: 0 });
    const { launchWave } = createLaunchers({ fanoutFn });
    await launchWave({ models: ['gpt'], prompt: 'p', project: tmp, waveId: 'r-s1r1',
      retryOfWaveId: 'r-s1' });
    expect(fanoutFn.mock.calls[0][0].retryOfWaveId).toBe('r-s1');
  });

  test('a launch without retryOfWaveId sends NO retryOfWaveId key (byte-identical transport call)', async () => {
    const fanoutFn = jest.fn().mockResolvedValue({ wave: { waveId: 'r-s1', legs: [] }, exitCode: 0 });
    const { launchWave } = createLaunchers({ fanoutFn });
    await launchWave({ models: ['gpt'], prompt: 'p', project: tmp, waveId: 'r-s1' });
    expect('retryOfWaveId' in fanoutFn.mock.calls[0][0]).toBe(false);
  });
});

describe('noOutputBackstopMs passthrough (Task 5, #129)', () => {
  test('forwards a provided noOutputBackstopMs to the transport', async () => {
    const fanoutFn = jest.fn().mockResolvedValue({ wave: { waveId: 'w', legs: [] }, exitCode: 0 });
    const { launchWave } = createLaunchers({ fanoutFn });
    await launchWave({ models: ['gpt'], prompt: 'p', project: tmp, waveId: 'w', noOutputBackstopMs: 240000 });
    expect(fanoutFn.mock.calls[0][0].noOutputBackstopMs).toBe(240000);
  });

  test('forwards an explicit 0 unchanged — 0 is the documented disable hatch', async () => {
    // A truthiness spread-guard would drop this. no-output-backstop.js:13-15
    // exists precisely so an explicit 0 is honoured; createNoOutputBackstop
    // arms only on ms > 0, so 0 means "never arm".
    const fanoutFn = jest.fn().mockResolvedValue({ wave: { waveId: 'w', legs: [] }, exitCode: 0 });
    const { launchWave } = createLaunchers({ fanoutFn });
    await launchWave({ models: ['gpt'], prompt: 'p', project: tmp, waveId: 'w', noOutputBackstopMs: 0 });
    expect(fanoutFn.mock.calls[0][0].noOutputBackstopMs).toBe(0);
  });

  test('omits the key entirely when the caller does not set it', async () => {
    const fanoutFn = jest.fn().mockResolvedValue({ wave: { waveId: 'w', legs: [] }, exitCode: 0 });
    const { launchWave } = createLaunchers({ fanoutFn });
    await launchWave({ models: ['gpt'], prompt: 'p', project: tmp, waveId: 'w' });
    expect('noOutputBackstopMs' in fanoutFn.mock.calls[0][0]).toBe(false);
  });
});

// #307 step 4 Task 13: the prompt's Project line names the folder a leg works in. A leg the engine runs in the copy
// (a seat, or a judge or debate leg running as council-judge) sends `promptProject: COPY_PROJECT_TEXT` to the transport,
// never the copy's path, while its `project` (session folders, wave records) and `directory` stay exactly as before.
// On a run with no copy, a seat working in the live project (a local `--tools` id) sends `promptProject: LIVE_PROJECT_TEXT`.
// Every other leg's transport call carries no `promptProject` key at all, so its system text and records are byte-identical.
describe('the Project line of a leg in the copy (#307 step 4 Task 13)', () => {
  const { COPY_PROJECT_TEXT, LIVE_PROJECT_TEXT } = require('../../src/council/launch-role');
  const three = { 'council-seat': {}, 'council-support': {}, 'council-judge': {} };
  const two = { 'council-seat': {}, 'council-support': {} };
  const launch = async (opts, deps = {}) => {
    const seen = [];
    const fanoutFn = async (o) => { seen.push(o); return { wave: { waveId: o.waveId, status: 'complete', legs: [] }, exitCode: 0 }; };
    const { launchWave } = createLaunchers({ fanoutFn, councilAgents: () => three, treeDir: () => '/copy', ...deps });
    await launchWave({ models: ['gemini'], prompt: 'p', project: tmp, waveId: 'r-x', ...opts });
    return seen[0];
  };

  test('a reading judge is told COPY_PROJECT_TEXT, never the copy path; its project and folder are unchanged', async () => {
    const o = await launch({ role: 'judge', directory: '/copy' });
    expect(o.promptProject).toBe(COPY_PROJECT_TEXT);
    expect(o.promptProject).not.toContain('/copy');
    expect(o.project).toBe(tmp);
    expect(o.directory).toBe('/copy');
  });

  test('a seat on a copy run is told COPY_PROJECT_TEXT, never the copy path', async () => {
    const o = await launch({ role: 'seat', directory: '/copy' });
    expect(o.promptProject).toBe(COPY_PROJECT_TEXT);
    expect(o.promptProject).not.toContain('/copy');
    expect(o.project).toBe(tmp);
  });

  test('a no-tools judge (council-support), a repair and the chair carry no promptProject on a copy run', async () => {
    const noTools = await launch({ role: 'judge', directory: '/copy' }, { councilAgents: () => two });
    const repair = await launch({});
    const chair = await launch({ directory: '/copy' });
    for (const o of [noTools, repair, chair]) {
      expect(Object.prototype.hasOwnProperty.call(o, 'promptProject')).toBe(false);
      expect(o.project).toBe(tmp);
      expect(o.directory).toBe(tmp);
    }
  });

  test('a run with no copy: a --tools seat in the live project is told LIVE_PROJECT_TEXT', async () => {
    const o = await launch({ role: 'seat', directory: '/live' }, { treeDir: () => null });
    expect(Object.prototype.hasOwnProperty.call(o, 'promptProject')).toBe(true);
    expect(o.promptProject).toBe(LIVE_PROJECT_TEXT);
    expect(o.directory).toBe('/live');
    expect(o.project).toBe(tmp);
  });

  test('launchers built without a treeDir getter send no promptProject for a judge', async () => {
    const seen = [];
    const fanoutFn = async (o) => { seen.push(o); return { wave: { waveId: o.waveId, status: 'complete', legs: [] }, exitCode: 0 }; };
    const { launchWave } = createLaunchers({ fanoutFn, councilAgents: () => three });
    await launchWave({ models: ['gemini'], prompt: 'p', project: tmp, directory: '/copy', waveId: 'r-x', role: 'judge' });
    expect(Object.prototype.hasOwnProperty.call(seen[0], 'promptProject')).toBe(false);
  });
});
