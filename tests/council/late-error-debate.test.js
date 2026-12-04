'use strict';

/**
 * N-01 fix round 1 (review I1): a late engine error on a DEBATE leg travels wherever `promoted` travels —
 * onto the rebuttal / revote / debate-superseded / debate-repair runStats rows, so it reaches run-stats,
 * tally-input, tally, verdict, the end-of-run stderr Notice and the report's What was lost row, exactly as
 * a seat row does. Render-only: exit code, census and council ledger equal to the same run without it.
 *
 * Named mutants (each drops `lateError` at one site that forwards `promoted`):
 *   DEFENCELATEDROPPED    src/council/run-debate.js :: runDefenseSolo — the kept-leg literal.
 *   REVOTELATEDROPPED     src/council/run-debate-revote.js :: runRevoteWave — the `legs.push` literal.
 *   DEBATEROWLATEDROPPED  src/council/debate.js :: debateRunStatsRows — `mk`'s synthetic leg.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { runCouncil } = require('../../src/council/run');
const { buildLedgerRows } = require('../../src/council/ledger');
const { buildReport } = require('../../src/council/report');
const { debateRunStatsRows } = require('../../src/council/debate');
const { legRow } = require('../../src/council/run-debate-revote');
const { launchersFromScript, debateScriptMap } = require('./helpers/fake-launchers');

const LATE = 'Key limit exceeded (monthly limit).';
const late = (leg) => ({ ...leg, lateError: LATE });
const NOTICE = "got an error from the engine after its text was produced";

async function go(map) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'n01-debate-'));
  const errs = []; const records = [];
  const spy = jest.spyOn(process.stderr, 'write').mockImplementation((s) => { errs.push(String(s)); return true; });
  let res;
  try {
    res = await runCouncil({ briefing: 'Review X', models: ['gemini', 'gpt', 'qwen'], chair: 'deepseek', project: dir,
      runId: 'r', runDir: dir, date: '2026-07-19', debate: true },
    { launchers: launchersFromScript(map), appendRunFn: (r) => records.push(r), statsFn: () => [], installSignalAbortFn: () => () => {} });
  } finally { spy.mockRestore(); }
  const read = (f) => fs.readFileSync(path.join(dir, f), 'utf-8');
  const out = { exitCode: res.exitCode, stderr: errs.join(''), record: records[0],
    verdict: JSON.parse(read('verdict.json')), tallyInput: JSON.parse(read('tally-input.json')), tally: JSON.parse(read('tally.json')),
    html: read('report.html'), ledger: JSON.stringify(buildLedgerRows(records[0])) };
  fs.rmSync(dir, { recursive: true, force: true });
  return out;
}
const lateRows = (doc) => doc.runStats.filter((r) => r.lateError === LATE).map((r) => `${r.role}:${r.model}`).sort();

test('a late defence leg and a late re-vote leg reach every council document, the Notice and the report', async () => {
  const control = await go(debateScriptMap());
  const m = debateScriptMap();
  const fd = m['r-d1']; const frv = m['r-rv'];
  m['r-d1'] = (o) => { const r = fd(o); r.wave.legs = r.wave.legs.map(late); return r; };
  m['r-rv'] = (o) => { const r = frv(o); r.wave.legs = r.wave.legs.map((l) => (l.model === 'gpt' ? late(l) : l)); return r; };
  const got = await go(m);
  const want = ['rebuttal:gemini', 'revote:gpt'];
  expect(lateRows(got.record)).toEqual(want);     // run-stats (the run record appended to the stats ledger)
  expect(lateRows(got.tallyInput)).toEqual(want); // tally-input.json
  expect(lateRows(got.tally)).toEqual(want);      // tally.json
  expect(lateRows(got.verdict)).toEqual(want);    // verdict.json
  const notices = got.stderr.split('\n').filter((l) => l.includes(NOTICE));
  expect(notices).toEqual([
    `Notice: the rebuttal leg for gemini ${NOTICE} — ${LATE.replace(/\.$/, '')}. its text was kept as it arrived.`,
    `Notice: the revote leg for gpt ${NOTICE} — ${LATE.replace(/\.$/, '')}. its text was kept as it arrived.`,
  ]);
  expect(got.html).toContain('late-error');
  expect(buildReport({ verdict: got.verdict }, { format: 'md' })).toContain(`the revote leg for gpt ${NOTICE}`);
  // render-only: nothing else moves
  expect(got.exitCode).toBe(control.exitCode);
  expect(got.verdict.seatsReviewed).toEqual(control.verdict.seatsReviewed);
  expect(got.ledger).toBe(control.ledger);
  expect(control.stderr).not.toContain(NOTICE);
}, 30000);

test('debate superseded and repair rows carry the rider of the leg they describe', () => {
  const leg = { status: 'complete', durationMs: 5, usage: null, waveId: 'w-d1', model: 'openrouter/x/y', summary: 'text', lateError: LATE };
  const row = legRow('gpt', leg, 'unstructured');
  const rows = debateRunStatsRows({ defenseLegs: [], revoteLegs: [], supersededLegs: [row], repairLegs: [row] });
  expect(rows.map((r) => [r.role, r.lateError])).toEqual([['superseded', LATE], ['repair', LATE]]);
  expect(Object.keys(rows[0]).slice(-2)).toEqual(['lateError', 'usage']); // the builder's slot, as on every other row (G7g)
  // emit-when-set: a row without the rider is byte-identical to before N-01
  const plain = debateRunStatsRows({ defenseLegs: [], revoteLegs: [], supersededLegs: [legRow('gpt', { ...leg, lateError: undefined }, 'unstructured')], repairLegs: [] });
  expect('lateError' in plain[0]).toBe(false);
});

/**
 * The non-debate sites pass the REAL leg document to the one builder (run-stats-entry.js ::
 * buildRunStatsEntry, mutant STATSLATEDROPPED), so they cannot drop the rider on their own; this pins the
 * two that a scripted run reaches besides the seat (tests/council/late-error-notice.test.js): judge and chair.
 */
test('a late judge leg and a late chair leg reach verdict.json and print one Notice each', async () => {
  const { scriptedLaunchers, happyScript, baseOptions } = require('./helpers/fake-launchers');
  const s = happyScript(); const fj = s['abc123-s2']; const fc = s['abc123-ch1'];
  s['abc123-s2'] = (o) => { const r = fj(o); r.wave.legs = r.wave.legs.map((l) => (l.model === 'gpt' ? late(l) : l)); return r; };
  s['abc123-ch1'] = (o) => { const r = fc(o); r.wave.legs = r.wave.legs.map(late); return r; };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'n01-jc-'));
  const errs = [];
  const spy = jest.spyOn(process.stderr, 'write').mockImplementation((x) => { errs.push(String(x)); return true; });
  let res;
  try {
    res = await runCouncil(baseOptions(dir), { launchers: scriptedLaunchers(s), appendRunFn: () => {}, statsFn: () => [], installSignalAbortFn: () => () => {} });
  } finally { spy.mockRestore(); }
  const verdict = JSON.parse(fs.readFileSync(path.join(dir, 'council-abc123', 'verdict.json'), 'utf-8'));
  fs.rmSync(dir, { recursive: true, force: true });
  expect(res.exitCode).toBe(0);
  expect(lateRows(verdict)).toEqual(['chair:deepseek', 'judge:gpt']);
  expect(errs.join('').split('\n').filter((l) => l.includes(NOTICE))).toEqual([
    `Notice: the judge leg for gpt ${NOTICE} — ${LATE.replace(/\.$/, '')}. its text was kept as it arrived.`,
    `Notice: the chair leg for deepseek ${NOTICE} — ${LATE.replace(/\.$/, '')}. its text was kept as it arrived.`,
  ]);
}, 30000);
