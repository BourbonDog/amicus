// tests/council/judge-tree-debate.test.js
'use strict';
// #307 step 4, Task 8: on a run whose judges read the copy, the debate round's defence legs and re-vote legs read it
// too. A fresh brief or bundle, and a promoted RELAUNCH of either, carry `role: 'judge'`, the copy folder and
// DEBATE_TREE_PREAMBLE; a REPAIR carries none of them. Nothing here passes `fallback` or `catalog`. A run whose judges
// do not read is unchanged. `reads` is asked ONCE per round, after the "is there anything to debate" decision.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { runDebate } = require('../../src/council/run-debate');
const { runDebateStage } = require('../../src/council/run-debate-stage');
const dbrief = require('../../src/council/briefings-debate');
const { DEBATE_TREE_PREAMBLE } = require('../../src/council/briefings-judge-tree');
const { tally } = require('../../src/council/tally');
const { buildSeats } = require('../../src/council/seats');

const MODELS = ['gemini', 'gpt', 'qwen'];
const DATE = '2026-12-09';

function provisionalInput() {
  return {
    meta: { runId: 'r', models: MODELS, chair: 'deepseek', claudeInCouncil: false, date: DATE },
    findings: [
      { id: 'A1', raiser: 'gemini', severity: 'major', claim: 'infinite retry' },
      { id: 'B1', raiser: 'gpt', severity: 'nit', claim: 'typo' },
    ],
    adjudications: [
      { findingId: 'A1', judge: 'gpt', verdict: 'dispute' },
      { findingId: 'A1', judge: 'qwen', verdict: 'dispute' },
      { findingId: 'B1', judge: 'gemini', verdict: 'agree' },
      { findingId: 'B1', judge: 'qwen', verdict: 'agree' },
    ],
    rankings: [{ judge: 'gpt', order: ['gemini', 'qwen'] }, { judge: 'qwen', order: ['gemini', 'gpt'] }],
    runStats: [],
  };
}
const defenseOut = (resp) => 'Defending.\n```json\n' + JSON.stringify({ responses: resp }) + '\n```\n';
const revoteOut = (rv) => 'Re-voting.\n```json\n' + JSON.stringify({ revotes: rv }) + '\n```\n';
const GOOD_DEFENSE = defenseOut([{ id: 'A1', action: 'defend', argument: 'caps at 5' }]);
const GOOD_REVOTE = revoteOut([{ id: 'A1', verdict: 'agree' }]);
const BAD_TEXT = 'prose with no JSON block at all';
const mkLeg = (model, summary, waveId, slot = 1, extra = {}) => ({
  taskId: `${waveId}-${slot}`, waveId, model, modelInput: model, status: 'complete', summary, ...extra });

let tmp;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'judge-tree-debate-')); fs.mkdirSync(path.join(tmp, '_scratch'), { recursive: true }); });
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

/**
 * A runDebate context with a recording launcher pair and a recording degrade sink. `reading` is what the launch gate
 * settled; the copy is a real folder under the test's temp root. `defense(opts)` / `revote(opts)` return the leg(s).
 */
function makeRun({ reading = true, typed, intent, defense, revote } = {}) {
  const treeDir = path.join(tmp, 'copy');
  fs.mkdirSync(treeDir, { recursive: true });
  const notes = [], solos = [], waves = [];
  const o = { runId: 'r', runDir: tmp, timeout: 10, gateway: 'auto', date: DATE, maxCost: null, noCostGate: false,
    councilName: 'nightly', tag: 't', models: MODELS, critic: null, lenses: null, seats: buildSeats(MODELS, null, null),
    criticSeat: null, fallback: ['fb-model'], catalog: { 'fb-model': { id: 'fb-model' } },
    tree: { dir: treeDir, source: 'git' }, ...(intent ? { intent } : {}),
    ...(reading ? { judgeTree: true } : {}), ...(typed === undefined ? {} : { treeJudges: typed }) };
  const ctx = { o, addWave: () => {}, overBudget: () => false, scratchDir: path.join(tmp, '_scratch'),
    degrade: { note: (rec) => notes.push(rec), all: () => notes },
    launchers: {
      launchSolo: async (opts) => {
        solos.push(opts);
        const l = (defense || (() => mkLeg('gemini', GOOD_DEFENSE, opts.waveId)))(opts);
        return { wave: { status: 'complete', legs: l ? [l] : [] }, leg: l, exitCode: 0 };
      },
      launchWave: async (opts) => {
        waves.push(opts);
        const legs = (revote || ((w) => w.models.map((m, i) => mkLeg(m, GOOD_REVOTE, w.waveId, i + 1))))(opts);
        return { wave: { status: 'complete', legs }, exitCode: 0 };
      },
    } };
  return { ctx, o, solos, waves, notes, treeDir };
}
const run = (ctx) => { const input = provisionalInput(); return runDebate(ctx, { provisionalRecord: tally(input), tallyInput: input }); };
const strip = ({ prompt, ...rest }) => rest; // eslint-disable-line no-unused-vars
const lost = (notes) => notes.filter(n => n.channel === 'judge-tree-lost');
const isRepair = (p) => p.includes('failed validation');

describe('a reading run: the debate legs read the copy', () => {
  test('defence solo and re-vote wave: role judge, directory = the copy, tree preamble, no fallback or catalog; project stays _scratch', async () => {
    const { ctx, solos, waves, treeDir, notes } = makeRun({ reading: true });
    await run(ctx);
    expect(solos).toHaveLength(1);
    expect(waves).toHaveLength(1);
    for (const opts of [solos[0], waves[0]]) {
      expect(opts.role).toBe('judge');
      expect(opts.directory).toBe(treeDir);
      expect(opts.project).toBe(ctx.scratchDir);
      expect(opts.prompt.startsWith(DEBATE_TREE_PREAMBLE)).toBe(true);
      expect(opts.prompt).not.toContain(dbrief.DEBATE_NO_TOOLS_PREAMBLE);
      expect(opts).not.toHaveProperty('fallback');
      expect(opts).not.toHaveProperty('catalog');
    }
    expect(fs.readFileSync(path.join(tmp, 'revote-bundle.md'), 'utf-8')).toBe(waves[0].prompt);
    expect(lost(notes)).toHaveLength(0);
  });

  test('a promoted defence is RELAUNCHED with the same brief and reads; its options equal the first leg\'s but for waveId', async () => {
    const { ctx, solos, treeDir } = makeRun({ reading: true, defense: (opts) => (opts.waveId === 'r-d1'
      ? mkLeg('gemini', GOOD_DEFENSE, opts.waveId, 1, { promoted: true }) : mkLeg('gemini', GOOD_DEFENSE, opts.waveId)) });
    await run(ctx);
    expect(solos.map(s => s.waveId)).toEqual(['r-d1', 'r-d1r']);
    expect(solos[1].prompt).toBe(solos[0].prompt);
    expect(solos[1].prompt.startsWith(DEBATE_TREE_PREAMBLE)).toBe(true);
    expect(solos[1].role).toBe('judge');
    expect(solos[1].directory).toBe(treeDir);
    expect(solos[1]).not.toHaveProperty('fallback');
    expect(solos[1]).not.toHaveProperty('catalog');
  });

  test('a defence REPAIR (real prose that did not parse) carries neither the role nor the folder', async () => {
    const { ctx, solos } = makeRun({ reading: true, defense: (opts) => mkLeg('gemini', opts.waveId === 'r-d1' ? BAD_TEXT : GOOD_DEFENSE, opts.waveId) });
    await run(ctx);
    expect(solos.map(s => s.waveId)).toEqual(['r-d1', 'r-d1r']);
    expect(isRepair(solos[1].prompt)).toBe(true);
    expect(solos[1]).not.toHaveProperty('role');
    expect(solos[1]).not.toHaveProperty('directory');
    expect(solos[1]).not.toHaveProperty('fallback');
    expect(solos[1]).not.toHaveProperty('catalog');
    expect(solos[1].project).toBe(ctx.scratchDir);
  });

  test('a promoted re-vote leg is RELAUNCHED with the shared bundle and reads', async () => {
    const { ctx, solos, waves, treeDir } = makeRun({ reading: true,
      revote: (w) => w.models.map((m, i) => mkLeg(m, GOOD_REVOTE, w.waveId, i + 1, m === 'gpt' ? { promoted: true } : {})),
      defense: (opts) => (opts.waveId === 'r-d1' ? mkLeg('gemini', GOOD_DEFENSE, opts.waveId) : mkLeg('gpt', GOOD_REVOTE, opts.waveId)) });
    await run(ctx);
    const relaunch = solos.find(s => s.waveId.startsWith('r-rv-'));
    expect(relaunch).toBeDefined();
    expect(relaunch.model).toBe('gpt');
    expect(relaunch.prompt).toBe(waves[0].prompt);
    expect(relaunch.role).toBe('judge');
    expect(relaunch.directory).toBe(treeDir);
    expect(relaunch).not.toHaveProperty('fallback');
    expect(relaunch).not.toHaveProperty('catalog');
  });

  test('a re-vote REPAIR carries neither the role nor the folder', async () => {
    const { ctx, solos } = makeRun({ reading: true,
      revote: (w) => w.models.map((m, i) => mkLeg(m, m === 'gpt' ? BAD_TEXT : GOOD_REVOTE, w.waveId, i + 1)),
      defense: (opts) => (opts.waveId === 'r-d1' ? mkLeg('gemini', GOOD_DEFENSE, opts.waveId) : mkLeg('gpt', GOOD_REVOTE, opts.waveId)) });
    await run(ctx);
    const repair = solos.find(s => s.waveId.startsWith('r-rv-'));
    expect(repair).toBeDefined();
    expect(isRepair(repair.prompt)).toBe(true);
    expect(repair).not.toHaveProperty('role');
    expect(repair).not.toHaveProperty('directory');
    expect(repair).not.toHaveProperty('fallback');
    expect(repair).not.toHaveProperty('catalog');
  });
});

describe('a run whose judges do not read: the debate legs are today\'s', () => {
  test('all four launch sites carry exactly the pre-change options and the no-tools preamble', async () => {
    const run1 = makeRun({ reading: false,
      defense: (opts) => (opts.waveId === 'r-d1' ? mkLeg('gemini', BAD_TEXT, opts.waveId) : opts.waveId === 'r-d1r' ? mkLeg('gemini', GOOD_DEFENSE, opts.waveId) : mkLeg('gpt', GOOD_REVOTE, opts.waveId)),
      revote: (w) => w.models.map((m, i) => mkLeg(m, m === 'gpt' ? BAD_TEXT : GOOD_REVOTE, w.waveId, i + 1)) });
    await run(run1.ctx);
    const keys = ['councilName', 'councilRunId', 'gateway', 'model', 'noCostGate', 'noValidateModel', 'project', 'tag', 'timeout', 'waveId'];
    const defence = run1.solos.find(s => s.waveId === 'r-d1');
    const defenceRepair = run1.solos.find(s => s.waveId === 'r-d1r');
    const revoteRepair = run1.solos.find(s => s.waveId.startsWith('r-rv-'));
    for (const s of [defence, defenceRepair, revoteRepair]) { expect(Object.keys(strip(s)).sort()).toEqual(keys); }
    expect(Object.keys(strip(run1.waves[0])).sort()).toEqual(['councilName', 'councilRunId', 'gateway', 'models', 'noCostGate', 'noValidateModel', 'project', 'tag', 'timeout', 'waveId']);
    expect(defence.prompt.startsWith(dbrief.DEBATE_NO_TOOLS_PREAMBLE)).toBe(true);
    expect(run1.waves[0].prompt.startsWith(dbrief.DEBATE_NO_TOOLS_PREAMBLE)).toBe(true);
    expect(run1.waves[0].prompt).not.toContain(DEBATE_TREE_PREAMBLE);
  });

  test('a task-intent run never reads: its debate legs carry no role or folder, and its brief is the builder\'s output without `tree`', async () => {
    const { ctx, solos, waves } = makeRun({ reading: false, intent: 'task' });
    await run(ctx);
    for (const opts of [solos[0], waves[0]]) {
      expect(opts).not.toHaveProperty('role');
      expect(opts).not.toHaveProperty('directory');
    }
    const f = [{ id: 'A1', claim: 'infinite retry', severity: 'major', reason: 'r' }];
    expect(solos[0].prompt.startsWith(dbrief.DEBATE_NO_TOOLS_PREAMBLE)).toBe(true);
    expect(dbrief.buildDefenseBrief({ findings: f, date: DATE, intent: 'task', tree: false }))
      .toBe(dbrief.buildDefenseBrief({ findings: f, date: DATE, intent: 'task' }));
  });
});

describe('a copy that is gone when the debate starts', () => {
  test('exactly one judge-tree-lost note for the round (not one per leg), stage text "the debate round", no-tools wording, no role', async () => {
    const { ctx, o, solos, waves, notes, treeDir } = makeRun({ reading: true,
      defense: (opts) => (opts.waveId === 'r-d1' ? mkLeg('gemini', GOOD_DEFENSE, opts.waveId) : mkLeg('gpt', GOOD_REVOTE, opts.waveId)),
      revote: (w) => w.models.map((m, i) => mkLeg(m, m === 'gpt' ? BAD_TEXT : GOOD_REVOTE, w.waveId, i + 1)) });
    fs.rmSync(treeDir, { recursive: true, force: true });
    await run(ctx);
    expect(lost(notes)).toHaveLength(1);
    expect(lost(notes)[0].kind).toBe('info');
    expect(lost(notes)[0].why).toContain('when the debate round started');
    expect(o.judgeTree).toBe(false);
    expect(solos.length).toBeGreaterThanOrEqual(2);
    for (const opts of [...solos, ...waves]) {
      expect(opts).not.toHaveProperty('role');
      expect(opts).not.toHaveProperty('directory');
    }
    expect(solos[0].prompt.startsWith(dbrief.DEBATE_NO_TOOLS_PREAMBLE)).toBe(true);
    expect(waves[0].prompt.startsWith(dbrief.DEBATE_NO_TOOLS_PREAMBLE)).toBe(true);
  });

  test('typed on (--tree-judges): the one note is a degrade', async () => {
    const { ctx, notes, treeDir } = makeRun({ reading: true, typed: true });
    fs.rmSync(treeDir, { recursive: true, force: true });
    await run(ctx);
    expect(lost(notes)).toHaveLength(1);
    expect(lost(notes)[0].kind).toBe('degrade');
  });

  test('Stage 2 already lost it (judgeTree is off): the debate round raises no second note', async () => {
    const { ctx, notes, solos, treeDir } = makeRun({ reading: false });
    fs.rmSync(treeDir, { recursive: true, force: true });
    await run(ctx);
    expect(notes).toHaveLength(0);
    expect(solos[0]).not.toHaveProperty('role');
  });

  test('nothing to debate and a gone copy: runDebateStage raises no note and launches nothing', async () => {
    const { ctx, o, notes, solos, waves, treeDir } = makeRun({ reading: true });
    fs.rmSync(treeDir, { recursive: true, force: true });
    o.debate = true;
    const input = { ...provisionalInput(), findings: [{ id: 'B1', raiser: 'gpt', severity: 'nit', claim: 'typo' }],
      adjudications: [{ findingId: 'B1', judge: 'gemini', verdict: 'agree' }, { findingId: 'B1', judge: 'qwen', verdict: 'agree' }] };
    const res = await runDebateStage(ctx, { provisional: tally(input), provisionalInput: input, overBudget: () => false });
    expect(res.debateSummary.outcome).toBe('nothing-to-debate');
    expect(notes).toHaveLength(0);
    expect(solos).toHaveLength(0);
    expect(waves).toHaveLength(0);
    expect(o.judgeTree).toBe(true);
  });

  test('skipped for the cost ceiling and a gone copy: runDebateStage raises no note', async () => {
    const { ctx, o, notes, solos, treeDir } = makeRun({ reading: true });
    fs.rmSync(treeDir, { recursive: true, force: true });
    o.debate = true;
    const input = provisionalInput();
    await runDebateStage(ctx, { provisional: tally(input), provisionalInput: input, overBudget: () => true });
    expect(lost(notes)).toHaveLength(0);
    expect(solos).toHaveLength(0);
  });
});
