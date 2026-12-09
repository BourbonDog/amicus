// tests/council/tally.test.js
'use strict';
const { assignTier, countTiers } = require('../../src/council/tally');
const { computeStreetCred } = require('../../src/council/tally');
const { tally } = require('../../src/council/tally');
const avInput = require('./fixtures/av-receiver-input');
// v4.8 PR4c: `runStats[].seat` crosses THREE files — the producer's literal
// (run-assemble.js), tally's allowlist (tally.js) and verdict's verbatim copy
// (verdict.js :: buildVerdict). The T13 round trip below drives all three
// rather than re-declaring the row shape by hand at each hop.
const { buildRunStatsEntry } = require('../../src/council/run-assemble');
const { buildVerdict } = require('../../src/council/verdict');

describe('assignTier (peers-only cascade)', () => {
  const cases = [
    [2, 0, 'Confirmed', 'solid'],
    [3, 1, 'Confirmed', 'solid'],
    [0, 2, 'Disputed', 'solid'],
    [1, 2, 'Disputed', 'solid'],
    [1, 1, 'Contested', 'solid'],
    [0, 1, 'Contested', 'thin'],
    [1, 0, 'Confirmed', 'thin'],  // lone corroborating peer, no dispute → Confirmed (thin), not Singleton
    [0, 0, 'Singleton', 'thin'],
    [2, 2, 'Contested', 'solid'], // large-bench tie → Contested
  ];
  test.each(cases)('a=%i d=%i → %s/%s', (a, d, tier, confidence) => {
    expect(assignTier(a, d)).toEqual({ tier, confidence });
  });
});

describe('computeStreetCred', () => {
  test('withSelf differs from peersOnly when self-rank differs', () => {
    // X ranks itself #1 but peers rank it #3; Y and Z rank X last.
    const rankings = [
      { judge: 'X', order: ['X', 'Y', 'Z'] },
      { judge: 'Y', order: ['Y', 'Z', 'X'] },
      { judge: 'Z', order: ['Z', 'Y', 'X'] },
    ];
    const sc = computeStreetCred(rankings, ['X', 'Y', 'Z']);
    const x = sc.find(s => s.model === 'X');
    expect(x.withSelf).toBeCloseTo((1 + 3 + 3) / 3); // 2.333
    expect(x.peersOnly).toBeCloseTo((3 + 3) / 2);    // 3.0
    expect(x.withSelf).not.toBeCloseTo(x.peersOnly);
  });

  test('fractional ranking for a tie group', () => {
    const rankings = [{ judge: 'X', order: [['A', 'B'], 'C'] }];
    const sc = computeStreetCred(rankings, ['A', 'B', 'C']);
    expect(sc.find(s => s.model === 'A').withSelf).toBeCloseTo(1.5);
    expect(sc.find(s => s.model === 'B').withSelf).toBeCloseTo(1.5);
    expect(sc.find(s => s.model === 'C').withSelf).toBeCloseTo(3);
  });

  test('peersOnly is null when there are no peers (single judge ranks only self)', () => {
    const rankings = [{ judge: 'A', order: ['A'] }];
    const sc = computeStreetCred(rankings, ['A']);
    expect(sc[0].withSelf).toBe(1);
    expect(sc[0].peersOnly).toBeNull();
  });

  test('a model that casts no ranking has withSelf === peersOnly', () => {
    // Claude is reviewed (in models + others rank it) but never judges.
    const rankings = [
      { judge: 'X', order: ['X', 'claude'] },
      { judge: 'Y', order: ['claude', 'Y'] },
    ];
    const sc = computeStreetCred(rankings, ['X', 'Y', 'claude']);
    const c = sc.find(s => s.model === 'claude');
    expect(c.withSelf).toBeCloseTo((2 + 1) / 2);
    expect(c.peersOnly).toBeCloseTo(c.withSelf);
  });
});

describe('tally() — av-receiver golden fixture', () => {
  const record = tally(avInput);
  const tierOf = id => record.findings.find(f => f.id === id).tier;

  test('tierCounts match the verified peers-only result', () => {
    expect(record.tierCounts).toEqual({ Confirmed: 29, Contested: 2, Singleton: 1, Disputed: 3 });
  });

  test('lone-corroborating-peer findings (a=1,d=0) are Confirmed with thin confidence', () => {
    for (const id of ['A3','A6','B7','B8','B10','B11','B12','C9']) {
      const f = record.findings.find(x => x.id === id);
      expect(f.tier).toBe('Confirmed');
      expect(f.confidence).toBe('thin');
    }
  });

  test('only the true no-signal finding (a=0,d=0) stays Singleton', () => {
    expect(tierOf('A7')).toBe('Singleton');
    expect(record.findings.find(f => f.id === 'A7').basis).toEqual({ a: 0, d: 0, n: 2 });
  });

  test('C2 stays Contested (engine removes the grid/summary contradiction)', () => {
    expect(tierOf('C2')).toBe('Contested');
    expect(record.findings.find(f => f.id === 'C2').basis).toEqual({ a: 0, d: 1, n: 1 });
  });

  test('disputed findings are the three C-series factual errors', () => {
    expect(['C6','C7','C12'].map(tierOf)).toEqual(['Disputed','Disputed','Disputed']);
  });

  test('basis excludes the raiser; adjudications keep all votes; tierOverride is null', () => {
    const a1 = record.findings.find(f => f.id === 'A1');
    expect(a1.basis).toEqual({ a: 2, d: 0, n: 0 });          // peers gpt+mistral
    expect(a1.adjudications).toHaveLength(3);                 // incl. deepseek self
    expect(a1.tierOverride).toBeNull();                       // tally never records overrides (that's buildVerdict)
  });

  test('judged is true and runStats echo through with null durations', () => {
    expect(record.judged).toBe(true);
    expect(record.runStats.every(r => r.durationMs === null)).toBe(true);
  });

  test('schemaVersion is council family v2 with type council-tally (v4.0 §7)', () => {
    expect(record.schemaVersion).toBe(2);
    expect(record.type).toBe('council-tally');
  });
});

describe('tally() — defensive basis handling', () => {
  const baseInput = {
    meta: { runId: 'r', runType: 'review', date: 'd', models: ['x', 'y'], chair: 'x', claudeInCouncil: false },
    findings: [{ id: 'F1', raiser: 'x', severity: 'minor', claim: 'c' }],
    rankings: [],
    runStats: [],
  };

  test('unknown verdict strings are skipped, not counted as NaN (L9)', () => {
    const record = tally({
      ...baseInput,
      adjudications: [
        { judge: 'y', findingId: 'F1', verdict: 'agree' },
        { judge: 'z', findingId: 'F1', verdict: 'bogus' },
      ],
    });
    const f = record.findings[0];
    expect(f.basis).toEqual({ a: 1, d: 0, n: 0 });   // 'bogus' ignored, no basis.undefined / NaN
    expect(Object.keys(f.basis)).toEqual(['a', 'd', 'n']);
    expect(f.tier).toBe('Confirmed');                 // (a=1,d=0)
  });

  test('an unset raiser does not silently drop a peer vote (L8)', () => {
    const record = tally({
      ...baseInput,
      findings: [{ id: 'F1', severity: 'minor', claim: 'c' }], // raiser undefined
      adjudications: [
        { judge: 'x', findingId: 'F1', verdict: 'agree' },
        { judge: 'y', findingId: 'F1', verdict: 'agree' },
      ],
    });
    // With no raiser, every NAMED vote is a peer vote. ⚠️ v4.8 T-B4 narrowed
    // that from "every vote": a vote whose `judge` is falsy beside a falsy
    // raiser may be the raiser's own, so it is dropped and announced instead.
    // Both judges here are named, so this fixture is unchanged — which is the
    // half of L8 that was ever load-bearing.
    expect(record.findings[0].basis).toEqual({ a: 2, d: 0, n: 0 });
  });
});

// v4.8 Phase 6 PR1 (SI-24): VERDICTS was a plain object literal, so it
// resolved Object.prototype's keys — VERDICTS['toString'] is a function, not
// undefined, and the `!== undefined` skip in tally() let it through. Fixed on
// the table (`__proto__: null`), not with a guard at either read site.
describe('tally() — VERDICTS is prototype-safe (SI-24)', () => {
  const baseInput = {
    meta: { runId: 'r', runType: 't', models: ['m1', 'm2'] },
    findings: [{ id: 'A1', raiser: 'm1', severity: 'high' }],
    rankings: [],
  };

  test.each(['toString', '__proto__', 'constructor', 'valueOf'])(
    'P1: %s as a verdict string leaves basis at exactly a/d/n, all zero',
    (verdict) => {
      const record = tally({
        ...baseInput,
        adjudications: [{ judge: 'm2', findingId: 'A1', verdict }],
      });
      const basis = record.findings[0].basis;
      expect(Object.keys(basis)).toEqual(['a', 'd', 'n']);
      expect(JSON.stringify(basis)).toBe('{"a":0,"d":0,"n":0}');
    },
  );

  test('P2: the three real verdicts still count — agree→a, dispute→d, neutral→n', () => {
    const basisFor = (verdict) => tally({
      ...baseInput,
      adjudications: [{ judge: 'm2', findingId: 'A1', verdict }],
    }).findings[0].basis;
    expect(basisFor('agree')).toEqual({ a: 1, d: 0, n: 0 });
    expect(basisFor('dispute')).toEqual({ a: 0, d: 1, n: 0 });
    expect(basisFor('neutral')).toEqual({ a: 0, d: 0, n: 1 });
  });

  test('P3: an ordinary unknown verdict (bogus) is identical to an inherited one', () => {
    const basisFor = (verdict) => tally({
      ...baseInput,
      adjudications: [{ judge: 'm2', findingId: 'A1', verdict }],
    }).findings[0].basis;
    expect(basisFor('bogus')).toEqual(basisFor('toString'));
  });
});

// Named mutant "PROTOVERDICT": delete `__proto__: null,` from the VERDICTS
// literal — the fix this task ships, reverted.
//   const VERDICTS = { __proto__: null, agree: 'a', dispute: 'd', neutral: 'n' };
//   -> const VERDICTS = { agree: 'a', dispute: 'd', neutral: 'n' };
//
// Command: `npx jest tests/council/ --no-coverage` (denominator at this
// commit: 75 suites / 1418 tests).
//
// MEASURED. RED: 5 tests / 1 suite.
//   tests/council/tally.test.js — all four P1 cases (toString, __proto__,
//     constructor, valueOf) AND P3 ("an ordinary unknown verdict (bogus) is
//     identical to an inherited one"). P3 reds too: 'bogus' is unaffected by
//     the mutation (still skipped by `!== undefined` alone) so it no longer
//     matches the now-four-keyed basis the mutated inherited keys produce —
//     that divergence is exactly what P3 measures, so its red set is not
//     curated away.
//   P2 (the three real verdicts) stays GREEN — agree/dispute/neutral are own
//     keys, unaffected by the prototype either way.
//
// Hand-reverted (no git checkout/restore/stash) and byte-verified: `git diff
// --quiet -- src/council/tally.js` clean, and `sha256sum` matches `git show
// HEAD:src/council/tally.js`. Suite confirmed green after revert: 106 suites
// / 1918 tests (`npx jest tests/council/ tests/workspace/ --no-coverage`).

describe('tally() — runStats carries what qualifies `conformance` (review F3)', () => {
  const baseInput = {
    meta: { runId: 'r', runType: 'review', date: 'd', models: ['x'], chair: 'x', claudeInCouncil: false },
    findings: [], rankings: [], adjudications: [],
  };
  const refused = { code: 'REPAIR_CHANGED_FINDING_COUNT',
    detail: 'repair returned 2 findings, original attempted 1' };

  test('findingsUnverified and repairRefused survive the runStats allowlist', () => {
    const record = tally({
      ...baseInput,
      runStats: [
        { model: 'a', role: 'seat', conformance: 'repaired', findingsUnverified: true,
          status: 'complete', durationMs: 1, usage: null },
        { model: 'b', role: 'seat', conformance: 'unstructured', repairRefused: refused,
          status: 'complete', durationMs: 1, usage: null },
      ],
    });
    expect(record.runStats[0].findingsUnverified).toBe(true);
    expect(record.runStats[1].repairRefused).toEqual(refused);
  });

  test('neither key is invented for a row that does not carry it', () => {
    const record = tally({
      ...baseInput,
      runStats: [{ model: 'a', role: 'seat', conformance: 'clean', status: 'complete',
        durationMs: 1, usage: null }],
    });
    expect(Object.keys(record.runStats[0]))
      .toEqual(['model', 'role', 'wasChair', 'conformance', 'status', 'durationMs', 'usage']);
  });

  test('waveId survives the allowlist when set; the no-waveId row above stays byte-identical', () => {
    const record = tally({
      ...baseInput,
      runStats: [{ model: 'a', role: 'seat', conformance: 'clean', status: 'complete',
        durationMs: 1, usage: null, waveId: 'r1-s1' }],
    });
    expect(record.runStats[0].waveId).toBe('r1-s1');
  });

  test('resolvedModel survives the tally allowlist when set (v4.7 GOA-7 D8)', () => {
    const record = tally({
      ...baseInput,
      runStats: [{ model: 'gpt', role: 'seat', wasChair: false, conformance: 'clean',
        resolvedModel: 'openai/gpt-5.2', status: 'complete', durationMs: 5, usage: null }],
    });
    expect(record.runStats[0].resolvedModel).toBe('openai/gpt-5.2');
  });

  test('absent resolvedModel stays absent through tally (legacy/hand-assembled rows)', () => {
    const record = tally({
      ...baseInput,
      runStats: [{ model: 'gpt', role: 'seat', wasChair: false, conformance: 'clean',
        status: 'complete', durationMs: 5, usage: null }],
    });
    expect('resolvedModel' in record.runStats[0]).toBe(false);
  });
});

// v4.8 PR3 Task 5: `seat` (on adjudications) and `raiserSeat` (on findings) are
// additive passthroughs — tally.js :: tally's adjudication push and its findings
// return are allowlists that silently DROP any key not named. RED today.
describe('tally() — seat/raiserSeat passthrough (v4.8 PR3 Task 5)', () => {
  const baseInput = {
    meta: { runId: 'r', runType: 'review', date: 'd', models: ['deepseek#1', 'deepseek#2'],
      chair: 'x', claudeInCouncil: false },
    rankings: [], runStats: [],
  };

  test('an adjudication built from a seat-carrying judgeResults survives tally() with its seat', () => {
    const record = tally({
      ...baseInput,
      findings: [{ id: 'F1', raiser: 'deepseek#1', severity: 'minor', claim: 'c' }],
      adjudications: [
        { findingId: 'F1', judge: 'deepseek#2', verdict: 'agree', seat: 'deepseek#2' },
      ],
    });
    const vote = record.findings[0].adjudications.find(v => v.judge === 'deepseek#2');
    expect(vote.seat).toBe('deepseek#2');
  });

  test('a finding raised by a seat-carrying review survives with its raiserSeat', () => {
    const record = tally({
      ...baseInput,
      findings: [{ id: 'F1', raiser: 'deepseek', severity: 'minor', claim: 'c', raiserSeat: 'deepseek#1' }],
      adjudications: [],
    });
    expect(record.findings[0].raiserSeat).toBe('deepseek#1');
  });

  test('an adjudication with no seat key emits no seat key on the survived vote', () => {
    const record = tally({
      ...baseInput,
      findings: [{ id: 'F1', raiser: 'x', severity: 'minor', claim: 'c' }],
      adjudications: [{ findingId: 'F1', judge: 'y', verdict: 'agree' }],
    });
    expect('seat' in record.findings[0].adjudications[0]).toBe(false);
  });

  test('a finding with no raiserSeat key emits no raiserSeat key on the survived finding', () => {
    const record = tally({
      ...baseInput,
      findings: [{ id: 'F1', raiser: 'x', severity: 'minor', claim: 'c' }],
      adjudications: [],
    });
    expect('raiserSeat' in record.findings[0]).toBe(false);
  });
});

// SI-23 (R10): `location` is the one field of the four R10 named that is real
// — MEASURED against findings.js :: REQUIRED, briefings.js ::
// FINDINGS_JSON_SHAPE and anonymize.js :: toGlobalFindings (see the comment
// above `findings:` in mcp-tools.js). Declaring it on the MCP schema alone is
// not enough: tally.js :: tally's findings return was ALSO dropping it (and,
// at R10, still dropped `claim` too — closed in SI-23 fix round 1 below; see
// the comment above this file's return). Same additive-passthrough shape as
// raiserSeat above.
describe('tally() — findings[].location passthrough (SI-23, R10)', () => {
  const baseInput = {
    meta: { runId: 'r', runType: 'review', date: 'd', models: ['deepseek', 'gpt'],
      chair: 'gpt', claudeInCouncil: false },
    rankings: [], runStats: [],
  };

  test('a finding carrying location survives tally() with it intact', () => {
    const record = tally({
      ...baseInput,
      findings: [{ id: 'F1', raiser: 'deepseek', severity: 'minor', claim: 'c', location: 'src/foo.js line 12' }],
      adjudications: [],
    });
    expect(record.findings[0].location).toBe('src/foo.js line 12');
  });

  test('a finding with no location key emits no location key on the survived finding', () => {
    const record = tally({
      ...baseInput,
      findings: [{ id: 'F1', raiser: 'x', severity: 'minor', claim: 'c' }],
      adjudications: [],
    });
    expect('location' in record.findings[0]).toBe(false);
  });
});

// SI-23 fix round 1 (PR #183 paid council, findings A1/B1 — two independent
// raisers, glm and qwen): `claim` is declared on the MCP input schema
// (mcp-tools.js, since before R10) and was already reaching tally() on both
// the CLI and MCP paths, but tally.js :: tally's outFindings map dropped it
// anyway — the identical R10 gap, one line away, that R10 named and left for
// later. Same additive-passthrough shape as location above; round-trip pin
// mirrors it exactly.
describe('tally() — findings[].claim passthrough (SI-23 fix round 1)', () => {
  const baseInput = {
    meta: { runId: 'r', runType: 'review', date: 'd', models: ['deepseek', 'gpt'],
      chair: 'gpt', claudeInCouncil: false },
    rankings: [], runStats: [],
  };

  test('a finding carrying claim survives tally() with it intact', () => {
    const record = tally({
      ...baseInput,
      findings: [{ id: 'F1', raiser: 'deepseek', severity: 'minor', claim: 'the actual claim text' }],
      adjudications: [],
    });
    expect(record.findings[0].claim).toBe('the actual claim text');
  });

  test('a finding with no claim key emits no claim key on the survived finding', () => {
    const record = tally({
      ...baseInput,
      findings: [{ id: 'F1', raiser: 'x', severity: 'minor' }],
      adjudications: [],
    });
    expect('claim' in record.findings[0]).toBe(false);
  });
});

// Named mutant "CLAIMDROP": delete the `...(f.claim ? { claim: f.claim } :
// {})` spread this fix round added to tally.js :: tally's outFindings map —
// restores the R10-era state where `claim` reached tally() but was dropped
// on the way out.
//   ...(f.location ? { location: f.location } : {}),
//   ...(f.claim ? { claim: f.claim } : {}),        <- delete this line
//   ...(f.raiser
//
// Applied by hand to src/council/tally.js, never shipped. Command: `npx
// jest --no-coverage` (full suite, this fix round's own new tests already
// in the tree).
//
// MEASURED. RED: 2 suites / 2 tests, out of 544 / 7854:
//   tests/council/tally.test.js — "a finding carrying claim survives
//     tally() with it intact" (the presence half of the pin just above).
//   tests/mcp-tools.test.js — the strengthened MCP round-trip test's new
//     `claim` assertion ("round-trip: … still carries it after tally()").
// Both BEHAVIOURAL. The absence half of the pin just above stays GREEN:
// dropping the spread cannot make an absent `claim` wrong, so it does not
// separate the two.
//
// Hand-reverted (no git checkout/restore/stash): re-added the deleted line,
// then verified byte-identical to a file copy taken BEFORE the mutation via
// `diff` and `sha256sum` (both matched). `git diff` against HEAD is not the
// right check here — HEAD still predates this whole fix round, not just the
// mutation — so the file copy is the ground truth. Full suite reconfirmed
// green at this exact tree by the fix round's own final verification pass.

// v4.8 PR4c Task 1 (plan §3.1, T13): tally.js :: tally's `runStats` map is an allowlist
// that builds a FRESH object literal, so a `seat` key on an input row is
// stripped before it can reach tally.json — and verdict.js :: buildVerdict copies
// tally's output verbatim, so verdict.json inherits the strip. Producing the row
// with the REAL buildRunStatsEntry makes T13c a genuine round trip between two
// independently-written literals rather than a restatement of one of them.
describe('tally() — runStats[].seat round trip (v4.8 PR4c §3.1, T13)', () => {
  const seat = { id: 'deepseek#1', alias: 'deepseek', role: 'seat', lens: null, position: 1 };
  const input = {
    meta: { runId: 'r', runType: 'headless', date: 'd', models: ['deepseek', 'deepseek'],
      chair: 'x', claudeInCouncil: false },
    findings: [], rankings: [], adjudications: [],
    runStats: [
      buildRunStatsEntry({ leg: { model: 'deepseek', status: 'complete', durationMs: 1, usage: null,
        waveId: 'r-s1' }, model: 'deepseek', role: 'seat', wasChair: false, conformance: 'clean', seat }),
      buildRunStatsEntry({ leg: { model: 'gpt', status: 'complete', durationMs: 1, usage: null },
        model: 'gpt', role: 'seat', wasChair: false, conformance: 'clean',
        seat: { id: 'gpt', alias: 'gpt', role: 'seat', lens: null, position: 3 } }),
    ],
  };
  const record = tally(input);

  test('T13a: the seat survives tally()\'s allowlist into the tally record', () => {
    expect(input.runStats[0].seat).toBe('deepseek#1');       // the producer really emitted it
    expect(record.runStats[0].seat).toBe('deepseek#1');
    expect('seat' in record.runStats[1]).toBe(false);        // unique alias ⇒ nothing to say
  });

  test('T13b: the seat reaches verdict.json (verdict copies runStats verbatim)', () => {
    const onDisk = JSON.parse(JSON.stringify(buildVerdict(record, [])));
    expect(onDisk.runStats[0].seat).toBe('deepseek#1');
    expect('seat' in onDisk.runStats[1]).toBe(false);
  });

  test('T13c: the row\'s KEY ORDER is identical on both sides of tally()', () => {
    expect(Object.keys(record.runStats[0])).toEqual(Object.keys(input.runStats[0]));
    expect(Object.keys(record.runStats[0])).toEqual(
      ['model', 'role', 'wasChair', 'conformance', 'waveId', 'resolvedModel', 'seat',
        'status', 'durationMs', 'usage']);
  });
});

// v4.8 PR4c Task 3 (plan §3.3, R4c-4) — the GUARDED peer filter and the R8 stamp.
//
// The peer filter (peer-split.js :: peersOf, called by tally.js since v4.8
// Phase 2 T-B1 and by debate.js :: debateTargets since T-B2) has THREE ORDERED
// branches, and each test below names the one it
// drives: the SEAT compare, which decides first for ANY raiser; then, only when
// the seats cannot decide, the ALIAS compare for a named raiser and the
// named-judge rule for a falsy one. ⚠️ v4.8 T-B4 changed the last of those from
// a bare `: votes` — an unnamed raiser used to corroborate itself — and then
// lifted the seat compare above the raiser test entirely, so a vote carrying
// the raiser's own seat id is excluded whatever its judge field says. T1-T3b
// all name a raiser and all take the first two branches. Two spellings are
// being separated —
//   GUARDED  (v.seat && f.raiserSeat) ? v.seat !== f.raiserSeat : v.judge !== f.raiser
//   NAIVE    v.seat !== f.raiserSeat            (seat-valued, unguarded)
// — and NAIVE is wrong on a REAL run, not merely on hand-assembled input.
// `bindSeats` orphans a twin leg (a `deepseek` leg whose id is not `${waveId}-${n}`
// cannot take the alias fallback, because `deepseek` owns two seats) and both
// stages filter their `__unbound-` placeholders out, so "exactly one side of a
// twin pair carries its seat id" is a designed-for state in BOTH directions.
// There NAIVE compares a seat id against `undefined`, admits the raiser's own
// alias as its own peer, and silently promotes a Singleton to Confirmed.
describe('tally() — the guarded peer filter (v4.8 PR4c §3.3, T1-T3)', () => {
  const meta = { runId: 'r', runType: 'headless', date: 'd',
    models: ['deepseek', 'deepseek', 'gpt'], chair: 'gemini', claudeInCouncil: false };
  const base = { meta, rankings: [], runStats: [] };

  test('T1: direction A — finding HAS raiserSeat, the twin vote has NO seat ⇒ excluded AND announced', () => {
    // SI-22.2 — the PEER's leg is the orphaned one: Stage-1 seat bound, with
    // the twin judge's Stage-2 seat orphaned. GUARDED takes the ALIAS branch and
    // excludes; NAIVE reads `undefined !== 'deepseek#1'`.
    // ⚠️ Keep that phrase on ONE line — BACKLOG.md's SI-22.2 filing quotes it
    // verbatim to identify this fixture, and a re-wrap silently voids the quote.
    //
    // ⚠️ `basis` and `tier` are UNCHANGED from this test's pre-T-B2 form. That
    // is an owner ruling, not an oversight: counting the ambiguous vote
    // reproduces NAIVE's own outcome — measured on THIS fixture, {a:1,d:0,n:0}
    // ⇒ Confirmed — which is exactly the "silently promotes a Singleton to
    // Confirmed on the raiser's own vote" re-arm of #137, and it would leave
    // the naive form unpinned in the very release that fixes the bug it re-arms.
    //
    // What v4.8 T-B2 changes is the third assertion, and only that: the drop is
    // no longer SILENTLY correct. It is excluded AND announced.
    const record = tally({
      ...base,
      findings: [{ id: 'F1', raiser: 'deepseek', raiserSeat: 'deepseek#1', severity: 'major', claim: 'c' }],
      adjudications: [{ findingId: 'F1', judge: 'deepseek', verdict: 'agree' }],
    });
    expect(record.findings[0].basis).toEqual({ a: 0, d: 0, n: 0 });
    expect(record.findings[0].tier).toBe('Singleton');
    expect(record.findings[0].unattributedPeerDrops).toBe(1);
  });

  test('T2: direction B — finding has NO raiserSeat, the twin vote HAS a seat ⇒ excluded AND announced', () => {
    // SI-22.1 — the RAISER's OWN leg is the orphaned one. The mirror of T1, not
    // a restatement of it: only ONE unbound Stage-1 twin review, so that
    // review's judge is a filtered placeholder while the other twin binds.
    // ⚠️ Keep that phrase on ONE line — BACKLOG.md's SI-22.1 filing quotes it
    // verbatim to identify this fixture, and a re-wrap silently voids the quote.
    //
    // ⚠️ `basis` and `tier` are UNCHANGED here for the same ruling as T1:
    // measured on THIS fixture, counting the ambiguous vote gives {a:1,d:0,n:0}
    // ⇒ Confirmed, i.e. NAIVE's outcome and #137's re-arm.
    const record = tally({
      ...base,
      findings: [{ id: 'F1', raiser: 'deepseek', severity: 'major', claim: 'c' }],
      adjudications: [{ findingId: 'F1', judge: 'deepseek', verdict: 'agree', seat: 'deepseek#2' }],
    });
    expect(record.findings[0].basis).toEqual({ a: 0, d: 0, n: 0 });
    expect(record.findings[0].tier).toBe('Singleton');
    expect(record.findings[0].unattributedPeerDrops).toBe(1);
  });

  test('T3: symmetric seats, same alias, DIFFERENT seats ⇒ the twin is a peer (#137)', () => {
    // Row 8 of §1.3's truth table — the fix itself. ⚠️ This separates GUARDED
    // from HEAD ONLY. NAIVE admits this vote too, so it does not separate
    // GUARDED from NAIVE.
    //
    // ⚠️ CORRECTED by measurement (v4.8 T-B2). This comment used to end "T1 and
    // T2 carry that", and BACKLOG.md read that as "T1 and T2 are the ONLY tests
    // separating GUARDED from NAIVE". They are not. Running the named mutant
    // NAIVESPLIT (peer-split.js :: peersOf, inner ternary replaced by the
    // unguarded `v.seat !== f.raiserSeat`) against the FULL suite turns 17
    // suites and 97 tests red, 10 of them in THIS file — because NAIVE also
    // breaks the ordinary unique-alias bench, where it reads
    // `undefined !== undefined` and drops a real peer. What T1 and T2 alone
    // carry is the one-side-seated TWIN pair, in both directions.
    // ⚠️ SUPERSEDED COUNT, not a superseded point — the sentence above was true
    // at T-B2 (`e23e56cd`) and stands. T-B4 re-ran the mutant twice: it is now
    // 17 suites / 109 tests, 13 of them here. (T-B5's round-1 volume pin in
    // peer-split.test.js briefly made it 110 by firing on a line-count change
    // rather than on behaviour; round 3 moved that guard onto the extractor and
    // it measured back to 109.) The point is unaffected; only the numbers moved.
    // Single source, re-run and never renumbered:
    // peer-split-mutants.js :: NAIVESPLIT.
    const record = tally({
      ...base,
      findings: [{ id: 'F1', raiser: 'deepseek', raiserSeat: 'deepseek#1', severity: 'major', claim: 'c' }],
      adjudications: [
        { findingId: 'F1', judge: 'deepseek', verdict: 'agree', seat: 'deepseek#1' }, // the raiser's OWN vote
        { findingId: 'F1', judge: 'deepseek', verdict: 'agree', seat: 'deepseek#2' }, // its twin — a real peer
        { findingId: 'F1', judge: 'gpt', verdict: 'agree', seat: 'gpt' },
      ],
    });
    const f = record.findings[0];
    expect(f.basis).toEqual({ a: 2, d: 0, n: 0 });   // HEAD counts 1: the whole alias is dropped
    expect(f.confidence).toBe('solid');              // HEAD: 'thin'
    expect(f.tier).toBe('Confirmed');
    expect(f.adjudications).toHaveLength(3);         // every vote still travels on the record
  });

  test('T3b: the T-B2 mark is ABSENT — not 0 — on both shapes the predicate does not fire', () => {
    // Emitted only when > 0, so any run that does not orphan exactly one side
    // of a twin pair is byte-for-byte unchanged. Pinned as absence, because a
    // `0` would change the shape of every document in the repo.
    const symmetric = tally({
      ...base,
      findings: [{ id: 'F1', raiser: 'deepseek', raiserSeat: 'deepseek#1', severity: 'major', claim: 'c' }],
      adjudications: [
        { findingId: 'F1', judge: 'deepseek', verdict: 'agree', seat: 'deepseek#1' },
        { findingId: 'F1', judge: 'deepseek', verdict: 'agree', seat: 'deepseek#2' },
      ],
    });
    expect('unattributedPeerDrops' in symmetric.findings[0]).toBe(false);

    const uniqueAlias = tally({
      ...base,
      meta: { ...meta, models: ['gemini', 'gpt'] },
      findings: [{ id: 'F1', raiser: 'gemini', severity: 'major', claim: 'c' }],
      adjudications: [{ findingId: 'F1', judge: 'gpt', verdict: 'agree' }],
    });
    expect('unattributedPeerDrops' in uniqueAlias.findings[0]).toBe(false);
  });
});

// The R8 stamp (§3.3). It is computed on the POST-filter `peers`, emitted only
// when TRUE, and reads THIS document — the tally record. `verdict.json`'s
// carry-through is a separate step with its own test (T6c).
//
// The achievable property, stated rather than assumed: the stamp is unreachable
// unless a raiser is NAMED (a truthy `f.raiser`, which '' is not) AND a vote and
// its finding BOTH carry seat ids. Each conjunct is asserted in the expression
// itself; none is inferred from a branch. T7 pins `v.judge === f.raiser`.
//
// ⚠️ T7b and T7d pin `f.raiser &&` — but that sentence was FALSE for one commit
// and the reason is worth keeping. T-B4 round 1 made `peersOf` drop every
// falsy-judge vote of a falsy raiser, which emptied `peers` on both fixtures and
// left the stamp unable to fire whether the guard was there or not: a hardening
// had disarmed the very pins that guarded it. Round 2's P0 rule counts those
// votes again — the two seat ids DIFFER, so they are provably real peers —
// which restores the guard as the deciding term.
// MEASURED at each step over the 768-shape cross-product of (f.raiser,
// f.raiserSeat, v.judge, v.seat, verdict): deleting `f.raiser &&` flipped 8
// shapes at 64b835b8, ZERO after round 1, and 4 after round 2 — the seat-DIFFER
// shapes of the T7b family (2) and the T7d family (2), i.e. exactly these two
// tests. It is 4 rather than 8 because P0 excludes the seat-EQUAL shapes
// outright, so `peers` never holds them and the guard has nothing to suppress
// there. ⚠️ This sentence shipped "8 again" for one commit: the number was
// reasoned, measured at 4, and corrected in tally.js — and this twin was
// missed, because a same-file sweep cannot see a twin in another file. The
// escape that found it is a repo-wide grep for the distinctive phrase
// `768-shape`, which appears in exactly two files. Never infer this number;
// re-run it after every edit to peer-split.js :: peersOf.
describe('tally() — sameModelCorroboration, the R8 stamp (v4.8 PR4c §3.3)', () => {
  const meta = { runId: 'r', runType: 'headless', date: 'd',
    models: ['deepseek', 'deepseek', 'gpt'], chair: 'gemini', claudeInCouncil: false };
  const base = { meta, rankings: [], runStats: [] };

  test('T6a: a twin agree stamps the tally finding', () => {
    // `peers` has already excluded the raiser BY SEAT, so a surviving peer whose
    // ALIAS equals the raiser's is a different seat of the same model.
    const record = tally({
      ...base,
      findings: [{ id: 'F1', raiser: 'deepseek', raiserSeat: 'deepseek#1', severity: 'major', claim: 'c' }],
      adjudications: [{ findingId: 'F1', judge: 'deepseek', verdict: 'agree', seat: 'deepseek#2' }],
    });
    expect(record.findings[0].sameModelCorroboration).toBe(true);
    expect(record.findings[0].basis).toEqual({ a: 1, d: 0, n: 0 });
  });

  test('T6b: an ordinary unique-alias document carries NO key at all — absent, not false', () => {
    const record = tally({
      ...base,
      meta: { ...meta, models: ['gemini', 'gpt'] },
      findings: [{ id: 'F1', raiser: 'gemini', severity: 'major', claim: 'c' }],
      adjudications: [{ findingId: 'F1', judge: 'gpt', verdict: 'agree' }],
    });
    const f = record.findings[0];
    expect(f.basis).toEqual({ a: 1, d: 0, n: 0 });
    expect('sameModelCorroboration' in f).toBe(false);   // an unconditional `false` fails here
  });

  test('T7: seat ids that EQUAL their aliases do not stamp', () => {
    // A raiser IS named here, so the leading `f.raiser &&` cannot short-circuit
    // the expression: this document reaches the `v.judge === f.raiser` conjunct
    // and is RED without it.
    const record = tally({
      ...base,
      meta: { ...meta, models: ['gemini', 'gpt'] },
      findings: [{ id: 'F1', raiser: 'gemini', severity: 'major', claim: 'c', raiserSeat: 'gemini' }],
      adjudications: [{ findingId: 'F1', judge: 'gpt', verdict: 'agree', seat: 'gpt' }],
    });
    const f = record.findings[0];
    expect(f.basis).toEqual({ a: 1, d: 0, n: 0 });       // the seat branch ADMITS it
    expect('sameModelCorroboration' in f).toBe(false);
  });

  test('T7b: no raiser and no judge, but BOTH seat fields set, does not stamp', () => {
    // Reachable through cli-handlers-council.js's raw JSON.parse, which has no
    // schema at all. ⚠️ This fixture moved TWICE inside T-B4 and the second move
    // put it back where it started, so read the values, not the history: the two
    // seat ids DIFFER, so P0 attributes the vote as a real peer and it is
    // COUNTED — `basis {a:1}`, no mark. Round 1 briefly dropped and marked it for
    // having no judge, which the corrected specification calls a mistake: the
    // seats already prove it is not the raiser's.
    //
    // ⚠️ THIS TEST PINS `f.raiser &&` AGAIN. Because the vote is counted, `peers`
    // holds a seat-carrying vote whose `v.judge === f.raiser` reads
    // `undefined === undefined`, so the stamp's inner expression is TRUE here and
    // the leading guard is the only thing suppressing it. Deleting the guard
    // turns this assertion red.
    const record = tally({
      ...base,
      findings: [{ id: 'F1', severity: 'major', claim: 'c', raiserSeat: 'deepseek#1' }],
      adjudications: [{ findingId: 'F1', verdict: 'agree', seat: 'deepseek#2' }],
    });
    expect(record.findings[0].basis).toEqual({ a: 1, d: 0, n: 0 });
    expect('unattributedPeerDrops' in record.findings[0]).toBe(false);
    expect('sameModelCorroboration' in record.findings[0]).toBe(false);
  });

  test('T7d: an EMPTY-STRING raiser and judge do not stamp', () => {
    // mcp-tools.js makes `raiser`/`judge` required z.string(), which ACCEPTS '',
    // and that path reaches the append-only ledger via mcp-server.js. The mirror
    // of T7b on the other engine path, and it pins the guard the same way:
    // `'' === ''` is the reading that makes the stamp's inner expression true.
    const record = tally({
      ...base,
      findings: [{ id: 'F1', raiser: '', severity: 'major', claim: 'c', raiserSeat: 'deepseek#1' }],
      adjudications: [{ findingId: 'F1', judge: '', verdict: 'agree', seat: 'deepseek#2' }],
    });
    expect(record.findings[0].basis).toEqual({ a: 1, d: 0, n: 0 });
    expect('unattributedPeerDrops' in record.findings[0]).toBe(false);
    expect('sameModelCorroboration' in record.findings[0]).toBe(false);
  });
});

// v4.8 T-B4 (T8) — council C1, end to end through `tally()`: the finding the
// council actually raised against PR #174, and the named-raiser control it was
// measured against. The defect was PRE-EXISTING, not introduced by PR B —
// measured at base e7cf54b0, the tally read `{a:2}` Confirmed there too.
describe('tally() — an unnamed raiser does not corroborate itself (v4.8 T-B4, C1)', () => {
  const meta = { runId: 'r', runType: 'headless', date: 'd',
    models: ['deepseek', 'gpt'], chair: 'gemini', claudeInCouncil: false };
  const base = { meta, rankings: [], runStats: [] };

  test('T8a: `raiser:\'\'` with its own vote beside a real peer counts ONE peer, and says so', () => {
    // HEAD counted BOTH: `basis {a:2}`, tier Confirmed, confidence SOLID, and no
    // mark — an empty-string raiser voting its own finding up to a two-peer
    // majority on a live MCP code path (mcp-tools.js's `raiser` is a bare
    // `z.string()`, which accepts '').
    const record = tally({
      ...base,
      findings: [{ id: 'A1', raiser: '', severity: 'major', claim: 'c' }],
      adjudications: [{ findingId: 'A1', judge: '', verdict: 'agree' },
        { findingId: 'A1', judge: 'gpt', verdict: 'agree' }],
    });
    const f = record.findings[0];
    expect(f.basis).toEqual({ a: 1, d: 0, n: 0 });
    expect(f.tier).toBe('Confirmed');
    expect(f.confidence).toBe('thin');
    expect(f.unattributedPeerDrops).toBe(1);
  });

  test('T8b CONTROL: the same shape with a NAMED raiser — identical basis, and no mark', () => {
    // The control the finding was adjudicated against. It reads the same
    // `{a:1}` it always has: T-B4 moved the falsy-raiser case TO the control,
    // it did not move the control. The only difference that survives is the
    // mark, which is the whole point — the ambiguous vote is announced, and
    // an ordinary alias exclusion is not.
    const record = tally({
      ...base,
      findings: [{ id: 'A1', raiser: 'gemini', severity: 'major', claim: 'c' }],
      adjudications: [{ findingId: 'A1', judge: 'gemini', verdict: 'agree' },
        { findingId: 'A1', judge: 'gpt', verdict: 'agree' }],
    });
    const f = record.findings[0];
    expect(f.basis).toEqual({ a: 1, d: 0, n: 0 });
    expect(f.tier).toBe('Confirmed');
    expect('unattributedPeerDrops' in f).toBe(false);
  });
});

/**
 * #202 / v4.9 W13 — the TTFT probe's LAST hop.
 *
 * Through v4.9.1 `utils/ttft.js`'s docblock enumerated four emit gates on this
 * field's journey "on its way to a document" and stopped one short (it now names
 * all five, this one included): `tally.js :: tally` re-projects
 * every runStats row through a hand-maintained allowlist that never named
 * `ttftMs`, and `verdict.js :: buildVerdict` copies that array verbatim. So the
 * probe emitted correctly into tally-input.json and was destroyed before
 * tally.json / verdict.json — the ONLY run artifacts CI uploads.
 *
 * MEASURED on the real evidence, CI run 33030485388 (amicus 4.9.0):
 * tally-input.json carried ttftMs on 11 of 12 rows; tally.json and verdict.json
 * carried it on 0 of 12. Same run, same array.
 *
 * T-TTFT-5 is the DRIFT pin and the reason this block exists in this shape: it
 * fails for ANY future key that buildRunStatsEntry learns to emit and this
 * allowlist is not taught to carry, which is the defect class itself rather than
 * this one instance of it.
 */
describe('tally() — the TTFT probe reaches the published artifacts (#202)', () => {
  const baseInput = {
    meta: { runId: 'r', runType: 'review', date: 'd', models: ['glm'], chair: 'gpt', claudeInCouncil: false },
    findings: [], rankings: [], adjudications: [],
  };
  const seatRow = extra => ({ model: 'glm', role: 'seat', wasChair: false, conformance: 'clean',
    status: 'complete', durationMs: 342229, usage: null, ...extra });

  test('T-TTFT-1 a measured ttftMs survives the runStats allowlist', () => {
    const record = tally({ ...baseInput, runStats: [seatRow({ ttftMs: 156746 })] });
    expect(record.runStats[0].ttftMs).toBe(156746);
  });

  test('T-TTFT-2 `0` is a real measurement and is not eaten as falsy', () => {
    const record = tally({ ...baseInput, runStats: [seatRow({ ttftMs: 0 })] });
    expect(record.runStats[0].ttftMs).toBe(0);
  });

  test('T-TTFT-3 a dishonest reading is DROPPED, never clamped or forwarded', () => {
    // The exact families utils/ttft.js says `typeof` wrongly admits. NaN and
    // ±Infinity serialize to `null`, which breaks council-tally.schema.json's
    // `integer, minimum 0` while LOOKING like an honest absence.
    for (const bad of [-5, NaN, Infinity, -Infinity, 1.5, null, '12', undefined]) {
      const record = tally({ ...baseInput, runStats: [seatRow({ ttftMs: bad })] });
      expect(`ttftMs=${String(bad)} -> ${'ttftMs' in record.runStats[0]}`)
        .toBe(`ttftMs=${String(bad)} -> false`);
    }
  });

  test('T-TTFT-4 key ORDER matches buildRunStatsEntry (G7b\'s invariant, for a row that carries it)', () => {
    const row = buildRunStatsEntry({
      leg: { model: 'openrouter/z-ai/glm-5.3', status: 'complete', durationMs: 342229,
        usage: null, waveId: 'r-s1', ttftMs: 156746 },
      model: 'glm', role: 'seat', conformance: 'clean' });
    const record = tally({ ...baseInput, runStats: [row] });
    expect(Object.keys(record.runStats[0])).toEqual(Object.keys(row));
  });

  test('T-TTFT-5 DRIFT PIN — every key buildRunStatsEntry emits reaches tally, bar the deliberate drops', () => {
    const row = buildRunStatsEntry({
      leg: { model: 'openrouter/z-ai/glm-5.3', status: 'complete', durationMs: 5,
        usage: null, waveId: 'r-s1', ttftMs: 12 },
      model: 'glm', role: 'seat', conformance: 'unstructured',
      findingsUnverified: true, repairRefused: { code: 'X', detail: 'd' },
      seat: { id: 'glm#1', alias: 'glm' }, summary: 'REVIEW PROSE' });
    const projected = tally({ ...baseInput, runStats: [row] }).runStats[0];
    // `summary` is dropped ON PURPOSE (G5c: review prose must never reach
    // tally.json/verdict.json or the ledger). Anything else going missing is drift.
    const DELIBERATE_DROPS = new Set(['summary']);
    expect(Object.keys(row).filter(k => !(k in projected) && !DELIBERATE_DROPS.has(k)))
      .toEqual([]);
  });

  test('T-TTFT-6 it reaches verdict.json, which copies the array verbatim', () => {
    const record = tally({ ...baseInput, runStats: [seatRow({ ttftMs: 384213 })] });
    expect(buildVerdict(record).runStats[0].ttftMs).toBe(384213);
  });

  test('T-TTFT-7 a row with no ttftMs is byte-identical — the key is never invented', () => {
    const record = tally({ ...baseInput, runStats: [seatRow()] });
    expect(Object.keys(record.runStats[0]))
      .toEqual(['model', 'role', 'wasChair', 'conformance', 'status', 'durationMs', 'usage']);
  });
});

/**
 * #257 — `promoted` rides tally's re-projection allowlist, in
 * buildRunStatsEntry's own slot (between `ttftMs`/`durationMs` and `usage`; see
 * G4d/G7e, tests/council/runstats-byte-order.test.js). Emit-when-true: the
 * allowlist spread mirrors the producer's own `=== true` gate, so a truthy
 * stand-in that somehow reached a row (a hand-edited artifact, an older
 * producer) is dropped here too, not merely never produced.
 *
 * Named mutant TALLYPROMOTEDDROPPED — delete the allowlist line in tally.js.
 */
describe('tally() — promoted rides the allowlist (#257)', () => {
  const baseInput = {
    meta: { runId: 'r', runType: 'review', date: 'd', models: ['glm'], chair: 'gpt', claudeInCouncil: false },
    findings: [], rankings: [], adjudications: [],
  };
  const seatRow = extra => ({ model: 'glm', role: 'seat', wasChair: false, conformance: 'clean',
    status: 'complete', durationMs: 342229, usage: null, ...extra });

  test('tally keeps promoted: true on a runStats row and drops promoted: false / "true"', () => {
    const record = tally({ ...baseInput, runStats: [seatRow({ promoted: true })] });
    expect(record.runStats[0].promoted).toBe(true);

    for (const bad of [false, 'true']) {
      const rec = tally({ ...baseInput, runStats: [seatRow({ promoted: bad })] });
      expect(`promoted=${String(bad)} -> ${'promoted' in rec.runStats[0]}`)
        .toBe(`promoted=${String(bad)} -> false`);
    }
  });
});

/**
 * #257 R-X45 (fix round 1) — `rescued` TRAVELS WHEREVER `promoted` TRAVELS.
 *
 * D1's reader is a verdict.json consumer: "a runStats/judge row carrying
 * `promoted: true` … with no `rescued` marker on the row". A marker that stops
 * at tally-input.json never reaches that reader, so the allowlist carries it in
 * the same slot and by the same emit-when-TRUE rule as `promoted`.
 *
 * Named mutant RESCUEDNOTPROJECTED — delete the `rescued` spread in tally.js.
 */
describe('tally() — rescued rides the allowlist beside promoted (#257 R-X45)', () => {
  const baseInput = {
    meta: { runId: 'r', runType: 'review', date: 'd', models: ['glm'], chair: 'gpt', claudeInCouncil: false },
    findings: [], rankings: [], adjudications: [],
  };
  const judgeRow = extra => ({ model: 'glm', role: 'judge', wasChair: false, conformance: 'repaired',
    status: 'complete', durationMs: 342229, usage: null, ...extra });

  test('tally keeps rescued: true on a judge row and drops every falsy/coerced stand-in', () => {
    const record = tally({ ...baseInput, runStats: [judgeRow({ promoted: true, rescued: true })] });
    expect(record.runStats[0].rescued).toBe(true);
    expect(record.runStats[0].promoted).toBe(true);

    for (const bad of [false, 'true', 1, null]) {
      const rec = tally({ ...baseInput, runStats: [judgeRow({ rescued: bad })] });
      expect(`rescued=${String(bad)} -> ${'rescued' in rec.runStats[0]}`)
        .toBe(`rescued=${String(bad)} -> false`);
    }
  });

  test('a row with no rescue is byte-identical through the re-projection', () => {
    const plain = judgeRow({});
    const before = JSON.stringify(tally({ ...baseInput, runStats: [plain] }).runStats[0]);
    expect('rescued' in JSON.parse(before)).toBe(false);
    // …and the KEY ORDER invariant (G7b's rule) holds for a row that carries both:
    // `rescued` sits immediately after `promoted`, which sits before `usage`.
    const both = tally({ ...baseInput,
      runStats: [judgeRow({ promoted: true, rescued: true })] }).runStats[0];
    const keys = Object.keys(both);
    expect(keys.indexOf('rescued')).toBe(keys.indexOf('promoted') + 1);
    expect(keys.indexOf('usage')).toBe(keys.indexOf('rescued') + 1);
  });

  test('buildVerdict copies runStats VERBATIM, so the marker reaches verdict.json', () => {
    const { buildVerdict } = require('../../src/council/verdict');
    const record = tally({ ...baseInput, runStats: [judgeRow({ promoted: true, rescued: true })] });
    const verdict = buildVerdict(record, []);
    expect(verdict.runStats[0]).toMatchObject({ role: 'judge', promoted: true, rescued: true });
    // VERBATIM, not merely "carries the key": the whole array is the same bytes.
    expect(JSON.stringify(verdict.runStats)).toBe(JSON.stringify(record.runStats));
  });
});

// #307: the fourth judge vote, the vote count and the Unchecked tier.
describe('assignTier — the unverifiable vote and the raiser mark (#307)', () => {
  // Changed row (owner ruling 2026-12-06): [0, 1, 1, false] was 'Unchecked', now 'Contested' (a dispute keeps a finding out of Unchecked).
  // Fix round 1: row [2,1,0,true,false] went Confirmed -> Contested (a dispute caps a would-be-Unchecked finding at Contested). Every other row of the previous table is unchanged: [1,0,1,F], [2,0,1,F], [2,0,2,F], [0,0,1,F], [0,2,3,F], [2,0,0,T], [0,2,0,T], [1,2,5,T].
  test.each([
    // a, d, u, marked, liftable, tier
    [0, 1, 1, false, false, 'Contested'], [1, 1, 1, false, false, 'Contested'], [0, 1, 0, true, false, 'Contested'], [1, 1, 0, true, false, 'Contested'],
    [0, 0, 1, false, false, 'Unchecked'], [1, 0, 1, false, false, 'Unchecked'], [2, 0, 1, false, false, 'Confirmed'], [2, 0, 2, false, false, 'Unchecked'],
    [2, 0, 0, true, false, 'Unchecked'], [2, 0, 0, true, true, 'Confirmed'], [1, 0, 0, true, true, 'Unchecked'], [3, 0, 0, true, true, 'Confirmed'],
    [2, 0, 1, true, true, 'Confirmed'], [2, 0, 2, true, true, 'Unchecked'], [0, 2, 0, true, true, 'Disputed'], [2, 1, 0, true, false, 'Contested'], [0, 0, 0, true, true, 'Unchecked'],
    // Fix round 1 (controller ruling): a finding that would be Unchecked but for a dispute is Contested, never promoted by the cascade.
    [2, 1, 2, false, false, 'Contested'], [3, 1, 0, true, true, 'Confirmed'], [3, 1, 0, true, false, 'Contested'], [2, 1, 2, true, true, 'Contested'],
    [0, 2, 3, false, false, 'Disputed'], [1, 2, 5, true, false, 'Disputed'], [0, 2, 0, true, false, 'Disputed'],
  ])('assignTier(%i,%i,%i,%s,%s) is %s', (a, d, u, marked, liftable, tier) => {
    expect(assignTier(a, d, u, marked, liftable).tier).toBe(tier);
  });

  test('with no unverifiable vote and no mark, every (a,d) gives the tier it gives today, liftable or not', () => {
    for (let a = 0; a <= 4; a++) {
      for (let d = 0; d <= 4; d++) {
        expect(assignTier(a, d, 0, false, false)).toEqual(assignTier(a, d));
        expect(assignTier(a, d, 0, false, true)).toEqual(assignTier(a, d));
      }
    }
  });
});

describe('tally() — the unverifiable vote and the raiser mark (#307)', () => {
  const meta = { runId: 'u1', runType: 'review', date: '2026-12-06', chair: 'c', models: ['A', 'B', 'C'] };
  const run = (finding, votes) => tally({
    meta,
    findings: [{ id: 'F1', raiser: 'A', severity: 'major', ...finding }],
    rankings: [],
    adjudications: votes.map(([judge, verdict]) => ({ findingId: 'F1', judge, verdict })),
  });

  test('one peer unverifiable vote gives basis {a:0,d:0,n:0,u:1} and the Unchecked tier', () => {
    const f = run({}, [['B', 'unverifiable']]).findings[0];
    expect(f.basis).toEqual({ a: 0, d: 0, n: 0, u: 1 });
    expect(Object.keys(f.basis)).toEqual(['a', 'd', 'n', 'u']);
    expect(f.tier).toBe('Unchecked');
  });

  test('the raiser own unverifiable vote is not a peer vote', () => {
    const f = run({}, [['A', 'unverifiable']]).findings[0];
    expect(f.basis).toEqual({ a: 0, d: 0, n: 0 });
    expect(f.tier).toBe('Singleton');
  });

  test('a finding with no unverifiable vote keeps basis keys a, d, n only', () => {
    const f = run({}, [['B', 'agree'], ['C', 'neutral']]).findings[0];
    expect(Object.keys(f.basis)).toEqual(['a', 'd', 'n']);
    expect(f.tier).toBe('Confirmed');
    expect('unchecked' in f).toBe(false);
  });

  test('an input finding unchecked text is normalized, emitted after claim, and makes the tier Unchecked', () => {
    const f = run({ claim: 'c', unchecked: '  the callee in x.js \u001b[31m ' }, [['B', 'agree'], ['C', 'agree']]).findings[0];
    expect(f.unchecked).toBe('the callee in x.js');
    expect(f.tier).toBe('Unchecked');
    const keys = Object.keys(f);
    expect(keys.indexOf('unchecked')).toBe(keys.indexOf('claim') + 1);
  });

  test.each([[true], [''], [5], [{}], ['   ']])('a non-sentence mark (%p) is dropped and the tier is unchanged', (mark) => {
    const f = run({ unchecked: mark }, [['B', 'agree'], ['C', 'agree']]).findings[0];
    expect('unchecked' in f).toBe(false);
    expect(f.tier).toBe('Confirmed');
  });

  test('two disputing peers beat the raiser own mark: Disputed wins', () => {
    const f = run({ unchecked: 'not checked' }, [['B', 'dispute'], ['C', 'dispute']]).findings[0];
    expect(f.tier).toBe('Disputed');
    expect(f.unchecked).toBe('not checked');
  });

  // Owner ruling 2026-12-06. Named mutants (tests/council/tally.test.js reddens each):
  // "DISPUTEHIDDEN" drops `d === 0` from the Unchecked step; "MARKNEVERLIFTED" ignores `liftable`;
  // "LIFTWITHOUTMATERIAL" lifts when `liftable` is false; "LIFTONONEAGREE" lifts at `a >= 1`.
  const runWith = (metaExtra, finding, votes) => tally({
    meta: { ...meta, ...metaExtra },
    findings: [{ id: 'F1', raiser: 'A', severity: 'major', ...finding }],
    rankings: [],
    adjudications: votes.map(([judge, verdict]) => ({ findingId: 'F1', judge, verdict })),
  });

  test('a marked finding with two agreeing peers is Unchecked without meta.judgeMaterial and Confirmed with it, and keeps its note in both', () => {
    const votes = [['B', 'agree'], ['C', 'agree']];
    const without = runWith({}, { unchecked: 'the callee in x.js' }, votes).findings[0];
    expect(without.tier).toBe('Unchecked');
    expect(without.unchecked).toBe('the callee in x.js');
    const rec = runWith({ judgeMaterial: true }, { unchecked: 'the callee in x.js' }, votes);
    expect(rec.findings[0].tier).toBe('Confirmed');
    expect(rec.findings[0].unchecked).toBe('the callee in x.js');
    expect(rec.meta.judgeMaterial).toBe(true);
  });

  test('a marked finding with one agreeing peer stays Unchecked even when judges saw the material', () => {
    expect(runWith({ judgeMaterial: true }, { unchecked: 'n' }, [['B', 'agree']]).findings[0].tier).toBe('Unchecked');
  });

  // #307 step 4: meta.judgesRead is the second way a mark becomes liftable. Named mutant "LIFTWITHOUTREAD" (tally.js): `liftable` is always true; reddens the neither-flag row below.
  describe('meta.judgesRead lifts a mark like meta.judgeMaterial (judges read the copy)', () => {
    const two = [['B', 'agree'], ['C', 'agree']];
    const one = [['B', 'agree']];
    test.each([
      ['neither flag', 'Unchecked', {}],
      ['judgesRead alone', 'Confirmed', { judgesRead: true }],
      ['judgeMaterial alone', 'Confirmed', { judgeMaterial: true }],
      ['both flags', 'Confirmed', { judgeMaterial: true, judgesRead: true }],
      ['judgesRead false', 'Unchecked', { judgesRead: false }],
      ['judgesRead "yes"', 'Unchecked', { judgesRead: 'yes' }],
    ])('marked, two agrees, %s is %s', (_n, tier, extra) => {
      const f = runWith(extra, { unchecked: 'the callee in x.js' }, two).findings[0];
      expect(f.tier).toBe(tier);
      expect(f.unchecked).toBe('the callee in x.js');
    });
    test.each([[{}], [{ judgesRead: true }], [{ judgeMaterial: true }], [{ judgeMaterial: true, judgesRead: true }]])(
      'marked, one agree stays Unchecked under %j', (extra) => {
        expect(runWith(extra, { unchecked: 'n' }, one).findings[0].tier).toBe('Unchecked');
      });
    test('judgesRead is carried on the tally record meta', () => {
      expect(runWith({ judgesRead: true }, { unchecked: 'n' }, two).meta.judgesRead).toBe(true);
    });
    test.each([
      [{ judgesRead: true }, [['B', 'dispute'], ['C', 'agree']]],
      [{ judgesRead: true }, [['B', 'dispute'], ['C', 'dispute']]],
    ])('a dispute row is unchanged by judgesRead (%j)', (extra, votes) => {
      const a = runWith({}, { unchecked: 'n' }, votes).findings[0];
      const b = runWith(extra, { unchecked: 'n' }, votes).findings[0];
      expect(b.tier).toBe(a.tier);
      expect(b.basis).toEqual(a.basis);
    });
  });

  test('a finding with one dispute and one unverifiable peer vote is Contested with basis {a:0,d:1,n:0,u:1}', () => {
    const f = run({}, [['B', 'dispute'], ['C', 'unverifiable']]).findings[0];
    expect(f.tier).toBe('Contested');
    expect(f.basis).toEqual({ a: 0, d: 1, n: 0, u: 1 });
  });

  test('only the literal true lifts: meta.judgeMaterial "yes" does not', () => {
    expect(runWith({ judgeMaterial: 'yes' }, { unchecked: 'n' }, [['B', 'agree'], ['C', 'agree']]).findings[0].tier).toBe('Unchecked');
  });

  test('tierCounts has no Unchecked key when no finding is Unchecked, and counts it when one is', () => {
    const none = run({}, [['B', 'agree']]);
    expect(Object.keys(none.tierCounts)).toEqual(['Confirmed', 'Contested', 'Singleton', 'Disputed']);
    const some = run({}, [['B', 'unverifiable']]);
    expect(Object.keys(some.tierCounts)).toEqual(['Confirmed', 'Contested', 'Singleton', 'Disputed', 'Unchecked']);
    expect(some.tierCounts.Unchecked).toBe(1);
  });
});

describe('countTiers — a tier it does not know (#307)', () => {
  test('is counted under its own name, never NaN, and leaves the four known tiers alone', () => {
    const counts = countTiers([{ tier: 'Nonsense' }, { tier: 'Nonsense' }, { tier: 'Confirmed' }]);
    expect(counts).toEqual({ Confirmed: 1, Contested: 0, Singleton: 0, Disputed: 0, Nonsense: 2 });
    for (const v of Object.values(counts)) { expect(Number.isNaN(v)).toBe(false); }
  });
  test('Unchecked is counted only when met', () => {
    expect(countTiers([{ tier: 'Confirmed' }])).toEqual({ Confirmed: 1, Contested: 0, Singleton: 0, Disputed: 0 });
    expect(countTiers([{ tier: 'Unchecked' }]).Unchecked).toBe(1);
  });
});
