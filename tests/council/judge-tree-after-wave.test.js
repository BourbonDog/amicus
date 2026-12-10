// tests/council/judge-tree-after-wave.test.js
'use strict';
// #307 council r2, item 2: the copy is checked again AFTER a wave launched with read tools returns. Before, nothing
// checked after the last reading launch, so a copy a temp cleaner removed while the judge wave ran went unsaid: a typed
// `--tree-judges` run could exit 0 with no `judge-tree-lost` line. Found gone after the wave, the run takes the
// lost-copy path with the record kept (that wave read): `coverage.tools.judges` and `treeJudges: true` stay,
// `treeJudgesSkipped` is recorded, one line on `judge-tree-lost` (a Note on a default run, a Notice and exit 2 on a
// typed one) says the copy was found gone after the wave, and later legs run with no tools. The run's own cleanup of
// the copy is never reported because every check runs inside runCouncil and the CLI releases the copy only after
// runCouncil returns; that release point is pinned by tests/cli-council-run-tree.test.js ("--tree-from a folder:
// runCouncil gets a live tree, ... the copy is released after"). The debate round's case is in
// tests/council/judge-tree-debate-relaunch.test.js.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { runStage2 } = require('../../src/council/run-stages');
const { assignLabels, toGlobalFindings } = require('../../src/council/anonymize');
const { buildSeats } = require('../../src/council/seats');
const { createDegradeSink } = require('../../src/council/run-degrade');
const runState = require('../../src/council/run-state');
const stage2 = require('../../src/council/briefings-stage2');
const { JUDGE_TREE_PREAMBLE } = require('../../src/council/briefings-judge-tree');
const { formatDegrade } = require('../../src/utils/degrade');

let tmp;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'judge-tree-after-')); });
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

const NL = String.fromCharCode(10);
const fenced = (obj) => NL + NL + '```json' + NL + JSON.stringify(obj) + NL + '```' + NL;
const review = (n) => `Prose review ${n}.` + fenced({ overall: 'take', findings: [{ id: 1, severity: 'major', claim: `claim-${n}`, location: 'l', rationale: 'r' }] });
const GOOD_A = 'Judged.' + fenced({ ranking: ['Review B', 'Review A'], adjudications: [{ id: 'A1', verdict: 'agree' }, { id: 'B1', verdict: 'neutral' }] });
const GOOD_B = 'Judged.' + fenced({ ranking: ['Review A', 'Review B'], adjudications: [{ id: 'A1', verdict: 'agree' }, { id: 'B1', verdict: 'dispute' }] });
const mkLeg = (model, summary, waveId, slot, extra = {}) => ({
  taskId: `${waveId}-${slot}`, waveId, model, modelInput: model, status: 'complete', summary,
  durationMs: 1000, usage: { cost: { amount: 0.01, source: 'reported' } }, ...extra,
});
const okWave = (legs) => ({ wave: { status: 'complete', legs }, exitCode: 0 });
const seats = buildSeats(['gemini', 'gpt'], null, null);
const reviews = () => [
  { model: 'gemini', modelInput: 'gemini', role: 'seat', text: review('gemini'), conformance: 'clean', seat: seats[0],
    findings: [{ id: 1, severity: 'major', claim: 'c', location: 'l', rationale: 'r' }] },
  { model: 'gpt', modelInput: 'gpt', role: 'seat', text: review('gpt'), conformance: 'clean', seat: seats[1],
    findings: [{ id: 1, severity: 'nit', claim: 'c', location: 'l', rationale: 'r' }] },
];
const labels = assignLabels(['gemini', 'gpt']);
const globalFindings = [
  ...toGlobalFindings('A', 'gemini', [{ id: 1, severity: 'major', claim: 'c' }]),
  ...toGlobalFindings('B', 'gpt', [{ id: 1, severity: 'nit', claim: 'c' }]),
];
const TREE_TOOLS = ['glob', 'grep', 'read'];
const stage2Args = () => ({ reviews: reviews(), labels, globalFindings });
const solo = (opts) => okWave([mkLeg(opts.model, opts.model === 'gemini' ? GOOD_A : GOOD_B, opts.waveId, 1)]);

/** A reading run (the launch gate settled o.judgeTree true) with a recording launcher. */
function makeRun({ onWave, onSolo = solo, typed = false } = {}) {
  const runDir = path.join(tmp, 'council-r1');
  fs.mkdirSync(runDir, { recursive: true });
  const treeDir = path.join(tmp, 'copy');
  fs.mkdirSync(treeDir, { recursive: true });
  const coverage = { access: 'tree', tools: { seats: TREE_TOOLS.slice(), judges: TREE_TOOLS.slice() }, parts: [] };
  runState.checkpoint(runDir, { coverage, treeJudges: true });
  const calls = [];
  const solos = [];
  const degraded = { value: false };
  const lines = [];
  const o = { briefing: 'material', models: ['gemini', 'gpt'], runId: 'r1', runDir, timeout: 10, gateway: 'auto',
    noValidateModel: false, noCostGate: false, date: '2026-12-09', councilName: 'nightly', tag: 't', seats, coverage,
    tree: { dir: treeDir, source: 'git' }, judgeTree: true, ...(typed ? { treeJudges: true } : {}) };
  const ctx = {
    o,
    launchers: {
      launchWave: async (opts) => { calls.push(opts); return onWave(opts, treeDir); },
      launchSolo: async (opts) => {
        solos.push(opts);
        const r = await onSolo(opts, treeDir);
        return { ...r, leg: (r.wave && r.wave.legs && r.wave.legs[0]) || null };
      },
    },
    addWave: () => {},
    overBudget: () => false,
    degrade: createDegradeSink({ runDir, degraded, write: (s) => lines.push(s) }),
    scratchDir: path.join(runDir, '_scratch'),
  };
  return { ctx, o, calls, solos, treeDir, degraded, lines };
}
const lostNotes = (ctx) => ctx.degrade.all().filter(d => d.channel === 'judge-tree-lost');
const gone = (dir) => fs.rmSync(dir, { recursive: true, force: true });

/** The record a reading wave leaves when the copy was found gone after it: reading kept, the skip beside it. */
function expectKeptRecord(o, reason) {
  expect(o.judgesRead).toBe(true);
  expect(o.judgeTree).toBe(false);
  expect(o.coverage.tools.judges).toEqual(TREE_TOOLS);
  const run = runState.readRun(o.runDir);
  expect(run.treeJudges).toBe(true);
  expect(run.treeJudgesSkipped).toEqual({ reason });
  expect(run.coverage.tools.judges).toEqual(TREE_TOOLS);
}

describe('the copy is checked again after the judge wave returns', () => {
  test('the copy gone when the judge wave returns, default run: one Note, the record kept, the relaunch blind', async () => {
    const { ctx, o, calls, solos, degraded, lines } = makeRun({
      onWave: (opts, treeDir) => {
        gone(treeDir);   // a temp cleaner removes the copy while the judges are reading
        return okWave([mkLeg('gemini', 'deliberating only', opts.waveId, 1, { promoted: true }), mkLeg('gpt', GOOD_B, opts.waveId, 2)]);
      },
    });
    await runStage2(ctx, stage2Args());
    expect(calls[0].role).toBe('judge');   // the wave itself read
    const notes = lostNotes(ctx);
    expect(notes).toHaveLength(1);
    expect(notes[0].kind).toBe('info');
    expect(notes[0].why).toBe('the copy of the project was no longer in its temporary folder when the judge wave ended');
    expect(notes[0].effect).toBe('some legs in the judge wave may not have been able to open files; after it, judge and debate legs had no read tools and saw the reviews and the briefing material only; a raiser\'s unchecked mark is lifted only if the whole material was shown');
    expect(notes[0].why).not.toMatch(/when judging started/);
    expect(lines.filter((l) => l.includes('judges could not read the copy'))).toHaveLength(1);
    expect(lines.join('')).toMatch(/^Note: /m);
    expect(degraded.value).toBe(false);
    expectKeptRecord(o, 'the copy was gone when the judge wave ended');
    // Later legs run with no tools: the promoted judge's relaunch gets the no-tools bundle, and no second note.
    expect(solos).toHaveLength(1);
    expect('role' in solos[0]).toBe(false);
    expect('directory' in solos[0]).toBe(false);
    expect(solos[0].prompt.startsWith(stage2.JUDGE_NO_TOOLS_PREAMBLE)).toBe(true);
    expect(solos[0].prompt).not.toContain(JUDGE_TREE_PREAMBLE);
  });

  test('the copy gone when the judge wave returns, typed --tree-judges: a Notice and the run degrades (exit 2)', async () => {
    const { ctx, o, degraded, lines } = makeRun({ typed: true,
      onWave: (opts, treeDir) => { gone(treeDir); return okWave([mkLeg('gemini', GOOD_A, opts.waveId, 1), mkLeg('gpt', GOOD_B, opts.waveId, 2)]); } });
    await runStage2(ctx, stage2Args());
    const notes = lostNotes(ctx);
    expect(notes).toHaveLength(1);
    expect(notes[0].kind).toBe('degrade');
    expect(notes[0].effect).toMatch(/; will exit degraded \(2\)$/);
    expect(formatDegrade(notes[0])).toMatch(/^Notice: /);
    expect(lines.join('')).toMatch(/^Notice: /m);
    expect(degraded.value).toBe(true);
    expectKeptRecord(o, 'the copy was gone when the judge wave ended');
  });

  test('the copy still there when the judge wave returns: no line, reading stays on', async () => {
    const { ctx, o } = makeRun({ onWave: (opts) => okWave([mkLeg('gemini', GOOD_A, opts.waveId, 1), mkLeg('gpt', GOOD_B, opts.waveId, 2)]) });
    await runStage2(ctx, stage2Args());
    expect(lostNotes(ctx)).toHaveLength(0);
    expect(o.judgeTree).toBe(true);
    expect(o.judgesRead).toBe(true);
    expect(runState.readRun(o.runDir).treeJudgesSkipped).toBeUndefined();
  });


  // Fix round 1 (B-M4): a relaunch that launched nothing (a budget refusal returns `wave: null`) had no legs that
  // could have failed to open files, so the after-check does not run for it, as run-stage2.js guards the judge wave.
  test('a reading relaunch that launched nothing (wave null): no after-check, no line', async () => {
    const { ctx, o, solos } = makeRun({
      onWave: (opts) => okWave([mkLeg('gemini', 'deliberating only', opts.waveId, 1, { promoted: true }), mkLeg('gpt', GOOD_B, opts.waveId, 2)]),
      onSolo: (opts, treeDir) => { gone(treeDir); return { wave: null, exitCode: 1 }; },
    });
    await runStage2(ctx, stage2Args());
    expect(solos[0].role).toBe('judge');
    expect(lostNotes(ctx)).toHaveLength(0);
    expect(o.judgeTree).toBe(true);
  });

  test('the copy gone when a reading relaunch returns: one Note naming the relaunch', async () => {
    const { ctx, o, solos } = makeRun({
      onWave: (opts) => okWave([mkLeg('gemini', 'deliberating only', opts.waveId, 1, { promoted: true }), mkLeg('gpt', GOOD_B, opts.waveId, 2)]),
      onSolo: (opts, treeDir) => { gone(treeDir); return solo(opts); },
    });
    await runStage2(ctx, stage2Args());
    expect(solos[0].role).toBe('judge');   // the relaunch read
    const notes = lostNotes(ctx);
    expect(notes).toHaveLength(1);
    expect(notes[0].why).toBe('the copy of the project was no longer in its temporary folder when a judge relaunch ended');
    expectKeptRecord(o, 'the copy was gone when a judge relaunch ended');
  });
});
