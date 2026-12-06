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
