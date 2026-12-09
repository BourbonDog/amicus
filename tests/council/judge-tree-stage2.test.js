// tests/council/judge-tree-stage2.test.js
'use strict';
// #307 step 4, Task 6: when the launch gate settled that judges read the copy (`o.judgeTree === true`), the Stage-2
// judge wave is launched as `role: 'judge'` with the copy as its folder and briefed with JUDGE_TREE_PREAMBLE; a
// promoted judge's relaunch reads too, a repair never does. A copy gone by the time judging starts is announced on
// `judge-tree-lost` and the run goes on with judges that do not read. A run that does not read is unchanged.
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
const { judgesReadNow, judgeLaunchOpt, judgeTreeLostNote } = require('../../src/council/judge-tree');

const LINK_TYPE = process.platform === 'win32' ? 'junction' : 'dir';

let tmp;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'judge-tree-s2-')); });
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

let canSymlink = true;
{
  const probe = fs.mkdtempSync(path.join(os.tmpdir(), 'judge-tree-s2-probe-'));
  fs.mkdirSync(path.join(probe, 'target'));
  try { fs.symlinkSync(path.join(probe, 'target'), path.join(probe, 'link'), LINK_TYPE); } catch { canSymlink = false; }
  fs.rmSync(probe, { recursive: true, force: true });
}

const review = (n) => `Prose review ${n}.` + String.fromCharCode(10, 10) + '```json' + String.fromCharCode(10)
  + JSON.stringify({ overall: 'take', findings: [{ id: 1, severity: 'major', claim: `claim-${n}`, location: 'l', rationale: 'r' }] })
  + String.fromCharCode(10) + '```' + String.fromCharCode(10);
const judgeOut = (ranking, adjudications) => 'Judged.' + String.fromCharCode(10, 10) + '```json' + String.fromCharCode(10)
  + JSON.stringify({ ranking, adjudications }) + String.fromCharCode(10) + '```' + String.fromCharCode(10);
const GOOD_A = judgeOut(['Review B', 'Review A'], [{ id: 'A1', verdict: 'agree' }, { id: 'B1', verdict: 'neutral' }]);
const GOOD_B = judgeOut(['Review A', 'Review B'], [{ id: 'A1', verdict: 'agree' }, { id: 'B1', verdict: 'dispute' }]);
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

/**
 * A run context for the real runStage2 with a recording launcher. `reading` sets what the launch gate would have
 * settled; `typed` is what the user typed for --tree-judges. The copy is a real folder under the test's temp root.
 */
function makeRun({ reading = true, typed, onWave, onSolo } = {}) {
  const runDir = path.join(tmp, 'council-r1');
  fs.mkdirSync(runDir, { recursive: true });
  const treeDir = path.join(tmp, 'copy');
  fs.mkdirSync(treeDir, { recursive: true });
  const coverage = { access: 'tree', tools: { seats: TREE_TOOLS.slice(), judges: reading ? TREE_TOOLS.slice() : [] }, parts: [] };
  runState.checkpoint(runDir, { coverage, ...(reading ? { treeJudges: true } : {}) });
  const degraded = { value: false };
  const calls = [];
  const solos = [];
  const o = { briefing: 'material', models: ['gemini', 'gpt'], runId: 'r1', runDir, timeout: 10, gateway: 'auto',
    noValidateModel: false, noCostGate: false, date: '2026-12-09', councilName: 'nightly', tag: 't',
    fallback: ['fb-model'], catalog: { 'fb-model': { id: 'fb-model' } }, seats, coverage,
    tree: { dir: treeDir, source: 'git' },
    ...(reading ? { judgeTree: true } : {}), ...(typed === undefined ? {} : { treeJudges: typed }) };
  const ctx = {
    o,
    launchers: {
      launchWave: async (opts) => { calls.push(opts); return (onWave || (() => okWave([
        mkLeg('gemini', GOOD_A, opts.waveId, 1), mkLeg('gpt', GOOD_B, opts.waveId, 2)])))(opts); },
      launchSolo: async (opts) => {
        solos.push(opts);
        const r = await (onSolo || (() => { throw new Error('no solo expected'); }))(opts);
        return { ...r, leg: (r.wave && r.wave.legs && r.wave.legs[0]) || null };
      },
    },
    addWave: () => {},
    overBudget: () => false,
    degrade: createDegradeSink({ runDir, degraded, write: () => {} }),
    scratchDir: path.join(runDir, '_scratch'),
  };
  return { ctx, o, calls, solos, degraded, treeDir, runDir };
}

const stage2Args = () => ({ reviews: reviews(), labels, globalFindings });
const readRun = (runDir) => JSON.parse(fs.readFileSync(path.join(runDir, 'run.json'), 'utf-8'));
const stripPrompt = ({ prompt, ...rest }) => rest;   // eslint-disable-line no-unused-vars
const lostNotes = (ctx) => ctx.degrade.all().filter(d => d.channel === 'judge-tree-lost');

describe('the judge wave reads the copy', () => {
  test('judgeTree true and the folder exists: role judge, directory = the copy, project = _scratch, tree preamble, fallback and catalog kept; judgesRead set', async () => {
    const { ctx, o, calls } = makeRun({ reading: true });
    await runStage2(ctx, stage2Args());
    expect(calls).toHaveLength(1);
    const w = calls[0];
    expect(w.role).toBe('judge');
    expect(w.directory).toBe(o.tree.dir);
    expect(w.project).toBe(ctx.scratchDir);
    expect(w.prompt.startsWith(JUDGE_TREE_PREAMBLE)).toBe(true);
    expect(w.prompt).not.toContain(stage2.JUDGE_NO_TOOLS_PREAMBLE);
    expect(w.fallback).toEqual(['fb-model']);
    expect(w.catalog).toEqual({ 'fb-model': { id: 'fb-model' } });
    expect(o.judgesRead).toBe(true);
    expect(lostNotes(ctx)).toHaveLength(0);
  });

  test('the wave comes back null (a budget refusal): judgesRead is not set', async () => {
    const { ctx, o, calls } = makeRun({ reading: true, onWave: () => ({ wave: null, exitCode: 1 }) });
    await runStage2(ctx, stage2Args());
    expect(calls[0].role).toBe('judge');
    expect(o.judgesRead).toBeUndefined();
  });

  test('an aborted wave returns early and does not throw', async () => {
    const { ctx } = makeRun({ reading: true, onWave: () => ({ wave: null, exitCode: 130 }) });
    const r = await runStage2(ctx, stage2Args());
    expect(r.aborted).toBe(130);
  });

  test.each([['false', false], ['unset', undefined]])('judgeTree %s: the launch options and prompt are today\'s exactly', async (_n, jt) => {
    const { ctx, o, calls } = makeRun({ reading: false });
    if (jt === false) { o.judgeTree = false; }
    await runStage2(ctx, stage2Args());
    const today = stage2.judgeBundleFor(undefined,
      { reviews: labels.entries.map((e, i) => ({ label: e.label, text: reviews()[i].text })), findings: globalFindings, date: o.date, briefing: o.briefing });
    expect(calls[0]).toStrictEqual({
      models: ['gemini', 'gpt'], prompt: today, project: ctx.scratchDir, waveId: 'r1-s2',
      timeout: 10, gateway: 'auto', noValidateModel: false, noCostGate: false,
      councilRunId: 'r1', councilName: 'nightly', tag: 't',
      fallback: ['fb-model'], catalog: { 'fb-model': { id: 'fb-model' } },
    });
    expect('role' in calls[0]).toBe(false);
    expect('directory' in calls[0]).toBe(false);
    expect(o.judgesRead).toBeUndefined();
    expect(ctx.degrade.all()).toHaveLength(0);
  });
});

describe('the copy is gone when judging starts', () => {
  test('not typed: one info note, no-tools preamble, no role, judgesRead unset, coverage judges emptied, run not degraded', async () => {
    const { ctx, o, calls, degraded, treeDir, runDir } = makeRun({ reading: true });
    fs.rmSync(treeDir, { recursive: true, force: true });
    await runStage2(ctx, stage2Args());
    const notes = lostNotes(ctx);
    expect(notes).toHaveLength(1);
    expect(notes[0].kind).toBe('info');
    expect(notes[0].why).toBe('the copy of the project was no longer in its temporary folder when judging started');
    expect(calls[0].prompt.startsWith(stage2.JUDGE_NO_TOOLS_PREAMBLE)).toBe(true);
    expect('role' in calls[0]).toBe(false);
    expect('directory' in calls[0]).toBe(false);
    expect(o.judgesRead).toBeUndefined();
    expect(o.judgeTree).toBe(false);
    expect(o.coverage.tools.judges).toEqual([]);
    expect(degraded.value).toBe(false);
    const run = readRun(runDir);
    expect(run.coverage.tools.judges).toEqual([]);
    expect('treeJudges' in run).toBe(false);
    expect(run.treeJudgesSkipped).toEqual({ reason: 'the copy was gone when judging started' });
    expect(o.treeJudgesSkipped).toEqual({ reason: 'the copy was gone when judging started' });
  });

  test('typed --tree-judges: the note is a degrade and the run exits degraded', async () => {
    const { ctx, degraded, treeDir } = makeRun({ reading: true, typed: true });
    fs.rmSync(treeDir, { recursive: true, force: true });
    await runStage2(ctx, stage2Args());
    const notes = lostNotes(ctx);
    expect(notes).toHaveLength(1);
    expect(notes[0].kind).toBe('degrade');
    expect(notes[0].effect.endsWith('; will exit degraded (2)')).toBe(true);
    expect(degraded.value).toBe(true);
  });

  (canSymlink ? test : test.skip)('the copy replaced by a link counts as gone', async () => {
    const { ctx, o, calls, treeDir } = makeRun({ reading: true });
    const elsewhere = path.join(tmp, 'elsewhere');
    fs.mkdirSync(elsewhere);
    fs.rmSync(treeDir, { recursive: true, force: true });
    fs.symlinkSync(elsewhere, treeDir, LINK_TYPE);
    await runStage2(ctx, stage2Args());
    expect(lostNotes(ctx)).toHaveLength(1);
    expect('role' in calls[0]).toBe(false);
    expect('directory' in calls[0]).toBe(false);
    expect(o.judgesRead).toBeUndefined();
  });
});

describe('relaunch reads, repair does not', () => {
  test('a promoted judge\'s relaunch carries role judge and the same bundle; its repair and an ordinary judge\'s repair carry neither role nor directory', async () => {
    const { ctx, o, calls, solos } = makeRun({
      reading: true,
      onWave: (opts) => okWave([
        mkLeg('gemini', 'deliberating only', opts.waveId, 1, { promoted: true }),
        mkLeg('gpt', 'no json at all', opts.waveId, 2),
      ]),
      onSolo: (opts) => {
        const text = opts.waveId === 'r1-q1' ? 'I checked the code; still no json' : opts.waveId === 'r1-q2' ? GOOD_A : GOOD_B;
        return okWave([mkLeg(opts.model, text, opts.waveId, 1)]);
      },
    });
    await runStage2(ctx, stage2Args());
    expect(solos.map(s => s.waveId)).toEqual(['r1-q1', 'r1-q2', 'r1-q3']);
    const [relaunch, repairOfRelaunch, repairOfOrdinary] = solos;
    expect(relaunch.role).toBe('judge');
    expect(relaunch.directory).toBe(o.tree.dir);
    expect(relaunch.prompt).toBe(calls[0].prompt);
    expect(relaunch.fallback).toEqual(['fb-model']);
    expect(relaunch.catalog).toEqual({ 'fb-model': { id: 'fb-model' } });
    for (const s of [repairOfRelaunch, repairOfOrdinary]) {
      expect('role' in s).toBe(false);
      expect('directory' in s).toBe(false);
    }
  });
});

describe('judge-tree.js helpers', () => {
  const ctxWith = (o) => {
    const runDir = path.join(tmp, 'run');
    fs.mkdirSync(runDir, { recursive: true });
    const notes = [];
    return { o: { runDir, ...o }, degrade: { note: (n) => notes.push(n) }, notes };
  };

  test('judgeLaunchOpt: reads gives role and the copy, otherwise nothing', () => {
    const ctx = { o: { tree: { dir: tmp } } };
    expect(judgeLaunchOpt(ctx, true)).toEqual({ role: 'judge', directory: tmp });
    expect(judgeLaunchOpt(ctx, false)).toEqual({});
  });

  test('judgeTreeLostNote: the fixed sentences; typed adds the exit', () => {
    const n = judgeTreeLostNote({ typed: false, stage: 'the debate round' });
    expect(n).toEqual({ kind: 'info', channel: 'judge-tree-lost', what: 'judges could not read the copy',
      why: 'the copy of the project was no longer in its temporary folder when the debate round started',
      effect: 'judges saw the reviews and the briefing material only; a raiser\'s unchecked mark is lifted only if the whole material was shown',
      remedy: 'run again; if a cleaner removes temporary files during long runs, exclude the amicus copy folder' });
    const t = judgeTreeLostNote({ typed: true, stage: 'judging' });
    expect(t.kind).toBe('degrade');
    expect(t.effect).toBe('judges saw the reviews and the briefing material only; a raiser\'s unchecked mark is lifted only if the whole material was shown; will exit degraded (2)');
  });

  test('judgeTree not true: false, no note, nothing written', () => {
    for (const jt of [undefined, false, 'true', 1]) {
      const ctx = ctxWith({ judgeTree: jt, tree: { dir: tmp } });
      expect(judgesReadNow(ctx)).toBe(false);
      expect(ctx.notes).toHaveLength(0);
      expect(fs.existsSync(path.join(ctx.o.runDir, 'run.json'))).toBe(false);
    }
  });

  test('once per run: a second call after a loss returns false and raises no second note', () => {
    const ctx = ctxWith({ judgeTree: true, tree: { dir: path.join(tmp, 'gone') } });
    expect(judgesReadNow(ctx)).toBe(false);
    expect(judgesReadNow(ctx, 'the debate round')).toBe(false);
    expect(ctx.notes).toHaveLength(1);
  });

  test.each([
    ['tree missing', undefined],
    ['tree not an object', 'C:/copy'],
    ['dir relative', { dir: path.join('rel', 'copy') }],
    ['dir not a string', { dir: 42 }],
    ['dir empty', { dir: '' }],
    ['dir a file', 'FILE'],
  ])('hostile value (%s): false, the lost-copy path, no throw, no directory', (_n, tree) => {
    if (tree === 'FILE') { const f = path.join(tmp, 'f.txt'); fs.writeFileSync(f, 'x'); tree = { dir: f }; }
    const ctx = ctxWith({ judgeTree: true, ...(tree === undefined ? {} : { tree }) });
    let reads;
    expect(() => { reads = judgesReadNow(ctx); }).not.toThrow();
    expect(reads).toBe(false);
    expect(ctx.notes).toHaveLength(1);
    expect(ctx.notes[0].channel).toBe('judge-tree-lost');
    expect(ctx.o.judgeTree).toBe(false);
    expect(judgeLaunchOpt(ctx, reads)).toEqual({});
  });

  test('a lost copy with no coverage record and no run folder still does not throw', () => {
    const notes = [];
    const ctx = { o: { judgeTree: true, runDir: path.join(tmp, 'never-made') }, degrade: { note: (n) => notes.push(n) } };
    expect(judgesReadNow(ctx)).toBe(false);
    expect(notes).toHaveLength(1);
  });

  test('typed for the note is --tree-judges typed on', () => {
    const on = ctxWith({ judgeTree: true, treeJudges: true });
    judgesReadNow(on);
    expect(on.notes[0].kind).toBe('degrade');
    const untyped = ctxWith({ judgeTree: true });
    judgesReadNow(untyped);
    expect(untyped.notes[0].kind).toBe('info');
  });
});

describe('a reading launch versus a non-reading one (recorded for the report)', () => {
  test('the option objects differ only by role and directory, and by the first part of the prompt', async () => {
    const a = makeRun({ reading: true });
    await runStage2(a.ctx, stage2Args());
    const readingOpts = stripPrompt(a.calls[0]);
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.mkdirSync(tmp);
    const b = makeRun({ reading: false });
    await runStage2(b.ctx, stage2Args());
    const blindOpts = stripPrompt(b.calls[0]);
    const { role, directory, ...rest } = readingOpts;
    expect(role).toBe('judge');
    expect(directory).toBe(a.o.tree.dir);
    expect(rest).toStrictEqual(blindOpts);
    expect(a.calls[0].prompt.slice(JUDGE_TREE_PREAMBLE.length)).toBe(b.calls[0].prompt.slice(stage2.JUDGE_NO_TOOLS_PREAMBLE.length));
    if (process.env.JUDGE_TREE_PRINT_OPTS === '1') { console.log(JSON.stringify({ readingOpts, blindOpts }, null, 2)); } // eslint-disable-line no-console
  });
});
