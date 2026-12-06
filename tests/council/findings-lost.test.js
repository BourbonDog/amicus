// tests/council/findings-lost.test.js
'use strict';

/**
 * #309 round 2 (A1/C1/B1), owner ruling 2026-12-05: a Stage-1 seat whose review reached the packet
 * but whose findings never reached the tally — its findings repair(s) failed, or were skipped for
 * --max-cost — is announced on the `findings-lost` channel (kind 'degrade': the run exits 2), names
 * each repair's outcome, and corrects an earlier heal line. src/council/findings-lost-note.js;
 * the hook is the `!res.ok` line of run-stages.js :: runStage1's repair loop.
 *
 * Named mutants (each applied by hand, seen red, restored):
 *   LOSTSILENT      findings-lost-note.js :: noteFindingsLost made a no-op.
 *   HOOKDROPPED     run-stages.js: the `noteFindingsLost(...)` call removed from the `!res.ok` line.
 *   TRIEDNOTPUSHED  run-stages.js: the `tried.push(...)` after `ctx.addWave(solo.wave)` removed.
 *   SKIPINVERTED    findings-lost-note.js: `const skipped = tried.length < 2` -> `tried.length <= 2`.
 *   LENGTHHEALBLIND findings-lost-note.js :: healOf: the `lr.legs.includes(m.leg)` arm deleted.
 *   REPAIRBUDGETGUESS findings-lost-note.js :: healOf: `repairBudget === null ? ... :` -> always the number arm.
 *   LEVERDROPPED    findings-lost-note.js: the BUDGET_LEVER entry dropped from `levers`.
 *   LOSTCHANNELUNREG utils/degrade.js: 'findings-lost' removed from DEGRADE_CHANNELS.
 *   FINISHSILENT    run-finish.js: the findings-lost part dropped from the end-of-run Notice.
 *   REFUSEDASNOLEG  findings-lost-note.js :: attemptOf: the BUDGET_EXCEEDED arm deleted (B-CL-29).
 *   REFUSEDNOLEVER  findings-lost-note.js: `refusedAny` dropped from the COST_LEVER / skipped test (B-CL-29).
 *   CODENOTCARRIED  run-stages.js: `code` dropped from the `tried.push(...)` entry (B-CL-29).
 *   NOREPAIRRAN     findings-lost-note.js :: healOf: the `ran === 0` arm deleted (B-CL-30).
 *   MIXEDREADSFAILED findings-lost-note.js :: findingsLostNote: the `ran === 1` arm of the two-attempt
 *                   header deleted (one ran, one was refused, and it reads "both findings repairs failed").
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { runStage1 } = require('../../src/council/run-stages');
const { buildSeats } = require('../../src/council/seats');
const { createDegradeSink } = require('../../src/council/run-degrade');
const { formatOutputLengthReason } = require('../../src/utils/output-length');
const { DEGRADE_CHANNELS, formatDegrade } = require('../../src/utils/degrade');

let tmp;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'findings-lost-')); });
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

/** A ctx on a REAL degrade sink, so "the run is degraded" is the sink's own flag. */
function makeCtx({ models = ['a', 'b'], critic = null, waves = {}, solos = {}, overBudget = () => false } = {}) {
  const runDir = path.join(tmp, 'council-abc123');
  fs.mkdirSync(runDir, { recursive: true });
  const degraded = { value: false };
  const lines = [];
  const degrade = createDegradeSink({ runDir, degraded, write: (s) => lines.push(s) });
  const soloCalls = [];
  return {
    o: { briefing: 'material', models, chair: 'deepseek', critic, lenses: null, runId: 'abc123', runDir,
      timeout: 10, gateway: 'auto', noValidateModel: false, date: '2026-12-05', seats: buildSeats(models, critic, null),
      criticSeat: critic },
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
        return { ...r, leg: (r.wave && r.wave.legs && r.wave.legs[0]) || null };
      }),
    },
    addWave: () => {}, overBudget: () => overBudget(soloCalls), degrade,
    scratchDir: path.join(runDir, '_scratch'), _degraded: degraded, _lines: lines, _solos: soloCalls,
  };
}
const lostOf = (ctx) => ctx.degrade.all().filter((n) => n.channel === 'findings-lost');

describe('runStage1: a seat whose findings repairs fail is announced and degrades the run', () => {
  test('both repairs fail: ONE findings-lost degrade, the review kept for Stage 2, no findings from it, both attempts named', async () => {
    const ctx = makeCtx({
      waves: { 'abc123-s1': () => wave('abc123-s1', [leg('a', review('a'), 'abc123-s1', 1), leg('b', prose('b'), 'abc123-s1', 2)]) },
      solos: {
        'abc123-p1': () => wave('abc123-p1', [leg('b', 'still no block', 'abc123-p1', 1)]),
        'abc123-p2': () => wave('abc123-p2', [leg('b', '', 'abc123-p2', 1, { status: 'error', error: 'provider said no' })]),
      },
    });
    const r = await runStage1(ctx);
    const lost = lostOf(ctx);
    expect(lost).toHaveLength(1);                                   // LOSTSILENT, HOOKDROPPED
    expect(lost[0].kind).toBe('degrade');
    expect(ctx._degraded.value).toBe(true);                         // the sink flips -> exit 2
    expect(lost[0].what).toBe("seat b's findings did not reach the tally");
    expect(lost[0].why).toBe("its review's findings block did not validate (NO_FENCED_BLOCK) and both findings repairs failed: "
      + "abc123-p1 ended 'complete' but its findings block did not validate (NO_FENCED_BLOCK); abc123-p2 ended 'error': provider said no");
    expect(lost[0].effect).toContain("the tiers and the verdict rest on the other seats' findings");
    expect(lost[0].effect).toContain('the run will exit degraded (2)');
    expect(lost[0].remedy).toBeUndefined();                         // neither death names a lever
    expect(lost[0].data).toEqual({ seat: 'b', repairWaveIds: ['abc123-p1', 'abc123-p2'], skipped: null,
      repairs: [{ waveId: 'abc123-p1', status: 'complete', reason: null, findingsErrors: ['NO_FENCED_BLOCK'] },
        { waveId: 'abc123-p2', status: 'error', reason: 'provider said no' }] }); // TRIEDNOTPUSHED
    const b = r.reviews.find((x) => x.modelInput === 'b');
    expect(b.text).toBe(prose('b'));                                // its prose still reaches Stage 2
    expect(b.findings).toEqual([]);                                 // ...and no findings reach the tally
    expect(b.conformance).toBe('unstructured');
    expect(b.findingsUnverified).toBeUndefined();
    expect(b.repairRefused).toBeUndefined();
    expect(r.degraded).toBe(false);                                 // Stage-1's seat-loss flag: no SEAT was lost
    expect(r.deadLegs).toEqual([]);
    expect(ctx._lines.filter((l) => l.startsWith("Notice: seat b's findings did not reach the tally"))).toHaveLength(1);
  });

  test('the repair is skipped for --max-cost: the note says so and names the cost lever', async () => {
    const ctx = makeCtx({
      waves: { 'abc123-s1': () => wave('abc123-s1', [leg('a', review('a'), 'abc123-s1', 1), leg('b', prose('b'), 'abc123-s1', 2)]) },
      overBudget: () => true,
    });
    await runStage1(ctx);
    const [n] = lostOf(ctx);
    expect(n.why).toBe("its review's findings block did not validate (NO_FENCED_BLOCK) and its findings repair was skipped: --max-cost had no room");
    expect(n.remedy).toBe('raise --max-cost');
    expect(n.data).toMatchObject({ seat: 'b', repairWaveIds: [], repairs: [], skipped: 'max-cost' });
    expect(ctx._degraded.value).toBe(true);
  });

  test('one repair fails, then --max-cost stops the second: both halves are named', async () => {
    const ctx = makeCtx({
      waves: { 'abc123-s1': () => wave('abc123-s1', [leg('a', review('a'), 'abc123-s1', 1), leg('b', prose('b'), 'abc123-s1', 2)]) },
      solos: { 'abc123-p1': () => wave('abc123-p1', [leg('b', 'nope', 'abc123-p1', 1)]) },
      overBudget: (solos) => solos.length >= 1,
    });
    await runStage1(ctx);
    const [n] = lostOf(ctx);
    // SKIPINVERTED: with `<= 2` a two-attempt failure would also read as skipped (the first test's `skipped: null`).
    expect(n.why).toContain("its findings repair abc123-p1 ended 'complete' but its findings block did not validate (NO_FENCED_BLOCK), "
      + 'and the second was skipped: --max-cost had no room');
    expect(n.data.skipped).toBe('max-cost');
    expect(n.remedy).toBe('raise --max-cost');
  });

  test('a LENGTH-healed seat: the note names the retry budget requested and the budget the run engine was started at', async () => {
    const REPAIRCUT = formatOutputLengthReason({ tokens: { reasoning: 32000, output: 0 }, budget: null, reasoningOnly: true, ambientFlag: null });
    const ctx = makeCtx({
      waves: {
        'abc123-s1': () => wave('abc123-s1', [leg('a', review('a'), 'abc123-s1', 1),
          leg('b', '', 'abc123-s1', 2, { status: 'error', error: CUT, finish: 'length' })]),
        'abc123-s1o1': () => wave('abc123-s1o1', [leg('b', prose('b'), 'abc123-s1o1', 1, { finish: 'length' })]),
      },
      solos: {
        'abc123-p1': () => wave('abc123-p1', [leg('b', '', 'abc123-p1', 1, { status: 'error', error: REPAIRCUT, finish: 'length' })]),
        'abc123-p2': () => wave('abc123-p2', [leg('b', '', 'abc123-p2', 1, { status: 'error', error: REPAIRCUT, finish: 'length' })]),
      },
    });
    ctx.engineServer = () => DEFAULT_ENGINE;
    const r = await runStage1(ctx);
    expect(ctx.launchers.launchWave.mock.calls[1][0]).toMatchObject({ waveId: 'abc123-s1o1', outputBudget: 64000 });
    // No ctx.lengthEngine here (a hand-built ctx): the repairs fall back to the run's engine (B-CL-22's fallback).
    expect(ctx._solos.map((s) => [s.waveId, s.outputBudget, s.engine])).toEqual([['abc123-p1', undefined, undefined], ['abc123-p2', undefined, undefined]]);
    const heal = ctx.degrade.all().find((n) => n.kind === 'heal');
    expect(heal.effect).toBe('The seat is in this council; nothing was lost'); // append-only: stands, and is corrected below
    const [n] = lostOf(ctx);
    expect(n.why).toContain("abc123-p1 ended 'error' (finish 'length'): OUTPUT_LENGTH:");
    expect(n.why.endsWith("; its review was retried with 64000 output tokens requested and its repairs ran on the run's own engine, started at 32000, "
      + 'because no repair engine at 64000 was available, so the earlier Recovered line for this seat no longer holds')).toBe(true); // LENGTHHEALBLIND
    expect(n.remedy).toBe('raise outputBudget in config.json or lower the reasoning effort (docs/configuration.md, Output budget)'); // LEVERDROPPED
    expect(n.data).toMatchObject({ seat: 'b', healedOn: 'abc123-s1o1', outputBudget: 64000, repairOutputBudget: 32000, repairEngineRefused: 'no-engine' });
    expect(n.data.repairs[0]).toEqual({ waveId: 'abc123-p1', status: 'error', finish: 'length', reason: REPAIRCUT });
    expect(r.reviews.find((x) => x.modelInput === 'b').findings).toEqual([]);
    expect(ctx._degraded.value).toBe(true);
  });

  test('a LENGTH-healed seat whose repair budget is not known says "the run\'s own budget", never a number', async () => {
    const ctx = makeCtx({
      waves: {
        'abc123-s1': () => wave('abc123-s1', [leg('a', review('a'), 'abc123-s1', 1),
          leg('b', '', 'abc123-s1', 2, { status: 'error', error: CUT, finish: 'length' })]),
        'abc123-s1o1': () => wave('abc123-s1o1', [leg('b', prose('b'), 'abc123-s1o1', 1)]),
      },
      solos: { 'abc123-p1': () => wave('abc123-p1', [leg('b', 'x', 'abc123-p1', 1)]), 'abc123-p2': () => wave('abc123-p2', [leg('b', 'y', 'abc123-p2', 1)]) },
    });
    // The length pass reads the handle once; by the repair loop the run's engine is gone.
    ctx.engineServer = jest.fn().mockReturnValueOnce(DEFAULT_ENGINE).mockReturnValue(null);
    await runStage1(ctx);
    const [n] = lostOf(ctx);
    expect(n.why).toContain("its review was retried with 64000 output tokens requested and its repairs ran at the run's own budget, because "); // REPAIRBUDGETGUESS
    expect(n.data.repairOutputBudget).toBeNull();
  });

  test('B-CL-30: a LENGTH-healed seat whose repairs were all skipped for --max-cost never reads "its repair ran"', async () => {
    const ctx = makeCtx({
      waves: {
        'abc123-s1': () => wave('abc123-s1', [leg('a', review('a'), 'abc123-s1', 1),
          leg('b', '', 'abc123-s1', 2, { status: 'error', error: CUT, finish: 'length' })]),
        'abc123-s1o1': () => wave('abc123-s1o1', [leg('b', prose('b'), 'abc123-s1o1', 1)]),
      },
      // The length pass consults the ceiling before its launch; by the repair loop it is full.
      overBudget: () => ctx.launchers.launchWave.mock.calls.length >= 2,
    });
    ctx.engineServer = () => DEFAULT_ENGINE;
    await runStage1(ctx);
    const [n] = lostOf(ctx);
    expect(n.why).toBe("its review's findings block did not validate (NO_FENCED_BLOCK) and its findings repair was skipped: --max-cost had no room"
      + '; its review was retried with 64000 output tokens requested and no findings repair ran, so the earlier Recovered line for this seat no longer holds'); // NOREPAIRRAN
    expect(n.why).not.toContain('its repair ran');
    expect(n.data).toMatchObject({ healedOn: 'abc123-s1o1', outputBudget: 64000, skipped: 'max-cost' });
    expect(n.data).not.toHaveProperty('repairOutputBudget');
    expect(n.data).not.toHaveProperty('repairEngineRefused');
  });

  test('B-CL-29: a repair refused by the pre-launch estimate reads as a cost skip, names the cost lever, and is recorded', async () => {
    const refused = () => () => ({ wave: null, exitCode: 1, errorDoc: { code: 'BUDGET_EXCEEDED', message: 'estimate over the ceiling' } });
    const ctx = makeCtx({
      waves: { 'abc123-s1': () => wave('abc123-s1', [leg('a', review('a'), 'abc123-s1', 1), leg('b', prose('b'), 'abc123-s1', 2)]) },
      solos: { 'abc123-p1': refused(), 'abc123-p2': refused() },
    });
    await runStage1(ctx);
    const [n] = lostOf(ctx);
    const R = 'was refused before launch: --max-cost had no room for its estimate';
    expect(n.why).toBe(`its review's findings block did not validate (NO_FENCED_BLOCK) and neither findings repair ran: abc123-p1 ${R}; abc123-p2 ${R}`); // REFUSEDASNOLEG
    expect(n.why).not.toContain('returned no leg');
    expect(n.remedy).toBe('raise --max-cost');                      // REFUSEDNOLEVER
    expect(n.data.skipped).toBe('max-cost');                        // REFUSEDNOLEVER
    expect(n.data.repairs).toEqual([{ waveId: 'abc123-p1', status: null, reason: null, refused: 'max-cost' },
      { waveId: 'abc123-p2', status: null, reason: null, refused: 'max-cost' }]); // CODENOTCARRIED
  });

  test('B-CL-29: one repair fails, the second is refused before launch: each named for what it was', async () => {
    const ctx = makeCtx({
      waves: { 'abc123-s1': () => wave('abc123-s1', [leg('a', review('a'), 'abc123-s1', 1), leg('b', prose('b'), 'abc123-s1', 2)]) },
      solos: { 'abc123-p1': () => wave('abc123-p1', [leg('b', 'nope', 'abc123-p1', 1)]),
        'abc123-p2': () => ({ wave: null, exitCode: 1, errorDoc: { code: 'BUDGET_EXCEEDED', message: 'm' } }) },
    });
    await runStage1(ctx);
    const [n] = lostOf(ctx);
    expect(n.why).toContain("one findings repair failed and the other was refused before launch: abc123-p1 ended 'complete' but its findings block did not validate (NO_FENCED_BLOCK); "
      + 'abc123-p2 was refused before launch: --max-cost had no room for its estimate'); // MIXEDREADSFAILED
    expect(n.why).not.toContain('both findings repairs failed');
    expect(n.remedy).toBe('raise --max-cost');
    expect(n.data.skipped).toBe('max-cost');
  });

  test.each([
    ['ran', 'ran', 'both findings repairs failed: '],
    ['ran', 'refused', 'one findings repair failed and the other was refused before launch: '],
    ['refused', 'ran', 'one findings repair failed and the other was refused before launch: '],
    ['refused', 'refused', 'neither findings repair ran: '],
  ])('two attempts, %s then %s: the header is true', async (first, second, header) => {
    const out = (kind, id) => (kind === 'ran' ? () => wave(id, [leg('b', 'nope', id, 1)])
      : () => ({ wave: null, exitCode: 1, errorDoc: { code: 'BUDGET_EXCEEDED', message: 'm' } }));
    const ctx = makeCtx({
      waves: { 'abc123-s1': () => wave('abc123-s1', [leg('a', review('a'), 'abc123-s1', 1), leg('b', prose('b'), 'abc123-s1', 2)]) },
      solos: { 'abc123-p1': out(first, 'abc123-p1'), 'abc123-p2': out(second, 'abc123-p2') },
    });
    await runStage1(ctx);
    const [n] = lostOf(ctx);
    const prose1 = (kind, id) => (kind === 'ran' ? `${id} ended 'complete' but its findings block did not validate (NO_FENCED_BLOCK)`
      : `${id} was refused before launch: --max-cost had no room for its estimate`);
    expect(n.why).toContain(header + prose1(first, 'abc123-p1') + '; ' + prose1(second, 'abc123-p2')); // MIXEDREADSFAILED
  });

  test('a repair that returned no leg for another reason still reads "returned no leg", with no cost lever', async () => {
    const ctx = makeCtx({
      waves: { 'abc123-s1': () => wave('abc123-s1', [leg('a', review('a'), 'abc123-s1', 1), leg('b', prose('b'), 'abc123-s1', 2)]) },
      solos: { 'abc123-p1': () => ({ wave: null, exitCode: 1, errorDoc: { code: 'SOMETHING_ELSE', message: 'm' } }),
        'abc123-p2': () => ({ wave: null, exitCode: 1, errorDoc: null }) },
    });
    await runStage1(ctx);
    const [n] = lostOf(ctx);
    expect(n.why).toContain('both findings repairs failed: abc123-p1 returned no leg; abc123-p2 returned no leg');
    expect(n.remedy).toBeUndefined();
    expect(n.data.skipped).toBeNull();
    expect(n.data.repairs).toEqual([{ waveId: 'abc123-p1', status: null, reason: null }, { waveId: 'abc123-p2', status: null, reason: null }]);
  });

  test('an ORDINARY-retry-healed seat: the heal clause without budgets', async () => {
    const ctx = makeCtx({
      waves: {
        'abc123-s1': () => wave('abc123-s1', [leg('a', review('a'), 'abc123-s1', 1), leg('b', '', 'abc123-s1', 2, { status: 'error', error: 'boom' })]),
        'abc123-s1r1': () => wave('abc123-s1r1', [leg('b', prose('b'), 'abc123-s1r1', 1)]),
      },
      solos: { 'abc123-p1': () => wave('abc123-p1', [leg('b', 'x', 'abc123-p1', 1)]), 'abc123-p2': () => wave('abc123-p2', [leg('b', 'y', 'abc123-p2', 1)]) },
    });
    await runStage1(ctx);
    const [n] = lostOf(ctx);
    expect(n.why.endsWith('; the seat had been healed by its retry, so the earlier Recovered line for it no longer holds')).toBe(true);
    expect(n.why).not.toContain('output tokens');
    expect(n.data).toMatchObject({ healedOn: 'abc123-s1r1' });
    expect(n.data.outputBudget).toBeUndefined();
  });

  test('a CRITIC seat (not a bench seat) whose repairs fail gets the note too', async () => {
    const ctx = makeCtx({
      models: ['a', 'b'], critic: 'c',
      waves: { 'abc123-s1': () => wave('abc123-s1', [leg('a', review('a'), 'abc123-s1', 1), leg('b', review('b'), 'abc123-s1', 2)]) },
      solos: {
        'abc123-c1': () => wave('abc123-c1', [leg('c', prose('c'), 'abc123-c1', 1)]),
        'abc123-p1': () => wave('abc123-p1', [leg('c', 'no', 'abc123-p1', 1)]),
        'abc123-p2': () => wave('abc123-p2', [leg('c', 'no', 'abc123-p2', 1)]),
      },
    });
    const r = await runStage1(ctx);
    const c = r.reviews.find((x) => x.modelInput === 'c');
    expect(c.role).toBe('critic');
    expect(c.findings).toEqual([]);
    expect(lostOf(ctx).map((n) => [n.what, n.data.repairWaveIds]))
      .toEqual([["seat c's findings did not reach the tally", ['abc123-p1', 'abc123-p2']]]);
    expect(ctx._degraded.value).toBe(true);
  });

  test('two seats both lost: two notes, one per seat, in seat order', async () => {
    const ctx = makeCtx({
      models: ['a', 'b', 'c'],
      waves: { 'abc123-s1': () => wave('abc123-s1', [leg('a', review('a'), 'abc123-s1', 1), leg('b', prose('b'), 'abc123-s1', 2), leg('c', prose('c'), 'abc123-s1', 3)]) },
      solos: Object.fromEntries([1, 2, 3, 4].map((i) => [`abc123-p${i}`, () => wave(`abc123-p${i}`, [leg('x', 'no', `abc123-p${i}`, 1)])])),
    });
    await runStage1(ctx);
    expect(lostOf(ctx).map((n) => [n.data.seat, n.data.repairWaveIds])).toEqual([['b', ['abc123-p1', 'abc123-p2']], ['c', ['abc123-p3', 'abc123-p4']]]);
  });
});

describe('runStage1: GREEN at HEAD — the outcomes that are NOT this note are unchanged', () => {
  test('a repair that succeeds: no findings-lost note, the sink never degrades', async () => {
    const ctx = makeCtx({
      waves: { 'abc123-s1': () => wave('abc123-s1', [leg('a', review('a'), 'abc123-s1', 1), leg('b', prose('b'), 'abc123-s1', 2)]) },
      solos: { 'abc123-p1': () => wave('abc123-p1', [leg('b', block('b'), 'abc123-p1', 1)]) },
    });
    const r = await runStage1(ctx);
    expect(lostOf(ctx)).toEqual([]);
    expect(ctx.degrade.all()).toEqual([]);
    expect(ctx._degraded.value).toBe(false);
    expect(r.reviews.find((x) => x.modelInput === 'b')).toMatchObject({ conformance: 'repaired', findingsUnverified: true });
  });

  test('a valid findings block: no repair, no note', async () => {
    const ctx = makeCtx({
      waves: { 'abc123-s1': () => wave('abc123-s1', [leg('a', review('a'), 'abc123-s1', 1), leg('b', review('b'), 'abc123-s1', 2)]) },
    });
    await runStage1(ctx);
    expect(ctx._solos).toEqual([]);
    expect(ctx.degrade.all()).toEqual([]);
    expect(ctx._degraded.value).toBe(false);
  });

  test('a refused repair (count changed) keeps its own surfaces and gets no findings-lost note', async () => {
    const two = `${'```'}json${NL}${JSON.stringify({ overall: 'x', findings: [
      { id: 1, severity: 'major', claim: 'c1', location: 'l', rationale: 'r' }, { id: 2, severity: 'minor', claim: 'c2', location: 'l', rationale: 'r' }] })}${NL}${'```'}`;
    const broken = `Prose.${NL}${NL}${'```'}json${NL}{"overall":"x","findings":[{"id":1,"severity":"major","claim":"c"}]}${NL}${'```'}${NL}`;
    const ctx = makeCtx({
      waves: { 'abc123-s1': () => wave('abc123-s1', [leg('a', review('a'), 'abc123-s1', 1), leg('b', broken, 'abc123-s1', 2)]) },
      solos: { 'abc123-p1': () => wave('abc123-p1', [leg('b', two, 'abc123-p1', 1)]) },
    });
    const r = await runStage1(ctx);
    expect(r.reviews.find((x) => x.modelInput === 'b').repairRefused).toMatchObject({ code: 'REPAIR_CHANGED_FINDING_COUNT' });
    expect(lostOf(ctx)).toEqual([]);
    expect(ctx._degraded.value).toBe(false);
  });
});

describe('the findings-lost channel on every reader', () => {
  const NOTE = { kind: 'degrade', channel: 'findings-lost', what: "seat qwen's findings did not reach the tally",
    why: 'x', effect: 'y', data: { seat: 'qwen', repairWaveIds: ['r-p1', 'r-p2'], repairs: [], skipped: null } };

  test('is registered (LOSTCHANNELUNREG)', () => {
    expect(DEGRADE_CHANNELS.has('findings-lost')).toBe(true);
  });

  test('verdict-seat-loss does not count it as a lost seat (its review was read)', () => {
    const { deriveSeatLoss } = require('../../src/council/verdict-seat-loss');
    expect(deriveSeatLoss({ runId: 'r', critic: 'qwen', degrades: [NOTE] }))
      .toEqual({ criticRequested: 'qwen', criticSeated: true, reason: null, deadBenchSeats: [] });
    expect(deriveSeatLoss({ runId: 'r', critic: 'gpt', degrades: [NOTE] }).deadBenchSeats).toEqual([]);
  });

  test('the Workspace dead-seat reader renders no dead-seat row for it', () => {
    const { deadSeats } = require('../../electron/workspace-ui/live-dead-seats');
    expect(deadSeats([NOTE], null, [], {})).toEqual([]);
  });
});

describe('a real council run (runCouncil, scripted launchers): exit 2, recorded, reported, named at the end', () => {
  const { runCouncil } = require('../../src/council/run');
  const { scriptedLaunchers, happyScript, baseOptions, mkLeg, okWave, judgeOut } = require('./helpers/fake-launchers');
  const Ajv2020 = require('ajv/dist/2020');
  const schema = (f) => new Ajv2020({ strict: false }).compile(JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'schemas', f), 'utf-8')));

  // qwen (Review C) reviews in prose only; both repairs return prose again. The judges adjudicate A1/B1.
  const lostScript = () => ({
    ...happyScript(),
    'abc123-s1': (opts) => okWave(opts.models.map((m) => mkLeg(m, m === 'qwen' ? prose(m) : review(m)))),
    'abc123-p1': () => okWave([mkLeg('qwen', 'no block here')]),
    'abc123-p2': () => okWave([mkLeg('qwen', 'nor here')]),
    'abc123-s2': () => okWave(['gemini', 'gpt', 'qwen'].map((j) => mkLeg(j, judgeOut(['Review A', 'Review B', 'Review C'],
      [{ id: 'A1', verdict: 'agree' }, { id: 'B1', verdict: 'agree' }])))),
  });

  async function go(script) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'findings-lost-run-'));
    const errs = [];
    const spy = jest.spyOn(process.stderr, 'write').mockImplementation((s) => { errs.push(String(s)); return true; });
    let res;
    try {
      res = await runCouncil(baseOptions(dir), { launchers: scriptedLaunchers(script), appendRunFn: () => {},
        statsFn: () => [], installSignalAbortFn: () => () => {} });
    } finally { spy.mockRestore(); }
    const runDir = path.join(dir, 'council-abc123');
    const read = (f) => fs.readFileSync(path.join(runDir, f), 'utf-8');
    const out = { exitCode: res.exitCode, stderr: errs.join(''), run: JSON.parse(read('run.json')),
      verdict: JSON.parse(read('verdict.json')), tally: JSON.parse(read('tally.json')), html: read('report.html') };
    fs.rmSync(dir, { recursive: true, force: true });
    return out;
  }

  test('one lost seat vs the happy run', async () => {
    const control = await go(happyScript());
    const lost = await go(lostScript());
    expect(control.exitCode).toBe(0);
    expect(lost.exitCode).toBe(2);
    const rec = (doc) => (doc.degrades || []).filter((d) => d.channel === 'findings-lost');
    expect(rec(lost.run)).toHaveLength(1);
    expect(rec(lost.verdict)).toHaveLength(1);
    expect(rec(lost.verdict)[0].data.seat).toBe('qwen');
    expect(rec(control.verdict)).toEqual([]);
    expect(lost.tally.findings.map((f) => f.raiser)).toEqual(['gemini', 'gpt']); // nothing from qwen
    // The census is unchanged in shape and still counts it reviewed (no new field).
    expect(lost.verdict.seatsReviewed).toEqual({ reviewed: 3, unverified: 0, refused: 0, of: 3 });
    expect(lost.verdict.seatLoss || null).toBeNull();
    // The report's "What was lost" lists it.
    expect(lost.html).toContain('What was lost');
    expect(lost.html).toContain('findings-lost');
    expect(control.html).not.toContain('findings-lost');
    // The Notice at the moment of the loss, and the end-of-run Notice naming the seat (FINISHSILENT).
    expect(lost.stderr).toContain("Notice: seat qwen's findings did not reach the tally");
    expect(lost.stderr).toContain("Notice: 1 of 3 seats' findings did not reach the tally (qwen) — see \"What was lost\" in report.html");
    expect(control.stderr).not.toContain('did not reach the tally');
    // The degrade round-trips through both documents' schemas.
    const vRun = schema('council-run.schema.json');
    const vVerdict = schema('council-verdict.schema.json');
    expect(vRun(lost.run) || vRun.errors).toBe(true);
    expect(vVerdict(lost.verdict) || vVerdict.errors).toBe(true);
    // The record prints through the one voice.
    expect(formatDegrade(rec(lost.verdict)[0])).toMatch(/^Notice: seat qwen's findings did not reach the tally — /);
  }, 30000);
});
