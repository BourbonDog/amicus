'use strict';

/**
 * N-01: the council projection chain. ONE builder (buildRunStatsEntry) emits the rider, so every projection
 * shares its key order by construction; tally.js re-projects it in the same slot (the G7b invariant, here G7g).
 * The census and the council ledger do NOT change (owner decision 2026-12-03).
 *
 * Named mutants (red sets measured 2026-12-03, lane n01):
 *   STATSLATEDROPPED   run-stats-entry.js — delete the `lateError` spread.
 *                      -> reds 'G7g — …', 'a rescued judge row …', 'verdict.json carries it verbatim' and the
 *                         e2e 'runStats row -> tally -> verdict carry the stored form'.
 *   LATENOTPROJECTED   tally.js — delete the `lateError` spread from the runStats allowlist.
 *                      -> reds the same four.
 *   CENSUSLATE         verdict-seats-reviewed.js — in seatsReviewedOf change
 *                      `reviewed: seats.filter(r => r.status === 'complete' && r.promoted !== true).length,`
 *                      to `reviewed: seats.filter(r => r.status === 'complete' && r.promoted !== true && !r.lateError).length,`
 *                      -> reds 'the census is unchanged by a late error …'.
 *   LEDGERLATE         ledger.js :: buildLedgerRows — in the one `rows.push({ … })` literal, change
 *                      `schemaVersion: LEDGER_SCHEMA_VERSION,` to
 *                      `schemaVersion: LEDGER_SCHEMA_VERSION, ...(group.some((g) => g.lateError) ? { lateError: true } : {}),`
 *                      (`group` is the function's own name for the pair group's runStats rows)
 *                      -> reds 'the council ledger gains no column: …'.
 */

const fs = require('fs');
const path = require('path');
const Ajv2020 = require('ajv/dist/2020');
const { buildRunStatsEntry } = require('../../src/council/run-assemble');
const { tally } = require('../../src/council/tally');
const { buildVerdict } = require('../../src/council/verdict');
const { buildLedgerRows } = require('../../src/council/ledger');
const { seatsReviewedOf } = require('../../src/council/verdict-seats-reviewed');

const META = { runId: 'r', date: 'd', runType: 'headless', models: ['xy'], chair: 'gpt', claudeInCouncil: false };
const record = (rows) => tally({ meta: META, findings: [], adjudications: [], rankings: [], runStats: rows });
const LEG = { model: 'openrouter/x/y', status: 'complete', durationMs: 5, usage: null, waveId: 'w1' };
const LATE = 'Key limit exceeded (monthly limit).';
const withLate = buildRunStatsEntry({ leg: { ...LEG, lateError: LATE }, model: 'xy', role: 'seat', conformance: 'clean' });
const without = buildRunStatsEntry({ leg: LEG, model: 'xy', role: 'seat', conformance: 'clean' });

test('G7g — a late-error row keeps its key order and bytes across tally\'s re-projection', () => {
  expect(withLate.lateError).toBe(LATE);
  expect(Object.keys(withLate)).toEqual(Object.keys(record([withLate]).runStats[0]));
  const keys = Object.keys(withLate);
  expect(keys.indexOf('usage')).toBe(keys.indexOf('lateError') + 1);
  expect(JSON.stringify(record([withLate]).runStats[0])).toBe(
    '{"model":"xy","role":"seat","wasChair":false,"conformance":"clean","waveId":"w1",'
    + '"resolvedModel":"openrouter/x/y","status":"complete","durationMs":5,'
    + '"lateError":"Key limit exceeded (monthly limit).","usage":null}');
});

test('a rescued judge row with the rider: promoted, rescued, lateError, usage — same order on both sides', () => {
  const judge = buildRunStatsEntry({ leg: { ...LEG, lateError: LATE, promoted: true }, model: 'xy', role: 'judge', conformance: 'repaired', rescued: true });
  expect(Object.keys(judge).slice(-4)).toEqual(['promoted', 'rescued', 'lateError', 'usage']);
  expect(Object.keys(judge)).toEqual(Object.keys(record([judge]).runStats[0]));
});

test('verdict.json carries it verbatim', () => {
  expect(buildVerdict(record([withLate]), [], { overallVerdict: 'Ship' }).runStats[0].lateError).toBe(LATE);
});

test('the builder and the allowlist drop anything that is not a non-blank string', () => {
  for (const bad of [42, '', '   ', null, { a: 1 }]) {
    expect('lateError' in buildRunStatsEntry({ leg: { ...LEG, lateError: bad }, model: 'xy', role: 'seat' })).toBe(false);
    expect('lateError' in record([{ ...withLate, lateError: bad }]).runStats[0]).toBe(false);
  }
});

test('the census is unchanged by a late error (the seat still counts as reviewed)', () => {
  expect(seatsReviewedOf([withLate])).toEqual(seatsReviewedOf([without]));
  expect(seatsReviewedOf([withLate]).seatsReviewed.reviewed).toBe(1);
});

test('the council ledger gains no column: rows are byte-identical with and without the rider', () => {
  expect(JSON.stringify(buildLedgerRows(record([withLate])))).toBe(JSON.stringify(buildLedgerRows(record([without]))));
});

test('council-tally.schema.json declares the field and rejects a non-string', () => {
  const validate = new Ajv2020({ allErrors: true, strict: true })
    .compile(JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'schemas', 'council-tally.schema.json'), 'utf-8')));
  const rec = record([withLate]);
  expect(validate(rec)).toBe(true);
  expect(validate({ ...rec, runStats: [{ ...rec.runStats[0], lateError: 42 }] })).toBe(false);
});
