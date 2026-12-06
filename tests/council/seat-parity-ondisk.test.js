// tests/council/seat-parity-ondisk.test.js
'use strict';

/**
 * v4.8 PR3 — the ON-DISK legacy-parity pin (plan §3.5).
 *
 * PR3's whole promise is that a bench with **no repeated alias** writes exactly
 * the documents it wrote before: every new field (`adjudications[].seat`,
 * `findings[].raiserSeat`, `revotes[].seat`) is emit-when-DIFFERENT, and on a
 * unique bench a seat id IS its alias, so none of them is ever emitted.
 *
 * That promise was verified out-of-tree only — three separate sha256 sweeps
 * across ad8c83c/057a9dc/18dc0e9 — and out-of-tree evidence does not ship.
 * Nothing in the suite read a run's real `tally-input.json` / `tally.json` /
 * `verdict.json` / `debate.json` off disk and compared their KEY SETS against
 * an expectation, which is why mutating any one of the three
 * emit-when-different guards to emit unconditionally survived all 520 suites.
 *
 * This drives the real `runCouncil` (`--debate`, fake launchers) end to end and
 * pins the shipped shape of all five documents it writes (v4.8 PR4c added
 * tally-provisional.json, the fifth on the same seam). Key sets are asserted exactly,
 * not by `toContain`: an added key is the mutation this exists to catch, and a
 * REMOVED key is an unreviewed artifact-shape change of the same weight.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { runCouncil } = require('../../src/council/run');
const { buildLedgerRows } = require('../../src/council/ledger');
const {
  debateScript, review, judgeOut, mkLeg, okWave, launchersFromScript, baseOptions,
} = require('./helpers/fake-launchers');

// The keys a unique-alias bench must NEVER write, matched in KEY position
// (`"seat":`) rather than as a bare token — every runStats row legitimately
// carries the VALUE `"role": "seat"`, so a token match is a false positive.
// `__unbound-` is §3.4's roster placeholder id and is never a legal substring
// of any document this bench produces.
// `"seats":` is v4.8 PR4c §3.2's seat table. It is the END-TO-END half of T8:
// `...(seats ? …)` — the vacuous guard, which the engine ALWAYS satisfies
// because run.js sets o.seats unconditionally and buildSeats always returns an
// array — writes a full table into tally-input.json, tally.json and
// verdict.json on every unique-alias bench. This is a --debate run, so
// tally-provisional.json (run-debate-stage.js:45) is a FIFTH document on that
// same seam; it is read below for exactly that reason.
// `"sameModelCorroboration":` is v4.8 PR4c §3.3's R8 stamp. It is emitted only
// when TRUE, so an always-emitted `sameModelCorroboration: false` — which would
// falsify CHANGELOG's "none of these documents changes shape at all there" —
// shows up here and nowhere else in the suite.
// `"orderSeats":` is v4.8 T3.3's parallel seat channel on rankings[]. Unlike
// every other entry here its producer does NOT hand back an absence on a
// unique-alias bench — anonymize.js :: rankingToOrder returns a PARITY-SHAPED
// `[null, null, null]` — so emit-when-SET rather than emit-when-it-carries-
// something would add the key to rankings[] in tally-input.json, tally.json and
// tally-provisional.json on every run that has ever happened. This is the
// end-to-end half of that guard; run-assemble.test.js has the unit half.
const FORBIDDEN = ['"seat":', '"raiserSeat":', '"seats":', '"sameModelCorroboration":',
  '"orderSeats":', '__unbound-'];

/**
 * #307 B4: every engine run writes a top-level `coverage` record, and `coverage.tools.seats` lists TOOL NAMES
 * (council/coverage.js :: buildCoverage), the one place the key `"seats":` legitimately appears. Only that one
 * array is removed from the scanned copy; every other key under `coverage` is still searched, so a seat key or
 * an `__unbound-` id nested anywhere else in the block still trips the guard.
 */
function scannedText(text) {
  const d = JSON.parse(text);
  if (d.coverage && d.coverage.tools) {
    // Named mutant "WHOLECOVERAGEEXEMPT": delete d.coverage here instead; reddens the "coverage.parts[0].seat" test below.
    delete d.coverage.tools.seats;
  }
  return JSON.stringify(d, null, 2);
}

/** The union of every row's key set, sorted — one row shape or a real skew. */
function keyUnion(rows) {
  const keys = new Set();
  for (const r of rows) { for (const k of Object.keys(r)) { keys.add(k); } }
  return [...keys].sort();
}

describe('unique-alias bench: on-disk artifact parity (plan §3.5)', () => {
  let tmp, docs, raw;

  beforeAll(async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'seat-parity-ondisk-'));
    const { exitCode } = await runCouncil({
      briefing: 'Review X', models: ['gemini', 'gpt', 'qwen'], chair: 'deepseek',
      project: tmp, runId: 'r', runDir: tmp, date: '2026-07-19', debate: true,
    }, { launchers: debateScript(), appendRunFn: () => {} });
    // A degraded run would skip artifacts and make every pin below vacuous.
    expect(exitCode).toBe(0);
    raw = {};
    docs = {};
    for (const f of ['tally-input.json', 'tally.json', 'verdict.json', 'debate.json',
      'tally-provisional.json']) {
      raw[f] = fs.readFileSync(path.join(tmp, f), 'utf-8');
      docs[f] = JSON.parse(raw[f]);
    }
  });

  test('all five documents exist and none contains a seat key or a placeholder id', () => {
    const hits = [];
    for (const [name, rawText] of Object.entries(raw)) {
      const text = scannedText(rawText);
      for (const needle of FORBIDDEN) { if (text.includes(needle)) { hits.push(name + ' contains ' + needle); } }
    }
    expect(hits).toEqual([]);
  });

  test('coverage.tools.seats is an array of tool-name strings in every document that has a coverage block', () => {
    const withCoverage = Object.entries(docs).filter(([, d]) => d.coverage);
    expect(withCoverage.length).toBeGreaterThan(0);
    for (const [, d] of withCoverage) {
      expect(Array.isArray(d.coverage.tools.seats)).toBe(true);
      expect(d.coverage.tools.seats.every((t) => typeof t === 'string')).toBe(true);
    }
  });

  test('the narrowed exclusion still trips on a seat key or placeholder anywhere else in coverage', () => {
    const base = JSON.parse(raw['verdict.json']);
    expect(base.coverage).toBeDefined();
    const mutate = (f) => { const d = JSON.parse(raw['verdict.json']); f(d); return scannedText(JSON.stringify(d)); };
    expect(mutate((d) => { d.coverage.parts[0].seat = 'x'; })).toContain('"seat":');
    expect(mutate((d) => { d.coverage.tools.judges = ['__unbound-1']; })).toContain('__unbound-');
    expect(mutate((d) => { d.coverage.tools.orderSeats = []; })).toContain('"orderSeats":');
    expect(mutate((d) => { d.coverage.seats = ['a']; })).toContain('"seats":');
    expect(mutate(() => {})).not.toContain('"seats":');
  });

  test('tally-input.json: adjudications and findings carry the pre-PR3 key sets exactly', () => {
    const doc = docs['tally-input.json'];
    expect(doc.adjudications.length).toBeGreaterThan(0);
    expect(keyUnion(doc.adjudications)).toEqual(['findingId', 'judge', 'verdict']);
    expect(keyUnion(doc.findings)).toEqual(['claim', 'id', 'location', 'raiser', 'severity']);
  });

  test('tally.json: the tally record adds no seat column to votes or findings', () => {
    const doc = docs['tally.json'];
    const votes = doc.findings.flatMap(f => f.adjudications || []);
    expect(votes.length).toBeGreaterThan(0);
    expect(keyUnion(votes)).toEqual(['judge', 'verdict']);
    expect(keyUnion(doc.findings)).not.toContain('raiserSeat');
    // Every debate row is still ALIAS-keyed, so the ledger join is intact.
    for (const r of doc.runStats) { expect(doc.meta.models.concat(doc.meta.chair)).toContain(r.model); }
  });

  test('verdict.json: findings and their adjudications carry no seat field', () => {
    const doc = docs['verdict.json'];
    const votes = doc.findings.flatMap(f => f.adjudications || []);
    expect(votes.length).toBeGreaterThan(0);
    expect(keyUnion(votes)).toEqual(['judge', 'verdict']);
    expect(keyUnion(doc.findings)).not.toContain('raiserSeat');
  });

  // This is the pin that kills the `alias !== key` -> `key` mutation at
  // run-debate.js's revotesJson push: that mutant adds `seat` to EVERY row of
  // EVERY unique-alias bench's debate.json.
  test('debate.json: revotes[] rows are exactly {judge,id,verdict,reason,applied}, with NO seat', () => {
    const doc = docs['debate.json'];
    expect(doc.revotes.length).toBeGreaterThan(0);
    for (const r of doc.revotes) {
      expect(Object.keys(r)).toEqual(['judge', 'id', 'verdict', 'reason', 'applied']);
    }
    // `raiser` on a debate finding is the RAISING SEAT's id (debate.js's
    // debateTargets keys byRaiser on `f.raiserSeat || f.raiser`) — on this
    // bench that id is byte-equal to the alias, which is the parity claim.
    expect(doc.findings.length).toBeGreaterThan(0);
    for (const f of doc.findings) { expect(['gemini', 'gpt', 'qwen']).toContain(f.raiser); }
  });
});

/**
 * v4.8 PR4c §3.2 — the OTHER half, and the one the plan named no test for.
 *
 * `run.js`'s `mkInput` is the single production seam `meta.seats` enters
 * through; every §5 test for §3.2 (T8/T8b/T9/T9b/T10) calls `buildTallyInput`
 * or `buildVerdict` DIRECTLY. Measured before this file was written: deleting
 * `seats: o.seats` from that call — which ships the whole feature dead on the
 * engine path — passed 91 suites / 1551 tests of tests/council + tests/workspace.
 * That is Task 1's T14c failure class (an owner ruling indistinguishable from
 * its revert) repeating on §3.2's own step 2, so the pin is on-disk and
 * end-to-end rather than on the unit.
 *
 * Scope, stated rather than assumed: this run has no `--debate`, so
 * `tally-provisional.json` is not among the documents read. It rides the same
 * `mkInput` return value (run.js's provisional tally) and needs no separate
 * seam; the unique-alias describe above IS a --debate run, so the
 * never-emit direction is covered on all five documents.
 */
describe('twin bench: the seat table reaches disk (§3.2, the run.js seam)', () => {
  let docs;

  beforeAll(async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'seat-parity-twin-'));
    const runId = 'twin02';
    const script = {
      [`${runId}-s1`]: (opts) => okWave(opts.models.map(m => mkLeg(m, review(m)))),
      [`${runId}-s2`]: () => okWave([
        mkLeg('gemini', judgeOut(['Review B', 'Review A'],
          [{ id: 'A1', verdict: 'agree' }, { id: 'B1', verdict: 'agree' }])),
        mkLeg('gemini', judgeOut(['Review A', 'Review B'],
          [{ id: 'A1', verdict: 'agree' }, { id: 'B1', verdict: 'agree' }])),
      ]),
      [`${runId}-ch1`]: () => okWave([
        mkLeg('deepseek', 'Synthesis of the twin bench.\n\nVERDICT: Ship it', 'complete', 0.03),
      ]),
    };
    const opts = baseOptions(tmp, {
      models: ['gemini', 'gemini'], runId, runDir: path.join(tmp, `council-${runId}`),
    });
    const { exitCode } = await runCouncil(opts, {
      launchers: launchersFromScript(script),
      appendRunFn: () => {}, statsFn: () => [], installSignalAbortFn: () => () => {},
    });
    expect(exitCode).toBe(0);
    docs = {};
    for (const f of ['tally-input.json', 'tally.json', 'verdict.json']) {
      docs[f] = JSON.parse(fs.readFileSync(path.join(opts.runDir, f), 'utf-8'));
    }
  });

  const EXPECTED = [
    { id: 'gemini#1', alias: 'gemini', role: 'seat', lens: null, position: 1 },
    { id: 'gemini#2', alias: 'gemini', role: 'seat', lens: null, position: 2 },
  ];

  test('tally-input.json and tally.json carry meta.seats verbatim', () => {
    expect(docs['tally-input.json'].meta.seats).toEqual(EXPECTED);
    expect(docs['tally.json'].meta.seats).toEqual(EXPECTED);
    // The table is what makes the ids the same run already writes RESOLVABLE —
    // otherwise this document names seats nothing in it defines.
    expect(docs['tally.json'].findings.map(f => f.raiserSeat).sort())
      .toEqual(['gemini#1', 'gemini#2']);
  });

  test('verdict.json carries them under `seats`, the name PR5 codes against', () => {
    const v = docs['verdict.json'];
    expect(v.seats).toEqual(EXPECTED);
    // …and NOT positionally joinable to `council`, which is the ALIAS list.
    expect(v.council).toEqual(['gemini', 'gemini']);
  });

  // v4.8 PR4c §3.4, T11a + T6c — the ENGINE half. buildVerdict is reached here
  // through run-verdict-files.js (Task 2 extracted it out of run-assemble.js),
  // never called directly, so this separates "the literal carries the fields"
  // from "the run that writes verdict.json carries them".
  //
  // Measured at HEAD on exactly this fixture: tally.json's findings carry BOTH
  // fields and verdict.json's carry NEITHER — §1.2 of the plan, live.
  test('T11a/T6c: verdict.json findings carry raiserSeat and sameModelCorroboration', () => {
    const t = docs['tally.json'];        // the SOURCE document
    const v = docs['verdict.json'];      // the document under test
    expect(t.findings.map(f => f.raiserSeat).sort()).toEqual(['gemini#1', 'gemini#2']);
    expect(t.findings.map(f => f.sameModelCorroboration)).toEqual([true, true]);
    expect(v.findings.map(f => f.raiserSeat).sort()).toEqual(['gemini#1', 'gemini#2']);
    expect(v.findings.map(f => f.sameModelCorroboration)).toEqual([true, true]);
    // The stamp is what makes the seat ids MEAN something: both seats are
    // `gemini`, so every corroboration on this bench is same-model.
    expect(v.findings.map(f => f.basis)).toEqual([{ a: 1, d: 0, n: 0 }, { a: 1, d: 0, n: 0 }]);
  });

  // v4.8 T3.3 — the seat channel now reaches the STREET CRED on disk. This run
  // is symmetric (each judge ranks the other twin first), so the two rows carry
  // the same numbers; what separates them is their `seat` and their
  // `perJudgeRank`, which is the SI-20 site 3 collapse. The asymmetric bench
  // below is where the NUMBERS diverge.
  test('T3.3: tally.json carries one street-cred row per SEAT, with a per-judge map each', () => {
    const t = docs['tally.json'];
    expect(t.streetCred.map(s => s.seat)).toEqual(['gemini#1', 'gemini#2']);
    expect(t.streetCred.map(s => s.model)).toEqual(['gemini', 'gemini']);
    // Before T3.3 both rows were BYTE-IDENTICAL — `perJudgeRank` held one entry
    // for two judges of the same alias and both rows read the same collapsed map.
    expect(t.streetCred[0].perJudgeRank).toEqual({ 'gemini#1': 2, 'gemini#2': 1 });
    expect(t.streetCred[1].perJudgeRank).toEqual({ 'gemini#1': 1, 'gemini#2': 2 });
    expect(JSON.stringify(t.streetCred[0])).not.toEqual(JSON.stringify(t.streetCred[1]));
    // And the judges' rankings carry the channel that made it possible.
    const ti = docs['tally-input.json'];
    expect(ti.rankings.map(r => r.orderSeats))
      .toEqual([['gemini#2', 'gemini#1'], ['gemini#1', 'gemini#2']]);
  });

  test('T3.3: verdict.json carries the seat through its own closed streetCred literal', () => {
    // verdict.js's literal was taught this field by T3.2, one task before any
    // producer emitted it. This is that carry-through EXECUTED rather than
    // assumed — the check the T3.3 brief asked for by name.
    expect(docs['verdict.json'].streetCred).toEqual([
      { model: 'gemini', withSelf: 1.5, peersOnly: 1, seat: 'gemini#1' },
      { model: 'gemini', withSelf: 1.5, peersOnly: 1, seat: 'gemini#2' },
    ]);
  });
});

/**
 * v4.8 T3.3 — the ASYMMETRIC twin bench, where the two seats' numbers actually
 * diverge, driven end to end through the real `runCouncil`.
 *
 * Both judges rank Review A above Review B, so seat gemini#1 is ranked 1 by
 * everyone and gemini#2 is ranked 2 by everyone. At BASE the alias collapse
 * made those two rows byte-identical; here they are 1 and 2, and the ledger row
 * that covers both must read BOTH of them rather than whichever the Map kept.
 */
describe('twin bench: DIVERGENT per-seat street cred, and the ledger row that covers both', () => {
  let docs, ledgerRows;

  beforeAll(async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'seat-parity-asym-'));
    const runId = 'twin03';
    const sameOrder = () => judgeOut(['Review A', 'Review B'],
      [{ id: 'A1', verdict: 'agree' }, { id: 'B1', verdict: 'agree' }]);
    const script = {
      [`${runId}-s1`]: (opts) => okWave(opts.models.map(m => mkLeg(m, review(m)))),
      [`${runId}-s2`]: () => okWave([mkLeg('gemini', sameOrder()), mkLeg('gemini', sameOrder())]),
      [`${runId}-ch1`]: () => okWave([
        mkLeg('deepseek', 'Synthesis.\n\nVERDICT: Ship it', 'complete', 0.03),
      ]),
    };
    const opts = baseOptions(tmp, {
      models: ['gemini', 'gemini'], runId, runDir: path.join(tmp, `council-${runId}`),
    });
    ledgerRows = [];
    const { exitCode } = await runCouncil(opts, {
      launchers: launchersFromScript(script),
      appendRunFn: (rec) => { ledgerRows.push(...buildLedgerRows(rec)); },
      statsFn: () => [], installSignalAbortFn: () => () => {},
    });
    expect(exitCode).toBe(0);
    docs = {};
    for (const f of ['tally.json', 'verdict.json']) {
      docs[f] = JSON.parse(fs.readFileSync(path.join(opts.runDir, f), 'utf-8'));
    }
  });

  test('the two seats report DIFFERENT numbers, and each row names which seat it is', () => {
    expect(docs['tally.json'].streetCred).toEqual([
      { model: 'gemini', withSelf: 1, peersOnly: 1, perJudgeRank: { 'gemini#1': 1, 'gemini#2': 1 }, seat: 'gemini#1' },
      { model: 'gemini', withSelf: 2, peersOnly: 2, perJudgeRank: { 'gemini#1': 2, 'gemini#2': 2 }, seat: 'gemini#2' },
    ]);
    // SI-06 / ruling C-2 on the real engine: gemini#1's peers include the OTHER
    // seat of its own alias. Excluding both twins by alias would leave no peer
    // at all and report `peersOnly: null` on both rows.
    expect(docs['tally.json'].streetCred.map(s => s.peersOnly)).toEqual([1, 2]);
  });

  test('verdict.json mirrors the divergence', () => {
    expect(docs['verdict.json'].streetCred).toEqual([
      { model: 'gemini', withSelf: 1, peersOnly: 1, seat: 'gemini#1' },
      { model: 'gemini', withSelf: 2, peersOnly: 2, seat: 'gemini#2' },
    ]);
  });

  test('the ONE ledger row covering both seats reads both — not whichever the Map kept', () => {
    // Both seats resolved to the same executable, so PR4b's fan-out gives one
    // (alias, resolvedModel) pair group and one row. Alias-keying would put the
    // LAST street-cred row's numbers (2 / 2) on it and lose gemini#1 into an
    // append-only file; the mean of 1 and 2 is 1.5 and uses both.
    expect(ledgerRows).toHaveLength(1);
    expect(ledgerRows[0]).toMatchObject({ model: 'gemini',
      streetCredWithSelf: 1.5, streetCredPeersOnly: 1.5 });
  });
});
