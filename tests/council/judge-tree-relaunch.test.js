// tests/council/judge-tree-relaunch.test.js
'use strict';
// #307 step 4, Task 6 fix round 1: a promoted judge's relaunch asks again whether the copy is there at the moment it
// launches. Gone: the lost-copy path runs once and the relaunch is a no-tools ask (no role, no folder, the no-tools
// bundle). The wave that already read stays on the record: `o.judgesRead`, run.json's `treeJudges: true` and the
// coverage record's judge tools are kept beside `treeJudgesSkipped` (council round 1, item 2). A task run never reads,
// whatever o.judgeTree says.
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
const { judgesReadNow } = require('../../src/council/judge-tree');

const LINK_TYPE = process.platform === 'win32' ? 'junction' : 'dir';
let canSymlink = true;
{
  const probe = fs.mkdtempSync(path.join(os.tmpdir(), 'judge-tree-relaunch-probe-'));
  fs.mkdirSync(path.join(probe, 'target'));
  try { fs.symlinkSync(path.join(probe, 'target'), path.join(probe, 'link'), LINK_TYPE); } catch { canSymlink = false; }
  fs.rmSync(probe, { recursive: true, force: true });
}

let tmp;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'judge-tree-relaunch-')); });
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

/** A reading run (the launch gate settled o.judgeTree true) with a recording launcher. */
function makeRun({ onWave, onSolo, intent } = {}) {
  const runDir = path.join(tmp, 'council-r1');
  fs.mkdirSync(runDir, { recursive: true });
  const treeDir = path.join(tmp, 'copy');
  fs.mkdirSync(treeDir, { recursive: true });
  const coverage = { access: 'tree', tools: { seats: TREE_TOOLS.slice(), judges: TREE_TOOLS.slice() }, parts: [] };
  runState.checkpoint(runDir, { coverage, treeJudges: true });
  const calls = [];
  const solos = [];
  const o = { briefing: 'material', models: ['gemini', 'gpt'], runId: 'r1', runDir, timeout: 10, gateway: 'auto',
    noValidateModel: false, noCostGate: false, date: '2026-12-09', councilName: 'nightly', tag: 't',
    fallback: ['fb-model'], catalog: { 'fb-model': { id: 'fb-model' } }, seats, coverage,
    tree: { dir: treeDir, source: 'git' }, judgeTree: true, ...(intent ? { intent } : {}) };
  const ctx = {
    o,
    launchers: {
      launchWave: async (opts) => { calls.push(opts); return onWave(opts); },
      launchSolo: async (opts) => {
        solos.push(opts);
        const r = await onSolo(opts);
        return { ...r, leg: (r.wave && r.wave.legs && r.wave.legs[0]) || null };
      },
    },
    addWave: () => {},
    overBudget: () => false,
    degrade: createDegradeSink({ runDir, degraded: { value: false }, write: () => {} }),
    scratchDir: path.join(runDir, '_scratch'),
  };
  return { ctx, o, calls, solos, treeDir };
}
const stage2Args = () => ({ reviews: reviews(), labels, globalFindings });
const lostNotes = (ctx) => ctx.degrade.all().filter(d => d.channel === 'judge-tree-lost');
const solo = (opts) => okWave([mkLeg(opts.model, opts.model === 'gemini' ? GOOD_A : GOOD_B, opts.waveId, 1)]);

/** Expect a relaunch launched without tools: no role, no folder, the no-tools bundle. */
function expectBlindRelaunch(s) {
  expect('role' in s).toBe(false);
  expect('directory' in s).toBe(false);
  expect(s.prompt.startsWith(stage2.JUDGE_NO_TOOLS_PREAMBLE)).toBe(true);
  expect(s.prompt).not.toContain(JUDGE_TREE_PREAMBLE);
}

/**
 * Run `fn` once, after the judge wave has returned and been checked (judge-tree.js :: judgesReadAfter, #307 council
 * r2) and before the first relaunch: the relaunch loop's budget check (run-stage2-judge.js) is the first call into
 * `ctx.overBudget` in Stage 2. A copy removed inside `onWave` would be found by the after-wave check instead
 * (tests/council/judge-tree-after-wave.test.js).
 */
function beforeFirstRelaunch(ctx, fn) {
  let done = false;
  ctx.overBudget = () => { if (!done) { done = true; fn(); } return false; };
}

describe('a promoted judge\'s relaunch re-checks the copy', () => {
  test('the copy removed before a promoted judge\'s relaunch: the relaunch is no-tools, one note, the earlier reading kept on the record', async () => {
    const { ctx, o, calls, solos } = makeRun({
      onWave: (opts) => okWave([mkLeg('gemini', 'deliberating only', opts.waveId, 1, { promoted: true }), mkLeg('gpt', GOOD_B, opts.waveId, 2)]),
      onSolo: solo,
    });
    beforeFirstRelaunch(ctx, () => fs.rmSync(o.tree.dir, { recursive: true, force: true }));   // the copy goes after the wave, before -q1
    await runStage2(ctx, stage2Args());
    expect(calls[0].role).toBe('judge');   // the wave itself read
    expect(solos.map(s => s.waveId)).toEqual(['r1-q1']);
    expectBlindRelaunch(solos[0]);
    expect(solos[0].fallback).toEqual(['fb-model']);
    const notes = lostNotes(ctx);
    expect(notes).toHaveLength(1);
    expect(notes[0].why).toBe('the copy of the project was no longer in its temporary folder when a judge relaunch started');
    // The wave already sent what it opened to the judges' providers: that stays on the record (council round 1, item 2).
    expect(o.judgesRead).toBe(true);
    expect(o.judgeTree).toBe(false);
    expect(o.coverage.tools.judges).toEqual(TREE_TOOLS);
    const run = runState.readRun(o.runDir);
    expect(run.treeJudges).toBe(true);
    expect(run.treeJudgesSkipped).toEqual({ reason: 'the copy was gone when a judge relaunch started' });
    expect(run.coverage.tools.judges).toEqual(TREE_TOOLS);
    expect(require('../../src/council/tree-outcome').treeStatusOf({ ...run, tree: { source: 'git', files: 1, bytes: 1 } }))
      .toMatchObject({ judges: true, judgesSkipped: 'the copy was gone when a judge relaunch started' });
    expect(require('../../src/council/coverage').coverageLine({ ...run.coverage, parts: [{ briefingBytes: 8 }] })).toContain('judges: glob, grep, read');
  });

  (canSymlink ? test : test.skip)('the copy replaced by a link before the relaunch counts as gone (skipped where the OS refuses link creation)', async () => {
    const { ctx, o, solos } = makeRun({
      onWave: (opts) => okWave([mkLeg('gemini', 'deliberating only', opts.waveId, 1, { promoted: true }), mkLeg('gpt', GOOD_B, opts.waveId, 2)]),
      onSolo: solo,
    });
    beforeFirstRelaunch(ctx, () => {
      const elsewhere = path.join(tmp, 'elsewhere');
      fs.mkdirSync(elsewhere);
      fs.rmSync(o.tree.dir, { recursive: true, force: true });
      fs.symlinkSync(elsewhere, o.tree.dir, LINK_TYPE);
    });
    await runStage2(ctx, stage2Args());
    expectBlindRelaunch(solos[0]);
    expect(lostNotes(ctx)).toHaveLength(1);
    expect(o.judgesRead).toBe(true);
    expect(o.coverage.tools.judges).toEqual(TREE_TOOLS);
  });

  test('two promoted judges, the copy removed before the first relaunch: both relaunches are no-tools, still one note', async () => {
    const { ctx, o, solos } = makeRun({
      onWave: (opts) => okWave([mkLeg('gemini', 'deliberating', opts.waveId, 1, { promoted: true }), mkLeg('gpt', 'deliberating', opts.waveId, 2, { promoted: true })]),
      onSolo: solo,
    });
    beforeFirstRelaunch(ctx, () => fs.rmSync(o.tree.dir, { recursive: true, force: true }));
    await runStage2(ctx, stage2Args());
    expect(solos.map(s => s.waveId)).toEqual(['r1-q1', 'r1-q2']);
    for (const s of solos) { expectBlindRelaunch(s); }
    expect(lostNotes(ctx)).toHaveLength(1);
    expect(o.judgesRead).toBe(true);
    expect(runState.readRun(o.runDir).treeJudges).toBe(true);
  });
});

describe('a task run never reads', () => {
  test('judgeTree true, intent task, a usable folder: judgesReadNow is false with no note, and the wave launches without a role', async () => {
    const { ctx, o, calls } = makeRun({ intent: 'task', onWave: () => ({ wave: null, exitCode: 1 }), onSolo: solo });
    expect(judgesReadNow(ctx)).toBe(false);
    expect(o.judgeTree).toBe(true);
    await runStage2(ctx, stage2Args());
    expect('role' in calls[0]).toBe(false);
    expect('directory' in calls[0]).toBe(false);
    expect(lostNotes(ctx)).toHaveLength(0);
    expect(ctx.degrade.all()).toHaveLength(0);
    expect(o.judgesRead).toBeUndefined();
  });
});
