// tests/council/run-assemble.test.js
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const asm = require('../../src/council/run-assemble');
const { tally } = require('../../src/council/tally');
const { buildSeats } = require('../../src/council/seats');
const { mkLeg } = require('./helpers/fake-launchers');

let tmp;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'council-asm-')); });
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

const leg = (model, cost = 0.02) => ({
  taskId: `${model}-1`, model, modelInput: model, status: 'complete', summary: 's',
  durationMs: 4200, usage: { cost: { amount: cost, source: 'reported' } },
});

const REVIEWS = [
  { model: 'gemini', role: 'seat', conformance: 'clean', leg: leg('gemini'),
    globalFindings: [{ id: 'A1', raiser: 'gemini', severity: 'major', claim: 'c1' }] },
  { model: 'gpt', role: 'seat', conformance: 'repaired', leg: leg('gpt'),
    globalFindings: [{ id: 'B1', raiser: 'gpt', severity: 'nit', claim: 'c2' }] },
  { model: 'qwen', role: 'critic', conformance: 'clean', leg: leg('qwen'),
    globalFindings: [] },
];
const JUDGES = [
  { judge: 'gemini', ok: true, order: ['gpt', 'gemini', 'qwen'],
    adjudications: [{ id: 'A1', verdict: 'agree' }, { id: 'B1', verdict: 'neutral' }] },
  { judge: 'gpt', ok: true, order: ['gpt', 'qwen', 'gemini'],
    adjudications: [{ id: 'A1', verdict: 'agree' }, { id: 'B1', verdict: 'agree' }] },
  { judge: 'qwen', ok: false, order: null, adjudications: null },
];

describe('buildTallyInput — five keys + meta pins (spec §5)', () => {
  // ⚠️ v4.8 PR4c §3.2: this fixture PASSES a real `seats` array on purpose. The
  // engine always does (run.js:142 sets o.seats unconditionally past the
  // preflight, and buildSeats always returns an array), so a fixture that omits
  // it exercises a state that never occurs — and measured, both the meta pin
  // below and T8 are GREEN against the vacuous `...(seats ? …)` guard when
  // `seats` is left undefined. Supplying it is what turns them into pins.
  const input = asm.buildTallyInput({
    runId: 'abc123', date: '2026-07-19', bench: ['gemini', 'gpt', 'qwen'],
    chair: 'deepseek', reviews: REVIEWS, judgeResults: JUDGES,
    chairStats: asm.buildRunStatsEntry({ leg: leg('deepseek', 0.03), role: 'chair', wasChair: true, conformance: 'clean' }),
    seats: buildSeats(['gemini', 'gpt', 'qwen'], null, null),
  });

  test('meta is pinned: headless, claudeInCouncil false, models = bench exactly', () => {
    expect(input.meta).toEqual({
      runId: 'abc123', date: '2026-07-19', runType: 'headless',
      models: ['gemini', 'gpt', 'qwen'],       // critic included, chair excluded
      chair: 'deepseek', claudeInCouncil: false,
    });
  });

  test('all five keys are present', () => {
    for (const k of ['meta', 'findings', 'adjudications', 'rankings', 'runStats']) {
      expect(input).toHaveProperty(k);
    }
  });

  test('adjudications carry the judge field and INCLUDE raiser self-votes (no pre-filter)', () => {
    expect(input.adjudications).toContainEqual({ findingId: 'A1', judge: 'gemini', verdict: 'agree' });
    // gemini is A1's raiser — its vote must still be in the input (tally excludes it itself).
  });

  test('only ok judges contribute rankings; dropped judge absent', () => {
    expect(input.rankings.map(r => r.judge).sort()).toEqual(['gemini', 'gpt']);
  });

  test('runStats: one row per seat + the chair row; verbatim durations/usage', () => {
    // #83 (v4.6 Plan 2): 3 seat/critic rows + 3 judge rows (JUDGES has one entry
    // per bench model) + 1 chair row.
    expect(input.runStats).toHaveLength(7);
    const chairRow = input.runStats.find(r => r.wasChair);
    expect(chairRow).toMatchObject({ model: 'deepseek', role: 'chair', durationMs: 4200 });
    const gpt = input.runStats.find(r => r.model === 'gpt');
    expect(gpt.conformance).toBe('repaired');
  });

  test('the input feeds tally() without throwing (five-keys contract)', () => {
    const record = tally(input);
    expect(record.tierCounts.Confirmed).toBe(1);   // A1: gpt agrees (peer), gemini self-vote excluded
  });

  // T8 (v4.8 PR4c §3.2) — no seat id in this document needs a table to resolve
  // it: buildSeats mints `alias#N` only when an alias repeats, so every id here
  // IS its alias and meta.models already carries them.
  // Named mutants, both measured RED: (a) a bare `seats,` in the meta literal,
  // (b) `...(seats ? { seats: seats.slice() } : {})` — the vacuous guard, which
  // is what makes the `seats:` line in the fixture above load-bearing.
  test('v4.8 PR4c T8: meta carries NO seats table on a unique-alias bench', () => {
    expect('seats' in input.meta).toBe(false);
  });
});

// T8b (v4.8 PR4c R4c-7) — the guard is NARROW BY OWNER RULING. It asks "does the
// bench repeat an alias?", NOT "does seats[] carry anything unrecoverable?" —
// and on a --lenses or --critic bench with unique aliases those two questions
// disagree: on THIS bench `position` and the raw lens text survive nowhere in the
// tally input (runStats[].role carries only the slug). That loss is unique-alias
// ONLY, never universal — measured 2026-08-16 by executing buildSeats +
// buildTallyInput, ['deepseek','deepseek','gpt'] emits meta.seats with `position`
// on every element, and its lensed twin keeps `lens` verbatim. Both facts are
// recoverable EXACTLY when the bench repeats an alias, and are absent here BY
// DESIGN, not by defect — see BACKLOG SI-21, which is a HOLD.
// R4c-7 chose byte-identity on those benches over a table PR5 can request when
// it needs one, and filed the gap to BACKLOG. Without this test the ruling and
// its revert are indistinguishable — the T14c lesson from Task 1.
// Named mutant, measured RED: the WIDENED predicate R4c-7 rejected,
//   seats.some(s => s.id !== s.alias || s.role !== 'seat' || s.lens !== null)
test('v4.8 PR4c T8b/R4c-7: lens and critic benches with unique aliases emit NO seats table', () => {
  const mk = (bench, critic, lenses) => asm.buildTallyInput({
    runId: 'r', date: 'd', bench, chair: 'x', reviews: [], judgeResults: [],
    chairStats: null, seats: buildSeats(bench, critic, lenses),
  });
  // Both widened conjuncts are genuinely PRESENT in these fixtures, so the
  // mutant really can fire — a fixture that cannot trigger it is a pin that
  // passes for the wrong reason (§8 item 7).
  expect(buildSeats(['alpha', 'beta'], null, ['Security Review', 'perf']).map(s => s.role))
    .toEqual(['lens:security-review', 'lens:perf']);
  expect(buildSeats(['alpha', 'beta'], 'beta', null).map(s => s.role)).toEqual(['seat', 'critic']);
  const lensed = mk(['alpha', 'beta'], null, ['Security Review', 'perf']);
  expect('seats' in lensed.meta).toBe(false);
  expect('seats' in mk(['alpha', 'beta'], 'beta', null).meta).toBe(false);
  // …and this is the cost R4c-7 accepted, stated rather than assumed:
  expect(JSON.stringify(lensed)).not.toContain('Security Review');
});

// T9 (v4.8 PR4c §3.2) — a twin bench mints `deepseek#1`/`deepseek#2`, ids that
// join to nothing else in the document (meta.models is the ALIAS list), so the
// table ships. RED at HEAD, which emits a six-key meta on every bench.
test('v4.8 PR4c T9: a twin bench emits meta.seats, equal to buildSeats output', () => {
  const bench = ['deepseek', 'deepseek', 'gpt'];
  const seats = buildSeats(bench, null, null);
  const input = asm.buildTallyInput({
    runId: 'r', date: 'd', bench, chair: 'x', reviews: [], judgeResults: [],
    chairStats: null, seats,
  });
  expect(input.meta.seats).toEqual(seats);
  expect(input.meta.seats.map(s => s.id)).toEqual(['deepseek#1', 'deepseek#2', 'gpt']);
  // ⚠️ seats[] is BENCH-ONLY and meta.models is not — never join them
  // positionally. `claude` joins meta.models synthetically
  // (run-assemble.js:226) and buildSeats never mints a seat for it (seats.js:44-46).
  expect(input.meta.models).toEqual(bench);
});

// T9b — placement. §3.2 requires a pure TAIL so the shipped six-key order is
// byte-identical in every case; T9 asserts only the value.
test('v4.8 PR4c T9b: meta.seats is a pure tail; the six-key order is untouched', () => {
  const SIX = ['runId', 'date', 'runType', 'models', 'chair', 'claudeInCouncil'];
  const mk = (bench) => asm.buildTallyInput({
    runId: 'r', date: 'd', bench, chair: 'x', reviews: [], judgeResults: [],
    chairStats: null, seats: buildSeats(bench, null, null),
  });
  expect(Object.keys(mk(['deepseek', 'deepseek']).meta)).toEqual([...SIX, 'seats']);
  expect(Object.keys(mk(['deepseek', 'gpt']).meta)).toEqual(SIX);
});

// v4.8 PR3 Task 5: buildTallyInput's adjudications carry `seat` alongside the
// unchanged alias-valued `judge` — emit-when-DIFFERENT (§3.3), mirroring Task
// 4's judgeResults[].seat guard. `judge: j.judge` stays the alias.
// v4.8 T3.2: rankings[] now carries the SAME judge seat, under the identical
// predicate — see the block below. `order`'s VALUES stay alias-valued; only
// the row gains a sibling `seat` key (street-cred NUMBERS are still T3.3's).
describe('buildTallyInput adjudications + rankings seat (v4.8 PR3 Task 5 / T3.2, emit-when-different)', () => {
  const judgesWithSeat = (seat) => [
    { judge: 'gemini', ok: true, order: ['gemini'], seat,
      adjudications: [{ id: 'A1', verdict: 'agree' }] },
  ];

  test('a seat id differing from the judge alias (twin bench) is emitted onto adjudications', () => {
    const input = asm.buildTallyInput({
      runId: 'r', date: 'd', bench: ['gemini', 'gemini'], chair: 'x',
      reviews: REVIEWS, judgeResults: judgesWithSeat({ id: 'gemini#2', alias: 'gemini' }),
      chairStats: null,
    });
    expect(input.adjudications[0]).toEqual({ findingId: 'A1', judge: 'gemini', verdict: 'agree', seat: 'gemini#2' });
  });

  test('a seat id byte-equal to the judge alias (unique-alias bench) emits NO seat key', () => {
    const input = asm.buildTallyInput({
      runId: 'r', date: 'd', bench: ['gemini'], chair: 'x',
      reviews: REVIEWS, judgeResults: judgesWithSeat({ id: 'gemini', alias: 'gemini' }),
      chairStats: null,
    });
    expect(input.adjudications[0]).toEqual({ findingId: 'A1', judge: 'gemini', verdict: 'agree' });
    expect('seat' in input.adjudications[0]).toBe(false);
  });

  test('a judge with no seat (null) emits NO seat key', () => {
    const input = asm.buildTallyInput({
      runId: 'r', date: 'd', bench: ['gemini'], chair: 'x',
      reviews: REVIEWS, judgeResults: judgesWithSeat(null),
      chairStats: null,
    });
    expect('seat' in input.adjudications[0]).toBe(false);
  });

  // v4.8 T3.2 (was: "rankings (street-cred) stay alias-valued — unchanged by
  // seat" — that claim is what this task changes; replaced rather than left
  // to rot, since a stale assertion here would be exactly the falsified-
  // comment/pin trap this release keeps tripping on). `order`'s VALUES are
  // still alias-valued (unchanged); the row now ALSO carries the judge's seat.
  test('rankings order stays alias-valued; the row now carries the JUDGE seat (v4.8 T3.2)', () => {
    const input = asm.buildTallyInput({
      runId: 'r', date: 'd', bench: ['gemini', 'gemini'], chair: 'x',
      reviews: REVIEWS, judgeResults: judgesWithSeat({ id: 'gemini#2', alias: 'gemini' }),
      chairStats: null,
    });
    expect(input.rankings).toEqual([{ judge: 'gemini', order: ['gemini'], seat: 'gemini#2' }]);
  });

  test('v4.8 T3.2: rankings seat is emit-when-DIFFERENT, matching adjudications exactly', () => {
    const unique = asm.buildTallyInput({
      runId: 'r', date: 'd', bench: ['gemini'], chair: 'x',
      reviews: REVIEWS, judgeResults: judgesWithSeat({ id: 'gemini', alias: 'gemini' }),
      chairStats: null,
    });
    expect(unique.rankings).toEqual([{ judge: 'gemini', order: ['gemini'] }]);
    expect('seat' in unique.rankings[0]).toBe(false);

    const noSeat = asm.buildTallyInput({
      runId: 'r', date: 'd', bench: ['gemini'], chair: 'x',
      reviews: REVIEWS, judgeResults: judgesWithSeat(null),
      chairStats: null,
    });
    expect('seat' in noSeat.rankings[0]).toBe(false);
  });

  // v4.8 T3.3: the hop T3.2 deliberately stopped short of. `orderSeats` reached
  // judgeResults[] in run-stage2.js but never rankings[], and computeStreetCred
  // reads rankings[] — so without this the seat channel never arrives where
  // SI-20's collapse happens.
  describe('rankings[].orderSeats (v4.8 T3.3, emit-when-it-CARRIES-something)', () => {
    const withOrderSeats = (order, orderSeats) => asm.buildTallyInput({
      runId: 'r', date: 'd', bench: ['gemini', 'gemini'], chair: 'x', reviews: REVIEWS,
      judgeResults: [{ judge: 'gemini', ok: true, order, orderSeats, adjudications: [] }],
      chairStats: null,
    }).rankings[0];

    test('a seated bench carries the parallel array verbatim, right after `order`', () => {
      const r = withOrderSeats(['gemini', 'gemini'], ['gemini#1', 'gemini#2']);
      expect(r).toEqual({ judge: 'gemini', order: ['gemini', 'gemini'],
        orderSeats: ['gemini#1', 'gemini#2'] });
      expect(Object.keys(r)).toEqual(['judge', 'order', 'orderSeats']);
    });

    test('a tie group keeps its nesting in both arrays', () => {
      expect(withOrderSeats([['gemini', 'gemini']], [['gemini#1', 'gemini#2']]).orderSeats)
        .toEqual([['gemini#1', 'gemini#2']]);
    });

    test('⚠️ an ALL-NULL parity shape emits NOTHING — the unique-alias byte-identity guard', () => {
      // rankingToOrder returns `[null, null]` rather than nothing on a bench
      // with no repeated alias, so emit-when-SET would add a key to rankings[]
      // in tally-input.json, tally.json and tally-provisional.json on every run
      // that has ever happened. The nested form is the same trap one level down.
      expect('orderSeats' in withOrderSeats(['gemini', 'gemini'], [null, null])).toBe(false);
      expect('orderSeats' in withOrderSeats([['gemini', 'gemini']], [[null, null]])).toBe(false);
    });

    test('absent or null orderSeats emits nothing (every pre-T3.2 judgeResult)', () => {
      expect('orderSeats' in withOrderSeats(['gemini'], undefined)).toBe(false);
      expect('orderSeats' in withOrderSeats(['gemini'], null)).toBe(false);
    });

    test('a PARTLY seated array is emitted whole — one non-null is enough', () => {
      expect(withOrderSeats(['gemini', 'other'], ['gemini#1', null]).orderSeats)
        .toEqual(['gemini#1', null]);
    });
  });
});

// ---- v4.8 PR4c Task 1 (plan §3.1): runStats rows name their SEAT ----
// buildRunStatsEntry takes the seat OBJECT and compares the seat id to the
// seat's OWN alias, never to the caller's `model`. buildSeats mints `alias#N`
// only when an alias repeats (seats.js:67), so `id !== alias` IS "the bench
// repeats this alias" — the identical predicate every other seat-emit producer
// uses after R4c-9. `model` is the LEG's modelInput, which is NOT the alias
// when a leg reports none or when a bench member carries padding; T12b pins
// both of those, and the seat OBJECT (not an id string) is what makes the
// contract structural instead of prose.
// ⚠️ The padded case USED to say "a --council preset carries a padded member".
// v4.8 SI-22.4 made `src/utils/config.js :: classifyCouncilMembers` trim each
// preset member, so a preset can no longer produce it. ⚠️ NOTHING ELSE CAN
// EITHER — fix round 1 traced the MCP route to the END and it does not survive:
// `mcp-council-bench.js :: resolveBenchInput` returns `input.models` untrimmed,
// but its single consumer (mcp-council-run.js:107) always spawns the CLI child
// with `--models bench.join(',')` (:177), and the child's
// `cli-council-run-bench.js :: parseList` trims. `runCouncil` is not exported
// from src/index.js. THE CASE STAYS: it is constructible at THIS boundary, and
// it is the only shape that separates `seat.id !== model` from
// `seat.id !== seat.alias`. The LIVE producer is the other disjunct — a leg
// reporting no modelInput. Same correction as T12b(b) below — keep the two in step.
describe('v4.8 PR4c: runStats[].seat on the primary review rows (§3.1, T12)', () => {
  const seats = buildSeats(['deepseek', 'deepseek', 'gpt'], null, null);
  const twinReviews = seats.map(s => ({
    model: s.alias, role: s.role, conformance: 'clean', seat: s, globalFindings: [],
    leg: { ...leg(s.alias), waveId: 'r-s1' },
  }));
  const twinInput = () => asm.buildTallyInput({
    runId: 'r', date: 'd', bench: ['deepseek', 'deepseek', 'gpt'], chair: 'x',
    reviews: twinReviews, judgeResults: [], chairStats: null,
  });

  test('each twin review row carries ITS OWN seat id; the unique-alias row carries none', () => {
    const rows = twinInput().runStats;
    expect(rows.map(r => r.model)).toEqual(['deepseek', 'deepseek', 'gpt']);   // §4.7: model stays the ALIAS
    expect(rows[0].seat).toBe('deepseek#1');
    expect(rows[1].seat).toBe('deepseek#2');
    expect('seat' in rows[2]).toBe(false);        // gpt's seat id IS its alias
  });

  test('the seat rides in the resolvedModel slot — before status, after resolvedModel', () => {
    expect(Object.keys(twinInput().runStats[0])).toEqual(
      ['model', 'role', 'wasChair', 'conformance', 'waveId', 'resolvedModel', 'seat',
        'status', 'durationMs', 'usage']);
  });

  test('a review with NO seat (orphaned Stage-1 leg) emits no seat key', () => {
    const input = asm.buildTallyInput({
      runId: 'r', date: 'd', bench: ['deepseek', 'deepseek'], chair: 'x',
      reviews: [{ model: 'deepseek', role: 'seat', conformance: 'clean', leg: leg('deepseek'),
        seat: null, globalFindings: [] }],
      judgeResults: [], chairStats: null,
    });
    expect('seat' in input.runStats[0]).toBe(false);
  });
});

// T12b — the two shapes that separate `seat.id !== seat.alias` from revision 1's
// `seat.id !== rowModel`. Both are UNIQUE-alias benches, so a correct guard
// emits nothing; the named mutant emits a seat id with no seat table behind it
// (plan §1.2 verbatim, on the engine path).
describe('v4.8 PR4c: the guard compares the seat to its OWN alias, never to `model` (§3.1, T12b)', () => {
  test('(a) a leg that reports no modelInput still emits NO seat', () => {
    // result-schema.js:66 can yield modelInput: null; then
    // run-launch.js :: materializeReviews falls back to `leg.model`, the
    // RESOLVED executable id, and run-stages.js:252 copies that onto the review as
    // `model`. So rowModel is the resolved id here while the seat is a
    // perfectly ordinary unique alias — two strings that never coincide.
    const [seat] = buildSeats(['gemini', 'gpt'], null, null);
    const row = asm.buildRunStatsEntry({
      leg: { model: 'openai/gemini-2.5', modelInput: null, status: 'complete',
        durationMs: 1, usage: null },
      model: 'openai/gemini-2.5', role: 'seat', wasChair: false, conformance: 'clean', seat,
    });
    expect(seat.id).toBe('gemini');
    expect('seat' in row).toBe(false);
  });

  test('(b) a whitespace-padded bench member still emits NO seat', () => {
    // The bench alias keeps its padding while fanout-validate.js:24 trims the
    // leg's — rowModel and seat.id differ by a space on a bench with no twin at
    // all. ⚠️ NOT REACHABLE FROM `--council` ANY MORE, and still worth pinning:
    // v4.8 SI-22.4 made `src/utils/config.js :: classifyCouncilMembers` trim
    // each preset member, and both `--models` spellings already trimmed
    // (`src/cli-council-run-bench.js :: parseList`,
    // `src/sidecar/fanout-validate.js :: parseModelsList`). ⚠️ AND NO OTHER
    // PRODUCER SURVIVES: fix round 1 traced the MCP `models` ARRAY to the end —
    // `mcp-council-bench.js :: resolveBenchInput` returns it untrimmed, but its
    // one consumer spawns the CLI child with `--models bench.join(',')`
    // (mcp-council-run.js:177) and `cli-council-run-bench.js :: parseList`
    // trims there. Do not retire this case: it is constructible at THIS
    // boundary and it is the only shape that separates the two operands. The
    // live production route for the predicate is the OTHER disjunct — a leg
    // reporting no modelInput.
    const [seat] = buildSeats(['openai/gpt-5 ', 'gpt'], null, null);
    expect(seat.id).toBe('openai/gpt-5 ');
    const row = asm.buildRunStatsEntry({
      leg: { model: 'openai/gpt-5', modelInput: 'openai/gpt-5', status: 'complete',
        durationMs: 1, usage: null },
      model: 'openai/gpt-5', role: 'seat', wasChair: false, conformance: 'clean', seat,
    });
    expect('seat' in row).toBe(false);
  });
});

// v4.8 PR5a T4 (R5-8) REPLACES PR4c's T14b.
//
// T14b pinned the ABSENCE of `seat` on a judge row, as a proxy for the real
// invariant: a judge row cannot enter the ledger join. That proxy was chosen
// because nothing consumed the stamp. report.js's cost table now does, so the
// proxy is retired and the invariant is asserted DIRECTLY — which is strictly
// stronger, because absence-of-a-key would still pass if `joinsLedger` were
// refactored to admit `judge`.
//
// ⚠️ Assert on the ROLE STRING, not on today's output: `joinsLedger` is
// fail-OPEN for an absent/unknown role (ledger.js:39-48 documents that
// deliberately — "the ABSENCE of a role … joins too"), so a pin written against
// the shipped rows would not catch a refactor that drops or renames `role`.
test('v4.8 PR5a T4: judge rows carry their seat on a twin bench', () => {
  const seats = buildSeats(['deepseek', 'deepseek'], null, null);
  const input = asm.buildTallyInput({
    runId: 'r', date: 'd', bench: ['deepseek', 'deepseek'], chair: 'x',
    reviews: [], chairStats: null,
    judgeResults: seats.map(s => ({
      judge: s.alias, ok: true, order: ['deepseek'], seat: s, conformance: 'clean',
      leg: leg('deepseek'), adjudications: [{ id: 'A1', verdict: 'agree' }],
    })),
  });
  const judges = input.runStats.filter(r => r.role === 'judge');
  expect(judges).toHaveLength(2);
  expect(judges.map(j => j.seat)).toEqual(['deepseek#1', 'deepseek#2']);
  // Anti-vacuity: the adjudication projection stamped the same seats, so this
  // is a real change at the runStats site and not a fixture that always had them.
  expect(input.adjudications.map(a => a.seat)).toEqual(['deepseek#1', 'deepseek#2']);
});

test('v4.8 PR5a T4: a unique-alias bench stays byte-identical — no seat on any judge row', () => {
  const seats = buildSeats(['deepseek', 'gpt'], null, null);
  const input = asm.buildTallyInput({
    runId: 'r', date: 'd', bench: ['deepseek', 'gpt'], chair: 'x',
    reviews: [], chairStats: null,
    judgeResults: seats.map(s => ({
      judge: s.alias, ok: true, order: ['deepseek'], seat: s, conformance: 'clean',
      leg: leg(s.alias), adjudications: [{ id: 'A1', verdict: 'agree' }],
    })),
  });
  for (const j of input.runStats.filter(r => r.role === 'judge')) {
    expect('seat' in j).toBe(false);
  }
});

// `joinsLedger` / `LEDGER_JOIN_ROLES` are module-private (ledger.js exports
// buildLedgerRows, appendRun, deriveReliability, buildStatsDoc, LEDGER_FILE,
// LEDGER_SCHEMA_VERSION, mergeConformance, CONFORMANCE_RANK), so the invariant is
// pinned BEHAVIOURALLY through buildLedgerRows — the same idiom
// ledger.test.js:152 already uses for the resolvedModel half of this gate.
test('v4.8 PR5a T4: a judge row carrying a seat still cannot reach the ledger', () => {
  const { buildLedgerRows } = require('../../src/council/ledger');
  const rec = {
    runId: 'r', date: '2026-08-14', meta: { models: ['deepseek'], chair: 'x' },
    findings: [], streetCred: [], tierCounts: {},
    runStats: [{
      model: 'deepseek', role: 'judge', wasChair: false, conformance: 'clean',
      seat: 'deepseek#1', resolvedModel: 'deepseek/chat', status: 'complete',
      durationMs: 5, usage: null,
    }],
  };
  const rows = buildLedgerRows(rec);
  // The role is the gate. A judge row's fields — the new `seat` included — must not
  // land on the ledger row, and `buildLedgerRows` projects no `seat` key in any case.
  expect(rows.some(r => 'seat' in r)).toBe(false);
  expect('resolvedModel' in rows[0]).toBe(false);
});

// Task 4 (v4.7 D2/E4): extraRows is the row-per-launch channel runStage1 now
// returns (repair/dead-seat-error/superseded rows) — buildTallyInput appends
// it right after the primary review rows, before judge/chair accounting.
test('Task 4: buildTallyInput appends extraRows right after the primary review rows', () => {
  const extraRows = [
    { model: 'gpt', role: 'repair', wasChair: false, conformance: 'clean',
      status: 'complete', durationMs: 500, usage: null, waveId: 'abc123-p1' },
  ];
  const input = asm.buildTallyInput({
    runId: 'abc123', date: '2026-07-19', bench: ['gemini', 'gpt', 'qwen'],
    chair: 'deepseek', reviews: REVIEWS, judgeResults: JUDGES,
    chairStats: asm.buildRunStatsEntry({ leg: leg('deepseek', 0.03), role: 'chair', wasChair: true, conformance: 'clean' }),
    extraRows,
  });
  // 3 primary review rows + 1 extraRow + 3 judge rows + 1 chair row = 8.
  expect(input.runStats).toHaveLength(8);
  expect(input.runStats[3]).toEqual(extraRows[0]);           // right after the 3 primary rows
  expect(input.runStats.filter(r => r.role === 'judge')).toHaveLength(3);
});

test('Task 4: extraRows absent/empty ⇒ byte-for-byte unchanged (the length-7 pin stays valid)', () => {
  const withoutKey = asm.buildTallyInput({
    runId: 'abc123', date: '2026-07-19', bench: ['gemini', 'gpt', 'qwen'],
    chair: 'deepseek', reviews: REVIEWS, judgeResults: JUDGES,
    chairStats: asm.buildRunStatsEntry({ leg: leg('deepseek', 0.03), role: 'chair', wasChair: true, conformance: 'clean' }),
  });
  const withEmpty = asm.buildTallyInput({
    runId: 'abc123', date: '2026-07-19', bench: ['gemini', 'gpt', 'qwen'],
    chair: 'deepseek', reviews: REVIEWS, judgeResults: JUDGES,
    chairStats: asm.buildRunStatsEntry({ leg: leg('deepseek', 0.03), role: 'chair', wasChair: true, conformance: 'clean' }),
    extraRows: [],
  });
  expect(withoutKey.runStats).toHaveLength(7);
  expect(withEmpty).toEqual(withoutKey);
});

test('#83: buildTallyInput emits a runStats row per judge, role judge', () => {
  const input = asm.buildTallyInput({
    runId: 'r1', date: '2026-08-01', bench: ['alpha', 'beta'], chair: 'deepseek',
    reviews: [
      { model: 'alpha', modelInput: 'alpha', role: 'seat', text: 't', findings: [], conformance: 'clean',
        leg: { model: 'alpha', status: 'complete', durationMs: 100, usage: { cost: { amount: 0.01 } } } },
    ],
    judgeResults: [
      // adjudications: [] completes the fixture — buildTallyInput's rankings/
      // adjudications reduction runs unconditionally over every ok:true judge
      // (okJudges.flatMap(j => j.adjudications.map(...))), so an ok:true entry
      // with no adjudications key would throw before ever reaching runStats.
      { judge: 'alpha', ok: true, conformance: 'clean', adjudications: [],
        leg: { model: 'alpha', status: 'complete', durationMs: 50, usage: { cost: { amount: 0.005 } } } },
      { judge: 'beta', ok: false, conformance: 'unstructured', leg: null },
    ],
    chairStats: null, claudeReview: null,
  });
  const judges = input.runStats.filter(r => r.role === 'judge');
  expect(judges).toHaveLength(2);
  expect(judges[0]).toMatchObject({ model: 'alpha', role: 'judge', status: 'complete' });
  expect(judges[0].usage.cost.amount).toBe(0.005);
  expect(judges[1]).toMatchObject({ model: 'beta', role: 'judge', status: 'error', usage: null });
});

/**
 * #257 R-X45 (D1) — THE RESCUED JUDGE'S ROW. A promoted Stage-2 judge that its
 * relaunch rescued still ships a `role: 'judge'` row built from the ORIGINAL
 * `-s2` leg (#83 — the row must join the seat's own wave), so the row carries
 * `promoted: true`. D1's chair question was how a downstream reader tells that
 * row from a judge that delivered no review at all. It reads `rescued`.
 *
 * `rescued` is spread onto the BUILT row rather than taught to
 * buildRunStatsEntry: it is not a leg-sourced fact (the leg it describes is the
 * promoted one), and this is its only producer. Emit-when-true, so every judge
 * row without it — which is every judge row a run without a promoted judge
 * writes — is byte-identical.
 *
 * NAMED MUTANT — JUDGEROWRESCUEDDROPPED: delete the `...(j.rescued === true …)`
 * spread in run-assemble.js. Reds this test.
 */
test('#257 R-X45: a RESCUED judge row says so, beside the promoted leg it is attributed to', () => {
  const input = asm.buildTallyInput({
    runId: 'r1', date: '2026-08-01', bench: ['alpha', 'beta'], chair: 'deepseek',
    reviews: [],
    judgeResults: [
      // The rescued judge: ok:true, adjudications from the RELAUNCH's text, but
      // `leg` is the promoted -s2 leg it is attributed to (#83).
      { judge: 'alpha', ok: true, conformance: 'repaired', adjudications: [],
        rescued: true, usedWaveId: 'r1-q1', fromReasoning: false,
        leg: { model: 'alpha', status: 'complete', durationMs: 50, waveId: 'r1-s2', promoted: true } },
      // The control on the same bench: an ordinary clean judge, byte-identical.
      { judge: 'beta', ok: true, conformance: 'clean', adjudications: [],
        leg: { model: 'beta', status: 'complete', durationMs: 60, waveId: 'r1-s2' } },
    ],
    chairStats: null, claudeReview: null,
  });
  const judges = input.runStats.filter(r => r.role === 'judge');
  expect(judges[0]).toMatchObject({ model: 'alpha', role: 'judge', conformance: 'repaired',
    waveId: 'r1-s2', promoted: true, rescued: true });
  // The control carries NEITHER key — `rescued` is emit-when-true, exactly like `promoted`.
  expect('rescued' in judges[1]).toBe(false);
  expect('promoted' in judges[1]).toBe(false);
});

test('#257 R-X45: a FALSY rescued is no marker at all — only the literal true', () => {
  for (const notTrue of [false, null, 0, 'true', 1, undefined]) {
    const input = asm.buildTallyInput({
      runId: 'r1', date: '2026-08-01', bench: ['alpha'], chair: 'deepseek', reviews: [],
      judgeResults: [{ judge: 'alpha', ok: true, conformance: 'clean', adjudications: [],
        rescued: notTrue, leg: { model: 'alpha', status: 'complete', durationMs: 1 } }],
      chairStats: null, claudeReview: null,
    });
    expect('rescued' in input.runStats.find(r => r.role === 'judge')).toBe(false);
  }
});

// Finding 3: --models containing the reserved 'claude' seat, combined with
// --claude-review, corrupts the append-only ledger (a synthesized claude row
// collides with a real bench leg's claude row on ledger.js's Map join). The
// CLI whitelist happens to block claudeReviewFile, but MCP/GitHub
// Action/direct require('./council/run') callers all bypass it — so the guard
// belongs at the engine level, next to the sibling `--chair claude` guard.
describe('preflightClaudeReview rejects a reserved-seat collision in --models (Finding 3)', () => {
  test('models containing "claude" + a claude-review file is a pre-flight error', () => {
    // A REAL, valid review file: if the models-collision guard weren't there,
    // pre-flight would succeed (claudeReview non-null, error null) rather than
    // failing for the unrelated "cannot read" reason — so this proves the
    // guard itself, not a file-read accident.
    const reviewPath = path.join(tmp, 'review-claude.md');
    fs.writeFileSync(reviewPath,
      'Claude review prose.\n```json\n{"overall":"t","findings":[{"id":1,"severity":"major","claim":"c","location":"l","rationale":"r"}]}\n```\n');
    const res = asm.preflightClaudeReview({
      claudeReviewFile: reviewPath, chair: 'deepseek', models: ['gemini', 'claude', 'qwen'],
    });
    expect(res.claudeReview).toBeNull();
    expect(res.error.code).toBe('COUNCIL_CLAUDE_REVIEW_INVALID');
    expect(res.error.message).toContain('models');
  });

  test('the guard is scoped to --claude-review runs: no claudeReviewFile ⇒ untouched', () => {
    // Without --claude-review there is no reserved seat at all — 'claude' in
    // --models is somebody else's problem (model-catalog validation), not this
    // pre-flight's.
    expect(asm.preflightClaudeReview({ claudeReviewFile: null, chair: 'deepseek', models: ['claude'] }))
      .toEqual({ claudeReview: null, error: null });
  });
});

describe('buildRunStatsEntry / worseConformance', () => {
  test('missing leg → null duration and usage (never invent)', () => {
    const row = asm.buildRunStatsEntry({ leg: null, role: 'seat', wasChair: false, conformance: 'clean' });
    expect(row).toEqual({
      model: null, role: 'seat', wasChair: false, conformance: 'clean',
      status: 'error', durationMs: null, usage: null,
    });
  });

  test('explicit model overrides leg.model (alias vs resolved-id join, ledger.js:20-24)', () => {
    const row = asm.buildRunStatsEntry({
      leg: { ...leg('openai/gpt-5.2'), modelInput: 'gpt' },
      model: 'gpt', role: 'seat', wasChair: false, conformance: 'clean',
    });
    expect(row.model).toBe('gpt');
  });

  describe('resolvedModel (v4.7 GOA-7 D8)', () => {
    test('carries leg.model (the executable id) alongside the alias override', () => {
      const row = asm.buildRunStatsEntry({
        leg: { model: 'openai/gpt-5.2', modelInput: 'gpt', status: 'complete', durationMs: 5, usage: null },
        model: 'gpt', role: 'seat',
      });
      expect(row.model).toBe('gpt');
      expect(row.resolvedModel).toBe('openai/gpt-5.2');
    });

    test('leg:null emits NO resolvedModel key (give-up chair / dead-seat shape)', () => {
      const row = asm.buildRunStatsEntry({ leg: null, model: 'gpt', role: 'chair' });
      expect('resolvedModel' in row).toBe(false);
    });

    test('a leg with model:null (routing-failure/setup-throw class) emits NO resolvedModel — and never falls back to modelInput', () => {
      const row = asm.buildRunStatsEntry({
        leg: { model: null, modelInput: 'gpt', status: 'error', durationMs: null, usage: null },
        model: 'gpt', role: 'seat',
      });
      expect('resolvedModel' in row).toBe(false);
    });
  });

  test('LC-11: findingsUnverified rides the row, but ONLY when true', () => {
    // Same class of fact as `conformance`: a 'repaired' seat whose repair contract
    // could not be checked (no original count to compare) is recorded as unchecked
    // rather than implying a check passed. Absent otherwise, so the v4.4 row shape
    // is byte-for-byte unchanged for every other run.
    const row = asm.buildRunStatsEntry({
      leg: null, role: 'seat', wasChair: false, conformance: 'repaired', findingsUnverified: true,
    });
    expect(row.findingsUnverified).toBe(true);
    for (const v of [false, undefined]) {
      const clean = asm.buildRunStatsEntry({
        leg: null, role: 'seat', wasChair: false, conformance: 'repaired', findingsUnverified: v,
      });
      expect('findingsUnverified' in clean).toBe(false);
    }
  });

  test('LC-11: buildTallyInput carries a review\'s findingsUnverified onto its runStats row', () => {
    const input = asm.buildTallyInput({
      runId: 'abc123', date: '2026-07-19', bench: ['gemini', 'gpt'], chair: 'deepseek',
      reviews: [
        { model: 'gemini', role: 'seat', conformance: 'repaired', findingsUnverified: true,
          leg: leg('gemini'), globalFindings: [] },
        { model: 'gpt', role: 'seat', conformance: 'clean', leg: leg('gpt'), globalFindings: [] },
      ],
      judgeResults: [], chairStats: null,
    });
    expect(input.runStats[0].findingsUnverified).toBe(true);
    expect('findingsUnverified' in input.runStats[1]).toBe(false);
  });

  test('review F1: repairRefused rides the row, but ONLY when set', () => {
    const refused = { code: 'REPAIR_CHANGED_FINDING_COUNT',
      detail: 'repair returned 2 findings, original attempted 1' };
    const row = asm.buildRunStatsEntry({
      leg: null, role: 'seat', wasChair: false, conformance: 'unstructured', repairRefused: refused,
    });
    expect(row.repairRefused).toEqual(refused);
    const clean = asm.buildRunStatsEntry({
      leg: null, role: 'seat', wasChair: false, conformance: 'unstructured',
    });
    expect('repairRefused' in clean).toBe(false);
  });

  test('review F1: buildTallyInput carries a review\'s repairRefused onto its runStats row', () => {
    const refused = { code: 'REPAIR_CHANGED_FINDING_COUNT', detail: 'd' };
    const input = asm.buildTallyInput({
      runId: 'abc123', date: '2026-07-19', bench: ['gemini', 'gpt'], chair: 'deepseek',
      reviews: [
        { model: 'gemini', role: 'seat', conformance: 'unstructured', repairRefused: refused,
          leg: leg('gemini'), globalFindings: [] },
        { model: 'gpt', role: 'seat', conformance: 'clean', leg: leg('gpt'), globalFindings: [] },
      ],
      judgeResults: [], chairStats: null,
    });
    expect(input.runStats[0].repairRefused).toEqual(refused);
    expect('repairRefused' in input.runStats[1]).toBe(false);
  });

  test('worst conformance wins', () => {
    expect(asm.worseConformance('clean', 'repaired')).toBe('repaired');
    expect(asm.worseConformance('unstructured', 'repaired')).toBe('unstructured');
    expect(asm.worseConformance('clean', 'clean')).toBe('clean');
  });

  test('buildRunStatsEntry carries the leg waveId, absent when the leg has none', () => {
    const row = asm.buildRunStatsEntry({ leg: { ...mkLeg('m1'), waveId: 'r1-s1' }, model: 'm1', role: 'seat', wasChair: false });
    expect(row.waveId).toBe('r1-s1');
    const bare = asm.buildRunStatsEntry({ leg: null, model: 'claude', role: 'claude', wasChair: false });
    expect('waveId' in bare).toBe(false);
  });
});

describe('artifact emission', () => {
  const input = asm.buildTallyInput({
    runId: 'abc123', date: '2026-07-19', bench: ['gemini', 'gpt', 'qwen'],
    chair: 'deepseek', reviews: REVIEWS, judgeResults: JUDGES, chairStats: null,
  });
  const record = tally(input);

  test('writeTallyFiles writes tally-input.json + tally.json', () => {
    asm.writeTallyFiles({ runDir: tmp, tallyInput: input, record });
    expect(JSON.parse(fs.readFileSync(path.join(tmp, 'tally-input.json'), 'utf-8')).meta.runId).toBe('abc123');
    expect(JSON.parse(fs.readFileSync(path.join(tmp, 'tally.json'), 'utf-8')).tierCounts).toEqual(record.tierCounts);
  });

  test('writeVerdictFiles populates overallVerdict, writes verdict.json + report.html + chair-output.md', () => {
    const verdict = asm.writeVerdictFiles({
      runDir: tmp, record, overallVerdict: 'Fix these first', chairText: 'chair prose\nVERDICT: Fix these first',
    });
    expect(verdict.overallVerdict).toBe('Fix these first');
    const onDisk = JSON.parse(fs.readFileSync(path.join(tmp, 'verdict.json'), 'utf-8'));
    expect(onDisk.overallVerdict).toBe('Fix these first');
    expect(onDisk.findings.every(f => f.decision === null)).toBe(true);   // undecided verdict
    expect(fs.readFileSync(path.join(tmp, 'report.html'), 'utf-8')).toContain('Council Report');
    expect(fs.readFileSync(path.join(tmp, 'chair-output.md'), 'utf-8')).toContain('VERDICT: Fix these first');
  });

  test('writeVerdictFiles with no chair: overallVerdict null, no chair-output.md', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'council-asm2-'));
    const verdict = asm.writeVerdictFiles({ runDir: dir, record, overallVerdict: null, chairText: null });
    expect(verdict.overallVerdict).toBeNull();
    expect(fs.existsSync(path.join(dir, 'chair-output.md'))).toBe(false);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  /**
   * v4.5.2: a lost critic has to reach the file a reader actually opens. The
   * summary is computed upstream (src/council/verdict.js summarizeSeatLoss);
   * this pins that the assembler carries it ONTO DISK rather than dropping it.
   */
  test('writeVerdictFiles records a lost critic in verdict.json', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'council-asm3-'));
    const reason = 'Failed to start server: Timeout waiting for server to start after 5000ms';
    asm.writeVerdictFiles({
      runDir: dir, record, overallVerdict: null, chairText: null,
      critic: 'qwen',
      deadWaves: [{ waveId: `${record.meta.runId}-c1`, models: ['qwen'], reason }],
    });
    const onDisk = JSON.parse(fs.readFileSync(path.join(dir, 'verdict.json'), 'utf-8'));
    expect(onDisk.seatLoss).toEqual({
      criticRequested: 'qwen', criticSeated: false, reason, deadBenchSeats: [],
    });
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('writeVerdictFiles records a seated critic when no wave died', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'council-asm4-'));
    asm.writeVerdictFiles({
      runDir: dir, record, overallVerdict: null, chairText: null,
      critic: 'qwen', deadWaves: [],
    });
    const onDisk = JSON.parse(fs.readFileSync(path.join(dir, 'verdict.json'), 'utf-8'));
    expect(onDisk.seatLoss.criticSeated).toBe(true);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('writeVerdictFiles omits seatLoss when no critic was requested', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'council-asm5-'));
    asm.writeVerdictFiles({ runDir: dir, record, overallVerdict: null, chairText: null });
    const onDisk = JSON.parse(fs.readFileSync(path.join(dir, 'verdict.json'), 'utf-8'));
    expect(onDisk.seatLoss).toBeUndefined();
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

// #218 PR 3 (council #232 r2 B1). `cut` is the ONE leg fact the review projection
// forwards, emit-when-cut: `finish: 'length'` on the leg becomes `cut: true` on the
// projected review, and every other leg shape projects exactly as it did before, so
// an uncut bench's packet is byte-identical. Named mutant: CUTDROPPED (drop the
// `cut` spread from chair-packet-file.js :: buildChairPacketFile's projection).
describe('#218 PR 3 (council #232 r2 B1) — the projection forwards a cut leg', () => {
  const TIERS = { Confirmed: 0, Contested: 0, Singleton: 0, Disputed: 0 };

  test("only the leg that finished 'length' is marked cut, in the packet and on disk", () => {
    const packet = asm.buildChairPacketFile({
      runDir: tmp,
      reviews: [
        { model: 'kimi', text: 'Partial review.', leg: { finish: 'length' } },
        { model: 'glm', text: 'Full review.', leg: { finish: 'stop' } },
        { model: 'qwen', text: 'No finish.', leg: {} },
      ],
      claudeReview: null,
      tallyInput: { rankings: [], adjudications: [] },
      record: { findings: [], tierCounts: TIERS },
      debateOutcomes: null, date: '2026-09-06',
    });
    expect(packet).toContain('--- Review by kimi — CUT at its output reservation (the provider stopped for length; the review\'s own text ends where the reservation ended) ---\nPartial review.');
    expect(packet).toContain('--- Review by glm ---\nFull review.');
    expect(packet).toContain('--- Review by qwen ---\nNo finish.');
    expect(fs.readFileSync(path.join(tmp, 'chair-packet.md'), 'utf-8')).toBe(packet);
  });
});
