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
  const ceilings = { none: null, dbl: 64000, short: 63999, over: 32001, eq: 32000, low: 16000 };
  const ceilingOf = (l) => ceilings[l.model];

  test('doubles the budget in force and splits eligible from held by headroom', () => {
    const legs = ['none', 'dbl', 'short', 'over', 'eq', 'low'].map(leg);
    const plan = planLengthRetry({ heldLegs: legs, inForce: 32000, ceilingOf });
    expect(plan.budget).toBe(64000);
    // Named mutant "HEADROOMGT": `>` in place of `>=` (a ceiling of exactly double is held): 'dbl' drops out.
    expect(plan.eligible.map((l) => l.model)).toEqual(['none', 'dbl']);
    // Owner ruling 2026-12-05: a known ceiling under double the budget is held, never launched clamped.
    expect(plan.held.get(legs[2])).toBe('no-headroom');
    expect(plan.held.get(legs[3])).toBe('no-headroom');
    // Named mutant "CEILINGGTE": `<` in place of `<=` (a ceiling equal to the budget reads 'no-headroom').
    expect(plan.held.get(legs[4])).toBe('at-ceiling');
    expect(plan.held.get(legs[5])).toBe('at-ceiling');
    expect(plan.held.size).toBe(4);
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
  function ctxOf({ models = ['a', 'b'], critic = null, lenses = null, server = DEFAULT_HANDLE, overBudget = () => false,
    reply = () => [], exitCode = () => 0, lengthEngine } = {}) {
    const runDir = fs.mkdtempSync(path.join(os.tmpdir(), 'len309-'));
    dirs.push(runDir);
    const notes = [];
    const o = { runId: 'r1', runDir, models, critic, lenses, briefing: 'B', date: 'D',
      timeout: 5, gateway: undefined, noValidateModel: false, noCostGate: false, councilName: null,
      fallback: null, catalog: null };
    o.seats = buildSeats(o.models, o.critic, o.lenses);
    o.criticSeat = (o.seats.find((s) => s.alias === critic) || {}).id || null;
    const launch = async (opts) => ({ wave: { waveId: opts.waveId, legs: reply(opts) }, exitCode: exitCode(opts) });
    return { o, launchers: { launchWave: jest.fn(launch), launchSolo: jest.fn(launch) },
      degrade: { note: (n) => notes.push(n) }, addWave: jest.fn(), overBudget: jest.fn(overBudget),
      engineServer: jest.fn(() => server), _notes: notes, ...(lengthEngine ? { lengthEngine } : {}) };
  }
  const heals = (ctx) => ctx._notes.filter((n) => n.channel === 'stage1-retry' && n.kind === 'heal');

  test('a held bench seat is relaunched once with outputBudget 64000 on wave -s1o1 and heals', async () => {
    const held = firstLeg('a', 1, FIRST);
    const ctx = ctxOf({ reply: (opts) => [okLeg('a', opts.waveId, 1)] });
    const out = await retryStage1WithLength(ctx, { deadWaves: [], deadLegs: [held], counts: COUNTS });
    expect(ctx.launchers.launchWave).toHaveBeenCalledTimes(1);
    const call = ctx.launchers.launchWave.mock.calls[0][0];
    expect(call).toMatchObject({ waveId: 'r1-s1o1', retryOfWaveId: 'r1-s1', models: ['a'], outputBudget: 64000 });
    // GREEN-at-HEAD: a ctx with no `lengthEngine` (injected launchers) sends no `engine` key.
    expect(call).not.toHaveProperty('engine');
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

  test('a seat whose ceiling is inForce + 1 is not launched, stays skipped, and carries the no-headroom clause', async () => {
    const catalog = path.join(process.env.AMICUS_CONFIG_DIR, 'model-catalog.json');
    fs.writeFileSync(catalog, JSON.stringify({ fetchedAt: Date.now(),
      models: [{ id: 'test/a', contextLength: 200000, maxOutputTokens: 32001 }] }));
    try {
      const held = firstLeg('a', 1, FIRST);
      const ctx = ctxOf({ reply: (opts) => [okLeg('a', opts.waveId, 1)] });
      const out = await retryStage1WithLength(ctx, { deadWaves: [], deadLegs: [held], counts: COUNTS });
      expect(ctx.launchers.launchWave).not.toHaveBeenCalled();
      expect(out.skippedDeadLegs).toEqual([held]);
      expect(out.lengthHeld.get(held)).toBe('no-headroom');
      expect(outputLengthSkipClause(held, out.lengthHeld)).toBe(LENGTH_RETRY_SKIP['no-headroom']);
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

  test('over budget: the length pass does not start, and the clause is the over-budget one', async () => {
    // The first pass never asks the cost gate about a held leg (its zero-model unit is skipped
    // first). This ctx has no `lengthEngine`, so the one consultation is now the pre-acquire check
    // in retryStage1WithLength (F2), not the second pass's; the second pass never starts.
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

  // #309 follow-up (owner ruling 2026-12-05): the reserve gate is consulted INSIDE the launch
  // (sidecar/fanout-budget.js :: preflightBudget, estimating at the doubled budget), so "--max-cost
  // has no room" usually shows up as a refused launch, not as ctx.overBudget(). The launcher's
  // return is fanout's failPre shape: no wave, exit 1, a BUDGET_EXCEEDED errorDoc.
  const REFUSED = { wave: null, exitCode: 1,
    errorDoc: { code: 'BUDGET_EXCEEDED', message: 'Error: budget gate refused the wave' } };

  test('a length unit refused by the cost gate is skipped like over-budget: no retry leg, never "ran"', async () => {
    // Named mutant "REFUSEDASRAN" (run-retry.js: delete the lengthRetryRefused line): the seat is
    // reported as a retry whose wave produced no legs, attempted, still dead — every line below reds.
    const held = firstLeg('a', 1, FIRST);
    const ctx = ctxOf();
    ctx.launchers.launchWave.mockImplementation(async () => REFUSED);
    const out = await retryStage1WithLength(ctx, { deadWaves: [], deadLegs: [held], counts: COUNTS });
    expect(ctx.launchers.launchWave).toHaveBeenCalledTimes(1);
    expect(ctx.launchers.launchWave.mock.calls[0][0]).toMatchObject({ waveId: 'r1-s1o1', outputBudget: 64000 });
    expect(out.skippedDeadLegs).toEqual([held]);
    expect(out.stillDeadLegs).toEqual([]);
    expect(out.stillDeadNotes).toEqual([]);
    expect(out.stillDeadRetryLegs).toEqual([]);
    expect(out.recoveredLegs).toEqual([]);
    expect(out.attemptedSeats.size).toBe(0);
    expect(out.lengthHeld.has(held)).toBe(false);
    expect(outputLengthSkipClause(held, out.lengthHeld)).toBe(LENGTH_RETRY_SKIP['over-budget']);
    expect(heals(ctx)).toEqual([]);
  });

  test('GREEN-at-HEAD: an ordinary r1 unit refused the same way is reported exactly as today', async () => {
    // Named mutant "REFUSALEVERYPASS" (run-retry-gate.js :: lengthRetryRefused without its
    // `o.lengthRetry` test): the ordinary refusal is skipped too, and this test reds.
    const boom = firstLeg('b', 2, 'boom');
    const ctx = ctxOf();
    ctx.launchers.launchWave.mockImplementation(async () => REFUSED);
    const out = await retryStage1WithLength(ctx, { deadWaves: [], deadLegs: [boom], counts: COUNTS });
    expect(ctx.launchers.launchWave.mock.calls.map((c) => c[0].waveId)).toEqual(['r1-s1r1']);
    expect(out.skippedDeadLegs).toEqual([]);
    expect(out.stillDeadLegs).toEqual([boom]);
    expect(out.attemptedSeats.has('b')).toBe(true);
    expect(out.stillDeadNotes).toHaveLength(1);
    expect(out.stillDeadNotes[0].why).toBe("the leg ended 'error': boom with no usable output; "
      + 'its once-only retry wave produced no legs');
    expect(out.stillDeadNotes[0].data).toEqual({ seat: 'b', seatId: null, status: 'error', reason: 'boom',
      retryWaveId: 'r1-s1r1' });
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

  // ---- #309 owner ruling 2026-12-05: the pass runs on ONE verified engine (ctx.lengthEngine) ----
  const ENGINE = { serverClient: { tag: 'retry-client' }, server: { tag: 'retry-server' } };
  const granted = () => {
    const release = jest.fn(async () => {});
    return { release, lengthEngine: jest.fn(async () => ({ engine: ENGINE, release })) };
  };

  test('every launch of the pass (bench wave, critic solo) carries the engine and the budget; ONE acquire, ONE release after', async () => {
    // Named mutants "ENGINEPERUNIT" (acquire inside the derived launcher: two acquires here) and
    // "NORELEASE" (drop the release: zero calls).
    const heldA = firstLeg('a', 1, FIRST);
    const heldCrit = { ...firstLeg('crit', 1, FIRST), taskId: 'r1-c1-1', waveId: 'r1-c1' };
    const { release, lengthEngine } = granted();
    const order = [];
    release.mockImplementation(async () => { order.push('release'); });
    const ctx = ctxOf({ models: ['a', 'b', 'crit'], critic: 'crit', lengthEngine,
      reply: (opts) => { order.push(opts.waveId); return [okLeg(opts.model || opts.models[0], opts.waveId, 1)]; } });
    const out = await retryStage1WithLength(ctx, { deadWaves: [], deadLegs: [heldA, heldCrit], counts: COUNTS });
    expect(lengthEngine).toHaveBeenCalledTimes(1);
    expect(lengthEngine).toHaveBeenCalledWith(64000);
    const wave = ctx.launchers.launchWave.mock.calls.map((c) => c[0]);
    const solo = ctx.launchers.launchSolo.mock.calls.map((c) => c[0]);
    expect(wave.map((c) => c.waveId)).toEqual(['r1-s1o1']);
    expect(solo.map((c) => c.waveId)).toEqual(['r1-c1o1']);
    for (const call of [...wave, ...solo]) {
      expect(call.engine).toBe(ENGINE);
      expect(call.outputBudget).toBe(64000);
    }
    expect(release).toHaveBeenCalledTimes(1);
    expect(order[order.length - 1]).toBe('release');
    expect(out.recoveredLegs).toHaveLength(2);
    expect(out.lengthHeld.size).toBe(0);
  });

  test('a lens solo of the pass carries the engine and the budget', async () => {
    const held = { ...firstLeg('m1', 1, FIRST), taskId: 'r1-l1-1', waveId: 'r1-l1' };
    const { release, lengthEngine } = granted();
    const ctx = ctxOf({ models: ['m1', 'm2'], lenses: ['security', 'perf'], lengthEngine,
      reply: (opts) => [okLeg('m1', opts.waveId, 1)] });
    await retryStage1WithLength(ctx, { deadWaves: [], deadLegs: [held], counts: COUNTS });
    expect(ctx.launchers.launchWave).not.toHaveBeenCalled();
    expect(ctx.launchers.launchSolo).toHaveBeenCalledTimes(1);
    expect(ctx.launchers.launchSolo.mock.calls[0][0]).toMatchObject({ waveId: 'r1-l1o1', engine: ENGINE, outputBudget: 64000 });
    expect(release).toHaveBeenCalledTimes(1);
  });

  test('the engine is released when the second pass throws', async () => {
    const held = firstLeg('a', 1, FIRST);
    const { release, lengthEngine } = granted();
    const ctx = ctxOf({ lengthEngine, reply: () => { throw new Error('transport blew up'); } });
    await expect(retryStage1WithLength(ctx, { deadWaves: [], deadLegs: [held], counts: COUNTS }))
      .rejects.toThrow('transport blew up');
    expect(release).toHaveBeenCalledTimes(1);
  });

  test('the engine is released when the second pass reports aborted', async () => {
    const held = firstLeg('a', 1, FIRST);
    const { release, lengthEngine } = granted();
    const ctx = ctxOf({ lengthEngine, exitCode: (opts) => (opts.waveId === 'r1-s1o1' ? 130 : 0) });
    const out = await retryStage1WithLength(ctx, { deadWaves: [], deadLegs: [held], counts: COUNTS });
    expect(out.aborted).toBe(130);
    expect(release).toHaveBeenCalledTimes(1);
  });

  test('no held legs: the engine is never acquired', async () => {
    const boom = firstLeg('b', 2, 'boom');
    const { lengthEngine } = granted();
    const ctx = ctxOf({ lengthEngine, reply: (opts) => [okLeg('b', opts.waveId, 1)] });
    await retryStage1WithLength(ctx, { deadWaves: [], deadLegs: [boom], counts: COUNTS });
    expect(lengthEngine).not.toHaveBeenCalled();
  });

  test.each(['engine-unverified', 'engine-failed'])('a refused engine (%s) launches nothing; every eligible leg is held with that key and announced once', async (key) => {
    // Named mutant "REFUSEDLAUNCHES": launch anyway after a refusal.
    const heldA = firstLeg('a', 1, FIRST);
    const heldB = firstLeg('b', 2, FIRST);
    const lengthEngine = jest.fn(async () => ({ refused: key, detail: `detail of ${key}` }));
    const ctx = ctxOf({ lengthEngine, reply: (opts) => [okLeg(opts.models[0], opts.waveId, 1)] });
    const out = await retryStage1WithLength(ctx, { deadWaves: [], deadLegs: [heldA, heldB], counts: COUNTS });
    expect(ctx.launchers.launchWave).not.toHaveBeenCalled();
    expect(ctx.launchers.launchSolo).not.toHaveBeenCalled();
    expect(out.skippedDeadLegs).toEqual([heldA, heldB]);
    for (const l of [heldA, heldB]) {
      expect(out.lengthHeld.get(l)).toBe(key);
      expect(outputLengthSkipClause(l, out.lengthHeld)).toBe(LENGTH_RETRY_SKIP[key]);
    }
    expect(out.recoveredLegs).toEqual([]);
    // The detail is BUILT here and emitted by the caller (run-stages.js), like every other Stage-1
    // retry degrade: the retry modules emit heals only.
    expect(ctx._notes).toEqual([]);
    const note = out.lengthEngineNote;
    expect(note).toMatchObject({ channel: 'stage1-retry', kind: 'degrade' });
    expect(note.why).toContain(`detail of ${key}`);
    expect(note.data).toEqual({ reason: key, detail: `detail of ${key}`, outputBudget: 64000, seats: ['a', 'b'] });
    // It is a well-formed degrade record (utils/degrade.js :: makeDegrade throws otherwise).
    expect(() => require('../../src/utils/degrade').makeDegrade(note)).not.toThrow();
  });

  test('a granted engine and a ctx with no lengthEngine build no engine note', async () => {
    const held = firstLeg('a', 1, FIRST);
    const { lengthEngine } = granted();
    const withEngine = await retryStage1WithLength(ctxOf({ lengthEngine, reply: (opts) => [okLeg('a', opts.waveId, 1)] }),
      { deadWaves: [], deadLegs: [held], counts: COUNTS });
    expect(withEngine.lengthEngineNote).toBeNull();
    const without = await retryStage1WithLength(ctxOf({ reply: (opts) => [okLeg('a', opts.waveId, 1)] }),
      { deadWaves: [], deadLegs: [firstLeg('a', 1, FIRST)], counts: COUNTS });
    expect(without.lengthEngineNote).toBeNull();
  });

  test('F1: a refusal detail of 5000 characters with newlines and controls reaches the prose as one bounded line; data.detail is raw', async () => {
    // Named mutant "DETAILUNBOUNDED" (interpolate got.detail raw into `why`): this reds.
    const ctl = String.fromCharCode(0, 7, 27);
    const raw = `START${ctl}
line two
` + 'x'.repeat(5000);
    const lengthEngine = jest.fn(async () => ({ refused: 'engine-failed', detail: raw }));
    const out = await retryStage1WithLength(ctxOf({ lengthEngine }),
      { deadWaves: [], deadLegs: [firstLeg('a', 1, FIRST)], counts: COUNTS });
    const { why, data } = out.lengthEngineNote;
    expect([...why].every((c) => c.charCodeAt(0) >= 32)).toBe(true);
    expect(why.length).toBeLessThan(1000);
    expect(why).toContain('START');
    expect(data.detail).toBe(raw);
  });

  test('F1: a refusal with no detail reads as a fixed phrase, never undefined', async () => {
    const lengthEngine = jest.fn(async () => ({ refused: 'engine-unverified' }));
    const out = await retryStage1WithLength(ctxOf({ lengthEngine }),
      { deadWaves: [], deadLegs: [firstLeg('a', 1, FIRST)], counts: COUNTS });
    expect(out.lengthEngineNote.why).not.toContain('undefined');
    expect(out.lengthEngineNote.data.detail).toBeNull();
  });

  test('F2: a run already over --max-cost acquires no engine, launches nothing, and reads as over-budget', async () => {
    // Named mutant "ENGINEBEFOREBUDGET" (delete the pre-acquire overBudget line): the spy is called.
    const held = firstLeg('a', 1, FIRST);
    const { lengthEngine } = granted();
    const ctx = ctxOf({ lengthEngine, overBudget: () => true });
    const out = await retryStage1WithLength(ctx, { deadWaves: [], deadLegs: [held], counts: COUNTS });
    expect(lengthEngine).not.toHaveBeenCalled();
    expect(ctx.launchers.launchWave).not.toHaveBeenCalled();
    expect(ctx.launchers.launchSolo).not.toHaveBeenCalled();
    expect(out.skippedDeadLegs).toEqual([held]);
    expect(out.lengthHeld.has(held)).toBe(false);
    expect(outputLengthSkipClause(held, out.lengthHeld)).toBe(LENGTH_RETRY_SKIP['over-budget']);
  });

  test('F2 GREEN-at-HEAD: not over budget, the engine is acquired once', async () => {
    const { lengthEngine } = granted();
    const ctx = ctxOf({ lengthEngine, reply: (opts) => [okLeg('a', opts.waveId, 1)] });
    await retryStage1WithLength(ctx, { deadWaves: [], deadLegs: [firstLeg('a', 1, FIRST)], counts: COUNTS });
    expect(lengthEngine).toHaveBeenCalledTimes(1);
  });

  test('a refused engine keeps the legs the plan already held under their own key', async () => {
    const catalog = path.join(process.env.AMICUS_CONFIG_DIR, 'model-catalog.json');
    fs.writeFileSync(catalog, JSON.stringify({ fetchedAt: Date.now(),
      models: [{ id: 'test/a', contextLength: 200000, maxOutputTokens: 32000 }] }));
    try {
      const heldA = firstLeg('a', 1, FIRST); // at its ceiling
      const heldB = firstLeg('b', 2, FIRST); // eligible
      const lengthEngine = jest.fn(async () => ({ refused: 'engine-failed', detail: 'no start' }));
      const ctx = ctxOf({ lengthEngine });
      const out = await retryStage1WithLength(ctx, { deadWaves: [], deadLegs: [heldA, heldB], counts: COUNTS });
      expect(out.lengthHeld.get(heldA)).toBe('at-ceiling');
      expect(out.lengthHeld.get(heldB)).toBe('engine-failed');
    } finally {
      fs.rmSync(catalog, { force: true });
    }
  });
});
