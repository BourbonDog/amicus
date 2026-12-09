// tests/council/judge-tree-debate-relaunch.test.js
'use strict';
// #307 step 4, Task 8 fix round 1: a promoted debate relaunch asks again whether the copy is still there. Gone: the
// relaunch gets no role, no folder and the no-tools brief or bundle, and the round raises ONE `judge-tree-lost` note
// (stage text "a debate relaunch"). A debate round that did not read throughout drops `meta.judgesRead` from the debated
// tally input. A round that launches nothing never asks about the copy.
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
const GOOD_DEFENSE = defenseOut([{ id: 'A1', action: 'defend', argument: 'caps at 5' }, { id: 'B1', action: 'defend', argument: 'bounded' }]);
const GOOD_A = defenseOut([{ id: 'A1', action: 'defend', argument: 'caps at 5' }]);
const GOOD_B = defenseOut([{ id: 'B1', action: 'defend', argument: 'bounded' }]);
const GOOD_REVOTE = revoteOut([{ id: 'A1', verdict: 'agree' }]);
const mkLeg = (model, summary, waveId, slot = 1, extra = {}) => ({
  taskId: `${waveId}-${slot}`, waveId, model, modelInput: model, status: 'complete', summary, ...extra });

// A1 (gemini) disputed by gpt+qwen; C1 (gpt) marked unchecked, agreed by gemini+qwen (not debated).
function inputOf({ judgesRead = true, second = false, claudeOnly = false } = {}) {
  const findings = [
    { id: 'A1', raiser: claudeOnly ? 'claude' : 'gemini', severity: 'major', claim: 'infinite retry' },
    { id: 'C1', raiser: 'gpt', severity: 'major', claim: 'unbounded queue', unchecked: 'not opened' },
    ...(second ? [{ id: 'B1', raiser: 'gpt', severity: 'major', claim: 'leak' }] : [])];
  const adjudications = [
    { findingId: 'A1', judge: 'gpt', verdict: 'dispute' }, { findingId: 'A1', judge: 'qwen', verdict: 'dispute' },
    { findingId: 'C1', judge: 'gemini', verdict: 'agree' }, { findingId: 'C1', judge: 'qwen', verdict: 'agree' },
    ...(second ? [{ findingId: 'B1', judge: 'gemini', verdict: 'dispute' }, { findingId: 'B1', judge: 'qwen', verdict: 'dispute' }] : [])];
  return { meta: { runId: 'r', models: MODELS, chair: 'deepseek', claudeInCouncil: claudeOnly, date: DATE, ...(judgesRead ? { judgesRead: true } : {}) },
    findings, adjudications,
    rankings: [{ judge: 'gpt', order: ['gemini', 'qwen'] }, { judge: 'qwen', order: ['gemini', 'gpt'] }], runStats: [] };
}

let tmp;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'judge-tree-debate-rl-')); fs.mkdirSync(path.join(tmp, '_scratch'), { recursive: true }); });
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

/** `onSolo(opts)` / `onWave(opts)` return the leg(s); `rmAfter` names the first launch after which the copy is removed. */
function makeRun({ reading = true, onSolo, onWave, rmAfter } = {}) {
  const treeDir = path.join(tmp, 'copy');
  fs.mkdirSync(treeDir, { recursive: true });
  const notes = [], solos = [], waves = [];
  const gone = () => fs.rmSync(treeDir, { recursive: true, force: true });
  const o = { runId: 'r', runDir: tmp, timeout: 10, gateway: 'auto', date: DATE, maxCost: null, noCostGate: false,
    councilName: 'nightly', tag: 't', models: MODELS, critic: null, lenses: null, seats: buildSeats(MODELS, null, null),
    criticSeat: null, tree: { dir: treeDir, source: 'git' }, ...(reading ? { judgeTree: true } : {}) };
  const ctx = { o, addWave: () => {}, overBudget: () => false, scratchDir: path.join(tmp, '_scratch'),
    degrade: { note: (rec) => notes.push(rec), all: () => notes },
    launchers: {
      launchSolo: async (opts) => {
        solos.push(opts);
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

describe('the debated input says "judges read" only for a round that read throughout', () => {
  const unchecked = (input) => tally(input).findings.find(f => f.id === 'C1').tier;

  test('the copy is gone when the round starts: no judgesRead on the debated input, and a marked two-agree finding stays Unchecked', async () => {
    const { ctx, gone } = makeRun({});
    gone();
    const input = inputOf();
    expect(tally(input).findings.find(f => f.id === 'C1').tier).not.toBe('Unchecked'); // it was lifted at Stage 2
    const res = await go(ctx, input);
    expect(res.debatedInput.meta).not.toHaveProperty('judgesRead');
    expect(res.debatedInput.meta.judgeMaterial).toBeUndefined();
    expect(unchecked(res.debatedInput)).toBe('Unchecked');
  });

  test('the round read throughout: judgesRead is still true, and the finding stays lifted', async () => {
    const { ctx } = makeRun({});
    const res = await go(ctx, inputOf());
    expect(res.debatedInput.meta.judgesRead).toBe(true);
    expect(unchecked(res.debatedInput)).not.toBe('Unchecked');
  });

  test('an input without the key is unchanged: the same debated input as a non-reading run gives', async () => {
    const reading = await go(makeRun({}).ctx, inputOf({ judgesRead: false }));
    const plain = await go(makeRun({ reading: false }).ctx, inputOf({ judgesRead: false }));
    expect(reading.debatedInput.meta).not.toHaveProperty('judgesRead');
    expect(reading.debatedInput).toEqual(plain.debatedInput);
  });

  test('the copy removed just before a promoted re-vote relaunch: no judgesRead on the debated input', async () => {
    const { ctx } = makeRun({ rmAfter: 'r-rv',
      onWave: (w) => w.models.map((m, i) => mkLeg(m, GOOD_REVOTE, w.waveId, i + 1, m === 'gpt' ? { promoted: true } : {})),
      onSolo: (opts) => (opts.waveId === 'r-d1' ? mkLeg('gemini', GOOD_A, opts.waveId) : mkLeg('gpt', GOOD_REVOTE, opts.waveId)) });
    const res = await go(ctx, inputOf());
    expect(res.debatedInput.meta).not.toHaveProperty('judgesRead');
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
  const REV = (w) => w.models.map((m, i) => mkLeg(m, GOOD_REVOTE, w.waveId, i + 1));

  test('the copy removed after the defence solo and before the re-vote wave: the wave is no-tools, one note, no judgesRead', async () => {
    const { ctx, solos, waves, notes } = makeRun({ rmAfter: 'r-d1' });
    const res = await go(ctx, inputOf());
    expect(solos[0].role).toBe('judge');
    expect(waves).toHaveLength(1);
    noTools(waves[0]);
    expect(waves[0].prompt.startsWith(dbrief.DEBATE_NO_TOOLS_PREAMBLE)).toBe(true);
    expect(waves[0].prompt).not.toContain(DEBATE_TREE_PREAMBLE);
    expect(lost(notes)).toHaveLength(1);
    expect(lost(notes)[0].why).toContain('when the debate round started');
    expect(res.debatedInput.meta).not.toHaveProperty('judgesRead');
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

  test('the copy present throughout: every fresh launch reads (judgesReadNow consulted once per fresh launch, counted through o.tree reads); judgesRead kept', async () => {
    const { ctx, o, solos, waves, notes } = makeRun({ onSolo: (opts) => mkLeg(opts.model, opts.model === 'gemini' ? GOOD_A : GOOD_B, opts.waveId) });
    // Counted through o.tree: run-debate, run-debate-revote and debate-relaunch destructure judgesReadNow at require time, so a jest.spyOn on the module export sees no calls (measured: 0). This count breaks if judge-tree.js reads o.tree a different number of times per ask (usableTreeDir, then judgeLaunchOpt's folder).
    const tree = o.tree; let reads = 0;
    Object.defineProperty(o, 'tree', { get() { reads += 1; return tree; }, configurable: true });
    const res = await go(ctx, inputOf({ second: true }));
    for (const opts of [...solos, ...waves]) { expect(opts.role).toBe('judge'); }
    expect(solos).toHaveLength(2);
    expect(waves).toHaveLength(1);
    expect(reads).toBe(2 * (solos.length + waves.length)); // two reads of o.tree per fresh launch: usableTreeDir's check, then the folder for the options; a retry would add more
    expect(res.debatedInput.meta.judgesRead).toBe(true);
    expect(lost(notes)).toHaveLength(0);
  });

  test('a repair retry after the copy was removed: no role, no note, and the round still reads throughout', async () => {
    const { ctx, solos, notes } = makeRun({ rmAfter: 'r-d1',
      onSolo: (opts) => mkLeg('gemini', opts.waveId === 'r-d1' ? 'prose with no JSON block at all' : defenseOut([{ id: 'A1', action: 'withdraw' }]), opts.waveId),
      onWave: () => { throw new Error('no re-vote wave expected: the repair withdrew, so nothing is re-voted'); } });
    const res = await go(ctx, inputOf());
    expect(solos.map(s => s.waveId)).toEqual(['r-d1', 'r-d1r']);
    expect(solos[0].role).toBe('judge');
    noTools(solos[1]);
    expect(notes).toHaveLength(0);
    expect(res.debatedInput.meta.judgesRead).toBe(true);
  });

  test('forInput keeps the input as it is, judgesRead the only possible difference', () => {
    const { debateRound } = require('../../src/council/debate-relaunch');
    // a blind round on an input that says judgesRead: only that key goes; meta's other keys, findings and adjudications are the input's own
    const blind = makeRun({});
    const round = debateRound(blind.ctx);
    blind.gone();
    expect(round.ask('the debate round')).toBe(false);
    const input = inputOf();
    const out = round.forInput(input);
    const { judgesRead, ...rest } = input.meta; // eslint-disable-line no-unused-vars
    expect(out.meta).toEqual(rest);
    expect(out.findings).toBe(input.findings);
    expect(out.adjudications).toBe(input.adjudications);
    expect(input.meta.judgesRead).toBe(true); // the caller's input is not mutated
    // an input with no judgesRead key: the result has none either, and meta equals the input's own
    const bare = inputOf({ judgesRead: false });
    const outBare = round.forInput(bare);
    expect(outBare.meta).not.toHaveProperty('judgesRead');
    expect(outBare.meta).toEqual(bare.meta);
    expect(outBare.findings).toBe(bare.findings);
    expect(outBare.adjudications).toBe(bare.adjudications);
  });

  test("a non-reading run: the debated input carries no judgesRead and every other meta key is the input's own", async () => {
    const input = inputOf({ judgesRead: false });
    const res = await go(makeRun({ reading: false }).ctx, input);
    expect(res.debatedInput.meta).not.toHaveProperty('judgesRead');
    expect(res.debatedInput.meta).toEqual(input.meta);
  });
});
