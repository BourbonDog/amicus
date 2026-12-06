// tests/council/ledger.test.js
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { buildLedgerRows, appendRun, deriveReliability, buildStatsDoc, LEDGER_SCHEMA_VERSION,
  mergeConformance, CONFORMANCE_RANK } = require('../../src/council/ledger');
const { tally } = require('../../src/council/tally');
const { debateRunStatsRows } = require('../../src/council/debate');
const { worseConformance,
  CONFORMANCE_RANK: ASM_CONFORMANCE_RANK } = require('../../src/council/run-assemble');
const { pickFallbackChair } = require('../../src/council/run-chair');
// v4.8 T3.3: the join semantics ledger.js delegates to — SI-17's normalise and
// the seat-aware street-cred join. Imported from their own module because
// ledger.js deliberately does not re-export them (see that file's docblock).
const { benchLegs, meanCred, splitFindingsBySeat } = require('../../src/council/ledger-join');
const avInput = require('./fixtures/av-receiver-input');

// A provisional tally-input: 3 findings, judges gpt+qwen adjudicated. Carried
// in verbatim from tests/council/debate.test.js (pre-d279384-fix-wave) as the
// fixture for the ledger-join test below — see that test's own comment.
function debateBaseInput() {
  return {
    meta: { runId: 'r', models: ['gemini', 'gpt', 'qwen'], chair: 'deepseek', claudeInCouncil: false },
    findings: [
      { id: 'A1', raiser: 'gemini', severity: 'major', claim: 'infinite retry' },
      { id: 'A2', raiser: 'gemini', severity: 'minor', claim: 'log leak' },
      { id: 'B1', raiser: 'gpt', severity: 'nit', claim: 'typo' },
    ],
    adjudications: [
      { findingId: 'A1', judge: 'gpt', verdict: 'dispute' },
      { findingId: 'A1', judge: 'qwen', verdict: 'dispute' },
      { findingId: 'A2', judge: 'gpt', verdict: 'dispute' },
      { findingId: 'B1', judge: 'gemini', verdict: 'neutral' },
    ],
    rankings: [{ judge: 'gpt', order: ['gemini', 'qwen'] }, { judge: 'qwen', order: ['gemini', 'gpt'] }],
    runStats: [{ model: 'gemini', role: 'seat', status: 'complete', durationMs: 100, usage: null }],
  };
}

// Minimal single-model record shape shared by the #83-pattern guards below
// (extends the pattern to the other three producer classes named in the
// Task-6 review amendment: chair-attempt, repair, and the debate pair).
function singleModelRecord(extraRow) {
  return {
    meta: { runId: 'r1', date: '2026-08-01', runType: 'headless', models: ['alpha'], chair: 'c' },
    findings: [], streetCred: [{ model: 'alpha', withSelf: 1, peersOnly: 1 }],
    judged: true,
    runStats: [
      { model: 'alpha', role: 'seat', wasChair: false, conformance: 'clean', status: 'complete', durationMs: 100, usage: null },
      extraRow,
    ],
  };
}

// Minimal single-model record, same shape as singleModelRecord() above minus
// the extra (non-primary) row — the baseline fixture for the D9 schema-stamp
// and resolvedModel-join tests below. A fresh object literal per call (not a
// tally(avInput) reuse) so mutating record.meta.models / record.runStats in
// one test can never leak into another.
function baseRecord() {
  return {
    meta: { runId: 'r1', date: '2026-08-01', runType: 'headless', models: ['alpha'], chair: 'c' },
    findings: [], streetCred: [{ model: 'alpha', withSelf: 1, peersOnly: 1 }],
    judged: true,
    runStats: [
      { model: 'alpha', role: 'seat', wasChair: false, conformance: 'clean', status: 'complete', durationMs: 100, usage: null },
    ],
  };
}

const record = tally(avInput);

test('buildLedgerRows computes raw rates and carries role/wasChair/conformance', () => {
  const rows = buildLedgerRows(record);
  const gpt = rows.find(r => r.model === 'gpt');
  expect(gpt.findingsRaised).toBe(12);
  expect(gpt.confirmRate).toBeCloseTo(12 / 12);  // raw, not de-duped; lone-peer agrees now count as Confirmed
  expect(gpt.factErrorRate).toBe(0);
  expect(gpt.bySeverity).toEqual({ blocker: 1, major: 5, minor: 5, nit: 1 });
  const ds = rows.find(r => r.model === 'deepseek');
  expect(ds.wasChair).toBe(true);
  expect(ds.judged).toBe(true);
});

test('judged:false record yields null rates and street-cred', () => {
  const single = { ...record, judged: false,
    streetCred: record.streetCred.map(s => ({ ...s, withSelf: null, peersOnly: null })) };
  const rows = buildLedgerRows(single);
  expect(rows[0].confirmRate).toBeNull();
  expect(rows[0].streetCredPeersOnly).toBeNull();
  expect(rows[0].judged).toBe(false);
});

test('appendRun + deriveReliability round-trip; trailing partial line tolerated', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-'));
  // v4.8 PR4b (R4b-1): `runs` counts DISTINCT runIds, so the second append has
  // to be a genuinely different run — `record` is tally(avInput) and both
  // appends would otherwise carry meta.runId 'av-receiver-council', which is
  // ONE run written twice, not two council appearances.
  appendRun(record, { dir });
  appendRun({ ...record, meta: { ...record.meta, runId: 'av-receiver-council-2' } }, { dir });
  fs.appendFileSync(path.join(dir, 'council-ledger.jsonl'), '{ broken partial');
  const agg = deriveReliability({ dir });
  const gpt = agg.find(a => a.model === 'gpt');
  expect(gpt.runs).toBe(2);
  expect(gpt.lowN).toBe(true);                 // < 3 runs
  expect(gpt.avgStreetCredPeersOnly).toBeCloseTo(1.0);
});

test('peersOnly:null rows are excluded from the average', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-'));
  const r2 = { ...record, streetCred: record.streetCred.map(s =>
    s.model === 'gpt' ? { ...s, peersOnly: null } : s) };
  appendRun(record, { dir });   // gpt peersOnly 1.0
  // a distinct runId: appendRun skips a runId already in the ledger
  appendRun({ ...r2, meta: { ...r2.meta, runId: 'av-receiver-council-2' } }, { dir }); // gpt peersOnly null → ignored
  const gpt = deriveReliability({ dir }).find(a => a.model === 'gpt');
  expect(gpt.avgStreetCredPeersOnly).toBeCloseTo(1.0);
});

test('rows are stamped with the CURRENT schema version (2 after GOA-7 D9)', () => {
  const rows = buildLedgerRows(baseRecord());
  expect(LEDGER_SCHEMA_VERSION).toBe(2);
  for (const row of rows) { expect(row.schemaVersion).toBe(2); }
});

test('resolvedModel is copied from the JOINED runStats row when present (D9)', () => {
  const rec = baseRecord();
  rec.runStats = [{ model: 'gpt', role: 'seat', wasChair: false, conformance: 'clean',
    resolvedModel: 'openai/gpt-5.2', status: 'complete', durationMs: 5, usage: null }];
  rec.meta.models = ['gpt'];
  const rows = buildLedgerRows(rec);
  expect(rows[0].resolvedModel).toBe('openai/gpt-5.2');
});

test('absent resolvedModel on the joined row ⇒ NO resolvedModel key on the ledger row (legacy-by-absence, R2)', () => {
  const rec = baseRecord();  // its runStats rows carry no resolvedModel
  const rows = buildLedgerRows(rec);
  for (const row of rows) { expect('resolvedModel' in row).toBe(false); }
});

test('a model with NO joining runStats row gets no resolvedModel (the {} join fallback)', () => {
  const rec = baseRecord();
  rec.runStats = [];  // nothing joins; role/conformance fall back
  const rows = buildLedgerRows(rec);
  for (const row of rows) { expect('resolvedModel' in row).toBe(false); }
});

// Final-review consolidated wave (item 2b): the join allowlist (joinsLedger,
// ledger.js) is the ONLY gate for whether a runStats row's fields — including
// resolvedModel — win the model-keyed join. A non-allowlisted role (e.g.
// 'judge', excluded by the #83 overwrite-guard) must not leak resolvedModel
// onto the ledger row even when the row itself carries one — pinning this
// against a refactor that might key the resolvedModel copy on "row carries
// resolvedModel" instead of "row's role passed joinsLedger".
test('a NON-allowlisted role carrying resolvedModel does not join it onto the ledger row (allowlist is the only gate)', () => {
  const rec = baseRecord();
  rec.runStats = [{ model: 'gpt', role: 'judge', wasChair: false, conformance: 'clean',
    resolvedModel: 'openai/gpt-5.2', status: 'complete', durationMs: 5, usage: null }];
  rec.meta.models = ['gpt'];
  const rows = buildLedgerRows(rec);
  expect('resolvedModel' in rows[0]).toBe(false);
});

// ⚠️ There is only ONE appendRun here; the second row is hand-built and
// appended raw. The assertion's job is the version-blind legacy-read contract
// (ledger.js: schemaVersion is never inspected) — `runs: 2` is how it proves
// the unknown-version row was AGGREGATED, so it must stay 2. v4.8 PR4b (R4b-1)
// makes `runs` count distinct runIds and the spread inherits `record`'s, so
// the literal is stamped with its own id: relaxing this to `toBe(1)` instead
// would stay green with the whole future-row block deleted, i.e. with the
// contract under test never exercised at all.
test('aggregates rows written under a FUTURE schemaVersion', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-'));
  appendRun(record, { dir });
  const gptRow = buildLedgerRows(record).find(r => r.model === 'gpt');
  const future = { ...gptRow, schemaVersion: LEDGER_SCHEMA_VERSION + 1, runId: 'r-future' };
  fs.appendFileSync(path.join(dir, 'council-ledger.jsonl'), JSON.stringify(future) + '\n');
  expect(deriveReliability({ dir }).find(a => a.model === 'gpt').runs).toBe(2);
});

test('buildStatsDoc wraps the reliability rows in the council v2 envelope (v4.0 §7 — breaking)', () => {
  const rows = [{ model: 'gpt', runs: 3, lowN: false, avgStreetCredPeersOnly: 1.4,
    lifetimeConfirmRate: 0.5, lifetimeFactErrorRate: 0, conformance: { clean: 3 } }];
  const doc = buildStatsDoc(rows);
  expect(doc).toEqual({ schemaVersion: 2, type: 'council-stats', models: rows });
});

test('#83 guard: judge rows never shadow seat rows in the reliability join', () => {
  // Two rows, same model: the seat row must win — buildLedgerRows' join (ledger.js:21)
  // is keyed by model, and before this guard the LAST entry for a key wins a JS Map
  // build, so the judge row (listed second, as it is here) would silently overwrite
  // the seat row. buildLedgerRows' output row does not project durationMs (only
  // role/wasChair/conformance survive the join), so `role` is the observable proxy
  // for which source row won: 'seat' proves the seat row (durationMs 100) survived;
  // 'judge' would mean the judge row (durationMs 50) clobbered it.
  const rec = {
    meta: { runId: 'r1', date: '2026-08-01', runType: 'headless', models: ['alpha'], chair: 'c' },
    findings: [], streetCred: [{ model: 'alpha', withSelf: 1, peersOnly: 1 }],
    judged: true,
    runStats: [
      { model: 'alpha', role: 'seat', wasChair: false, conformance: 'clean', status: 'complete', durationMs: 100, usage: null },
      { model: 'alpha', role: 'judge', wasChair: false, conformance: 'clean', status: 'complete', durationMs: 50, usage: null },
    ],
  };
  const rows = buildLedgerRows(rec);
  expect(rows.find(r => r.model === 'alpha').role).toBe('seat');
});

// ---- v4.7 D4/D6/E1/E2 — fail-closed allowlist join (Task-7 amendment) ----
// The skip-set this test file's #83 guard exercised only ever named
// DEBATE_ROLES + 'judge'. v4.7 added three more non-primary runStats
// producers that share a model with that model's real bench (seat) row —
// chair-attempt (run-chair.js), repair (run-stages.js/run-stage2.js/
// run-chair.js) and superseded (run-stages.js + debate.js) — and none of
// them were ever in the skip-set, so each is today's live instance of the
// #83 clobbering bug. These four guards (extending the #83 pattern to the
// remaining two direct producer classes, plus the debate pair which the
// skip-set DID already cover) are the RED the amendment requires for ALL
// FOUR producer classes before ledger.js's skip-set becomes an allowlist.
describe('v4.7 fail-closed ledger join — non-primary rows never overwrite a bench model row', () => {
  test('chair-attempt rows never overwrite a bench model ledger row', () => {
    const rows = buildLedgerRows(singleModelRecord(
      { model: 'alpha', role: 'chair-attempt', wasChair: false, conformance: 'clean', status: 'complete', durationMs: 50, usage: null }));
    expect(rows.find(r => r.model === 'alpha').role).toBe('seat');
  });

  test('repair rows never overwrite a bench model ledger row', () => {
    const rows = buildLedgerRows(singleModelRecord(
      { model: 'alpha', role: 'repair', wasChair: false, conformance: 'unstructured', status: 'timeout', durationMs: 50, usage: null }));
    expect(rows.find(r => r.model === 'alpha').role).toBe('seat');
  });

  // The debate pair was already excluded via DEBATE_ROLES under the OLD
  // skip-set; carried forward as regression pins so the swap to an
  // allowlist mechanism cannot silently drop this existing protection.
  test('rebuttal rows (debate pair) never overwrite a bench model ledger row', () => {
    const rows = buildLedgerRows(singleModelRecord(
      { model: 'alpha', role: 'rebuttal', wasChair: false, conformance: 'clean', status: 'complete', durationMs: 50, usage: null }));
    expect(rows.find(r => r.model === 'alpha').role).toBe('seat');
  });

  test('revote rows (debate pair) never overwrite a bench model ledger row', () => {
    const rows = buildLedgerRows(singleModelRecord(
      { model: 'alpha', role: 'revote', wasChair: false, conformance: 'clean', status: 'complete', durationMs: 50, usage: null }));
    expect(rows.find(r => r.model === 'alpha').role).toBe('seat');
  });

  // #257 R-X45 — THE NEW ROLE IS EXCLUDED BY THE MECHANISM, NOT BY AN EDIT.
  // `joinsLedger` is fail-closed: `LEDGER_JOIN_ROLES` is an allowlist, so
  // `relaunch` — a role this ruling MINTS — never joins without anyone having to
  // remember to add it to a skip-set. That is the whole point of the v4.7 D4
  // swap, and it is worth a pin precisely because the ruling adds a role and
  // changes NOTHING here: a future reader must be able to see that the absence
  // of a ledger.js edit was measured rather than forgotten.
  //
  // NAMED MUTANT — LEDGERRELAUNCHJOINS: add 'relaunch' to LEDGER_JOIN_ROLES in
  // src/council/ledger.js. Reds this test.
  test('#257 R-X45: a `relaunch` row never overwrites a bench model ledger row (fail-closed)', () => {
    const rows = buildLedgerRows(singleModelRecord(
      { model: 'alpha', role: 'relaunch', wasChair: false, conformance: 'unstructured', status: 'error', durationMs: null, usage: null }));
    expect(rows.find(r => r.model === 'alpha').role).toBe('seat');
    expect(rows.find(r => r.model === 'alpha').conformance).toBe('clean');
  });

  // Carried in VERBATIM from tests/council/debate.test.js (commit d279384,
  // pre-fix-wave) per Task-6's report ("Review fix wave" §5): the fix wave
  // reverted DEBATE_ROLES and deleted this test because it would fail under
  // the reverted Set by design, forwarding it to Task 7 — this IS Task 7.
  // Same clobbering hazard as the #83 guard above, extended to the two new
  // debate-born roles: a raiser/judge's superseded-original row must never
  // win the ledger join over that model's real bench (seat) row.
  test('superseded/repair rows never overwrite a bench model ledger row either', () => {
    const input = debateBaseInput();
    input.runStats = [
      { model: 'gemini', role: 'seat', wasChair: false, conformance: 'clean', status: 'complete', durationMs: 100, usage: null },
      ...debateRunStatsRows({
        defenseLegs: [{ model: 'gemini', status: 'complete', durationMs: 60, usage: null, conformance: 'repaired', waveId: 'r-d1r' }],
        revoteLegs: [],
        supersededLegs: [{ model: 'gemini', status: 'complete', durationMs: 50, usage: null, conformance: 'unstructured', waveId: 'r-d1' }],
        repairLegs: [],
      }),
    ];
    const rows = buildLedgerRows(tally(input));
    expect(rows).toHaveLength(3);
    const gemini = rows.find(r => r.model === 'gemini');
    expect(gemini.role).toBe('seat');            // NOT 'superseded'
    expect(gemini.conformance).toBe('clean');    // NOT the superseded leg's 'unstructured'
  });

  // Errata E2 (task-7 review IMPORTANT: the original version of this test was
  // vacuous — 'council' and wasChair:false are ledger.js's OWN fallback
  // values (`r.role || 'council'`, `!!r.wasChair`), so it passed identically
  // whether or not the join ever ran. Fixed to assert on deepseek's
  // wasChair:true (av-receiver-input.js: `wasChair: m === 'deepseek'`) — the
  // un-joined default is `!!undefined` === false, so `true` can ONLY survive
  // if the 'council'-role row actually won the join. Mutation-proof: verified
  // by temporarily removing 'council' from LEDGER_JOIN_ROLES (see task-7
  // fix-wave report) — this assertion fails; role's own fallback would not
  // have caught that mutation at all.
  test('council (legacy default role) still joins — errata E2', () => {
    const record = tally(avInput);
    const rows = buildLedgerRows(record);
    const ds = rows.find(r => r.model === 'deepseek');
    expect(ds.role).toBe('council');
    expect(ds.wasChair).toBe(true);
  });

  // Errata E6 (task-7 review CRITICAL): 'redteam' is the second-opinion
  // skill's documented primary-seat role (skills/second-opinion/
  // MANUAL-ORCHESTRATION.md:147; red-team runs record to the ledger per
  // COUNCIL-DESIGN.md:268) and was missing from the allowlist — a redteam
  // row's role/wasChair/conformance never joined, silently fabricating
  // conformance:'clean' via ledger.js's `r.conformance || 'clean'` fallback.
  // Non-vacuous: asserts conformance:'repaired', a value that cannot come
  // from EITHER fallback (`|| 'council'` for role, `|| 'clean'` for
  // conformance) — this only passes if the join actually consumed the
  // redteam row's own data.
  test('redteam rows join the ledger — errata E6', () => {
    const rec = {
      meta: { runId: 'r1', date: '2026-08-01', runType: 'headless', models: ['alpha'], chair: 'c' },
      findings: [], streetCred: [{ model: 'alpha', withSelf: 1, peersOnly: 1 }],
      judged: true,
      runStats: [
        { model: 'alpha', role: 'redteam', wasChair: false, conformance: 'repaired', status: 'complete', durationMs: 80, usage: null },
      ],
    };
    const rows = buildLedgerRows(rec);
    const alpha = rows.find(r => r.model === 'alpha');
    expect(alpha.role).toBe('redteam');
    expect(alpha.conformance).toBe('repaired');
  });

  // Final-review consolidated wave, owner-ruled (item 1): a ROLELESS row
  // (role null/undefined) is the hand-assembled shape blessed by docs/council.md's
  // `### Tally-input schema` section (cited by section, not by line: the line
  // citation this replaces had rotted, and no gate can check a .md target at all
  // — see BACKLOG's citation-gate Mechanism D)
  // — "the legacy default `council` (pre-#83 rows, or hand-assembled
  // tally input that never set a role)" — and must JOIN as legacy, mirroring
  // GOA-7's absent-field⇒legacy pattern elsewhere in this codebase. Distinct
  // from a NAMED custom/unknown role (still rejected — E6 unchanged, pinned
  // right below this test): this is the ABSENCE of a role field, not an
  // unreviewed one. Non-vacuous: asserts wasChair:true and
  // conformance:'repaired', neither of which is reachable via the `rs.get()
  // || {}` non-join fallback (`!!undefined` === false, `undefined ||
  // 'clean'` === 'clean') — this can ONLY pass if the row actually joined.
  test('a roleless row (role undefined) JOINS as legacy — its real conformance/wasChair survive, not the fallback defaults', () => {
    const rec = {
      meta: { runId: 'r1', date: '2026-08-01', runType: 'headless', models: ['alpha'], chair: 'c' },
      findings: [], streetCred: [{ model: 'alpha', withSelf: 1, peersOnly: 1 }],
      judged: true,
      runStats: [
        { model: 'alpha', wasChair: true, conformance: 'repaired', status: 'complete', durationMs: 80, usage: null },
      ],
    };
    const rows = buildLedgerRows(rec);
    const alpha = rows.find(r => r.model === 'alpha');
    expect(alpha.role).toBe('council');        // legacy default label
    expect(alpha.wasChair).toBe(true);          // real value — proves the join happened
    expect(alpha.conformance).toBe('repaired'); // real value — proves the join happened
  });

  // The E6 twin: a NAMED custom/unknown role must still be rejected by the
  // allowlist — only the ABSENCE of a role field joins as legacy, not any
  // string a future producer happens to invent.
  test('a named custom role (e.g. "custom-thing") still does NOT join — E6 unchanged', () => {
    const rec = {
      meta: { runId: 'r1', date: '2026-08-01', runType: 'headless', models: ['alpha'], chair: 'c' },
      findings: [], streetCred: [{ model: 'alpha', withSelf: 1, peersOnly: 1 }],
      judged: true,
      runStats: [
        { model: 'alpha', role: 'custom-thing', wasChair: true, conformance: 'repaired', status: 'complete', durationMs: 80, usage: null },
      ],
    };
    const rows = buildLedgerRows(rec);
    const alpha = rows.find(r => r.model === 'alpha');
    expect(alpha.role).toBe('council');      // fallback default — never joined
    expect(alpha.wasChair).toBe(false);      // the {} fallback, NOT the row's true wasChair
    expect(alpha.conformance).toBe('clean'); // the {} fallback, NOT the row's 'repaired'
  });
});

describe('deriveReliability — resolved-id grouping (v4.7 GOA-7 D10)', () => {
  let dir;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-'));
  });

  // Small local helpers: `row` builds one persisted ledger-row object with
  // the file's standard base-row fields (buildLedgerRows' own output shape,
  // ledger.js:75-87 region); `resolvedModel` is present ONLY when the
  // override supplies it — mirrors production's emit-only-when-set contract
  // (D9), and lets these tests exercise both v1 alias-only rows and v2
  // resolved rows. `appendRows` writes each row as one JSONL line into the
  // describe's fresh tmp dir (closure over `dir`, reset per test above).
  function row(overrides = {}) {
    const base = {
      schemaVersion: LEDGER_SCHEMA_VERSION,
      runId: 'r1', date: '2026-08-01', runType: 'headless',
      model: 'alpha', role: 'seat', wasChair: false, judged: true,
      streetCredWithSelf: 1, streetCredPeersOnly: 1,
      findingsRaised: 0, bySeverity: { blocker: 0, major: 0, minor: 0, nit: 0 },
      confirmRate: 1, factErrorRate: 0, conformance: 'clean',
    };
    const merged = { ...base, ...overrides };
    if (!('resolvedModel' in overrides)) { delete merged.resolvedModel; }
    return merged;
  }

  function appendRows(rows) {
    const file = path.join(dir, 'council-ledger.jsonl');
    for (const r of rows) { fs.appendFileSync(file, JSON.stringify(r) + '\n'); }
  }

  test('v2 rows group by resolvedModel; aliases[] collects row aliases most-recent-first', () => {
    // Append, in order: alias 'gpt' → openai/gpt-5.2; alias 'gpt4' → openai/gpt-5.2
    // (two aliases, one executable id, second observed later)
    appendRows([
      row({ model: 'gpt', resolvedModel: 'openai/gpt-5.2' }),
      row({ model: 'gpt4', resolvedModel: 'openai/gpt-5.2' }),
    ]);
    const agg = deriveReliability({ dir });
    expect(agg).toHaveLength(1);
    expect(agg[0].model).toBe('openai/gpt-5.2');
    // v4.8 PR4b (R4b-1) — a semantic CORRECTION, not a papered-over failure:
    // both rows carry `runId: 'r1'`, so this is ONE council run in which two
    // aliases were served by the same executable. Counting it as two
    // appearances is exactly the over-count PR4b exists to fix; do NOT
    // "restore" it by giving the second row a different runId.
    expect(agg[0].runs).toBe(1);
    expect(agg[0].aliases).toEqual(['gpt4', 'gpt']);   // most recent FIRST
    expect('legacy' in agg[0]).toBe(false);
  });

  test('rows without resolvedModel stay alias-keyed and marked legacy: true (R2)', () => {
    appendRows([row({ model: 'gemini' }), row({ model: 'gemini' })]);
    const agg = deriveReliability({ dir });
    expect(agg).toHaveLength(1);
    expect(agg[0]).toMatchObject({ model: 'gemini', legacy: true, aliases: ['gemini'] });
  });

  test('history splits at the bump: legacy alias group + resolved group coexist for one lineage', () => {
    appendRows([
      row({ model: 'gpt' }),                                    // pre-v2 history
      row({ model: 'gpt', resolvedModel: 'openai/gpt-5.2' }),   // post-v2
    ]);
    const agg = deriveReliability({ dir });
    const keys = agg.map(a => a.model).sort();
    expect(keys).toEqual(['gpt', 'openai/gpt-5.2']);
    expect(agg.find(a => a.model === 'gpt').legacy).toBe(true);
    expect('legacy' in agg.find(a => a.model === 'openai/gpt-5.2')).toBe(false);
  });

  test('a mixed group merges honestly when a legacy full-id row equals a v2 key — no legacy mark', () => {
    appendRows([
      row({ model: 'openai/gpt-5.2' }),                                   // old row launched by full id
      row({ model: 'gpt', resolvedModel: 'openai/gpt-5.2' }),
    ]);
    const agg = deriveReliability({ dir });
    expect(agg).toHaveLength(1);
    expect('legacy' in agg[0]).toBe(false);
    expect(agg[0].aliases).toEqual(['gpt', 'openai/gpt-5.2']);
  });

  test('the claude group is legacy-keyed forever (spec §3.4) — leg-less rows never resolve', () => {
    appendRows([row({ model: 'claude', role: 'claude' })]);
    const agg = deriveReliability({ dir });
    expect(agg).toHaveLength(1);
    expect(agg[0]).toMatchObject({ model: 'claude', legacy: true });
  });

  // T4 review: the four tests above don't distinguish last-seen-index
  // ordering from first-seen-index ordering (each alias only ever appears
  // once, or the repeat isn't interleaved with a third alias), and none of
  // them puts a legacy row LAST in a group that also has resolved rows (so a
  // `!rows[rows.length-1].resolvedModel` shortcut would agree with the real
  // `rows.every(...)` check by coincidence). This test kills both: 'gpt' is
  // observed at non-adjacent positions 0 and 2, so only a true last-seen
  // index (not first-seen, and not merely "seen") puts it ahead of 'gpt4'
  // (seen once, at 1); and the final row is a legacy (no-resolvedModel) row
  // whose bare model equals the group's resolved key, ordered LAST, so only
  // rows.every() — not a last-row-only check — correctly declines to mark
  // the group legacy.
  test('aliases[0] is the LAST-observed alias, and a legacy row ordered last cannot fake a legacy group', () => {
    // gpt observed at positions 0 and 2 (non-adjacent), gpt4 at 1 —
    // last-seen indexing puts gpt first; first-seen indexing would put gpt4 first.
    // The final row is a LEGACY row (no resolvedModel) whose model equals the
    // group key — a rows[rows.length-1] legacy shortcut would mark the group
    // legacy; rows.every() must not.
    appendRows([
      row({ model: 'gpt', resolvedModel: 'openai/gpt-5.2' }),
      row({ model: 'gpt4', resolvedModel: 'openai/gpt-5.2' }),
      row({ model: 'gpt', resolvedModel: 'openai/gpt-5.2' }),
      row({ model: 'openai/gpt-5.2' }),   // legacy full-id row, ordered LAST, merges into the same group
    ]);
    const agg = deriveReliability({ dir });
    expect(agg).toHaveLength(1);
    expect(agg[0].aliases).toEqual(['openai/gpt-5.2', 'gpt', 'gpt4']);
    expect('legacy' in agg[0]).toBe(false);
  });
});

// ---- v4.8 PR4b — (model, resolvedModel) grouping (spec §4.7/§4.9) ----------
// HEAD's join is model-keyed and last-wins (`new Map(runStats.filter(...).map(
// r => [r.model, r]))`), so a bench where ONE executable serves more than one
// seat — a twin (`--models a,a`), an alias sharing a resolution with another
// alias, a chair that is also a bench seat — silently erased rows, double-
// weighted every average, and over-counted `runs`. PR4b replaces that join
// with an `alias → resolvedKey → row[]` fan-out and emits one row per
// (model, resolvedModel) pair. Every test below was measured RED-or-GREEN
// against unmutated HEAD before the implementation landed (plan §5); the ones
// that came out GREEN each name the mutant that kills them.
describe('v4.8 PR4b — (model, resolvedModel) grouping', () => {
  function mkLedgerDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-pr4b-')); }

  /**
   * One runStats row in the engine's shape (run-stats-entry.js :: buildRunStatsEntry). Its
   * `'clean'` conformance default is a convenience for the LIVE rows most fixtures here build,
   * not the engine's default: since #244 the builder defaults `'none'` (no ask was checked), so
   * a fixture that asserts a dead row's conformance passes `'none'` itself (T3).
   */
  function rsRow(o) {
    return {
      model: o.model,
      role: 'role' in o ? o.role : 'seat',
      wasChair: !!o.wasChair,
      conformance: o.conformance || 'clean',
      ...(o.resolvedModel ? { resolvedModel: o.resolvedModel } : {}),
      // v4.8 T3.3: same slot and same emit-when-set shape as the producer
      // (run-stats-entry.js :: buildRunStatsEntry), which emits the id only
      // when it differs from the seat's own alias. Every fixture that omits it
      // is therefore a unique-alias / hand-assembled row, which is the majority
      // of this file and is what keeps those rows on the alias join.
      ...(o.seat ? { seat: o.seat } : {}),
      status: o.status || 'complete', durationMs: 1, usage: null,
    };
  }

  /** A tally record with exactly the five keys buildLedgerRows reads. */
  function rec({ models, runStats, findings = [], streetCred = [], judged = true,
    runId = 'r1', chair = 'c' }) {
    return {
      meta: { runId, date: '2026-08-01', runType: 'headless', models, chair,
        claudeInCouncil: false },
      findings, streetCred, judged, runStats,
    };
  }

  /** One PERSISTED ledger row, written raw — bypasses buildLedgerRows on purpose. */
  function persistedRow(overrides = {}) {
    return {
      schemaVersion: LEDGER_SCHEMA_VERSION, runId: 'r1', date: '2026-08-01',
      runType: 'headless', model: 'alpha', role: 'seat', wasChair: false, judged: true,
      streetCredWithSelf: 1, streetCredPeersOnly: 1,
      findingsRaised: 0, bySeverity: { blocker: 0, major: 0, minor: 0, nit: 0 },
      confirmRate: 1, factErrorRate: 0, conformance: 'clean',
      ...overrides,   // `runId: undefined` drops the key — JSON.stringify omits it
    };
  }
  function writeRawRows(dir, rows) {
    const file = path.join(dir, 'council-ledger.jsonl');
    for (const r of rows) { fs.appendFileSync(file, JSON.stringify(r) + '\n'); }
  }

  // The §1.4 forcing bench: `--models gpt-5,openai/gpt-5,gpt-5`, everything
  // resolving to the executable id `openai/gpt-5`. HEAD emits THREE rows
  // (creds [1,2,1] → mean 1.333); PR4b emits TWO (creds [2,1] → mean 1.5).
  function forcingBenchRecord() {
    return rec({
      models: ['gpt-5', 'openai/gpt-5', 'gpt-5'],
      streetCred: [{ model: 'gpt-5', withSelf: 1, peersOnly: 1 },
        { model: 'openai/gpt-5', withSelf: 2, peersOnly: 2 }],
      runStats: [
        rsRow({ model: 'gpt-5', resolvedModel: 'openai/gpt-5' }),
        rsRow({ model: 'openai/gpt-5', resolvedModel: 'openai/gpt-5' }),
      ],
    });
  }

  test('T1 — twin bench, SAME resolution: ONE row, not two byte-identical ones', () => {
    const rows = buildLedgerRows(rec({
      models: ['alpha', 'alpha'],
      runStats: [rsRow({ model: 'alpha', resolvedModel: 'vendor/a' }),
        rsRow({ model: 'alpha', resolvedModel: 'vendor/a' })],
    }));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ model: 'alpha', resolvedModel: 'vendor/a' });
  });

  test('T2 — twin bench, DIVERGENT resolutions: two rows, BOTH executables recorded', () => {
    const rows = buildLedgerRows(rec({
      models: ['alpha', 'alpha'],
      runStats: [rsRow({ model: 'alpha', resolvedModel: 'vendor/x' }),
        rsRow({ model: 'alpha', resolvedModel: 'vendor/y' })],
    }));
    expect(rows).toHaveLength(2);
    expect(rows.map(r => r.resolvedModel)).toEqual(['vendor/x', 'vendor/y']);
    expect(rows.map(r => r.model)).toEqual(['alpha', 'alpha']);
  });

  test('T3 — mixed live/dead twin (engine order, live first): the LIVE leg keeps its resolvedModel AND conformance', () => {
    const rows = buildLedgerRows(rec({
      models: ['deepseek', 'deepseek'],
      runStats: [
        rsRow({ model: 'deepseek', conformance: 'repaired', resolvedModel: 'vendor/ds' }),
        // pushDeadSeatRows passes NO conformance, so buildRunStatsEntry defaults 'none' (#244)
        rsRow({ model: 'deepseek', status: 'error', conformance: 'none' }),
      ],
    }));
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ resolvedModel: 'vendor/ds', conformance: 'repaired' });
    expect('resolvedModel' in rows[1]).toBe(false);
    expect(rows[1].conformance).toBe('none');
  });

  test('T3b — leg-less row ordered FIRST: the stats anchor is the block FIRST pair group', () => {
    const rows = buildLedgerRows(rec({
      models: ['deepseek', 'deepseek'],
      findings: [{ id: 'A1', raiser: 'deepseek', severity: 'major', tier: 'Confirmed' },
        { id: 'A2', raiser: 'deepseek', severity: 'minor', tier: 'Confirmed' }],
      streetCred: [{ model: 'deepseek', withSelf: 1, peersOnly: 1 }],
      runStats: [
        rsRow({ model: 'deepseek', status: 'error' }),
        rsRow({ model: 'deepseek', conformance: 'repaired', resolvedModel: 'vendor/ds' }),
      ],
    }));
    expect(rows).toHaveLength(2);
    expect('resolvedModel' in rows[0]).toBe(false);
    expect(rows[0].findingsRaised).toBe(2);        // the FIRST pair group is the anchor
    expect(rows[0].confirmRate).toBe(1);
    expect(rows[1].resolvedModel).toBe('vendor/ds');
    expect(rows[1].findingsRaised).toBe(0);
    expect(rows[1].bySeverity).toEqual({ blocker: 0, major: 0, minor: 0, nit: 0 });
    expect(rows[1].confirmRate).toBeNull();
    expect(rows[1].factErrorRate).toBeNull();
  });

  test('T4 — two LIVE twins sharing one resolution: conformance is WORST-wins, not last-wins', () => {
    const merged = (first, second) => buildLedgerRows(rec({
      models: ['q', 'q'],
      runStats: [rsRow({ model: 'q', conformance: first, resolvedModel: 'vendor/q' }),
        rsRow({ model: 'q', conformance: second, resolvedModel: 'vendor/q' })],
    }));
    const a = merged('clean', 'unstructured');
    expect(a).toHaveLength(1);
    expect(a[0].conformance).toBe('unstructured');
    const b = merged('unstructured', 'clean');   // last-wins would read 'clean'
    expect(b).toHaveLength(1);
    expect(b[0].conformance).toBe('unstructured');
  });

  test('T5a — the emission anchor is lastIndexOf: the forcing bench promotes the ALIAS, not the executable id', () => {
    const dir = mkLedgerDir();
    appendRun(forcingBenchRecord(), { dir });
    const stats = deriveReliability({ dir });
    const agg = stats.find(a => a.model === 'openai/gpt-5');
    expect(agg).toBeTruthy();
    const launched = pickFallbackChair(stats, ['zeta'], 'zeta-chair');
    expect(launched).not.toBeNull();          // assert non-null FIRST (plan §5)
    expect(launched).toBe('gpt-5');
    expect(agg.aliases).toEqual(['gpt-5', 'openai/gpt-5']);
  });

  test('T5b — collapsing duplicate rows moves avg(), PR4a first sort term, to 1.5 and flips the launch', () => {
    const dir = mkLedgerDir();
    appendRun(forcingBenchRecord(), { dir });
    appendRun(rec({
      runId: 'r-competitor', models: ['kimi'],
      streetCred: [{ model: 'kimi', withSelf: 1.4, peersOnly: 1.4 }],
      runStats: [rsRow({ model: 'kimi', resolvedModel: 'moonshot/kimi' })],
    }), { dir });
    const stats = deriveReliability({ dir });
    expect(stats.find(a => a.model === 'openai/gpt-5').avgStreetCredPeersOnly).toBe(1.5);
    expect(pickFallbackChair(stats, ['zeta'], 'zeta-chair')).toBe('kimi');
  });

  test('T6 — unique-alias benches: the row SET and its order are unchanged', () => {
    const golden = buildLedgerRows(tally(avInput));
    expect(golden).toHaveLength(3);
    expect(golden.map(r => r.model)).toEqual(['deepseek', 'gpt', 'mistral']);
    const rows = buildLedgerRows(rec({
      models: ['alpha', 'beta', 'gamma'],
      runStats: [
        rsRow({ model: 'alpha', resolvedModel: 'v/a' }),
        rsRow({ model: 'beta' }),
        rsRow({ model: 'gamma', role: 'critic', conformance: 'repaired', resolvedModel: 'v/g' }),
      ],
    }));
    expect(rows.map(r => r.model)).toEqual(['alpha', 'beta', 'gamma']);
    expect(rows.map(r => r.resolvedModel)).toEqual(['v/a', undefined, 'v/g']);
    expect(rows[1].conformance).toBe('clean');
    expect(rows[2]).toMatchObject({ role: 'critic', conformance: 'repaired' });
  });

  test('T7 — hand-assembled input, EMPTY runStats and a REPEATED alias: one row, not two', () => {
    const rows = buildLedgerRows(rec({ models: ['a', 'a'], runStats: [] }));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ model: 'a', role: 'council', wasChair: false, conformance: 'clean' });
    expect('resolvedModel' in rows[0]).toBe(false);
  });

  test('T8 — a bench alias whose ONLY runStats row has a non-joinable role still gets its row', () => {
    const rows = buildLedgerRows(rec({
      models: ['alpha'],
      runStats: [rsRow({ model: 'alpha', role: 'judge', wasChair: true,
        conformance: 'unstructured', resolvedModel: 'v/a' })],
    }));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ model: 'alpha', role: 'council', wasChair: false, conformance: 'clean' });
    expect('resolvedModel' in rows[0]).toBe(false);
  });

  test('T9 — runs counts DISTINCT runIds; only a NON-EMPTY STRING is an identity', () => {
    const d1 = mkLedgerDir();
    appendRun(rec({ runId: 'run-1', models: ['a', 'a'],
      runStats: [rsRow({ model: 'a', resolvedModel: 'v/a' }),
        rsRow({ model: 'a', resolvedModel: 'v/a' })] }), { dir: d1 });
    const g1 = deriveReliability({ dir: d1 });
    expect(g1).toHaveLength(1);
    expect(g1[0].runs).toBe(1);                              // one council run, not two rows

    const d2 = mkLedgerDir();                                // '' is NOT an identity
    writeRawRows(d2, [persistedRow({ runId: '' }), persistedRow({ runId: '' }), persistedRow({ runId: '' })]);
    expect(deriveReliability({ dir: d2 })[0].runs).toBe(3);

    const d3 = mkLedgerDir();                                // numeric 0 is NOT an identity
    writeRawRows(d3, [persistedRow({ runId: 0 }), persistedRow({ runId: 0 })]);
    expect(deriveReliability({ dir: d3 })[0].runs).toBe(2);

    const d4 = mkLedgerDir();                                // absent runId counts individually
    writeRawRows(d4, [persistedRow({ runId: undefined }), persistedRow({ runId: undefined })]);
    expect(deriveReliability({ dir: d4 })[0].runs).toBe(2);

    const d5 = mkLedgerDir();                                // two distinct ids across three rows
    writeRawRows(d5, [persistedRow({ runId: 'x' }), persistedRow({ runId: 'x' }), persistedRow({ runId: 'y' })]);
    expect(deriveReliability({ dir: d5 })[0].runs).toBe(2);

    // A TRUTHY NON-STRING id: `runId: 7` is not an identity either. Without
    // this row a bare `if (r.runId)` passes every case above — '' and 0 are
    // falsy, so they take the unkeyed branch under both spellings.
    const d6 = mkLedgerDir();
    writeRawRows(d6, [persistedRow({ runId: 7 }), persistedRow({ runId: 7 })]);
    expect(deriveReliability({ dir: d6 })[0].runs).toBe(2);
  });

  test('T10 — lowN follows runs, not rows, across 1/2/3 council runs on a twin bench', () => {
    const dir = mkLedgerDir();
    const twinRun = (runId) => rec({ runId, models: ['a', 'a'],
      runStats: [rsRow({ model: 'a', resolvedModel: 'v/a' }),
        rsRow({ model: 'a', resolvedModel: 'v/a' })] });
    appendRun(twinRun('run-1'), { dir });
    expect(deriveReliability({ dir })[0]).toMatchObject({ runs: 1, lowN: true });
    appendRun(twinRun('run-2'), { dir });
    expect(deriveReliability({ dir })[0]).toMatchObject({ runs: 2, lowN: true });
    appendRun(twinRun('run-3'), { dir });
    expect(deriveReliability({ dir })[0]).toMatchObject({ runs: 3, lowN: false });

    // ⚠️ The twin fixture above keeps rows.length === runs at every step, so the
    // pre-PR4b spelling `lowN: rows.length < 3` survives it. Rows must be able
    // to OUTNUMBER runs and flip the boundary: two DISTINCT aliases sharing one
    // executable give run-1 two rows, and a second run adds a third — THREE
    // rows under TWO runIds, where `rows.length < 3` reads lowN false.
    const dir2 = mkLedgerDir();
    appendRun(rec({ runId: 'run-1', models: ['a', 'b'],
      runStats: [rsRow({ model: 'a', resolvedModel: 'v/x' }),
        rsRow({ model: 'b', resolvedModel: 'v/x' })] }), { dir: dir2 });
    expect(deriveReliability({ dir: dir2 })[0]).toMatchObject({ runs: 1, lowN: true });
    appendRun(rec({ runId: 'run-2', models: ['a'],
      runStats: [rsRow({ model: 'a', resolvedModel: 'v/x' })] }), { dir: dir2 });
    const three = deriveReliability({ dir: dir2 });
    expect(three).toHaveLength(1);
    expect(three[0]).toMatchObject({ runs: 2, lowN: true });
  });

  test('T11 — a split alias concentrates FINDINGS on the anchor: the other row reads 0 and null rates', () => {
    const rows = buildLedgerRows(rec({
      models: ['gpt', 'other'],
      findings: [{ id: 'A1', raiser: 'gpt', severity: 'major', tier: 'Confirmed' },
        { id: 'A2', raiser: 'gpt', severity: 'nit', tier: 'Disputed' }],
      streetCred: [{ model: 'gpt', withSelf: 1, peersOnly: 1 },
        { model: 'other', withSelf: 2, peersOnly: 2 }],
      runStats: [
        rsRow({ model: 'gpt', resolvedModel: 'v/x' }),
        rsRow({ model: 'gpt', resolvedModel: 'v/y' }),
        rsRow({ model: 'other', resolvedModel: 'v/o' }),
      ],
    }));
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ model: 'gpt', resolvedModel: 'v/x', findingsRaised: 2,
      confirmRate: 0.5, factErrorRate: 0.5 });
    expect(rows[1]).toMatchObject({ model: 'gpt', resolvedModel: 'v/y', findingsRaised: 0 });
    expect(rows[1].bySeverity).toEqual({ blocker: 0, major: 0, minor: 0, nit: 0 });
    expect(rows[1].confirmRate).toBeNull();
    expect(rows[1].factErrorRate).toBeNull();
    // Street cred does NOT concentrate. ⚠️ v4.8 T3.3 re-read this line rather
    // than moving it: no runStats row in this fixture carries a `seat`, so
    // ledger-join.js :: credFor takes its ALIAS branch and the value is
    // unchanged. What changed is that this is now the fallback rather than the
    // only rule. ⚠️ The seated behaviour is T12b's alone: this edit RETITLED T12
    // to "with no seated row the join stays ALIAS-keyed", and its fixture has
    // no `seat` on any runStats row either, so T12 covers the same branch this
    // assertion does. T12 and T12b together cover the two branches.
    expect(rows[1].streetCredPeersOnly).toBe(1);
  });

  // ⚠️ REPLACED at v4.8 T3.3, not adjusted. The old T12 was titled "street
  // cred stays alias-keyed on EVERY row" and asserted exactly the two facts
  // kept below. Both are still TRUE — its fixture is seat-less, so it went on
  // passing against the seat-aware join and would have gone on passing against
  // that join's own mutant. The general claim in its title is what T3.3
  // falsifies, so the title is replaced and a SEATED fixture (T12b) now
  // carries the mutant-detecting weight. Keeping a pin that cannot fail is
  // worse than having none: it reads as coverage.
  test('T12 — with no seated row the join stays ALIAS-keyed, and the launch stays on the short alias', () => {
    // §0's forcing bench: one twin leg live, one dead. Concentrating street
    // cred onto the anchor would strip the leg-less group's numeric cred, drop
    // it out of candidacy, and flip the launch to the raw executable id.
    const record2 = rec({
      models: ['gpt-5', 'gpt-5', 'openai/gpt-5'],
      streetCred: [{ model: 'gpt-5', withSelf: 1, peersOnly: 1 },
        { model: 'openai/gpt-5', withSelf: 2, peersOnly: 2 }],
      runStats: [
        rsRow({ model: 'gpt-5', resolvedModel: 'openai/gpt-5' }),   // live twin leg
        rsRow({ model: 'gpt-5', status: 'error' }),                  // dead twin leg — leg-less
        rsRow({ model: 'openai/gpt-5', resolvedModel: 'openai/gpt-5' }),
      ],
    });
    const rows = buildLedgerRows(record2);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ model: 'gpt-5', resolvedModel: 'openai/gpt-5' });
    expect(rows[1].model).toBe('gpt-5');
    expect('resolvedModel' in rows[1]).toBe(false);
    expect(rows[1].findingsRaised).toBe(0);
    expect(rows[1].streetCredPeersOnly).toBe(1);   // NOT nulled onto the anchor
    const dir = mkLedgerDir();
    appendRun(record2, { dir });
    expect(pickFallbackChair(deriveReliability({ dir }), ['zeta'], 'zeta-chair')).toBe('gpt-5');
  });

  // The SEATED half of the replacement — the fixture the old T12 could not
  // build, because `runStats[].seat` did not exist when it was written.
  describe('T12b — the seat-aware street-cred join (v4.8 T3.3, SI-20)', () => {
    // Two seats of alias `a`, DIVERGENT street cred — which is what
    // street-cred.js starts producing the moment rankPositions is seat-keyed,
    // and what the old `new Map(s => [s.model, s])` silently dropped one of.
    const seatedCred = [
      { model: 'a', withSelf: 1, peersOnly: 1, seat: 'a#1' },
      { model: 'a', withSelf: 3, peersOnly: 5, seat: 'a#2' },
      { model: 'b', withSelf: 2, peersOnly: 2 },
    ];
    const twinRec = (resolutions) => rec({
      models: ['a', 'a', 'b'], streetCred: seatedCred,
      runStats: [
        rsRow({ model: 'a', seat: 'a#1', resolvedModel: resolutions[0] }),
        rsRow({ model: 'a', seat: 'a#2', resolvedModel: resolutions[1] }),
        rsRow({ model: 'b', resolvedModel: 'v/b' }),
      ],
    });

    test('twins SPLIT across executables: each row reads its OWN seat, neither is dropped', () => {
      // Alias-keying gives BOTH `a` rows the LAST row's numbers (3 / 5) and
      // loses a#1 entirely — into a file that is never migrated.
      const rows = buildLedgerRows(twinRec(['v/a', 'v/a-turbo']));
      expect(rows).toHaveLength(3);
      expect(rows[0]).toMatchObject({ model: 'a', resolvedModel: 'v/a',
        streetCredWithSelf: 1, streetCredPeersOnly: 1 });
      expect(rows[1]).toMatchObject({ model: 'a', resolvedModel: 'v/a-turbo',
        streetCredWithSelf: 3, streetCredPeersOnly: 5 });
      expect(rows[2]).toMatchObject({ model: 'b', streetCredWithSelf: 2 });
    });

    test('twins SHARING one executable: one row, and it reads BOTH seats (mean)', () => {
      // One pair group, two seats, one street-cred slot. The row set is PR4b's
      // and does not move, so the only lossless answer is to combine.
      const rows = buildLedgerRows(twinRec(['v/a', 'v/a']));
      expect(rows).toHaveLength(2);
      expect(rows[0]).toMatchObject({ model: 'a', resolvedModel: 'v/a',
        streetCredWithSelf: 2, streetCredPeersOnly: 3 });
    });

    // ⚠️ FIX ROUND 1, Important 1 — THE FOURTH QUADRANT, and the one this
    // describe originally missed. The two sides are indexed by INDEPENDENT
    // producers, so all four combinations of (runStats seated?, streetCred
    // seated?) are reachable. Three were covered; this is `streetCred SEATED /
    // runStats NOT`, and the first shipped form of credFor returned `{}` there
    // and persisted NULL street cred into an append-only file.
    test('streetCred SEATED but runStats NOT: the alias still resolves — no null', () => {
      const rows = buildLedgerRows(rec({
        models: ['a', 'a', 'b'], streetCred: seatedCred,
        runStats: [rsRow({ model: 'a', resolvedModel: 'v/a' }),      // no `seat`
          rsRow({ model: 'a', resolvedModel: 'v/a' }),
          rsRow({ model: 'b', resolvedModel: 'v/b' })],
      }));
      expect(rows).toHaveLength(2);
      // Mean of a#1 (1/1) and a#2 (3/5). Nulling these was the regression.
      expect(rows[0]).toMatchObject({ model: 'a',
        streetCredWithSelf: 2, streetCredPeersOnly: 3 });
      expect(rows[1]).toMatchObject({ model: 'b', streetCredWithSelf: 2 });
    });

    test('the same quadrant end to end through the real tally(): the BASE numbers, not null', () => {
      // Driven through tally() rather than hand-built, because the quadrant is
      // MADE by tally(): `meta.seats` seats the street-cred rows while nothing
      // asks a hand-assembling caller for `runStats[].seat`
      // (mcp-tools.js :: amicus_council_tally declares the former, not the
      // latter). MEASURED on this exact record: b341b273 gave withSelf 2.667 /
      // peersOnly 3, and the first shipped form of credFor gave null / null.
      const seats = [{ id: 'a#1', alias: 'a', role: 'seat', lens: null, position: 1 },
        { id: 'a#2', alias: 'a', role: 'seat', lens: null, position: 2 },
        { id: 'b', alias: 'b', role: 'seat', lens: null, position: 3 }];
      const record = tally({
        meta: { runId: 'r1', date: '2026-08-01', runType: 'headless',
          models: ['a', 'a', 'b'], chair: 'c', claudeInCouncil: false, seats },
        findings: [], adjudications: [],
        rankings: [{ judge: 'a', order: ['a', 'a', 'b'] }, { judge: 'a', order: ['b', 'a', 'a'] },
          { judge: 'b', order: ['a', 'b', 'a'] }],
        runStats: [rsRow({ model: 'a' }), rsRow({ model: 'a' }), rsRow({ model: 'b' })],
      });
      expect(record.streetCred.map(r => r.seat)).toEqual(['a#1', 'a#2', undefined]);
      const rows = buildLedgerRows(record);
      expect(rows.find(r => r.model === 'a').streetCredWithSelf).toBeCloseTo(8 / 3);
      expect(rows.find(r => r.model === 'a').streetCredPeersOnly).toBe(3);
    });

    test('the alias fallback MEANS its rows, it does not take the last one', () => {
      // The design choice made explicit. On every shape BASE could produce the
      // two spellings agree — BASE's `models.map(m => f(m))` is deterministic in
      // `m`, so same-alias rows were always byte-identical (brute-forced at
      // BASE: 4374 cases, 3402 duplicated-alias groups, ZERO differing). They
      // part only on hand-assembled input that supplies two DIFFERING rows under
      // one alias, and there last-wins would silently discard one — the defect
      // class this whole task exists to close. Killing mutant: ALIASLASTWINS.
      const rows = buildLedgerRows(rec({
        models: ['a', 'a'],
        streetCred: [{ model: 'a', withSelf: 1, peersOnly: 2 },
          { model: 'a', withSelf: 3, peersOnly: 8 }],
        runStats: [rsRow({ model: 'a', resolvedModel: 'v/a' })],
      }));
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ streetCredWithSelf: 2, streetCredPeersOnly: 5 });
    });

    test('a seat the streetCred array does not name falls back to the ALIAS row', () => {
      // Reachable: `meta.seats`/`runStats[].seat` and `streetCred[].seat` are
      // written by different producers, and both hand-assembled appendRun paths
      // can carry one without the other.
      const rows = buildLedgerRows(rec({
        models: ['a'], streetCred: [{ model: 'a', withSelf: 9, peersOnly: 9 }],
        runStats: [rsRow({ model: 'a', seat: 'a#7', resolvedModel: 'v/a' })],
      }));
      expect(rows[0]).toMatchObject({ streetCredWithSelf: 9, streetCredPeersOnly: 9 });
    });

    test('a null half is skipped, not averaged as zero', () => {
      const rows = buildLedgerRows(rec({
        models: ['a', 'a'],
        streetCred: [{ model: 'a', withSelf: 4, peersOnly: null, seat: 'a#1' },
          { model: 'a', withSelf: null, peersOnly: 6, seat: 'a#2' }],
        runStats: [rsRow({ model: 'a', seat: 'a#1', resolvedModel: 'v/a' }),
          rsRow({ model: 'a', seat: 'a#2', resolvedModel: 'v/a' })],
      }));
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ streetCredWithSelf: 4, streetCredPeersOnly: 6 });
    });

    test('both halves null still yields null, never NaN', () => {
      const rows = buildLedgerRows(rec({
        models: ['a', 'a'],
        streetCred: [{ model: 'a', withSelf: null, peersOnly: null, seat: 'a#1' },
          { model: 'a', withSelf: null, peersOnly: null, seat: 'a#2' }],
        runStats: [rsRow({ model: 'a', seat: 'a#1', resolvedModel: 'v/a' }),
          rsRow({ model: 'a', seat: 'a#2', resolvedModel: 'v/a' })],
      }));
      expect(rows[0].streetCredWithSelf).toBeNull();
      expect(rows[0].streetCredPeersOnly).toBeNull();
    });

    test('meanCred: a lone seat returns its own number unchanged, and non-numbers never count', () => {
      expect(meanCred([{ v: 3 }], 'v')).toBe(3);
      expect(meanCred([{ v: 1 }, { v: 4 }], 'v')).toBe(2.5);
      expect(meanCred([{ v: null }, { v: '2' }, { v: undefined }], 'v')).toBeNull();
      expect(meanCred([], 'v')).toBeNull();
    });

    test('SI-19: a leg-less SEATED twin no longer borrows its live twin\'s numbers', () => {
      // The BACKLOG's own SI-19 shape, now seated. The dead seat's own row is
      // what the ledger records; alias-keying handed it whichever twin's row
      // the Map happened to keep.
      const rows = buildLedgerRows(rec({
        models: ['a', 'a'], streetCred: seatedCred.slice(0, 2),
        runStats: [rsRow({ model: 'a', seat: 'a#1', resolvedModel: 'v/a' }),
          rsRow({ model: 'a', seat: 'a#2', status: 'error' })],
      }));
      expect(rows).toHaveLength(2);
      expect(rows[0]).toMatchObject({ resolvedModel: 'v/a', streetCredPeersOnly: 1 });
      expect('resolvedModel' in rows[1]).toBe(false);
      expect(rows[1].streetCredPeersOnly).toBe(5);   // a#2's OWN number, not a#1's
    });
  });

  /**
   * v4.8 follow-up (2026-08-21) — council finding 3 on PR #176, Rule B:
   * `credFor` is ALL-OR-NOTHING. A group is either FULLY identified — every
   * row carries a seat that resolves in `sc` — and uses those seats, or it is
   * not, and reads the alias mean. Before this, a MIXED group (one seated
   * row, one not) took whichever seats DID resolve and silently discarded the
   * rest, so it read NARROWER than a group with NO seat information at all —
   * partial information produced a narrower read than no information, which
   * is backwards. The invariant: MIXED reads the SAME as none-seated.
   */
  describe('Rule B — MIXED groups read the SAME as none-seated, never narrower (v4.8 follow-up)', () => {
    const cred = [
      { model: 'a', withSelf: 1, peersOnly: 1, seat: 'a#1' },
      { model: 'a', withSelf: 3, peersOnly: 5, seat: 'a#2' },
    ];
    function ledgerRow(runStats) {
      return buildLedgerRows(rec({ models: ['a'], streetCred: cred, runStats }))[0];
    }

    test('one seated row + one unseated row in the SAME pair group == the alias mean, not the seated row alone', () => {
      const mixed = ledgerRow([
        rsRow({ model: 'a', seat: 'a#1', resolvedModel: 'v/a' }),
        rsRow({ model: 'a', resolvedModel: 'v/a' }),          // no seat — same pair group
      ]);
      const none = ledgerRow([
        rsRow({ model: 'a', resolvedModel: 'v/a' }),
        rsRow({ model: 'a', resolvedModel: 'v/a' }),
      ]);
      // MEASURED at BASE: mixed gave {withSelf:1, peersOnly:1} — the seated
      // row ALONE — while none gave {2,3}. Narrower than no information.
      expect(mixed.streetCredWithSelf).toBe(none.streetCredWithSelf);
      expect(mixed.streetCredPeersOnly).toBe(none.streetCredPeersOnly);
      expect(mixed).toMatchObject({ streetCredWithSelf: 2, streetCredPeersOnly: 3 });   // mean(1,3) / mean(1,5)
    });

    test('both rows carry A seat, but only one of them RESOLVES: still not fully identified', () => {
      // Reachable whenever `streetCred[].seat` and `runStats[].seat` disagree
      // about which positions are seated — independent producers, per
      // street-cred.js :: credSeats' own "joined BY VALUE" docblock. "Every row
      // carries a seat that RESOLVES", not merely "every row carries A seat".
      const rows = buildLedgerRows(rec({
        models: ['a'], streetCred: cred,
        runStats: [
          rsRow({ model: 'a', seat: 'a#1', resolvedModel: 'v/a' }),
          rsRow({ model: 'a', seat: 'a#9', resolvedModel: 'v/a' }),   // sc has no 'a#9'
        ],
      }));
      // MEASURED at BASE: {1,1} — the ONE seat that happened to resolve.
      expect(rows[0]).toMatchObject({ streetCredWithSelf: 2, streetCredPeersOnly: 3 });
    });
  });

  /**
   * v4.8 follow-up, brief §0.5 — the two rules COMPOSE, and that composition
   * is REASONED, not measured, until it is run end to end. Rule A can now
   * emit an alias-keyed row (`seat: null`) for a bench position the seat
   * table does not cover; this measures what happens to THAT row once it
   * reaches the ledger join, through the REAL tally() -> buildLedgerRows()
   * pipeline — not two isolated unit tests of credSeats and credFor.
   */
  describe('Rule A x Rule B composition, end to end through tally() (v4.8 follow-up, brief §0.5)', () => {
    // `meta.seats` names only a#1 — one id short of the two 'a' occurrences in
    // `meta.models`. `rankings[].orderSeats` is a channel INDEPENDENT of
    // `meta.seats` (street-cred.test.js's own theme) and distinguishes both
    // physical positions regardless — the shape a hand-assembled or MCP
    // caller can produce: a seat table that under-registers a repeated alias
    // while the rankings still carry full per-position data.
    const PARTIAL_SEATS = [
      { id: 'a#1', alias: 'a', role: 'seat', lens: null, position: 1 },
      { id: 'b', alias: 'b', role: 'seat', lens: null, position: 2 },
    ];
    const SEATED_RANKINGS = [
      { judge: 'a', seat: 'a#1', order: ['a', 'a', 'b'], orderSeats: ['a#1', 'a#2', null] },
      { judge: 'a', seat: 'a#2', order: ['b', 'a', 'a'], orderSeats: [null, 'a#1', 'a#2'] },
      { judge: 'b', order: ['a', 'b', 'a'], orderSeats: ['a#1', null, 'a#2'] },
    ];
    function partialRecord(rankings) {
      return tally({
        meta: { runId: 'r1', date: '2026-08-01', runType: 'headless',
          models: ['a', 'a', 'b'], chair: 'c', claudeInCouncil: false, seats: PARTIAL_SEATS },
        findings: [], adjudications: [], rankings,
        runStats: [
          rsRow({ model: 'a', seat: 'a#1', resolvedModel: 'v/a' }),
          rsRow({ model: 'a', seat: 'a#2', resolvedModel: 'v/a' }),
          rsRow({ model: 'b', resolvedModel: 'v/b' }),
        ],
      });
    }

    test('the unregistered twin position is NOT dropped from streetCred, and its ONE recoverable number reaches the ledger', () => {
      // orderSeats DOES distinguish a#1 from a#2 here, but credSeats already
      // decided this occurrence gets NO seat (the table never registered
      // a#2), so its `key` is the bare alias 'a' — the SAME string as `model`
      // for this row. `computeStreetCred`'s lookup is `j.pos.has(key) ?
      // j.pos.get(key) : j.pos.get(model)`; with key === model === 'a' both
      // branches probe the identical key. `rankPositions` never populates a
      // bare 'a' entry in THIS fixture (every 'a'-labelled order slot names a
      // real seat id), so that one missing key — not a missing 'a#1'/'a#2' —
      // is what every judge misses on, and every judge is skipped ->
      // withSelf/peersOnly are honestly null, not borrowed from the twin.
      // Rule A: still 3 rows for 3 models.
      const record = partialRecord(SEATED_RANKINGS);
      expect(record.streetCred).toHaveLength(3);
      expect(record.streetCred.map(s => s.seat)).toEqual(['a#1', undefined, undefined]);
      expect(record.streetCred[0].withSelf).toBeCloseTo(4 / 3);
      expect(record.streetCred[0].peersOnly).toBe(1.5);
      expect(record.streetCred[1]).toMatchObject({ model: 'a', withSelf: null, peersOnly: null });

      // Rule B: the runStats group's two seats are 'a#1' (resolves in `sc`,
      // since only that streetCred row carries a `.seat`) and 'a#2' (does
      // NOT — Rule A gave that bench position no seat at all). NOT fully
      // identified -> the alias mean over BOTH streetCred rows, with the null
      // half skipped by meanCred -> exactly the one real number, not zero and
      // not a crash.
      const rows = buildLedgerRows(record);
      const row = rows.find(r => r.model === 'a');
      expect(row.streetCredWithSelf).toBeCloseTo(4 / 3);
      expect(row.streetCredPeersOnly).toBe(1.5);
    });

    test('with NO orderSeats either, the unregistered position reads the SAME collapsed number as its twin — not null, not dropped', () => {
      // The opposite edge: neither channel distinguishes the two 'a' bench
      // positions, so credSeats' alias-keyed row and the seated row it sits
      // beside both resolve every judge through the bare alias and end up
      // numerically identical — exactly the pre-T3.2 collapse, now emitted as
      // TWO rows instead of silently dropping one.
      const aliasOnlyRankings = SEATED_RANKINGS.map(r => ({ judge: r.judge, order: r.order }));
      const record = partialRecord(aliasOnlyRankings);
      expect(record.streetCred).toHaveLength(3);
      expect(record.streetCred[0].withSelf).toBeCloseTo(record.streetCred[1].withSelf);
      expect(record.streetCred[1].withSelf).not.toBeNull();

      const rows = buildLedgerRows(record);
      const row = rows.find(r => r.model === 'a');
      expect(row.streetCredWithSelf).toBeCloseTo(record.streetCred[0].withSelf);
      expect(row.streetCredPeersOnly).toBeCloseTo(record.streetCred[0].peersOnly);
    });
  });

  /**
   * v4.8 SI-18 — the half T3.3 did not close. `findings.filter(f => f.raiser
   * === model)` was byte-unchanged since PR4b; it dumped every raised finding
   * onto the block's FIRST pair group regardless of how many rows PR4b's
   * fan-out already gave the alias. These pin `ledger-join.js ::
   * splitFindingsBySeat` through the real `buildLedgerRows`, plus a few
   * direct unit tests of the function itself.
   */
  describe('SI-18 — findings attributed by SEAT, not by alias', () => {
    test('a twin bench with DIVERGENT resolutions splits findings by seat, not by alias', () => {
      // T11's shape (two rows already exist, findings used to concentrate on
      // the first) — now with a seat channel on both sides.
      const rows = buildLedgerRows(rec({
        models: ['gpt', 'gpt'],
        findings: [
          { id: 'A1', raiser: 'gpt', raiserSeat: 'gpt#1', severity: 'major', tier: 'Confirmed' },
          { id: 'A2', raiser: 'gpt', raiserSeat: 'gpt#2', severity: 'nit', tier: 'Disputed' },
        ],
        runStats: [
          rsRow({ model: 'gpt', seat: 'gpt#1', resolvedModel: 'v/x' }),
          rsRow({ model: 'gpt', seat: 'gpt#2', resolvedModel: 'v/y' }),
        ],
      }));
      expect(rows).toHaveLength(2);
      expect(rows[0]).toMatchObject({ model: 'gpt', resolvedModel: 'v/x',
        findingsRaised: 1, confirmRate: 1, factErrorRate: 0 });
      expect(rows[0].bySeverity).toEqual({ blocker: 0, major: 1, minor: 0, nit: 0 });
      expect(rows[1]).toMatchObject({ model: 'gpt', resolvedModel: 'v/y',
        findingsRaised: 1, confirmRate: 0, factErrorRate: 1 });
      expect(rows[1].bySeverity).toEqual({ blocker: 0, major: 0, minor: 0, nit: 1 });
    });

    test('twins SHARING one executable still combine onto the one row — the row SET does not move', () => {
      // T1's shape. One pair group, two seats, ONE findings slot — the same
      // constraint credFor's street-cred mean lives under (ledger-join.js ::
      // credFor). Combining is not a residual bug here; it is what "the row
      // set is not this task's to change" means for a discrete item.
      const rows = buildLedgerRows(rec({
        models: ['gpt', 'gpt'],
        findings: [
          { id: 'A1', raiser: 'gpt', raiserSeat: 'gpt#1', severity: 'major', tier: 'Confirmed' },
          { id: 'A2', raiser: 'gpt', raiserSeat: 'gpt#2', severity: 'nit', tier: 'Disputed' },
        ],
        runStats: [
          rsRow({ model: 'gpt', seat: 'gpt#1', resolvedModel: 'v/x' }),
          rsRow({ model: 'gpt', seat: 'gpt#2', resolvedModel: 'v/x' }),
        ],
      }));
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ model: 'gpt', resolvedModel: 'v/x', findingsRaised: 2 });
      expect(rows[0].bySeverity).toEqual({ blocker: 0, major: 1, minor: 0, nit: 1 });
    });

    test('raiserSeat present but NO runStats row carries a seat: falls back to the OLD concentration (the asymmetric quadrant)', () => {
      // tally.js's own comment names this quadrant: both hand-assembled
      // appendRun callers can seed meta.seats (hence streetCred) without ever
      // seeding a seat onto a runStats row. T11's exact fixture, but with
      // raiserSeat now present on the findings — proving the gate is about
      // whether THIS ALIAS'S OWN runStats rows carry seats, not merely
      // whether the findings do.
      const rows = buildLedgerRows(rec({
        models: ['gpt', 'other'],
        findings: [
          { id: 'A1', raiser: 'gpt', raiserSeat: 'gpt#1', severity: 'major', tier: 'Confirmed' },
          { id: 'A2', raiser: 'gpt', raiserSeat: 'gpt#2', severity: 'nit', tier: 'Disputed' },
        ],
        runStats: [
          rsRow({ model: 'gpt', resolvedModel: 'v/x' }),    // no seat
          rsRow({ model: 'gpt', resolvedModel: 'v/y' }),    // no seat
          rsRow({ model: 'other', resolvedModel: 'v/o' }),
        ],
      }));
      expect(rows).toHaveLength(3);
      expect(rows[0]).toMatchObject({ model: 'gpt', resolvedModel: 'v/x', findingsRaised: 2 });
      expect(rows[1]).toMatchObject({ model: 'gpt', resolvedModel: 'v/y', findingsRaised: 0 });
    });

    test('raiserSeat absent entirely: behaves EXACTLY as before, even when runStats DOES carry seats', () => {
      // Every pre-seat document, every hand-assembled one that never set
      // raiserSeat. The runStats side is fully seated here — proving the
      // mirror image of the test above: a seat channel on ONE side alone is
      // not enough, so nothing about this pre-seat document's numbers moves.
      const rows = buildLedgerRows(rec({
        models: ['gpt', 'gpt'],
        findings: [
          { id: 'A1', raiser: 'gpt', severity: 'major', tier: 'Confirmed' },
          { id: 'A2', raiser: 'gpt', severity: 'nit', tier: 'Disputed' },
        ],
        runStats: [
          rsRow({ model: 'gpt', seat: 'gpt#1', resolvedModel: 'v/x' }),
          rsRow({ model: 'gpt', seat: 'gpt#2', resolvedModel: 'v/y' }),
        ],
      }));
      expect(rows).toHaveLength(2);
      expect(rows[0].findingsRaised).toBe(2);
      expect(rows[1].findingsRaised).toBe(0);
    });

    test('a raiserSeat matching no group in the block anchors on the FIRST pair group; a matching one still routes precisely', () => {
      // PER-FINDING, not block-gated like credFor's ANYSEATED all-or-nothing
      // — deliberately different, and the difference is principled, not an
      // inconsistency: credFor MEANS several numbers into one slot, where a
      // partial resolution can read narrower than no information at all.
      // Findings are discrete items with an unambiguous true home wherever
      // one is known (seat ids are unique within an alias's own table), so
      // resolving what CAN be resolved is strictly more informative than the
      // all-or-nothing fallback, never narrower.
      const rows = buildLedgerRows(rec({
        models: ['gpt', 'gpt'],
        findings: [
          { id: 'A1', raiser: 'gpt', raiserSeat: 'gpt#9', severity: 'major', tier: 'Confirmed' },  // unregistered
          { id: 'A2', raiser: 'gpt', raiserSeat: 'gpt#2', severity: 'nit', tier: 'Disputed' },      // resolves
        ],
        runStats: [
          rsRow({ model: 'gpt', seat: 'gpt#1', resolvedModel: 'v/x' }),
          rsRow({ model: 'gpt', seat: 'gpt#2', resolvedModel: 'v/y' }),
        ],
      }));
      expect(rows).toHaveLength(2);
      expect(rows[0]).toMatchObject({ resolvedModel: 'v/x', findingsRaised: 1 });   // A1 anchors here
      expect(rows[1]).toMatchObject({ resolvedModel: 'v/y', findingsRaised: 1 });   // A2 routes precisely
    });

    test('a unique-alias bench stays byte-identical: the golden gpt row is unchanged', () => {
      // Same fixture and same assertions as the pre-SI-18 golden pin above
      // ("buildLedgerRows computes raw rates …") — restated under SI-18's own
      // banner because avInput never sets raiserSeat (a unique-alias bench
      // never emits it — emit-when-DIFFERENT), so every finding is
      // unresolved and concentrates on the block's one row exactly as before.
      const rows = buildLedgerRows(tally(avInput));
      const gpt = rows.find(r => r.model === 'gpt');
      expect(gpt.findingsRaised).toBe(12);
      expect(gpt.confirmRate).toBeCloseTo(1);
      expect(gpt.bySeverity).toEqual({ blocker: 1, major: 5, minor: 5, nit: 1 });
    });

    describe('splitFindingsBySeat — direct unit tests', () => {
      test('empty groups: returns [], never throws, regardless of what raised carries', () => {
        expect(splitFindingsBySeat([], [])).toEqual([]);
        expect(splitFindingsBySeat([], [{ id: 'A1', raiserSeat: 'x#1' }])).toEqual([]);
      });

      test('a lone seatless group absorbs everything, matching the pre-SI-18 i===0 rule', () => {
        const raised = [{ id: 'A1' }, { id: 'A2', raiserSeat: 'x#9' }];
        expect(splitFindingsBySeat([[{ model: 'x' }]], raised)).toEqual([raised]);
      });

      test('two seat-carrying groups route their own findings; an unresolvable one anchors on group 0', () => {
        const a1 = { id: 'A1', raiserSeat: 'x#1' };
        const a2 = { id: 'A2', raiserSeat: 'x#2' };
        const a3 = { id: 'A3' };   // no raiserSeat
        const groups = [[{ model: 'x', seat: 'x#1' }], [{ model: 'x', seat: 'x#2' }]];
        expect(splitFindingsBySeat(groups, [a1, a2, a3])).toEqual([[a1, a3], [a2]]);
      });
    });
  });

  test('T13a — ledger.js LOCAL conformance rank agrees with run-assemble, table AND pairwise', () => {
    // ⚠️ Council A1: a pairwise sweep over a HARDCODED value list cannot catch
    // the drift it exists to catch. Adding a level to run-assemble's table and
    // not to ledger's leaves every hardcoded pair agreeing — measured: the old
    // ['clean','repaired','unstructured','weird'] list reports no divergence
    // when the sibling gains `truncated: 3`. Two changes make the guard total:
    // deep-compare the TABLES, and derive the sweep from their union so a new
    // level enters it automatically.
    expect(CONFORMANCE_RANK).toEqual(ASM_CONFORMANCE_RANK);
    const values = [...new Set([
      ...Object.keys(CONFORMANCE_RANK), ...Object.keys(ASM_CONFORMANCE_RANK), 'weird',
    ])];
    expect(values.length).toBeGreaterThanOrEqual(4);   // never silently empty
    for (const a of values) {
      for (const b of values) {
        // triple so a failure names the pair, not just the merged value
        expect([a, b, mergeConformance(a, b)]).toEqual([a, b, worseConformance(a, b)]);
      }
    }
  });

  test('T13c — an unknown conformance survives only in position 0, matching worseConformance', () => {
    // Council A3. This asymmetry is INHERITED from worseConformance's first-wins
    // -on-tie rule (an unknown ranks 0, same as 'clean'), not introduced by PR4b:
    // mergeConformance agrees with the sibling on every pair, including these.
    // Pinned so a future "fix" cannot make the two diverge silently.
    expect(mergeConformance('weird', 'clean')).toBe('weird');
    expect(mergeConformance('clean', 'weird')).toBe('clean');
    expect(worseConformance('clean', 'weird')).toBe('clean');   // the sibling agrees
    // Through the real fold: a two-row pair group, unknown FIRST vs SECOND.
    const fold = (a, b) => buildLedgerRows(rec({
      models: ['alpha'],
      runStats: [rsRow({ model: 'alpha', conformance: a, resolvedModel: 'v/a' }),
        rsRow({ model: 'alpha', conformance: b, resolvedModel: 'v/a' })],
    }))[0].conformance;
    expect(fold('weird', 'clean')).toBe('weird');
    expect(fold('clean', 'weird')).toBe('clean');
    // A ranked value still beats an unknown from either position.
    expect(fold('unstructured', 'weird')).toBe('unstructured');
    expect(fold('weird', 'unstructured')).toBe('unstructured');
  });

  test('T13b — the conformance fold is seeded from the group FIRST row, so an unknown value survives', () => {
    const rows = buildLedgerRows(rec({
      models: ['alpha'],
      runStats: [rsRow({ model: 'alpha', conformance: 'weird', resolvedModel: 'v/a' })],
    }));
    expect(rows).toHaveLength(1);
    expect(rows[0].conformance).toBe('weird');   // a 'clean' seed would rewrite it
  });

  test('T13d — none (#244: no checked output) ranks BELOW clean in both tables, so a real value wins from either position', () => {
    // An unknown value ranks 0 and survives in position 0 (T13c), so without its own rank a
    // dead twin listed first would fold a model's ledger row to none although its other twin
    // reviewed cleanly. Named mutants: NONERANKLEDGER (delete `none: -1` from ledger.js) and
    // NONERANKASM (delete it from run-assemble.js) each red this test, and T13a's table
    // equality, on their own.
    expect([CONFORMANCE_RANK.none, ASM_CONFORMANCE_RANK.none]).toEqual([-1, -1]);
    for (const merge of [mergeConformance, worseConformance]) {
      expect([merge('none', 'clean'), merge('clean', 'none')]).toEqual(['clean', 'clean']);
      expect([merge('none', 'repaired'), merge('unstructured', 'none')]).toEqual(['repaired', 'unstructured']);
      expect(merge('none', 'none')).toBe('none');
      // An unknown value ranks 0 (T13c), so it outranks none from either position too.
      expect([merge('none', 'weird'), merge('weird', 'none')]).toEqual(['weird', 'weird']);
    }
    const row = (conformance) => rsRow({ model: 'alpha', conformance, resolvedModel: 'v/a',
      status: conformance === 'none' ? 'error' : 'complete' });
    const fold = (a, b) => buildLedgerRows(rec({ models: ['alpha'], runStats: [row(a), row(b)] }))[0].conformance;
    expect([fold('none', 'clean'), fold('clean', 'none')]).toEqual(['clean', 'clean']);
    expect(fold('none', 'none')).toBe('none');
  });

  // ⚠️ REPLACED at v4.8 T3.3 — SI-17's normalise, owner ruling R4. This test
  // WAS the BACKLOG's "today's answer, T14": keep accepting chair-on-bench with
  // the accidental merge documented. R4 rules against that answer, so the pin
  // that recorded it is rewritten rather than adjusted. Two of its three
  // assertions survive unchanged; the third (`role === 'chair'`) asserted the
  // behaviour being replaced, so it now asserts the opposite.
  describe('T14 — chair ON the bench: the chair leg no longer decides the bench seat (SI-17)', () => {
    // The documented `amicus council tally` shape — the meta block of
    // docs/council.md's `## Worked example` section, the one containing
    // `"chair": "deepseek"` — and the golden fixture both put the chair
    // on the bench. (Cited by section: the line range this replaces had rotted,
    // and it named the heading plus intro prose, not the meta block at all.)
    const chairOnBench = (benchConf, chairConf) => buildLedgerRows(rec({
      models: ['deepseek', 'gpt', 'mistral'], chair: 'deepseek',
      runStats: [
        rsRow({ model: 'deepseek', role: 'council', conformance: benchConf, resolvedModel: 'v/ds' }),
        rsRow({ model: 'gpt', role: 'council', resolvedModel: 'v/gpt' }),
        rsRow({ model: 'mistral', role: 'council', resolvedModel: 'v/mi' }),
        rsRow({ model: 'deepseek', role: 'chair', wasChair: true, conformance: chairConf, resolvedModel: 'v/ds' }),
      ],
    }));

    test('the BENCH leg decides role and conformance; wasChair still rides along', () => {
      const rows = chairOnBench('unstructured', 'clean');
      expect(rows).toHaveLength(3);
      const ds = rows.find(r => r.model === 'deepseek');
      expect(ds.conformance).toBe('unstructured');   // the BENCH leg's, unchanged
      expect(ds.wasChair).toBe(true);                // any-wins, over the WHOLE group
      expect(ds.role).toBe('council');               // was 'chair' before T3.3
    });

    test('the REVERSE direction — the one the old pin could not see — no longer contaminates', () => {
      // MEASURED at BASE b341b273: both directions returned
      // `role 'chair', conformance 'unstructured'`, i.e. a CLEAN bench review
      // was persisted as unstructured because the chair SYNTHESIS was. The two
      // directions were indistinguishable in an append-only file.
      const ds = chairOnBench('clean', 'unstructured').find(r => r.model === 'deepseek');
      expect(ds.conformance).toBe('clean');
      expect(ds.role).toBe('council');
      expect(ds.wasChair).toBe(true);
    });

    test('and it now AGREES with the same bench when the chair is off it', () => {
      // The control the merge silently disagreed with. An off-bench chair
      // contributes no ledger row at all (meta.models drives the rows), so its
      // conformance never reached the bench seat — the normalise is what makes
      // on-bench and off-bench report the same thing about the same leg.
      const off = buildLedgerRows(rec({
        models: ['deepseek', 'gpt'], chair: 'zeta',
        runStats: [
          rsRow({ model: 'deepseek', role: 'council', conformance: 'clean', resolvedModel: 'v/ds' }),
          rsRow({ model: 'gpt', role: 'council', resolvedModel: 'v/gpt' }),
          rsRow({ model: 'zeta', role: 'chair', wasChair: true, conformance: 'unstructured', resolvedModel: 'v/z' }),
        ],
      })).find(r => r.model === 'deepseek');
      expect([off.role, off.conformance]).toEqual(['council', 'clean']);
    });

    test('a group of ONLY chair rows is untouched — there is no bench leg to prefer', () => {
      // benchLegs falls back to the whole group, so a give-up row or a chair
      // leg that resolved somewhere of its own keeps saying what it is. T16
      // below is the split-resolution version of this on a real bench.
      expect(benchLegs([{ role: 'chair', conformance: 'unstructured' }]))
        .toEqual([{ role: 'chair', conformance: 'unstructured' }]);
      expect(benchLegs([{ role: 'seat' }, { role: 'chair' }])).toEqual([{ role: 'seat' }]);
      expect(benchLegs([])).toEqual([]);
    });
  });

  test('T15 — wasChair is ANY-wins inside a pair group, not last-wins', () => {
    // T14 cannot separate the two rules: its chair row is the pair group's LAST,
    // so last-wins reads `true` there as well. Order the chair row FIRST and the
    // spellings diverge — last-wins reads the trailing seat row's `false`.
    const rows = buildLedgerRows(rec({
      models: ['ds', 'gpt'], chair: 'ds',
      runStats: [
        rsRow({ model: 'ds', role: 'chair', wasChair: true, resolvedModel: 'v/ds' }),
        rsRow({ model: 'ds', role: 'seat', resolvedModel: 'v/ds' }),
        rsRow({ model: 'gpt', role: 'seat', resolvedModel: 'v/gpt' }),
      ],
    }));
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ model: 'ds', resolvedModel: 'v/ds', wasChair: true });
    // role IS last-wins, deliberately — but since v4.8 T3.3 that is last-wins
    // AMONG BENCH LEGS (ledger-join.js :: benchLegs). This fixture cannot tell
    // the two spellings apart: its chair row is FIRST, so the trailing seat row
    // wins under both. T14 is where they diverge.
    expect(rows[0].role).toBe('seat');
    expect(rows[1]).toMatchObject({ model: 'gpt', wasChair: false, role: 'seat' });
  });

  test('T16 — wasChair and role are scoped to the PAIR GROUP, not to the whole alias', () => {
    // Chair on the bench with its chair leg and seat leg resolved DIFFERENTLY:
    // the alias splits, and each row must describe only its own executable.
    // HEAD wrote ONE row for the `ds` ALIAS here (two rows overall, counting
    // `gpt`) — measured: model 'ds', resolvedModel 'v/ds-turbo', wasChair true,
    // the seat leg's resolution erased. PR4b writes two `ds` rows, three overall.
    const rows = buildLedgerRows(rec({
      models: ['ds', 'gpt'], chair: 'ds',
      runStats: [
        rsRow({ model: 'ds', role: 'seat', resolvedModel: 'v/ds' }),
        rsRow({ model: 'gpt', role: 'seat', resolvedModel: 'v/gpt' }),
        rsRow({ model: 'ds', role: 'chair', wasChair: true, resolvedModel: 'v/ds-turbo' }),
      ],
    }));
    expect(rows).toHaveLength(3);
    // Alias-scoped wasChair would stamp `true` on the seat row; alias-scoped
    // role (last of ALL the alias's joinable rows) would stamp 'chair' on it.
    expect(rows[0]).toMatchObject({ model: 'ds', resolvedModel: 'v/ds', wasChair: false, role: 'seat' });
    expect(rows[1]).toMatchObject({ model: 'ds', resolvedModel: 'v/ds-turbo', wasChair: true, role: 'chair' });
    expect(rows[2]).toMatchObject({ model: 'gpt', resolvedModel: 'v/gpt', wasChair: false, role: 'seat' });
  });
});

test('appendRun is idempotent per runId: a re-tally of the same run appends nothing', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-'));
  const first = appendRun(record, { dir });
  const file = path.join(dir, 'council-ledger.jsonl');
  const before = fs.readFileSync(file, 'utf-8');
  expect(first.length).toBeGreaterThan(0);
  expect(appendRun(record, { dir })).toEqual([]);
  expect(fs.readFileSync(file, 'utf-8')).toBe(before);
});

test('appendRun after a torn first append writes only the rows that never landed', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-'));
  const file = path.join(dir, 'council-ledger.jsonl');
  const all = buildLedgerRows(record).map(r => JSON.stringify(r));
  expect(all.length).toBeGreaterThan(1);
  // A crash mid-write: the first row landed whole, the second is cut off with no newline.
  fs.writeFileSync(file, all[0] + '\n' + all[1].slice(0, 20));
  const added = appendRun(record, { dir });
  expect(added.map(r => JSON.stringify(r))).toEqual(all.slice(1));
  const lines = fs.readFileSync(file, 'utf-8').split('\n').filter(Boolean);
  expect(lines.filter(l => all.includes(l))).toEqual(all);
});

// #307 B3: the reliability ledger does not move for the Unchecked tier. GREEN at HEAD
// by construction (the rates filter Confirmed and Disputed and divide by every finding);
// no one-line mutant is uniquely caught by this pin that the rate tests above do not catch.
describe('buildLedgerRows — an Unchecked finding counts in the denominator, in neither numerator (#307)', () => {
  const { uncheckedInput } = require('./fixtures/unchecked-input');
  test('1 Confirmed + 2 Unchecked: findingsRaised 3, confirmRate 1/3, factErrorRate 0', () => {
    const rows = buildLedgerRows(tally(uncheckedInput()));
    const gemini = rows.find(r => r.model === 'gemini');
    expect(gemini.findingsRaised).toBe(3);
    expect(gemini.confirmRate).toBeCloseTo(1 / 3);
    expect(gemini.factErrorRate).toBe(0);
  });
});
