'use strict';

/**
 * N-01 (owner decision 2026-12-03): the council notice. Render-only, exactly like the 2026-09-27 ruling's
 * `unverified-repair` / `repair-refused` rows (council/report-lost-rows.js): derived from runStats, never a
 * degrade-sink record, so the exit code, `degraded` and `seatsReviewed` never move.
 *
 * Named mutants (red sets measured 2026-12-03, lane n01):
 *   LATEROWDROPPED     report-lost-rows.js :: lostRowsOf — delete `rows.push(...lateErrorRowsOf([r]));`
 *                      -> reds 'lostRowsOf orders a row's rows: …' and the runCouncil test (html/md rows).
 *   LATESTDERRDROPPED  run-finish.js — delete the `for (const row of lateErrorRowsOf(...))` line.
 *                      -> reds 'one late-error seat: …', 'an unverified seat AND a late-error seat: …' and the
 *                         runCouncil test (stderr).
 *   NOTICESUNK         run-finish.js — replace `{ process.stderr.write(formatDegrade(row)); }` with
 *                      `{ degrade.note(row); }` -> the run exits 2: reds the runCouncil test at
 *                      `expect(late.exitCode).toBe(control.exitCode)` (Expected 0, Received 2) and the same
 *                      two finishRun tests.
 *   LATECHANNELUNREGISTERED utils/degrade.js — remove `'late-error',` from DEGRADE_CHANNELS.
 *                      -> makeDegrade throws: reds 7 of this file's 10 (every test that builds a row) and the
 *                         DRIFT PIN in tests/council/degrade-contract.test.js.
 *   PANELLATEDROPPED   run-detail.js :: costPanel — delete the `lateError` spread.
 *                      -> reds 'a row with the rider carries it; a row without carries no key'.
 *   CELLMARKDROPPED (workspace-render.js) is recorded in tests/workspace/workspace-render.test.js.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { lostRowsOf, lateErrorRowsOf } = require('../../src/council/report-lost-rows');
const { formatDegrade } = require('../../src/utils/degrade');
const { finishRun } = require('../../src/council/run-finish');
const { costPanel } = require('../../src/workspace/run-detail');

const LATE = 'Key limit exceeded (monthly limit).';
const HEX = 'abcdef0123456789'.repeat(4);
const FAKE_KEY = ['sk', 'or', 'v1', HEX].join('-');
const ESC = String.fromCharCode(27);
const seatRow = (extra = {}) => ({ model: 'gpt', role: 'seat', wasChair: false, conformance: 'clean',
  status: 'complete', durationMs: 1, usage: null, ...extra });

describe('the late-error row', () => {
  test('a completed bench seat: names the seat, quotes the error, and says it still counts as reviewed', () => {
    const [row] = lateErrorRowsOf([seatRow({ lateError: LATE })]);
    expect(row.channel).toBe('late-error');
    expect(row.kind).toBe('degrade');
    expect(formatDegrade(row)).toBe("Notice: seat gpt's leg got an error from the engine after its text was produced — "
      + 'Key limit exceeded (monthly limit). its text was kept as it arrived; the seat still counts as reviewed.\n');
  });
  test('a promoted seat does not claim the seat counts; a judge row is named by its role', () => {
    expect(lateErrorRowsOf([seatRow({ lateError: LATE, promoted: true })])[0].effect).toBe('its text was kept as it arrived');
    expect(lateErrorRowsOf([seatRow({ lateError: LATE, role: 'judge' })])[0].what)
      .toBe('the judge leg for gpt got an error from the engine after its text was produced');
  });
  test('a value read off disk is re-sanitized: one line, key redacted', () => {
    const [row] = lateErrorRowsOf([seatRow({ lateError: `${ESC}[31mx${ESC}[0m ${FAKE_KEY}.` })]);
    expect(row.why).toBe('x <redacted>');
  });
  test('an OLD document without the rider renders nothing; neither does a punctuation-only or non-string value', () => {
    expect(lostRowsOf([seatRow()])).toEqual([]);
    expect(lateErrorRowsOf([seatRow({ lateError: '...' }), seatRow({ lateError: 42 })])).toEqual([]);
    expect(lostRowsOf({})).toEqual([]);
  });
  test('lostRowsOf orders a row\'s rows: unverified-repair, then late-error', () => {
    expect(lostRowsOf([seatRow({ lateError: LATE, findingsUnverified: true, conformance: 'repaired' })]).map((d) => d.channel))
      .toEqual(['unverified-repair', 'late-error']);
  });
});

describe('finishRun prints one Notice per late-error row, after the census line, and nothing otherwise', () => {
  function ctx(runDir, rows) {
    fs.mkdirSync(runDir, { recursive: true });
    return {
      o: { runDir, runId: 'g1', chair: 'deepseek', debate: false, critic: null, lenses: null, intent: undefined, follow: null },
      chairRes: { chairLeg: null, actualChair: null, chairText: '', chairConformance: null, overallVerdict: null, chairRows: [], chairAttempts: [] },
      debatedInput: { meta: { runId: 'g1', runType: 'headless', date: '2026-12-03', chair: 'deepseek', models: ['gpt'], claudeInCouncil: false },
        findings: [], rankings: [], adjudications: [], runStats: rows },
      debateFindings: null, appendRunFn: jest.fn(), degrade: { all: () => [] }, deadWaves: [],
      now: () => '2026-12-03T00:00:00.000Z',
    };
  }
  let tmp;
  beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'n01-finish-')); });
  afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

  test('one late-error seat: exactly one Notice line, quoting it', () => {
    const spy = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      finishRun(ctx(path.join(tmp, 'council-g1'), [seatRow({ lateError: LATE })]));
      expect(spy.mock.calls.map((c) => c[0])).toEqual([formatDegrade(lateErrorRowsOf([seatRow({ lateError: LATE })])[0])]);
    } finally { spy.mockRestore(); }
  });
  test('an unverified seat AND a late-error seat: the census line first, then the late-error line', () => {
    const spy = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      finishRun(ctx(path.join(tmp, 'council-g2'), [
        seatRow({ model: 'glm', conformance: 'repaired', findingsUnverified: true }), seatRow({ lateError: LATE })]));
      const lines = spy.mock.calls.map((c) => c[0]);
      expect(lines).toHaveLength(2);
      expect(lines[0]).toMatch(/^Notice: 1 of 2 seats' findings came from a repair/);
      expect(lines[1]).toMatch(/^Notice: seat gpt's leg got an error from the engine/);
    } finally { spy.mockRestore(); }
  });
  test('no rider: no late-error line', () => {
    const spy = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      finishRun(ctx(path.join(tmp, 'council-g3'), [seatRow()]));
      expect(spy).not.toHaveBeenCalled();
    } finally { spy.mockRestore(); }
  });
});

describe('the Workspace cost panel carries the rider (emit-when-set, re-sanitized)', () => {
  test('a row with the rider carries it; a row without carries no key', () => {
    const rows = costPanel({ usage: null }, { runStats: [seatRow({ lateError: `${ESC}[31mbad${ESC}[0m` }), seatRow({ model: 'qwen' })] }).rows;
    expect(rows[0].lateError).toBe('bad');
    expect('lateError' in rows[1]).toBe(false);
  });
});

describe('a real council run (runCouncil, scripted launchers): render-only, census and exit unchanged', () => {
  const { runCouncil } = require('../../src/council/run');
  const { buildLedgerRows } = require('../../src/council/ledger');
  const { buildReport } = require('../../src/council/report');
  const { scriptedLaunchers, happyScript, baseOptions, mkLeg, okWave, review } = require('./helpers/fake-launchers');
  const withLate = (script) => ({ ...script, 'abc123-s1': (opts) => okWave(opts.models.map((m) => (m === 'gpt'
    ? { ...mkLeg(m, review(m)), lateError: LATE } : mkLeg(m, review(m))))) });

  async function go(script) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'n01-council-'));
    const records = [];
    const errs = [];
    // Collected by the implementation, not read off spy.mock.calls: mockRestore() clears the calls.
    const spy = jest.spyOn(process.stderr, 'write').mockImplementation((s) => { errs.push(String(s)); return true; });
    let res;
    try {
      res = await runCouncil(baseOptions(dir), { launchers: scriptedLaunchers(script), appendRunFn: (r) => records.push(r),
        statsFn: () => [], installSignalAbortFn: () => () => {} });
    } finally { spy.mockRestore(); }
    const runDir = path.join(dir, 'council-abc123');
    const read = (f) => fs.readFileSync(path.join(runDir, f), 'utf-8');
    const out = { exitCode: res.exitCode, stderr: errs.join(''),
      verdict: JSON.parse(read('verdict.json')), tallyInput: JSON.parse(read('tally-input.json')),
      packet: read('chair-packet.md'), html: read('report.html'), ledger: JSON.stringify(buildLedgerRows(records[0])) };
    fs.rmSync(dir, { recursive: true, force: true });
    return out;
  }
  const gptSeat = (doc) => doc.runStats.find((r) => r.model === 'gpt' && r.role === 'seat');

  test('one seat with a late error vs the same run without it', async () => {
    const control = await go(happyScript());
    const late = await go(withLate(happyScript()));
    expect(late.exitCode).toBe(control.exitCode);                                     // NOTICESUNK
    expect(late.verdict.seatsReviewed).toEqual(control.verdict.seatsReviewed);        // the census
    expect(late.verdict.degrades || null).toEqual(control.verdict.degrades || null);  // never a sink record
    expect(late.ledger).toBe(control.ledger);                                         // no council-ledger column
    expect(gptSeat(late.verdict).lateError).toBe(LATE);
    expect(gptSeat(late.tallyInput).lateError).toBe(LATE);
    expect(late.stderr).toContain(`Notice: seat gpt's leg got an error from the engine after its text was produced — ${LATE}`);
    expect(control.stderr).not.toContain('got an error from the engine');
    expect(late.html).toContain('late-error');
    expect(control.html).not.toContain('late-error');
    expect(buildReport({ verdict: late.verdict }, { format: 'md' })).toContain("seat gpt's leg got an error from the engine");
    expect(late.packet).not.toContain(LATE);                                          // never embedded in a briefing
  }, 30000);
});

/**
 * Fix round 1 (item 5): the Notice joins `why. effect.` (utils/degrade.js :: formatDegrade), and a quoted
 * refusal may already end its own sentence. One terminal mark, never two, never none. The lower-case
 * `effect` after the full stop is house style: every formatDegrade row reads that way.
 * Named mutant PUNCTDOUBLED: in formatDegrade always append the full stop after `why`.
 */
describe('the Notice ends the quoted refusal with exactly one terminal mark', () => {
  const ELLIPSIS = String.fromCharCode(0x2026);
  test.each([
    ['a full stop', 'Key limit exceeded.', 'Key limit exceeded. its text'],
    ['a question mark', 'Did you mean gpt-5?', 'Did you mean gpt-5? its text'],
    ['an exclamation mark', 'Rate limited!', 'Rate limited! its text'],
    ['an ellipsis (a capped quote)', `x${ELLIPSIS}`, `x${ELLIPSIS} its text`],
    ['no mark at all', 'Key limit exceeded', 'Key limit exceeded. its text'],
  ])('%s', (_n, lateError, want) => {
    const line = formatDegrade(lateErrorRowsOf([seatRow({ lateError })])[0]);
    expect(line).toContain(`produced — ${want} was kept as it arrived; the seat still counts as reviewed.\n`);
  });
});

/**
 * N-01 polish round (re-review O1): the effect clause is true for every row kind that can carry a late
 * error. What happened to each leg's text:
 *   seat / critic / lens:<n>, complete, not promoted  kept, and the seat's counted review
 *   bench seat promoted, or not complete               kept as the seat's record, not counted
 *   superseded (stage-1 retry, debate)                 NOT used: a later leg took its place
 *   chair-attempt (the chair walk moved on)            NOT used
 *   judge / repair / relaunch / revote, unstructured   NOT used: no ask of it parsed
 *   judge / repair / relaunch / revote, clean|repaired kept and used
 *   chair (the synthesis, fallback chair included)     kept and used
 *   rebuttal (the debate defence kept for the seat)    kept (written as the rebuttal artifact)
 * Named mutants (src/council/report-lost-rows.js :: lateErrorEffect):
 *   UNUSEDSAYSKEPT     drop the superseded/chair-attempt branch.
 *   UNPARSEDSAYSKEPT   drop the unstructured judge/repair/relaunch/revote branch.
 *   COUNTCLAUSEWIDE    drop `bench &&` from the counted-review condition.
 */
describe('the late-error effect clause is true for each row kind (O1)', () => {
  const effectOf = (extra) => lateErrorRowsOf([seatRow({ lateError: LATE, ...extra })])[0].effect;
  const KEPT_COUNTED = 'its text was kept as it arrived; the seat still counts as reviewed';
  const KEPT = 'its text was kept as it arrived';
  const UNUSED = 'the run did not use its text, which stays in the leg\'s own record';
  test.each([
    ['seat, complete', {}, KEPT_COUNTED],
    ['critic, complete', { role: 'critic' }, KEPT_COUNTED],
    ['lens seat, complete', { role: 'lens:security' }, KEPT_COUNTED],
    ['seat, promoted', { promoted: true }, KEPT],
    ['seat, timed-out', { status: 'timed-out' }, KEPT],
    ['superseded', { role: 'superseded' }, UNUSED],
    ['chair-attempt', { role: 'chair-attempt' }, UNUSED],
    ['judge, unstructured', { role: 'judge', conformance: 'unstructured' }, UNUSED],
    ['repair, unstructured', { role: 'repair', conformance: 'unstructured' }, UNUSED],
    ['relaunch, unstructured', { role: 'relaunch', conformance: 'unstructured' }, UNUSED],
    ['revote, unstructured', { role: 'revote', conformance: 'unstructured' }, UNUSED],
    ['judge, clean', { role: 'judge', conformance: 'clean' }, KEPT],
    ['repair, clean', { role: 'repair', conformance: 'clean' }, KEPT],
    ['relaunch, repaired', { role: 'relaunch', conformance: 'repaired' }, KEPT],
    ['revote, clean', { role: 'revote', conformance: 'clean' }, KEPT],
    ['chair', { role: 'chair', wasChair: true }, KEPT],
    ['rebuttal, unstructured', { role: 'rebuttal', conformance: 'unstructured' }, KEPT],
  ])('%s', (_n, extra, want) => { expect(effectOf(extra)).toBe(want); });
});
