// tests/council/ledger-promoted.test.js
'use strict';

/**
 * #257 r3 C2 (owner decision 2026-12-03): a ledger row says `promoted: true` when its
 * (alias, resolvedModel) ended the run with a BENCH seat the census refused to count because of
 * promotion — verdict-seats-reviewed.js :: seatsReviewedOf counts
 * `r.status === 'complete' && r.promoted !== true`. A seat its retry rescued is not a loss.
 * Named mutants (each turns the named test red):
 *   LEDGERPROMOTEDDROPPED — delete the `...(group.some(r => isBenchRole(r.role) && r.promoted === true) ? { promoted: true } : {}),`
 *     line → "a promoted bench seat …" and cells B, C, E, G.
 *   LEDGERPROMOTEDANYROLE — replace `isBenchRole(r.role) && r.promoted === true` with `r.promoted === true`
 *     → "a promoted chair row on a clean seat is not a loss".
 *   LEDGERPROMOTEDCOERCED — replace `r.promoted === true` with `r.promoted` → "only the literal true counts".
 *   LEDGERPROMOTEDALWAYS — replace `group.some(r => isBenchRole(r.role) && r.promoted === true)` with `true`
 *     → every "not a loss" pin in the first describe and cells A, D, F.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { buildLedgerRows } = require('../../src/council/ledger');
const { runCouncil } = require('../../src/council/run');
const { review, judgeOut, mkLeg, okWave, baseOptions } = require('./helpers/fake-launchers');

const rec = (models, runStats) => ({
  meta: { runId: 'r1', date: '2026-12-03', runType: 'headless', models, chair: 'deepseek' },
  findings: [], streetCred: [], tierCounts: {}, judged: true, runStats,
});
const row = (model, role, extra = {}) => ({ model, role, wasChair: role === 'chair', conformance: 'none',
  resolvedModel: `v/${model}`, status: 'complete', durationMs: 1, usage: null, ...extra });
const promotedOf = (r) => buildLedgerRows(r).map(x => [x.model, x.promoted === true]);

describe('#257 r3 C2 — buildLedgerRows writes promoted: true for a seat lost to promotion', () => {
  test('a promoted bench seat (seat, critic, lens) marks its row, as the LAST key', () => {
    for (const role of ['seat', 'critic', 'lens:sec']) {
      const rows = buildLedgerRows(rec(['gpt'], [row('gpt', role, { promoted: true })]));
      expect(rows).toHaveLength(1);
      expect(rows[0].promoted).toBe(true);
      expect(Object.keys(rows[0]).slice(-1)).toEqual(['promoted']);
    }
  });

  // GREEN at base (preservation): the superseded row never joins the ledger.
  test('a seat its retry rescued is not a loss: superseded promoted + seat clean', () => {
    expect(promotedOf(rec(['gpt'], [row('gpt', 'superseded', { promoted: true }), row('gpt', 'seat')]))).toEqual([['gpt', false]]);
  });

  // GREEN at base (preservation), proved by LEDGERPROMOTEDANYROLE.
  test('a promoted chair row on a clean seat is not a loss', () => {
    expect(promotedOf(rec(['gpt'], [row('gpt', 'seat'), row('gpt', 'chair', { promoted: true })]))).toEqual([['gpt', false]]);
  });

  // GREEN at base (preservation): judge rows never join.
  test('a promoted (and rescued) judge row is not a seat loss', () => {
    expect(promotedOf(rec(['gpt'], [row('gpt', 'seat'), row('gpt', 'judge', { promoted: true, rescued: true })]))).toEqual([['gpt', false]]);
  });

  // GREEN at base (preservation), proved by LEDGERPROMOTEDCOERCED.
  test('only the literal true counts', () => {
    expect(promotedOf(rec(['gpt'], [row('gpt', 'seat', { promoted: 'true' })]))).toEqual([['gpt', false]]);
  });

  // GREEN at base (preservation): the absent key keeps every other row byte-identical.
  test('a clean row and a row with no runStats carry no promoted key at all', () => {
    expect('promoted' in buildLedgerRows(rec(['gpt'], [row('gpt', 'seat')]))[0]).toBe(false);
    expect('promoted' in buildLedgerRows(rec(['gpt'], []))[0]).toBe(false);
  });
});

// The REAL path: runCouncil with scripted launchers (no spend), the record captured at
// appendRunFn, then buildLedgerRows. Unscripted waves get a dead leg, judges/chair a clean answer.
describe('#257 r3 C2 — the real path over the configuration matrix', () => {
  const promotedLeg = (m) => ({ ...mkLeg(m, 'Let me think carefully about this...'), promoted: true, finish: 'stop',
    usage: { tokens: { input: 5, output: 1, reasoning: 4000, cacheRead: 0, cacheWrite: 0 }, cost: { amount: 0.01, source: 'reported' } } });
  const deadLeg = (m) => ({ ...mkLeg(m, '', 'error'), error: 'connection reset' });
  const s1 = (fn) => (opts) => okWave(opts.models.map((m, i) => fn(m, i)));
  function launchers(script) {
    const dflt = (opts) => {
      if (/-s2$/.test(opts.waveId)) { return okWave(opts.models.map(m => mkLeg(m, judgeOut(['Review A', 'Review B'], [])))); }
      if (/-ch\d+$/.test(opts.waveId)) { return okWave((opts.models || [opts.model]).map(m => mkLeg(m, 'Synthesis.\n\nHARD QUESTIONS\n1. Q?\n\nVERDICT: Ship it'))); }
      return okWave((opts.models || [opts.model]).map(m => deadLeg(m)));
    };
    async function launchWave(opts) {
      const r = await (script[opts.waveId] || dflt)(opts);
      const remaining = (opts.models || []).slice();
      r.wave.legs.forEach((leg, i) => {
        const k = remaining.indexOf(leg.modelInput || leg.model);
        if (k >= 0) { remaining[k] = null; }
        leg.taskId = `${opts.waveId}-${k >= 0 ? k + 1 : i + 1}`; leg.waveId = opts.waveId;
      });
      return r;
    }
    async function launchSolo(opts) { const r = await launchWave({ ...opts, models: [opts.model] }); return { ...r, leg: r.wave.legs[0] || null }; }
    return { launchWave, launchSolo };
  }
  let tmp; let errSpy;
  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-promoted-'));
    errSpy = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
  });
  afterEach(() => { errSpy.mockRestore(); fs.rmSync(tmp, { recursive: true, force: true }); });

  async function ledgerFor(cell) {
    const script = { 'abc123-s1': cell.s1 };
    if (cell.r1) { script['abc123-s1r1'] = cell.r1; }
    if (cell.ch1) { script['abc123-ch1'] = cell.ch1; }
    let record = null;
    const res = await runCouncil(baseOptions(tmp, cell.opts || {}), {
      launchers: launchers(script), appendRunFn: (r) => { record = r; }, statsFn: () => [], installSignalAbortFn: () => () => {},
    });
    return { exitCode: res.exitCode, gpt: buildLedgerRows(record).filter(r => r.model === 'gpt') };
  }
  const gptPromoted = s1((m) => (m === 'gpt' ? promotedLeg(m) : mkLeg(m, review(m))));

  test('A — promoted, retry clean: rescued, not a loss', async () => {
    const { exitCode, gpt } = await ledgerFor({ s1: gptPromoted, r1: s1((m) => mkLeg(m, review(m))) });
    expect(exitCode).toBe(0);
    expect(gpt.map(r => r.promoted === true)).toEqual([false]);
  });

  test('B — promoted twice: lost to promotion', async () => {
    const { exitCode, gpt } = await ledgerFor({ s1: gptPromoted, r1: s1((m) => promotedLeg(m)) });
    expect(exitCode).toBe(2);
    expect(gpt.map(r => r.promoted === true)).toEqual([true]);
  });

  test('C — died, then promoted on the retry only: lost to promotion', async () => {
    const { gpt } = await ledgerFor({ s1: s1((m) => (m === 'gpt' ? deadLeg(m) : mkLeg(m, review(m)))), r1: s1((m) => promotedLeg(m)) });
    expect(gpt.map(r => r.promoted === true)).toEqual([true]);
  });

  // DELIBERATE, not an oversight: by the quoted rule (seatsReviewedOf) the census row that ended
  // the run is the dead retry, so the seat was lost to a death, not to promotion. The plan
  // (2026-12-03-lane-c2-promotion-warning.md, "Left for the owner", Cell D) leaves any change of
  // this fold to the owner; until then this cell stays unmarked.
  test('D — promoted, then the retry died: the seat ended on the death, not marked', async () => {
    const { exitCode, gpt } = await ledgerFor({ s1: gptPromoted, r1: s1((m) => deadLeg(m)) });
    expect(exitCode).toBe(2);
    expect(gpt.map(r => r.promoted === true)).toEqual([false]);
  });

  test('E — chair drawn from the bench, seat promoted twice: marked, wasChair kept', async () => {
    const { gpt } = await ledgerFor({ opts: { chair: 'gpt' }, s1: gptPromoted, r1: s1((m) => promotedLeg(m)) });
    expect(gpt.map(r => [r.promoted === true, r.wasChair])).toEqual([[true, true]]);
  });

  test('F — chair drawn from the bench, seat clean, the chair leg promoted: not a seat loss', async () => {
    const { exitCode, gpt } = await ledgerFor({ opts: { chair: 'gpt' }, s1: s1((m) => mkLeg(m, review(m))), ch1: () => okWave([promotedLeg('gpt')]) });
    expect(exitCode).toBe(0);
    expect(gpt.map(r => r.promoted === true)).toEqual([false]);
  });

  test('G — twins gpt,gpt merged into one row: marked when either seat was lost to promotion', async () => {
    const { gpt } = await ledgerFor({ opts: { models: ['gpt', 'gpt', 'qwen'] },
      s1: s1((m, i) => (i === 0 ? promotedLeg(m) : mkLeg(m, review(m)))), r1: s1((m) => promotedLeg(m)) });
    expect(gpt.map(r => r.promoted === true)).toEqual([true]);
  });
});
