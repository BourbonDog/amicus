// tests/council/run-retry-length.test.js
'use strict';

/**
 * #309: which held OUTPUT_LENGTH seats can retry at double the budget
 * (src/council/run-retry-length.js). Reasons are minted with the real formatter.
 */
jest.mock('../../src/council/run-state', () => ({ appendStageWave: jest.fn() }));
const fs = require('fs');
const os = require('os');
const path = require('path');
const runRetry = require('../../src/council/run-retry');
const { budgetInForce, planLengthRetry, ceilingLookup, retryStage1WithLength } = require('../../src/council/run-retry-length');
const { outputLengthSkipClause, LENGTH_RETRY_SKIP } = require('../../src/council/run-retry-gate');
const { buildSeats } = require('../../src/council/seats');
const { formatOutputLengthReason } = require('../../src/utils/output-length');

const reason = () => formatOutputLengthReason({
  tokens: { reasoning: 32000, output: 0 }, budget: null, reasoningOnly: true, ambientFlag: null,
});
const leg = (model) => ({ model, modelInput: model, status: 'error', error: reason() });

describe('#309: budgetInForce', () => {
  test('a configured outputBudget wins', () => {
    expect(budgetInForce({ outputBudget: 48000, ambientOutputTokenFlag: '50000' })).toBe(48000);
  });

  test('a plain ambient flag is used when no budget is set', () => {
    expect(budgetInForce({ outputBudget: null, ambientOutputTokenFlag: '50000' })).toBe(50000);
  });

  test('a non-plain ambient flag falls back to the engine default', () => {
    // Named mutant "AMBIENTRAW": use the ambient string without the plain-integer test.
    expect(budgetInForce({ outputBudget: null, ambientOutputTokenFlag: '64000abc' })).toBe(32000);
  });

  test('no budget and no flag is the engine default', () => {
    expect(budgetInForce({ outputBudget: null, ambientOutputTokenFlag: null })).toBe(32000);
  });

  test('no handle is unknown', () => {
    expect(budgetInForce(null)).toBeNull();
  });
});

describe('#309: planLengthRetry', () => {
  const ceilings = { none: null, eq: 32000, over: 32001, low: 16000 };
  const ceilingOf = (l) => ceilings[l.model];

  test('doubles the budget in force and splits eligible from held', () => {
    // Named mutant "CEILINGGTE": `>=` in place of `>` in the eligibility test.
    const legs = ['none', 'eq', 'over', 'low'].map(leg);
    const plan = planLengthRetry({ heldLegs: legs, inForce: 32000, ceilingOf });
    expect(plan.budget).toBe(64000);
    expect(plan.eligible.map((l) => l.model)).toEqual(['none', 'over']);
    expect(plan.held.get(legs[1])).toBe('at-ceiling');
    expect(plan.held.get(legs[3])).toBe('at-ceiling');
    expect(plan.held.size).toBe(2);
  });

  test('an unknown budget holds every leg as budget-unknown', () => {
    const legs = ['none', 'over'].map(leg);
    const plan = planLengthRetry({ heldLegs: legs, inForce: null, ceilingOf });
    expect(plan.budget).toBeNull();
    expect(plan.eligible).toEqual([]);
    expect(legs.map((l) => plan.held.get(l))).toEqual(['budget-unknown', 'budget-unknown']);
  });
});

describe('#309: ceilingLookup', () => {
  test('returns null for every leg when the catalog read throws', () => {
    jest.resetModules();
    jest.doMock('../../src/utils/model-catalog', () => ({ readCache: () => { throw new Error('disk'); } }));
    const { ceilingLookup: fresh } = require('../../src/council/run-retry-length');
    expect(fresh()(leg('anthropic/claude-x'))).toBeNull();
    jest.dontMock('../../src/utils/model-catalog');
    jest.resetModules();
  });

  test('reads a known model ceiling from the catalog', () => {
    jest.resetModules();
    jest.doMock('../../src/utils/model-catalog', () => ({
      readCache: () => ({ models: [{ id: 'p/m', contextLength: 100000, maxOutputTokens: 16000 }] }),
    }));
    const { ceilingLookup: fresh } = require('../../src/council/run-retry-length');
    const of = fresh();
    expect(of(leg('p/m'))).toBe(16000);
    expect(of(leg('p/unknown'))).toBeNull();
    jest.dontMock('../../src/utils/model-catalog');
    jest.resetModules();
  });

  test('is exported as a function', () => {
    expect(typeof ceilingLookup).toBe('function');
  });
});

// ---- #309: the length pass, wired (retryStage1WithLength) -----------------------------------------
//
// Driven with fake launchers that record every call. The hermetic catalog (tests/setup) is empty,
// so every ceiling is unknown and a held leg is ELIGIBLE unless a test writes a catalog row.
// Reasons are minted with the real formatter, never pasted.
describe('#309: retryStage1WithLength', () => {
  const dirs = [];
  afterAll(() => { for (const d of dirs) { fs.rmSync(d, { recursive: true, force: true }); } });
  const DEFAULT_HANDLE = { outputBudget: null, ambientOutputTokenFlag: null }; // 32000 in force
  const FIRST = formatOutputLengthReason({ tokens: { reasoning: 32000, output: 0 },
    budget: null, reasoningOnly: true, ambientFlag: null });
  const AGAIN = formatOutputLengthReason({ tokens: { reasoning: 64000, output: 0 },
    budget: 64000, reasoningOnly: true, ambientFlag: null });
  const COUNTS = { reviewed: 1, total: 2 };

  // A first-attempt leg, engine-shaped: `model` is the resolved route id, `modelInput` the alias.
  const firstLeg = (alias, slot, error, extra = {}) => ({ model: `test/${alias}`, modelInput: alias,
    status: 'error', error, taskId: `r1-s1-${slot}`, waveId: 'r1-s1', ...extra });
  const okLeg = (alias, waveId, slot) => ({ model: `test/${alias}`, modelInput: alias, status: 'complete',
    summary: `review by ${alias}`, taskId: `${waveId}-${slot}`, waveId });

  // `reply(opts)` answers each launch with the legs it returns (default: none).
  function ctxOf({ models = ['a', 'b'], critic = null, server = DEFAULT_HANDLE, overBudget = () => false,
    reply = () => [], exitCode = () => 0 } = {}) {
    const runDir = fs.mkdtempSync(path.join(os.tmpdir(), 'len309-'));
    dirs.push(runDir);
    const notes = [];
    const o = { runId: 'r1', runDir, models, critic, lenses: null, briefing: 'B', date: 'D',
      timeout: 5, gateway: undefined, noValidateModel: false, noCostGate: false, councilName: null,
      fallback: null, catalog: null };
    o.seats = buildSeats(o.models, o.critic, o.lenses);
    o.criticSeat = (o.seats.find((s) => s.alias === critic) || {}).id || null;
    const launch = async (opts) => ({ wave: { waveId: opts.waveId, legs: reply(opts) }, exitCode: exitCode(opts) });
    return { o, launchers: { launchWave: jest.fn(launch), launchSolo: jest.fn(launch) },
      degrade: { note: (n) => notes.push(n) }, addWave: jest.fn(), overBudget: jest.fn(overBudget),
      engineServer: jest.fn(() => server), _notes: notes };
  }
  const heals = (ctx) => ctx._notes.filter((n) => n.channel === 'stage1-retry' && n.kind === 'heal');

  test('a held bench seat is relaunched once with outputBudget 64000 on wave -s1o1 and heals', async () => {
    const held = firstLeg('a', 1, FIRST);
    const ctx = ctxOf({ reply: (opts) => [okLeg('a', opts.waveId, 1)] });
    const out = await retryStage1WithLength(ctx, { deadWaves: [], deadLegs: [held], counts: COUNTS });
    expect(ctx.launchers.launchWave).toHaveBeenCalledTimes(1);
    const call = ctx.launchers.launchWave.mock.calls[0][0];
    expect(call).toMatchObject({ waveId: 'r1-s1o1', retryOfWaveId: 'r1-s1', models: ['a'], outputBudget: 64000 });
    expect(heals(ctx)).toHaveLength(1);
    expect(heals(ctx)[0].why.endsWith('and was relaunched once at 64000 output tokens')).toBe(true);
    // The heal's machine surface carries the budget the retry ran at.
    expect(heals(ctx)[0].data.outputBudget).toBe(64000);
    expect(out.recoveredLegs.map((l) => [l.modelInput, l.waveId])).toEqual([['a', 'r1-s1o1']]);
    expect(out.skippedDeadLegs).not.toContain(held);
    expect(out.lengthHeld.size).toBe(0);
    expect(out.aborted).toBeNull();
  });

  test('a held critic is relaunched once as a solo with outputBudget 64000 on wave -c1o1 and heals', async () => {
    // Named mutant "SOLONOBUDGET" (the derived launchSolo passes opts through unchanged): this reds.
    const held = { ...firstLeg('crit', 1, FIRST), taskId: 'r1-c1-1', waveId: 'r1-c1' };
    const ctx = ctxOf({ models: ['a', 'crit'], critic: 'crit', reply: (opts) => [okLeg('crit', opts.waveId, 1)] });
    const out = await retryStage1WithLength(ctx, { deadWaves: [], deadLegs: [held], counts: COUNTS });
    expect(ctx.launchers.launchWave).not.toHaveBeenCalled();
    expect(ctx.launchers.launchSolo).toHaveBeenCalledTimes(1);
    expect(ctx.launchers.launchSolo.mock.calls[0][0]).toMatchObject({ waveId: 'r1-c1o1',
      retryOfWaveId: 'r1-c1', model: 'crit', outputBudget: 64000 });
    expect(out.recoveredLegs.map((l) => l.waveId)).toEqual(['r1-c1o1']);
  });

  test('no handle: nothing is launched and the leg stays skipped as budget-unknown', async () => {
    const held = firstLeg('a', 1, FIRST);
    const ctx = ctxOf({ server: null, reply: (opts) => [okLeg('a', opts.waveId, 1)] });
    const out = await retryStage1WithLength(ctx, { deadWaves: [], deadLegs: [held], counts: COUNTS });
    expect(ctx.launchers.launchWave).not.toHaveBeenCalled();
    expect(out.skippedDeadLegs).toEqual([held]);
    expect(out.lengthHeld.get(held)).toBe('budget-unknown');
    expect(outputLengthSkipClause(held, out.lengthHeld)).toBe(LENGTH_RETRY_SKIP['budget-unknown']);
  });

  test('at the ceiling: nothing is launched and the leg stays skipped as at-ceiling', async () => {
    // The catalog row is keyed on the ROUTE id (`test/a`), the leg's `model`, never its alias.
    const catalog = path.join(process.env.AMICUS_CONFIG_DIR, 'model-catalog.json');
    fs.writeFileSync(catalog, JSON.stringify({ fetchedAt: Date.now(),
      models: [{ id: 'test/a', contextLength: 200000, maxOutputTokens: 32000 }] }));
    try {
      const held = firstLeg('a', 1, FIRST);
      const ctx = ctxOf({ reply: (opts) => [okLeg('a', opts.waveId, 1)] });
      const out = await retryStage1WithLength(ctx, { deadWaves: [], deadLegs: [held], counts: COUNTS });
      expect(ctx.launchers.launchWave).not.toHaveBeenCalled();
      expect(out.skippedDeadLegs).toEqual([held]);
      expect(out.lengthHeld.get(held)).toBe('at-ceiling');
      expect(outputLengthSkipClause(held, out.lengthHeld)).toBe(LENGTH_RETRY_SKIP['at-ceiling']);
    } finally {
      fs.rmSync(catalog, { force: true });
    }
  });

  test('an ordinary loss and a held loss in one run launch -s1r1 and -s1o1, each once', async () => {
    const held = firstLeg('a', 1, FIRST);
    const boom = firstLeg('b', 2, 'boom');
    const ctx = ctxOf({ reply: (opts) => [okLeg(opts.models[0], opts.waveId, 1)] });
    const out = await retryStage1WithLength(ctx, { deadWaves: [], deadLegs: [held, boom], counts: COUNTS });
    const calls = ctx.launchers.launchWave.mock.calls.map((c) => c[0]);
    expect(calls.map((c) => [c.waveId, c.models])).toEqual([['r1-s1r1', ['b']], ['r1-s1o1', ['a']]]);
    expect('outputBudget' in calls[0]).toBe(false); // the ordinary retry rides the run's engine
    expect(calls[1].outputBudget).toBe(64000);
    // The ordinary heal carries no budget; the length heal does.
    const byseat = new Map(heals(ctx).map((n) => [n.data.seat, n]));
    expect('outputBudget' in byseat.get('b').data).toBe(false);
    expect(byseat.get('b').why.endsWith('and was relaunched once')).toBe(true);
    expect(byseat.get('a').data.outputBudget).toBe(64000);
    // Each seat in exactly one of recovered / still-dead / skipped.
    const where = (alias) => [
      out.recoveredLegs.filter((l) => l.modelInput === alias).length,
      out.stillDeadLegs.filter((l) => l.modelInput === alias).length,
      out.skippedDeadLegs.filter((l) => l.modelInput === alias).length];
    expect(where('a')).toEqual([1, 0, 0]);
    expect(where('b')).toEqual([1, 0, 0]);
    expect(out.stillDeadNotes).toEqual([]);
  });

  test('a length retry that dies OUTPUT_LENGTH again is one still-dead seat and no third launch', async () => {
    const ctx = ctxOf({ reply: (opts) => (opts.waveId === 'r1-s1'
      ? [firstLeg('a', 1, FIRST)]
      : [{ ...firstLeg('a', 1, AGAIN), taskId: `${opts.waveId}-1`, waveId: opts.waveId }]) });
    // Stage 1's own launch of the seat: the first of its two launches.
    const stage1 = await ctx.launchers.launchWave({ waveId: 'r1-s1', models: ['a'] });
    const held = stage1.wave.legs[0];
    const out = await retryStage1WithLength(ctx, { deadWaves: [], deadLegs: [held], counts: COUNTS });
    // Named mutant "LENGTHLOOP", stillDeadRetryLegs form (feed the second pass's dead retry legs into
    // another pass): a third launch. Its skippedDeadLegs form is killed by the over-budget test below.
    const forA = ctx.launchers.launchWave.mock.calls.filter((c) => c[0].models.includes('a'));
    expect(forA.map((c) => c[0].waveId)).toEqual(['r1-s1', 'r1-s1o1']);
    expect(out.stillDeadNotes).toHaveLength(1);
    // The NOTE names the retry's own death, at the budget it ran at (run-retry-notes.js ::
    // retryLegStillDeadNote's `retryCause`): prose and machine surface both.
    expect(out.stillDeadNotes[0].why).toContain('outputBudget is 64000');
    expect(out.stillDeadNotes[0].data.reason).toBe(AGAIN);
    // ...and the FIRST attempt's cause, at the budget IT ran at, rides the same prose (the note
    // renders both reasons; #309 final review F4). FIRST ran on the engine default.
    expect(out.stillDeadNotes[0].why).toContain('outputBudget is unset');
    expect(out.stillDeadNotes[0].why.indexOf('outputBudget is unset'))
      .toBeLessThan(out.stillDeadNotes[0].why.indexOf('outputBudget is 64000'));
    expect(out.stillDeadRetryLegs).toHaveLength(1);
    expect(out.stillDeadLegs).toEqual([held]);
    expect(out.recoveredLegs).toEqual([]);
    expect(out.skippedDeadLegs).toEqual([]);
    expect(heals(ctx)).toEqual([]);
  });

  test('twins: only the held twin is relaunched', async () => {
    const ctx = ctxOf({ models: ['deepseek', 'deepseek'], reply: (opts) => [okLeg('deepseek', opts.waveId, 1)] });
    const [seat1, seat2] = ctx.o.seats;
    const good = okLeg('deepseek', 'r1-s1', 1);
    const held = firstLeg('deepseek', 2, FIRST);
    const seatOf = new Map([[good, seat1], [held, seat2]]);
    const goodBefore = JSON.stringify(good);
    const out = await retryStage1WithLength(ctx, { deadWaves: [], deadLegs: [held], seatOf, counts: COUNTS });
    expect(ctx.launchers.launchWave).toHaveBeenCalledTimes(1);
    expect(ctx.launchers.launchWave.mock.calls[0][0].models).toEqual(['deepseek']);
    expect(out.recoveredLegs).toHaveLength(1);
    expect(out.seatOf.get(out.recoveredLegs[0]).id).toBe('deepseek#2');
    expect(heals(ctx)[0].data.firstFailure.seatId).toBe('deepseek#2');
    // The complete twin is untouched (#309 final review F4): not relaunched (one launch, one model,
    // its recovered leg bound to seat 2), not superseded or skipped (in no retry array), never
    // counted as attempted, and still bound to its own seat. Named mutant "TWINBOTHRELAUNCHED"
    // (pass `deadLegs: [good, held]`): reds this test.
    for (const arr of [out.recoveredLegs, out.stillDeadLegs, out.skippedDeadLegs, out.stillDeadRetryLegs]) {
      expect(arr).not.toContain(good);
    }
    expect(out.seatOf.has(good)).toBe(false);
    expect([...out.seatOf.values()].map((s) => s.id)).not.toContain('deepseek#1');
    expect(out.attemptedSeats.has('deepseek#1')).toBe(false);
    expect(seatOf.get(good)).toBe(seat1);
    expect(JSON.stringify(good)).toBe(goodBefore);
  });

  test('over budget: the second pass skips, and the clause is the over-budget one', async () => {
    // The first pass never asks the cost gate about a held leg (its zero-model unit is skipped
    // first), so the one consultation is the length unit's, in the second pass.
    const held = firstLeg('a', 1, FIRST);
    const ctx = ctxOf({ overBudget: () => true, reply: (opts) => [okLeg('a', opts.waveId, 1)] });
    const out = await retryStage1WithLength(ctx, { deadWaves: [], deadLegs: [held], counts: COUNTS });
    // Named mutant "LENGTHLOOP", skippedDeadLegs form: a third pass asks the cost gate again.
    expect(ctx.overBudget).toHaveBeenCalledTimes(1);
    expect(ctx.launchers.launchWave).not.toHaveBeenCalled();
    expect(out.skippedDeadLegs).toEqual([held]);
    expect(out.lengthHeld.has(held)).toBe(false);
    expect(outputLengthSkipClause(held, out.lengthHeld)).toBe(LENGTH_RETRY_SKIP['over-budget']);
  });

  test('no held legs: the first pass is returned and no second pass runs', async () => {
    // Named mutant "ALWAYSSECOND" (delete the no-held early return): the engine handle is read.
    const spy = jest.spyOn(runRetry, 'retryStage1Losses');
    try {
      const boom = firstLeg('b', 2, 'boom');
      const ctx = ctxOf({ reply: (opts) => [okLeg('b', opts.waveId, 1)] });
      const out = await retryStage1WithLength(ctx, { deadWaves: [], deadLegs: [boom], counts: COUNTS });
      expect(spy).toHaveBeenCalledTimes(1);
      expect(ctx.engineServer).not.toHaveBeenCalled();
      expect(ctx.launchers.launchWave).toHaveBeenCalledTimes(1);
      expect(out.recoveredLegs.map((l) => l.modelInput)).toEqual(['b']);
      expect(out.lengthHeld.size).toBe(0);
    } finally {
      spy.mockRestore();
    }
  });

  test('an abort in the first pass returns at once', async () => {
    const held = firstLeg('a', 1, FIRST);
    const boom = firstLeg('b', 2, 'boom');
    const ctx = ctxOf({ exitCode: () => 130, reply: () => [] });
    const out = await retryStage1WithLength(ctx, { deadWaves: [], deadLegs: [held, boom], counts: COUNTS });
    expect(out.aborted).toBe(130);
    expect(ctx.launchers.launchWave).toHaveBeenCalledTimes(1);
    expect(ctx.launchers.launchWave.mock.calls[0][0].waveId).toBe('r1-s1r1');
    expect(ctx.engineServer).not.toHaveBeenCalled();
    expect(out.lengthHeld.size).toBe(0);
  });
});
