// tests/council/judge-tree-debate-relaunch.test.js
'use strict';
// #307 step 4, Task 8 fix round 1: a promoted debate relaunch asks again whether the copy is still there. Gone: the
// relaunch gets no role, no folder and the no-tools brief or bundle, and the round raises ONE `judge-tree-lost` note
// (stage text "a debate relaunch"). A reading round lifts no raiser's `unchecked` mark (owner decision 12). A copy lost
// at the round keeps an earlier judge wave's reading on the record (council round 1, item 2). A round that launches
// nothing never asks about the copy.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { runDebate } = require('../../src/council/run-debate');
const dbrief = require('../../src/council/briefings-debate');
const { DEBATE_TREE_PREAMBLE } = require('../../src/council/briefings-judge-tree');
const { tally } = require('../../src/council/tally');
const { buildSeats } = require('../../src/council/seats');

const MODELS = ['gemini', 'gpt', 'qwen'];
const DATE = '2026-12-09';
const defenseOut = (resp) => 'Defending.\n```json\n' + JSON.stringify({ responses: resp }) + '\n```\n';
const revoteOut = (rv) => 'Re-voting.\n```json\n' + JSON.stringify({ revotes: rv }) + '\n```\n';
const GOOD_A = defenseOut([{ id: 'A1', action: 'defend', argument: 'caps at 5' }]);
const GOOD_B = defenseOut([{ id: 'B1', action: 'defend', argument: 'bounded' }]);
const GOOD_REVOTE = revoteOut([{ id: 'A1', verdict: 'agree' }]);
const mkLeg = (model, summary, waveId, slot = 1, extra = {}) => ({
  taskId: `${waveId}-${slot}`, waveId, model, modelInput: model, status: 'complete', summary, ...extra });

// A1 (gemini) disputed by gpt+qwen; C1 (gpt) marked unchecked, agreed by gemini+qwen (not debated).
function inputOf({ second = false, claudeOnly = false } = {}) {
  const findings = [
    { id: 'A1', raiser: claudeOnly ? 'claude' : 'gemini', severity: 'major', claim: 'infinite retry' },
    { id: 'C1', raiser: 'gpt', severity: 'major', claim: 'unbounded queue', unchecked: 'not opened' },
    ...(second ? [{ id: 'B1', raiser: 'gpt', severity: 'major', claim: 'leak' }] : [])];
  const adjudications = [
    { findingId: 'A1', judge: 'gpt', verdict: 'dispute' }, { findingId: 'A1', judge: 'qwen', verdict: 'dispute' },
    { findingId: 'C1', judge: 'gemini', verdict: 'agree' }, { findingId: 'C1', judge: 'qwen', verdict: 'agree' },
    ...(second ? [{ findingId: 'B1', judge: 'gemini', verdict: 'dispute' }, { findingId: 'B1', judge: 'qwen', verdict: 'dispute' }] : [])];
  return { meta: { runId: 'r', models: MODELS, chair: 'deepseek', claudeInCouncil: claudeOnly, date: DATE },
    findings, adjudications,
    rankings: [{ judge: 'gpt', order: ['gemini', 'qwen'] }, { judge: 'qwen', order: ['gemini', 'gpt'] }], runStats: [] };
}

let tmp;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'judge-tree-debate-rl-')); fs.mkdirSync(path.join(tmp, '_scratch'), { recursive: true }); });
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

const TREE_TOOLS = ['glob', 'grep', 'read'];

/**
 * `onSolo(opts)` / `onWave(opts)` return the leg(s); `rmAfter` names the first launch after which the copy is removed.
 * `s2Read`: the Stage-2 judge wave was launched with read tools (`o.judgesRead`); a reading run's run.json and coverage
 * record are seeded as run.js and coverage.js leave them before Stage 2.
 */
function makeRun({ reading = true, onSolo, onWave, rmAfter, s2Read = false, refused } = {}) {
  const treeDir = path.join(tmp, 'copy');
  fs.mkdirSync(treeDir, { recursive: true });
  const notes = [], solos = [], waves = [];
  const gone = () => fs.rmSync(treeDir, { recursive: true, force: true });
  const coverage = { access: 'tree', tools: { seats: TREE_TOOLS.slice(), judges: reading ? TREE_TOOLS.slice() : [] }, parts: [{ briefingBytes: 8 }] };
  require('../../src/council/run-state').checkpoint(tmp, { coverage, ...(reading ? { treeJudges: true } : {}) });
  const o = { runId: 'r', runDir: tmp, timeout: 10, gateway: 'auto', date: DATE, maxCost: null, noCostGate: false,
    councilName: 'nightly', tag: 't', models: MODELS, critic: null, lenses: null, seats: buildSeats(MODELS, null, null),
    criticSeat: null, tree: { dir: treeDir, source: 'git' }, coverage, ...(reading ? { judgeTree: true } : {}), ...(s2Read ? { judgesRead: true } : {}) };
  const ctx = { o, addWave: () => {}, overBudget: () => false, scratchDir: path.join(tmp, '_scratch'),
    degrade: { note: (rec) => notes.push(rec), all: () => notes },
    launchers: {
      launchSolo: async (opts) => {
        solos.push(opts);
        // `refused`: this launch comes back as a budget refusal does (run-launch.js: `wave: null`, exit 1), after `rmAfter`.
        if (refused === opts.waveId) { if (rmAfter === opts.waveId) { gone(); } return { wave: null, leg: null, exitCode: 1 }; }
        const l = (onSolo || (() => mkLeg('gemini', GOOD_A, opts.waveId)))(opts);
        if (rmAfter === opts.waveId) { gone(); }
        return { wave: { status: 'complete', legs: l ? [l] : [] }, leg: l, exitCode: 0 };
      },
      launchWave: async (opts) => {
        waves.push(opts);
        const legs = (onWave || ((w) => w.models.map((m, i) => mkLeg(m, GOOD_REVOTE, w.waveId, i + 1))))(opts);
        if (rmAfter === opts.waveId) { gone(); }
        return { wave: { status: 'complete', legs }, exitCode: 0 };
      },
    } };
  return { ctx, o, solos, waves, notes, gone };
}
const go = (ctx, input) => runDebate(ctx, { provisionalRecord: tally(input), tallyInput: input });
const lost = (notes) => notes.filter(n => n.channel === 'judge-tree-lost');
const noTools = (opts) => { expect(opts).not.toHaveProperty('role'); expect(opts).not.toHaveProperty('directory'); };

describe('a promoted relaunch re-checks the copy', () => {
  test('the copy removed before a promoted defence relaunch: no role, no folder, the no-tools brief, one note', async () => {
    const { ctx, solos, notes } = makeRun({ rmAfter: 'r-d1',
      onSolo: (opts) => mkLeg('gemini', GOOD_A, opts.waveId, 1, opts.waveId === 'r-d1' ? { promoted: true } : {}) });
    await go(ctx, inputOf());
    expect(solos.map(s => s.waveId)).toEqual(['r-d1', 'r-d1r']);
    expect(solos[0].role).toBe('judge');
    noTools(solos[1]);
    expect(solos[1].prompt.startsWith(dbrief.DEBATE_NO_TOOLS_PREAMBLE)).toBe(true);
    expect(solos[1].prompt).not.toContain(DEBATE_TREE_PREAMBLE);
    expect(solos[1].prompt).toBe(solos[0].prompt.replace(DEBATE_TREE_PREAMBLE, dbrief.DEBATE_NO_TOOLS_PREAMBLE));
    expect(lost(notes)).toHaveLength(1);
    expect(lost(notes)[0].why).toContain('when a debate relaunch started');
  });

  test('the copy removed before a promoted re-vote relaunch: the same, for the shared bundle', async () => {
    const { ctx, solos, waves, notes } = makeRun({ rmAfter: 'r-rv',
      onWave: (w) => w.models.map((m, i) => mkLeg(m, GOOD_REVOTE, w.waveId, i + 1, m === 'gpt' ? { promoted: true } : {})),
      onSolo: (opts) => (opts.waveId === 'r-d1' ? mkLeg('gemini', GOOD_A, opts.waveId) : mkLeg('gpt', GOOD_REVOTE, opts.waveId)) });
    await go(ctx, inputOf());
    expect(waves[0].role).toBe('judge');
    const relaunch = solos.find(s => s.waveId.startsWith('r-rv-'));
    expect(relaunch).toBeDefined();
    noTools(relaunch);
    expect(relaunch.prompt.startsWith(dbrief.DEBATE_NO_TOOLS_PREAMBLE)).toBe(true);
    expect(relaunch.prompt).not.toContain(DEBATE_TREE_PREAMBLE);
    expect(relaunch.prompt).toBe(waves[0].prompt.replace(DEBATE_TREE_PREAMBLE, dbrief.DEBATE_NO_TOOLS_PREAMBLE));
    expect(lost(notes)).toHaveLength(1);
    expect(lost(notes)[0].why).toContain('when a debate relaunch started');
  });

  test('two promoted legs, the copy removed before the first relaunch: the second relaunch is no-tools too; one note in all', async () => {
    const { ctx, solos, notes } = makeRun({ rmAfter: 'r-d2',
      onSolo: (opts) => {
        const first = opts.waveId === 'r-d1' || opts.waveId === 'r-d2';
        const isFirstRaiser = opts.model === 'gemini';
        return mkLeg(opts.model, isFirstRaiser ? GOOD_A : GOOD_B, opts.waveId, 1, first ? { promoted: true } : {});
      } });
    await go(ctx, inputOf({ second: true }));
    const relaunches = solos.filter(s => s.waveId.endsWith('r'));
    expect(relaunches).toHaveLength(2);
    for (const r of relaunches) { noTools(r); expect(r.prompt).not.toContain(DEBATE_TREE_PREAMBLE); expect(r.prompt.startsWith(dbrief.DEBATE_NO_TOOLS_PREAMBLE)).toBe(true); }
    expect(lost(notes)).toHaveLength(1);
  });
});

describe('a reading round lifts no mark (owner decision 12)', () => {
  const unchecked = (input) => tally(input).findings.find(f => f.id === 'C1').tier;

  // The input carries the `judgesRead: true` key an unreleased build of this branch wrote, so the round reads and the
  // input says so: the mark still stands at both tallies. Reddens under tally.js's named mutant LIFTONREAD.
  test('the round read throughout on an input carrying judgesRead: true: the marked two-agree finding is Unchecked before and after the round', async () => {
    const input = inputOf();
    input.meta = { ...input.meta, judgesRead: true };
    expect(unchecked(input)).toBe('Unchecked');
    const reading = await go(makeRun({ s2Read: true }).ctx, input);
    expect(reading.debatedInput.meta.judgesRead).toBe(true);   // the round neither adds nor drops meta keys
    expect(unchecked(reading.debatedInput)).toBe('Unchecked');
  });

  test("the round read throughout: the debated input is the same as a non-reading run's", async () => {
    const reading = await go(makeRun({ s2Read: true }).ctx, inputOf());
    const plain = await go(makeRun({ reading: false }).ctx, inputOf());
    expect(reading.debatedInput).toEqual(plain.debatedInput);
  });
});

describe('a copy lost at the round keeps an earlier judge wave\'s reading on the record (council round 1, item 2)', () => {
  const readRun = () => JSON.parse(fs.readFileSync(path.join(tmp, 'run.json'), 'utf8'));
  const REASON = 'the copy was gone when the debate round started';

  test('the Stage-2 wave read, the copy gone when the round starts: legs have no tools, one note; treeJudges, the judge tools and o.judgesRead stay, treeJudgesSkipped is added', async () => {
    const { ctx, o, solos, waves, notes, gone } = makeRun({ s2Read: true });
    gone();
    await go(ctx, inputOf());
    for (const opts of [...solos, ...waves]) { noTools(opts); }
    expect(lost(notes)).toHaveLength(1);
    expect(lost(notes)[0].kind).toBe('info');
    expect(o.judgesRead).toBe(true);
    expect(o.judgeTree).toBe(false);
    expect(o.coverage.tools.judges).toEqual(TREE_TOOLS);
    const run = readRun();
    expect(run.treeJudges).toBe(true);
    expect(run.treeJudgesSkipped).toEqual({ reason: REASON });
    expect(run.coverage.tools.judges).toEqual(TREE_TOOLS);
  });

  test('typed --tree-judges, the Stage-2 wave read: the note is still a degrade', async () => {
    const { ctx, o, notes, gone } = makeRun({ s2Read: true });
    o.treeJudges = true;
    gone();
    await go(ctx, inputOf());
    expect(lost(notes)).toHaveLength(1);
    expect(lost(notes)[0].kind).toBe('degrade');
    expect(readRun().treeJudges).toBe(true);
  });

  test('no judge wave read before (o.judgesRead unset), the copy gone when the round starts: judge tools emptied and treeJudges dropped, as before', async () => {
    const { ctx, o, notes, gone } = makeRun({});
    gone();
    await go(ctx, inputOf());
    expect(lost(notes)).toHaveLength(1);
    expect(o.coverage.tools.judges).toEqual([]);
    const run = readRun();
    expect(run).not.toHaveProperty('treeJudges');
    expect(run.treeJudgesSkipped).toEqual({ reason: REASON });
    expect(run.coverage.tools.judges).toEqual([]);
  });

  test('the Stage-2 wave read, the copy removed just before a promoted re-vote relaunch: the record keeps the reading', async () => {
    const { ctx } = makeRun({ s2Read: true, rmAfter: 'r-rv',
      onWave: (w) => w.models.map((m, i) => mkLeg(m, GOOD_REVOTE, w.waveId, i + 1, m === 'gpt' ? { promoted: true } : {})),
      onSolo: (opts) => (opts.waveId === 'r-d1' ? mkLeg('gemini', GOOD_A, opts.waveId) : mkLeg('gpt', GOOD_REVOTE, opts.waveId)) });
    await go(ctx, inputOf());
    const run = readRun();
    expect(run.treeJudges).toBe(true);
    expect(run.treeJudgesSkipped).toEqual({ reason: 'the copy was gone when a debate relaunch started' });
    expect(run.coverage.tools.judges).toEqual(TREE_TOOLS);
  });
});

// #307 council r2, item 2: a round that read checks the copy once more after its last wave has returned. Before,
// nothing asked after the re-vote wave (or after the defence solos of a round with no re-vote), so a copy removed
// while that wave ran went unsaid.
describe('the copy is checked again when the round\'s last wave returns', () => {
  const readRun = () => JSON.parse(fs.readFileSync(path.join(tmp, 'run.json'), 'utf8'));
  const WHY = 'the copy of the project was no longer in its temporary folder when the debate round ended';

  test('the copy gone when the round\'s last wave returns: one Note, the record kept', async () => {
    const { ctx, o, waves, notes } = makeRun({ s2Read: true, rmAfter: 'r-rv' });
    await go(ctx, inputOf());
    expect(waves[0].role).toBe('judge');   // the re-vote wave read
    expect(lost(notes)).toHaveLength(1);
    expect(lost(notes)[0].kind).toBe('info');
    expect(lost(notes)[0].why).toBe(WHY);
    expect(lost(notes)[0].effect).toMatch(/^some legs in the debate round may not have been able to open files; /);
    expect(o.judgeTree).toBe(false);
    expect(o.coverage.tools.judges).toEqual(TREE_TOOLS);
    const run = readRun();
    expect(run.treeJudges).toBe(true);
    expect(run.treeJudgesSkipped).toEqual({ reason: 'the copy was gone when the debate round ended' });
    expect(run.coverage.tools.judges).toEqual(TREE_TOOLS);
  });

  test('typed --tree-judges: the round-end note is a degrade', async () => {
    const { ctx, o, notes } = makeRun({ s2Read: true, rmAfter: 'r-rv' });
    o.treeJudges = true;
    await go(ctx, inputOf());
    expect(lost(notes)).toHaveLength(1);
    expect(lost(notes)[0].kind).toBe('degrade');
    expect(lost(notes)[0].why).toBe(WHY);
  });

  test('a round with no re-vote: the copy gone when the defence solo returns is found at the round\'s end', async () => {
    const { ctx, solos, waves, notes } = makeRun({ s2Read: true, rmAfter: 'r-d1',
      onSolo: (opts) => mkLeg('gemini', defenseOut([{ id: 'A1', action: 'withdraw' }]), opts.waveId) });
    await go(ctx, inputOf());
    expect(solos[0].role).toBe('judge');
    expect(waves).toHaveLength(0);
    expect(lost(notes).map((n) => n.why)).toEqual([WHY]);
  });

  // #307 council r3 item 2: `ask` answering true is not a launch that read. A round whose only reading launch came back
  // with no wave (a budget refusal) ran no leg that could have lost the copy, so its end says nothing.
  // Named mutant "ROUNDREADWITHOUTWAVE" (src/council/debate-relaunch.js): `if (reads === true) {` for
  // `if (reads === true && wave) {` in `ran`.
  test('the round\'s only reading launch came back with no wave, copy gone: no line, treeJudgesSkipped unset', async () => {
    const { ctx, o, solos, waves, notes } = makeRun({ s2Read: true, rmAfter: 'r-d1', refused: 'r-d1' });
    await go(ctx, inputOf());
    expect(solos.map((s) => s.waveId)).toEqual(['r-d1']);
    expect(solos[0].role).toBe('judge');  // it was asked for as a reading launch
    expect(waves).toHaveLength(0);
    expect(lost(notes)).toHaveLength(0);
    expect(o.treeJudgesSkipped).toBeUndefined();
    expect(readRun().treeJudgesSkipped).toBeUndefined();
  });

  test('a round that did not read (reading off) says nothing at its end, copy or no copy', async () => {
    const { ctx, notes } = makeRun({ reading: false, rmAfter: 'r-rv' });
    await go(ctx, inputOf());
    expect(notes).toHaveLength(0);
  });
});

describe('a round that launches nothing never asks about the copy', () => {
  test('every raiser is the file-sourced claude review and no re-vote follows: a gone copy raises no note', async () => {
    const { ctx, solos, waves, notes, gone } = makeRun({});
    gone();
    await go(ctx, inputOf({ claudeOnly: true }));
    expect(solos).toHaveLength(0);
    expect(waves).toHaveLength(0);
    expect(notes).toHaveLength(0);
  });
});

// Fix round 2: every FRESH debate launch asks about the copy at its own launch.
describe('every fresh debate launch checks the copy at its own launch', () => {

  test('the copy removed after the defence solo and before the re-vote wave: the wave is no-tools, one note', async () => {
    const { ctx, solos, waves, notes } = makeRun({ rmAfter: 'r-d1' });
    await go(ctx, inputOf());
    expect(solos[0].role).toBe('judge');
    expect(waves).toHaveLength(1);
    noTools(waves[0]);
    expect(waves[0].prompt.startsWith(dbrief.DEBATE_NO_TOOLS_PREAMBLE)).toBe(true);
    expect(waves[0].prompt).not.toContain(DEBATE_TREE_PREAMBLE);
    expect(lost(notes)).toHaveLength(1);
    expect(lost(notes)[0].why).toContain('when the debate round started');
  });

  test('two raisers, the copy gone before the round: both defence solos are no-tools; one note in all', async () => {
    const { ctx, solos, notes, gone } = makeRun({ onSolo: (opts) => mkLeg(opts.model, opts.model === 'gemini' ? GOOD_A : GOOD_B, opts.waveId) });
    gone();
    await go(ctx, inputOf({ second: true }));
    const firsts = solos.filter(s => /^r-d\d$/.test(s.waveId));
    expect(firsts).toHaveLength(2);
    for (const s of firsts) { noTools(s); expect(s.prompt.startsWith(dbrief.DEBATE_NO_TOOLS_PREAMBLE)).toBe(true); }
    expect(lost(notes)).toHaveLength(1);
  });

  test('the copy present throughout: every fresh launch reads (judgesReadNow consulted once per fresh launch, counted through o.tree reads)', async () => {
    const { ctx, o, solos, waves, notes } = makeRun({ onSolo: (opts) => mkLeg(opts.model, opts.model === 'gemini' ? GOOD_A : GOOD_B, opts.waveId) });
    // Counted through o.tree: run-debate, run-debate-revote and debate-relaunch destructure judgesReadNow at require time, so a jest.spyOn on the module export sees no calls (measured: 0). This count breaks if judge-tree.js reads o.tree a different number of times per ask (usableTreeDir, then judgeLaunchOpt's folder).
    const tree = o.tree; let reads = 0;
    Object.defineProperty(o, 'tree', { get() { reads += 1; return tree; }, configurable: true });
    await go(ctx, inputOf({ second: true }));
    for (const opts of [...solos, ...waves]) { expect(opts.role).toBe('judge'); }
    expect(solos).toHaveLength(2);
    expect(waves).toHaveLength(1);
    // two reads of o.tree per fresh launch: usableTreeDir's check, then the folder for the options; a retry would add
    // more. Plus one: the round-end check (judge-tree.js :: judgesReadAfter, #307 council r2) once the last wave returned.
    expect(reads).toBe(2 * (solos.length + waves.length) + 1);
    expect(lost(notes)).toHaveLength(0);
  });

  // A repair never asks about the copy at its launch: the only note is the round-end check's (#307 council r2), which
  // finds the copy gone after the round's last wave; a launch-time ask would have said "started".
  test('a repair retry after the copy was removed: no role, and no launch-time note (a repair never asks about the copy)', async () => {
    const { ctx, solos, notes } = makeRun({ rmAfter: 'r-d1',
      onSolo: (opts) => mkLeg('gemini', opts.waveId === 'r-d1' ? 'prose with no JSON block at all' : defenseOut([{ id: 'A1', action: 'withdraw' }]), opts.waveId),
      onWave: () => { throw new Error('no re-vote wave expected: the repair withdrew, so nothing is re-voted'); } });
    await go(ctx, inputOf());
    expect(solos.map(s => s.waveId)).toEqual(['r-d1', 'r-d1r']);
    expect(solos[0].role).toBe('judge');
    noTools(solos[1]);
    expect(notes.map((n) => n.why)).toEqual(['the copy of the project was no longer in its temporary folder when the debate round ended']);
  });

  test("a non-reading run: every meta key of the debated input is the input's own", async () => {
    const input = inputOf();
    const res = await go(makeRun({ reading: false }).ctx, input);
    expect(res.debatedInput.meta).toEqual(input.meta);
  });
});
