// tests/council/findings-repair-engine.test.js
'use strict';

/**
 * BACKLOG B-CL-22: the findings repairs of a seat the #309 length pass healed run at the pass's
 * doubled budget, on ONE council-started, verified engine (`ctx.lengthEngine(budget)`) acquired
 * lazily for the whole repair loop and released on every exit path. A refused engine (or a ctx with
 * no `lengthEngine`) falls back to today's launch, and the findings-lost note says where the
 * repairs ran. src/council/findings-repair-engine.js; hooked in run-stages.js :: runStage1.
 *
 * Named mutants (each applied by hand, seen red, restored):
 *   REPAIRNOBUDGET    findings-repair-engine.js :: optsFor returns `{}` for a healed seat too.
 *   REPAIRHEALBLIND   findings-repair-engine.js :: optsFor: the `healed.has(m.leg)` guard dropped
 *                     (every seat's repairs ride the budgeted engine).
 *   REPAIRENGINEPERSEAT findings-repair-engine.js :: acquire: the `if (got || fallback)` memo dropped.
 *   REPAIRNORELEASE   run-stages.js: the `finally { await rep.release(); }` dropped.
 *   REPAIRREFUSALRETRIED findings-repair-engine.js :: acquire: a refusal not remembered (each later
 *                     seat asks again).
 *   REPAIRBEFOREBUDGET run-stages.js: `rep.optsFor(...)` called for every seat ahead of its repair loop
 *                     (so before the loop's overBudget check).
 *   FALLBACKUNBOUNDED findings-lost-note.js :: healOf: the refusal detail interpolated raw.
 *   NOCOSTFALLBACK    findings-repair-engine.js :: launchSolo: return the refused doubled launch as is
 *                     (owner ruling 2026-12-06 reversed: the repair is lost to the doubled estimate).
 *   FALLBACKOWNWAVEID findings-repair-engine.js :: launchSolo: the fallback launched under a new waveId
 *                     (the refused id is left in stage1.waveIds with no wave behind it).
 *   REFUSALANNOUNCED  findings-repair-engine.js :: launchSolo: `onBudgetRefusal` not overridden on the
 *                     doubled launch (the run's budget-refusal degrade fires and the run exits 2).
 *   COSTNOTSTICKY     findings-repair-engine.js :: launchSolo: `costFellBack` not consulted (the
 *                     seat's second attempt asks the doubled estimate again).
 *   FALLBACKSILENT    findings-repair-engine.js :: launchSolo: the info note not emitted.
 *   FALLBACKANYERROR  findings-repair-engine.js :: launchSolo: the `code === 'BUDGET_EXCEEDED'` conjunct of
 *                     `refused` dropped (any leg-less error falls back).
 *   FALLBACKWITHLEG   findings-repair-engine.js :: launchSolo: the `!solo.leg` conjunct of `refused` dropped
 *                     (a launch that ran falls back too).
 *   ABORTREADSRAN     findings-repair-engine.js :: launchSolo: the abort arm of the fallback outcome
 *                     dropped (an interrupted fallback reads as having run).
 *   REPAIRPURPOSEDROPPED findings-repair-engine.js :: acquire: `{ purpose: 'repair' }` not passed (the
 *                     factory's log lines would claim a retry was skipped).
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { runStage1 } = require('../../src/council/run-stages');
const { buildSeats } = require('../../src/council/seats');
const { createDegradeSink } = require('../../src/council/run-degrade');
const { createLaunchers } = require('../../src/council/run-launch');
const { formatOutputLengthReason } = require('../../src/utils/output-length');

let tmp;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'repair-engine-')); });
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

const NL = String.fromCharCode(10);
const block = (n) => `${'```'}json${NL}${JSON.stringify({ overall: 'take',
  findings: [{ id: 1, severity: 'major', claim: `claim-${n}`, location: 'loc', rationale: 'why' }] })}${NL}${'```'}${NL}`;
const review = (n) => `Prose review ${n}.${NL}${NL}${block(n)}`;
const prose = (n) => `Prose review ${n}, and no findings block at all.${NL}`;
const leg = (model, summary, waveId, slot, extra = {}) => ({ taskId: `${waveId}-${slot}`, waveId, model, modelInput: model,
  status: 'complete', summary, durationMs: 1, usage: { cost: { amount: 0.01, source: 'reported' } }, ...extra });
const wave = (waveId, legs) => ({ wave: { waveId, status: 'complete', legs }, exitCode: 0 });
const CUT = formatOutputLengthReason({ tokens: { reasoning: 32000, output: 0 }, budget: null, reasoningOnly: true, ambientFlag: null });
const DEFAULT_ENGINE = { outputBudget: null, ambientOutputTokenFlag: null }; // 32000 in force
const dead = (m, waveId, slot) => leg(m, '', waveId, slot, { status: 'error', error: CUT, finish: 'length' });
const PASS = { serverClient: { tag: 'pass-client' }, server: { tag: 'pass-server', outputBudget: 64000 } };
const REPAIR = { serverClient: { tag: 'repair-client' }, server: { tag: 'repair-server', outputBudget: 64000 } };

/** A ctx on a REAL degrade sink (the shape of findings-lost.test.js's). */
function makeCtx({ models = ['a', 'b'], waves = {}, solos = {}, overBudget = () => false, lengthEngine } = {}) {
  const runDir = path.join(tmp, 'council-abc123');
  fs.mkdirSync(runDir, { recursive: true });
  const degraded = { value: false };
  const degrade = createDegradeSink({ runDir, degraded, write: () => {} });
  const soloCalls = [];
  const ctx = {
    o: { briefing: 'material', models, chair: 'deepseek', critic: null, lenses: null, runId: 'abc123', runDir,
      timeout: 10, gateway: 'auto', noValidateModel: false, date: '2026-12-05', seats: buildSeats(models, null, null),
      criticSeat: null },
    launchers: {
      launchWave: jest.fn(async (opts) => {
        const fn = waves[opts.waveId];
        if (!fn) { throw new Error(`no wave scripted for ${opts.waveId}`); }
        return fn(opts);
      }),
      launchSolo: jest.fn(async (opts) => {
        soloCalls.push(opts);
        const fn = solos[opts.waveId];
        if (!fn) { throw new Error(`no solo scripted for ${opts.waveId}`); }
        const r = fn(opts);
        return { errorDoc: null, ...r, leg: (r.wave && r.wave.legs && r.wave.legs[0]) || null };
      }),
    },
    addWave: () => {}, overBudget: () => overBudget(ctx), degrade, engineServer: () => DEFAULT_ENGINE,
    scratchDir: path.join(runDir, '_scratch'), _degraded: degraded, _solos: soloCalls,
    ...(lengthEngine ? { lengthEngine } : {}),
  };
  return ctx;
}
const lostOf = (ctx) => ctx.degrade.all().filter((n) => n.channel === 'findings-lost');

/** The length pass's grant, then whatever the repair loop is given (the second call). */
function engines(second) {
  const passRelease = jest.fn(async () => {});
  const repairRelease = jest.fn(async () => {});
  const fn = jest.fn()
    .mockImplementationOnce(async () => ({ engine: PASS, release: passRelease }))
    .mockImplementation(async () => (second === 'grant' ? { engine: REPAIR, release: repairRelease } : second));
  return { fn, passRelease, repairRelease };
}
const failSolos = (n, model = 'x') => Object.fromEntries(Array.from({ length: n }, (_, i) => [`abc123-p${i + 1}`,
  () => wave(`abc123-p${i + 1}`, [leg(model, 'still no block', `abc123-p${i + 1}`, 1)])]));
const healedB = (s1o1Text = prose('b')) => ({
  'abc123-s1': () => wave('abc123-s1', [leg('a', review('a'), 'abc123-s1', 1), dead('b', 'abc123-s1', 2)]),
  'abc123-s1o1': () => wave('abc123-s1o1', [leg('b', s1o1Text, 'abc123-s1o1', 1)]),
});

describe('B-CL-22: a length-healed seat\'s repairs run at the doubled budget on one verified engine', () => {
  test('both repairs carry outputBudget and the repair engine; the note says so', async () => {
    const { fn, passRelease, repairRelease } = engines('grant');
    const ctx = makeCtx({ waves: healedB(), solos: failSolos(2, 'b'), lengthEngine: fn });
    await runStage1(ctx);
    // One for the length pass, ONE for the repair loop, which names its purpose (REPAIRPURPOSEDROPPED).
    expect(fn.mock.calls).toEqual([[64000], [64000, { purpose: 'repair' }]]);
    expect(ctx._solos.map((s) => [s.waveId, s.outputBudget, s.engine])) // REPAIRNOBUDGET
      .toEqual([['abc123-p1', 64000, REPAIR], ['abc123-p2', 64000, REPAIR]]);
    expect(passRelease).toHaveBeenCalledTimes(1);
    expect(repairRelease).toHaveBeenCalledTimes(1);
    const [n] = lostOf(ctx);
    expect(n.why.endsWith('; its review was retried and its repairs ran with 64000 output tokens requested, '
      + 'on an engine started at that budget, so the earlier Recovered line for this seat no longer holds')).toBe(true);
    expect(n.data).toMatchObject({ healedOn: 'abc123-s1o1', outputBudget: 64000, repairOutputBudget: 64000 });
    expect(n.data.repairEngineRefused).toBeUndefined();
  });

  test('two length-healed seats: ONE repair engine for both, released once, after the last repair', async () => {
    const { fn, repairRelease } = engines('grant');
    const order = [];
    repairRelease.mockImplementation(async () => { order.push('release'); });
    const solos = Object.fromEntries(Object.entries(failSolos(4)).map(([k, f]) => [k, (o) => { order.push(k); return f(o); }]));
    const ctx = makeCtx({ models: ['a', 'b', 'c'], solos, lengthEngine: fn, waves: {
      'abc123-s1': () => wave('abc123-s1', [leg('a', review('a'), 'abc123-s1', 1), dead('b', 'abc123-s1', 2), dead('c', 'abc123-s1', 3)]),
      'abc123-s1o1': () => wave('abc123-s1o1', [leg('b', prose('b'), 'abc123-s1o1', 1), leg('c', prose('c'), 'abc123-s1o1', 2)]),
    } });
    await runStage1(ctx);
    expect(fn).toHaveBeenCalledTimes(2);                            // REPAIRENGINEPERSEAT: three
    expect(ctx._solos.map((s) => s.engine)).toEqual([REPAIR, REPAIR, REPAIR, REPAIR]);
    expect(repairRelease).toHaveBeenCalledTimes(1);                 // REPAIRNORELEASE: zero
    expect(order).toEqual(['abc123-p1', 'abc123-p2', 'abc123-p3', 'abc123-p4', 'release']);
    expect(lostOf(ctx).map((n) => n.data.repairOutputBudget)).toEqual([64000, 64000]);
  });

  test('the repair engine is released on the abort return inside the loop', async () => {
    const { fn, repairRelease } = engines('grant');
    const ctx = makeCtx({ waves: healedB(), lengthEngine: fn,
      solos: { 'abc123-p1': () => ({ wave: { waveId: 'abc123-p1', status: 'complete', legs: [] }, exitCode: 130 }) } });
    const r = await runStage1(ctx);
    expect(r.aborted).toBe(130);
    expect(repairRelease).toHaveBeenCalledTimes(1);                 // REPAIRNORELEASE
  });

  test('the repair engine is released when a repair launch throws', async () => {
    const { fn, repairRelease } = engines('grant');
    const ctx = makeCtx({ waves: healedB(), lengthEngine: fn, solos: { 'abc123-p1': () => { throw new Error('transport blew up'); } } });
    await expect(runStage1(ctx)).rejects.toThrow('transport blew up');
    expect(repairRelease).toHaveBeenCalledTimes(1);                 // REPAIRNORELEASE
  });

  test('no repair engine when the healed seat needs no repair; a non-healed seat\'s repair rides the run\'s engine', async () => {
    const { fn } = engines('grant');
    const ctx = makeCtx({ models: ['a', 'b', 'c'], solos: failSolos(2, 'c'), lengthEngine: fn, waves: {
      'abc123-s1': () => wave('abc123-s1', [leg('a', review('a'), 'abc123-s1', 1), dead('b', 'abc123-s1', 2), leg('c', prose('c'), 'abc123-s1', 3)]),
      'abc123-s1o1': () => wave('abc123-s1o1', [leg('b', review('b'), 'abc123-s1o1', 1)]),
    } });
    await runStage1(ctx);
    expect(fn).toHaveBeenCalledTimes(1);                            // the length pass only; REPAIRHEALBLIND: two
    for (const s of ctx._solos) {
      expect(s).not.toHaveProperty('outputBudget');
      expect(s).not.toHaveProperty('engine');
      expect(s).not.toHaveProperty('onBudgetRefusal');
    }
  });

  test('no repair engine when the run is over --max-cost by the repair loop', async () => {
    const { fn } = engines('grant');
    // Over budget once the length pass's wave has launched (the pass itself consulted it before).
    const ctx = makeCtx({ waves: healedB(), solos: failSolos(2, 'b'), lengthEngine: fn,
      overBudget: (c) => c.launchers.launchWave.mock.calls.length >= 2 });
    await runStage1(ctx);
    expect(fn).toHaveBeenCalledTimes(1);                            // REPAIRBEFOREBUDGET: two
    expect(ctx._solos).toEqual([]);
  });

  test('a non-healed seat\'s repair options are byte-for-byte those of a run with no length heal', async () => {
    const { fn } = engines('grant');
    const mixed = makeCtx({ models: ['a', 'b', 'c'], solos: failSolos(4), lengthEngine: fn, waves: {
      'abc123-s1': () => wave('abc123-s1', [leg('a', review('a'), 'abc123-s1', 1), dead('b', 'abc123-s1', 2), leg('c', prose('c'), 'abc123-s1', 3)]),
      'abc123-s1o1': () => wave('abc123-s1o1', [leg('b', prose('b'), 'abc123-s1o1', 1)]),
    } });
    await runStage1(mixed);
    const control = makeCtx({ models: ['a', 'b', 'c'], solos: failSolos(2), waves: {
      'abc123-s1': () => wave('abc123-s1', [leg('a', review('a'), 'abc123-s1', 1), leg('b', review('b'), 'abc123-s1', 2), leg('c', prose('c'), 'abc123-s1', 3)]),
    } });
    await runStage1(control);
    const strip = (s) => { const { waveId: _w, ...rest } = s; return rest; };
    // Materialized order: first-pass legs (a, c), then the recovered b — so c's repairs are p1/p2.
    expect(mixed._solos.slice(0, 2).map(strip)).toEqual(control._solos.map(strip)); // REPAIRHEALBLIND
    expect(mixed._solos.slice(2).every((s) => s.engine === REPAIR)).toBe(true);
  });
});

describe('B-CL-22: a refused repair engine falls back to the run\'s engine, and says so', () => {
  test.each([
    ['engine-failed', 'did not start'],
    ['engine-unverified', 'could not be verified'],
  ])('%s: today\'s launch options, the refusal asked once for two seats, the note names why', async (key, words) => {
    const { fn } = engines({ refused: key, detail: `spawn ENOENT${NL}at line 2` });
    const ctx = makeCtx({ models: ['a', 'b', 'c'], solos: failSolos(4), lengthEngine: fn, waves: {
      'abc123-s1': () => wave('abc123-s1', [leg('a', review('a'), 'abc123-s1', 1), dead('b', 'abc123-s1', 2), dead('c', 'abc123-s1', 3)]),
      'abc123-s1o1': () => wave('abc123-s1o1', [leg('b', prose('b'), 'abc123-s1o1', 1), leg('c', prose('c'), 'abc123-s1o1', 2)]),
    } });
    await runStage1(ctx);
    expect(fn).toHaveBeenCalledTimes(2);                            // REPAIRREFUSALRETRIED: three
    for (const s of ctx._solos) {
      expect(s).not.toHaveProperty('outputBudget');
      expect(s).not.toHaveProperty('engine');
    }
    const notes = lostOf(ctx);
    expect(notes).toHaveLength(2);
    for (const n of notes) {
      expect(n.why).toContain("its repairs ran on the run's own engine, started at 32000, because the repair engine at 64000 "
        + `${words}: spawn ENOENT at line 2, so the earlier Recovered line`);
      expect(n.data).toMatchObject({ outputBudget: 64000, repairOutputBudget: 32000, repairEngineRefused: key,
        repairEngineDetail: `spawn ENOENT${NL}at line 2` });
    }
  });
});

describe('B-CL-22: the budgeted repair reaches the transport (and so the ledger row) on the repair engine', () => {
  test('real createLaunchers: the -p<N> fanout call carries outputBudget and the engine handle whose outputBudget the ledger row reads', async () => {
    // fanout-leg-fallback.js :: recordAttemptSpend writes `server.outputBudget` onto the row (pinned
    // by tests/sidecar/fanout.test.js, LEGROWNOBUDGET); here: which server the repair is handed.
    const SHARED = { serverClient: { tag: 'shared-client' }, server: { tag: 'shared-server', outputBudget: null } };
    const scripted = { ...healedB(), ...failSolos(4) };
    scripted['abc123-s1'] = () => wave('abc123-s1', [leg('a', review('a'), 'abc123-s1', 1), dead('b', 'abc123-s1', 2), leg('c', prose('c'), 'abc123-s1', 3)]);
    const calls = [];
    const fanoutFn = jest.fn(async (opts) => { calls.push(opts); return scripted[opts.waveId](opts); });
    const ctx = makeCtx({ models: ['a', 'b', 'c'], lengthEngine: engines('grant').fn });
    ctx.launchers = createLaunchers({ fanoutFn, sharedServer: () => SHARED });
    await runStage1(ctx);
    const by = (id) => calls.find((c) => c.waveId === id);
    expect(by('abc123-p3')).toMatchObject({ outputBudget: 64000, server: REPAIR.server, serverClient: REPAIR.serverClient });
    expect(by('abc123-p3').server.outputBudget).toBe(64000);
    expect(by('abc123-p1').server).toBe(SHARED.server);            // seat c (not healed) rides the shared engine
    expect(by('abc123-p1')).not.toHaveProperty('outputBudget');
  });
});

describe('owner ruling 2026-12-06 (PR #314 council round): a repair the doubled estimate cannot fit falls back to the run\'s budget', () => {
  const REFUSED = { wave: null, exitCode: 1, errorDoc: { code: 'BUDGET_EXCEEDED', message: 'estimate $0.90 exceeds the $0.50 left' } };
  const stageWaves = (ctx) => {
    const run = JSON.parse(fs.readFileSync(path.join(ctx.o.runDir, 'run.json'), 'utf-8'));
    return (run.stages.find((x) => x.name === 'stage1') || {}).waveIds;
  };
  /** A solo that refuses its doubled launch and answers `fallback` at the run's own budget. */
  const costGated = (id, fallback) => (opts) => (opts.outputBudget ? REFUSED
    : (fallback === 'refused' ? REFUSED : wave(id, [leg('b', fallback, id, 1)])));
  const strip = (o) => { const { outputBudget: _b, engine: _e, onBudgetRefusal: _r, ...rest } = o; return rest; };

  test('the fallback is the SAME attempt, same waveId, with a non-healed repair\'s options; it heals the seat with no degrade', async () => {
    const { fn } = engines('grant');
    const ctx = makeCtx({ waves: healedB(), lengthEngine: fn, solos: { 'abc123-p1': costGated('abc123-p1', block('b')) } });
    const r = await runStage1(ctx);
    expect(ctx._solos.map((x) => [x.waveId, x.outputBudget, x.engine])) // NOCOSTFALLBACK, FALLBACKOWNWAVEID
      .toEqual([['abc123-p1', 64000, REPAIR], ['abc123-p1', undefined, undefined]]);
    expect(typeof ctx._solos[0].onBudgetRefusal).toBe('function');  // REFUSALANNOUNCED
    expect(Object.keys(ctx._solos[1]).sort()).toEqual(Object.keys(strip(ctx._solos[0])).sort());
    expect(ctx._solos[1]).toEqual(strip(ctx._solos[0]));            // exactly a non-healed seat's repair options
    const b = r.reviews.find((x) => x.modelInput === 'b');
    expect(b.conformance).toBe('repaired');
    expect(lostOf(ctx)).toEqual([]);
    expect(ctx._degraded.value).toBe(false);
    expect(stageWaves(ctx).filter((w) => w.includes('-p'))).toEqual(['abc123-p1']); // no orphan, no duplicate
    expect(r.extraRows.filter((x) => x.role === 'repair')).toHaveLength(1);           // one row for the one attempt
    const info = ctx.degrade.all().filter((n) => n.channel === 'budget-refusal');
    expect(info).toHaveLength(1);                                   // FALLBACKSILENT
    expect(info[0]).toMatchObject({ kind: 'info',
      what: "seat b's findings repair abc123-p1 ran at the run's own budget, not at 64000 output tokens",
      why: '--max-cost had no room for its estimate at 64000 output tokens: estimate $0.90 exceeds the $0.50 left',
      effect: "it was relaunched once, on the run's own engine, started at 32000; nothing was launched or billed at 64000",
      data: { seat: 'b', waveId: 'abc123-p1', outputBudget: 64000, fallbackOutputBudget: 32000, fallback: 'ran' } });
  });

  test('the fallback refused too: a cost skip naming both budgets; the second attempt goes straight to the run\'s budget', async () => {
    const { fn } = engines('grant');
    const ctx = makeCtx({ waves: healedB(), lengthEngine: fn,
      solos: { 'abc123-p1': costGated('abc123-p1', 'refused'), 'abc123-p2': () => REFUSED } });
    await runStage1(ctx);
    expect(ctx._solos.map((x) => [x.waveId, x.outputBudget])) // COSTNOTSTICKY: p2 asks at 64000 first
      .toEqual([['abc123-p1', 64000], ['abc123-p1', undefined], ['abc123-p2', undefined]]);
    const [n] = lostOf(ctx);
    expect(n.why).toContain('neither findings repair ran: abc123-p1 was refused before launch: --max-cost had no room for its estimate, '
      + 'at 64000 output tokens or at the run\'s own budget; abc123-p2 was refused before launch: --max-cost had no room for its estimate');
    expect(n.why).toContain('; its review was retried with 64000 output tokens requested and no findings repair ran, ');
    expect(n.remedy).toBe('raise --max-cost');
    expect(n.data.skipped).toBe('max-cost');
    const info = ctx.degrade.all().filter((x) => x.channel === 'budget-refusal');
    expect(info.map((x) => [x.kind, x.data.fallback])).toEqual([['info', 'refused']]);
    expect(info[0].what).toBe("seat b's findings repair abc123-p1 did not run at 64000 output tokens or at the run's own budget");
  });

  test('both attempts ran at the run\'s budget after a cost fallback: the note says so, per attempt and in data', async () => {
    const { fn } = engines('grant');
    const ctx = makeCtx({ waves: healedB(), lengthEngine: fn, solos: {
      'abc123-p1': costGated('abc123-p1', 'still no block'), 'abc123-p2': () => wave('abc123-p2', [leg('b', 'nor here', 'abc123-p2', 1)]) } });
    await runStage1(ctx);
    expect(ctx._solos).toHaveLength(3);                            // two attempts, one fallback; never more
    const [n] = lostOf(ctx);
    expect(n.why.endsWith("; its review was retried with 64000 output tokens requested and its repairs ran on the run's own engine, "
      + 'started at 32000, because --max-cost had no room for their estimate at 64000, so the earlier Recovered line for this seat no longer holds')).toBe(true);
    expect(n.data.repairOutputBudget).toBe(32000);
    expect(n.data.repairs.map((a) => [a.waveId, a.outputBudget, a.costFallback])).toEqual([['abc123-p1', 32000, true], ['abc123-p2', 32000, true]]);
  });

  test('one attempt at the doubled budget, the next fell back: each named, no single repairOutputBudget', async () => {
    const { fn } = engines('grant');
    const ctx = makeCtx({ waves: healedB(), lengthEngine: fn, solos: {
      'abc123-p1': () => wave('abc123-p1', [leg('b', 'still no block', 'abc123-p1', 1)]), 'abc123-p2': costGated('abc123-p2', 'nor here') } });
    await runStage1(ctx);
    expect(ctx._solos.map((x) => [x.waveId, x.outputBudget])).toEqual([['abc123-p1', 64000], ['abc123-p2', 64000], ['abc123-p2', undefined]]);
    const [n] = lostOf(ctx);
    expect(n.why.endsWith('; its review was retried with 64000 output tokens requested; abc123-p1 ran at that budget on an engine started at it, '
      + "and abc123-p2 ran on the run's own engine, started at 32000, because --max-cost had no room for its estimate at 64000, "
      + 'so the earlier Recovered line for this seat no longer holds')).toBe(true);
    expect(n.data).not.toHaveProperty('repairOutputBudget');
    expect(n.data.repairs.map((a) => [a.waveId, a.outputBudget, a.costFallback])).toEqual([['abc123-p1', 64000, undefined], ['abc123-p2', 32000, true]]);
  });

  test.each([
    ['no leg, another error code', () => ({ wave: null, exitCode: 1, errorDoc: { code: 'SOMETHING_ELSE', message: 'm' } }), 'FALLBACKANYERROR'],
    ['a leg AND a BUDGET_EXCEEDED errorDoc', () => ({ ...wave('abc123-p1', [leg('b', 'nope', 'abc123-p1', 1)]),
      errorDoc: { code: 'BUDGET_EXCEEDED', message: 'm' } }), 'FALLBACKWITHLEG'],
  ])('the doubled launch returns %s: no fallback, ONE launch for the attempt', async (_label, reply) => {
    const { fn } = engines('grant');
    const ctx = makeCtx({ waves: healedB(), lengthEngine: fn,
      solos: { 'abc123-p1': reply, 'abc123-p2': () => wave('abc123-p2', [leg('b', 'nor here', 'abc123-p2', 1)]) } });
    await runStage1(ctx);
    expect(ctx._solos.map((x) => [x.waveId, x.outputBudget])).toEqual([['abc123-p1', 64000], ['abc123-p2', 64000]]);
    expect(ctx.degrade.all().filter((n) => n.channel === 'budget-refusal')).toEqual([]);
  });

  test('an aborted fallback: the note says it was relaunched and the run was interrupted, never that it ran', async () => {
    const { fn } = engines('grant');
    const ctx = makeCtx({ waves: healedB(), lengthEngine: fn, solos: { 'abc123-p1': (opts) => (opts.outputBudget ? REFUSED
      : { wave: { waveId: 'abc123-p1', status: 'complete', legs: [] }, exitCode: 130 }) } });
    const r = await runStage1(ctx);
    expect(r.aborted).toBe(130);
    const info = ctx.degrade.all().filter((n) => n.channel === 'budget-refusal');
    expect(info).toHaveLength(1);
    expect(info[0]).toMatchObject({ kind: 'info',                   // ABORTREADSRAN
      what: "seat b's findings repair abc123-p1 was relaunched at the run's own budget, not at 64000 output tokens",
      effect: "it was relaunched once, on the run's own engine, started at 32000, and the run was interrupted; nothing was launched or billed at 64000",
      data: { fallback: 'aborted' } });
    expect(info[0].what).not.toContain(' ran ');
  });

  test('real createLaunchers: the doubled refusal does not reach the run\'s budget-refusal announcement; the fallback\'s would', async () => {
    const SHARED = { serverClient: { tag: 'shared-client' }, server: { tag: 'shared-server', outputBudget: null } };
    const scripted = { ...healedB(), 'abc123-p1': (o) => (o.server === REPAIR.server ? { wave: null, exitCode: 1, errorDoc: REFUSED.errorDoc }
      : wave('abc123-p1', [leg('b', block('b'), 'abc123-p1', 1)])) };
    const calls = [];
    const fanoutFn = jest.fn(async (opts) => { calls.push(opts); return scripted[opts.waveId](opts); });
    const announced = jest.fn();
    const ctx = makeCtx({ lengthEngine: engines('grant').fn });
    ctx.launchers = createLaunchers({ fanoutFn, sharedServer: () => SHARED, onBudgetRefusal: announced });
    const r = await runStage1(ctx);
    expect(calls.filter((c) => c.waveId === 'abc123-p1').map((c) => [c.outputBudget, c.server])).toEqual([[64000, REPAIR.server], [undefined, SHARED.server]]);
    expect(announced).not.toHaveBeenCalled();                      // REFUSALANNOUNCED
    expect(ctx._degraded.value).toBe(false);
    expect(r.reviews.find((x) => x.modelInput === 'b').conformance).toBe('repaired');
  });
});
