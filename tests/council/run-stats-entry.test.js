// tests/council/run-stats-entry.test.js
'use strict';

const fs = require('fs');
const path = require('path');
const { readIfPresent } = require('../helpers/read-if-present');

const asm = require('../../src/council/run-assemble');
const rse = require('../../src/council/run-stats-entry');

describe('run-stats-entry — extraction pins (v4.8 Phase 1 T1.1)', () => {
  test('P1 — re-export is the SAME function object, not a copy', () => {
    // Every production consumer (run-chair.js:23, run-stage1-rows.js:9,
    // run-stage2.js:26, run-stages.js:27, run-stage1-superseded.js — added by the v4.8 T-A6
    // split, and deliberately carrying NO line number so it cannot rot — run-finish.js
    // via `asm.`) writes
    // require('./run-assemble') — a different specifier string than `asm`
    // above, but CommonJS resolves both to the same absolute path and
    // caches by resolved path: one entry, shared by every requirer, no
    // resetModules in this project's jest config. So this identity check
    // covers every consumer's own spelling of the require — there is no
    // second, independently-testable import path for a separate pin to add.
    expect(asm.buildRunStatsEntry).toBe(rse.buildRunStatsEntry);
  });

  test('P3 — the module is REQUIRE-FREE, so require-free consumers can import it', () => {
    const src = fs.readFileSync(
      path.join(__dirname, '../../src/council/run-stats-entry.js'), 'utf8');
    expect(src.match(/require\(/g)).toBeNull();
  });
});

/**
 * v4.9 W13 Task A — the TTFT probe's last hop: the runStats row.
 *
 * `ttftMs` is read off the LEG run document (buildRunResult already carries it
 * when set), exactly the way `waveId` and `resolvedModel` are, so every one of
 * the ten `buildRunStatsEntry({...})` call sites that holds a leg gets it with
 * no caller change and none can be forgotten. See the DEVIATION note on the
 * production side for why that shape was chosen over a threaded parameter.
 *
 * PROBE ONLY: nothing in the engine derives a backstop, a threshold, or a
 * routing decision from this number. It is a probe- and forensics-only
 * measurement (W13 R12: probe first, derive later; no derivation is planned).
 *
 * Named mutant TTFTDROP — delete the `ttftMs` emit from
 * `src/headless.js`'s poll loop (the `if (ttftMs === null && substantiveActivity)`
 * line) so the measure never records. Its measured red set is recorded beside
 * the measure itself, in tests/no-output-backstop-wiring.test.js. These rows
 * stay GREEN under it BY DESIGN: they take a leg document as INPUT and never
 * run headless, so they pin the carry, not the measure. Do not "fix" them to
 * red here.
 */
describe('run-stats-entry — the TTFT probe rides the row (v4.9 W13 Task A)', () => {
  const legWith = (extra) => ({ model: 'openrouter/x/y', status: 'complete', durationMs: 42, usage: null, ...extra });

  test('a leg carrying ttftMs stamps it verbatim on the row', () => {
    const row = rse.buildRunStatsEntry({
      leg: legWith({ ttftMs: 1234 }), model: 'alias', role: 'reviewer', wasChair: false,
    });
    expect(row.ttftMs).toBe(1234);
  });

  test('zero survives — a first substantive tick inside the first poll is a real measurement, not an absence', () => {
    const row = rse.buildRunStatsEntry({
      leg: legWith({ ttftMs: 0 }), model: 'alias', role: 'reviewer', wasChair: false,
    });
    expect(row.ttftMs).toBe(0);
    expect('ttftMs' in row).toBe(true);
  });

  // The absence pin. A row built from a leg that produced nothing must be
  // byte-identical to the pre-W13 row — key set and all — so every existing
  // review/task/legacy tally artifact is unchanged when the field is absent.
  test('ABSENCE: a leg with no ttftMs yields a row with NO ttftMs key at all', () => {
    const row = rse.buildRunStatsEntry({
      leg: legWith({}), model: 'alias', role: 'reviewer', wasChair: false,
    });
    expect('ttftMs' in row).toBe(false);
    expect(Object.keys(row)).toEqual([
      'model', 'role', 'wasChair', 'conformance', 'resolvedModel', 'status', 'durationMs', 'usage',
    ]);
  });

  test('ABSENCE: a dead seat (leg: null) carries no ttftMs key', () => {
    const row = rse.buildRunStatsEntry({ leg: null, model: 'alias', role: 'reviewer', wasChair: false });
    expect('ttftMs' in row).toBe(false);
    expect(Object.keys(row)).toEqual(['model', 'role', 'wasChair', 'conformance', 'status', 'durationMs', 'usage']);
  });

  test('ABSENCE: a non-number ttftMs (null / string from a hand-edited artifact) is dropped, never echoed', () => {
    for (const bad of [null, undefined, '1234', {}]) {
      const row = rse.buildRunStatsEntry({
        leg: legWith({ ttftMs: bad }), model: 'alias', role: 'reviewer', wasChair: false,
      });
      expect('ttftMs' in row).toBe(false);
    }
  });

  /**
   * PR #207 council round 3, B3 — a `typeof x === 'number'` gate is not the
   * schema's contract. `council-tally.schema.json` declares this field
   * `integer, minimum 0`; `typeof` admits four families that violate it:
   *   · NaN       — serializes to JSON `null`, which the schema forbids outright
   *   · ±Infinity — REACHABLE from a real artifact (MEASURED:
   *                 `JSON.parse('1e999')` is `Infinity`), also serializes to null
   *   · negative  — the probe is a `Date.now()` delta, so a backward wall-clock
   *                 jump measures below zero
   *   · fractional— a hand-edited leg document
   */
  test('ABSENCE: a dishonest NUMBER (NaN / Infinity / negative / fractional) is dropped, never echoed', () => {
    for (const bad of [NaN, Infinity, -Infinity, -5, -1, 1.5]) {
      const row = rse.buildRunStatsEntry({
        leg: legWith({ ttftMs: bad }), model: 'alias', role: 'reviewer', wasChair: false,
      });
      expect('ttftMs' in row).toBe(false);
    }
  });
});

/**
 * #257 — `promoted` rides the runStats row, in the ttftMs slot (between
 * `ttftMs` and `usage`). Sourced off the LEG document, same shape as `ttftMs`
 * above: no caller change, no forgotten call site, a dead seat (`leg: null`)
 * carries no key.
 *
 * Emit-when-TRUE (the literal): a leg's `promoted` only ever reaches the row as
 * `true`, never `false`/`null`/any other truthy stand-in. Named mutant
 * ROWPROMOTEDCOERCED — `leg.promoted ? …` — would coerce a merely-truthy value
 * (the string `'true'`, or `1`) into the literal; the ABSENCE test below is its
 * proof.
 */
describe('run-stats-entry — promoted rides the row (#257)', () => {
  const legWith = (extra) => ({ model: 'openrouter/x/y', status: 'complete', durationMs: 42, usage: null, ...extra });

  test('a leg carrying promoted: true stamps it on the row, between ttftMs and usage', () => {
    const row = rse.buildRunStatsEntry({
      leg: legWith({ ttftMs: 1234, promoted: true }), model: 'alias', role: 'reviewer', wasChair: false,
    });
    expect(row.promoted).toBe(true);
    expect(Object.keys(row)).toEqual([
      'model', 'role', 'wasChair', 'conformance', 'resolvedModel', 'status', 'durationMs',
      'ttftMs', 'promoted', 'usage',
    ]);
  });

  // GREEN at HEAD: the key does not exist at HEAD at all, for any leg — this
  // pins that a merely-truthy `promoted` still never stamps it, once the
  // producer exists. ROWPROMOTEDCOERCED is what turns this red.
  test('ABSENCE: a non-true promoted (false / \'true\' / 1) stamps no key', () => {
    for (const bad of [false, 'true', 1]) {
      const row = rse.buildRunStatsEntry({
        leg: legWith({ promoted: bad }), model: 'alias', role: 'reviewer', wasChair: false,
      });
      expect('promoted' in row).toBe(false);
    }
  });
});

/**
 * #257 R-X45 (fix round 2, review S2) — `rescued` rides THE ONE ROW BUILDER.
 *
 * It was first spread onto the judge row by `run-assemble.js` after the builder
 * returned, which put it last — while `tally.js`'s re-projection placed it
 * between `promoted` and `usage`. Two producers, two slots, two pins that froze
 * the divergence. Emitting it HERE, in the builder's own slot immediately after
 * `promoted`, makes the two agree by construction rather than by agreement.
 *
 * EXPLICIT-ONLY, like `summary`: it is NOT sourced from the leg. The leg a
 * rescued judge row is attributed to is the PROMOTED one (#83), so a leg-sourced
 * default would be exactly backwards.
 *
 * NAMED MUTANT — RESCUEDORDERDRIFT (run-assemble.js): spread it onto the built
 * row instead of passing it in. Reds runstats-byte-order.test.js :: G7f.
 */
describe('run-stats-entry — rescued rides the row, in promoted\'s slot (#257 R-X45)', () => {
  const leg = { model: 'openai/gpt-5', status: 'complete', durationMs: 50,
    usage: { input: 3 }, waveId: 'r1-s2', promoted: true };

  test('emit-when-TRUE: the literal true emits, every other value emits nothing', () => {
    expect(rse.buildRunStatsEntry({ leg, model: 'alpha', role: 'judge', rescued: true }).rescued).toBe(true);
    for (const notTrue of [undefined, false, null, 0, '', 'true', 1]) {
      expect(`rescued=${String(notTrue)} -> `
        + `${'rescued' in rse.buildRunStatsEntry({ leg, model: 'alpha', role: 'judge', rescued: notTrue })}`)
        .toBe(`rescued=${String(notTrue)} -> false`);
    }
  });

  test('the SLOT: immediately after `promoted`, immediately before `usage`', () => {
    const keys = Object.keys(rse.buildRunStatsEntry({ leg, model: 'alpha', role: 'judge', rescued: true }));
    expect(keys.indexOf('rescued')).toBe(keys.indexOf('promoted') + 1);
    expect(keys.indexOf('usage')).toBe(keys.indexOf('rescued') + 1);
    // The slot holds even with no `promoted` on the leg — it is still the key
    // immediately before `usage`, which is what tally.js's allowlist also does.
    const plainLeg = { ...leg, promoted: undefined };
    const k2 = Object.keys(rse.buildRunStatsEntry({ leg: plainLeg, model: 'alpha', role: 'judge', rescued: true }));
    expect(k2.indexOf('usage')).toBe(k2.indexOf('rescued') + 1);
  });

  test('NOT leg-sourced: a promoted leg alone never mints it (the attributed leg is the promoted one)', () => {
    expect('rescued' in rse.buildRunStatsEntry({ leg, model: 'alpha', role: 'judge' })).toBe(false);
    expect('rescued' in rse.buildRunStatsEntry({ leg: { ...leg, rescued: true }, model: 'alpha', role: 'judge' })).toBe(false);
  });

  test('byte-exact, every optional field at once including rescued', () => {
    expect(JSON.stringify(rse.buildRunStatsEntry({
      leg: { ...leg, ttftMs: 4321 }, model: 'alpha', role: 'judge', conformance: 'repaired',
      rescued: true,
    }))).toBe('{"model":"alpha","role":"judge","wasChair":false,"conformance":"repaired",'
      + '"waveId":"r1-s2","resolvedModel":"openai/gpt-5","status":"complete","durationMs":50,'
      + '"ttftMs":4321,"promoted":true,"rescued":true,"usage":{"input":3}}');
  });
});

/**
 * PR #207 council round 3, B3 — ONE predicate, spelled once, at every gate.
 *
 * There are five `ttftMs` sites in src/: the probe that computes it
 * (src/headless.js's poll loop) and five EMIT GATES that decide whether the key
 * rides a document. Every gate used to spell its own `typeof … === 'number'`,
 * which is four chances to disagree and, as the pin above records, four ways to
 * ship a value the schema forbids.
 *
 * The predicate now lives in `src/utils/ttft.js :: isMeasuredTtft`. Four gates
 * IMPORT it (three until #202 made `council/tally.js` the fourth). The fifth —
 * `src/council/run-stats-entry.js` — cannot: P3 above
 * pins that module REQUIRE-FREE so require-free consumers (./debate.js) can
 * import it, and the pin fires on the character sequence anywhere in the file,
 * comments included. It therefore spells the same expression inline, and this
 * describe is what keeps the hand-spelled copy in step with the shared one.
 *
 * These are STRUCTURAL pins. The behavioural drift pins live with each surface:
 * the row above, `tests/sidecar/fanout.test.js` (leg patch + wave doc) and
 * `tests/no-output-backstop-wiring.test.js` (the probe's own clock-skew ruling).
 *
 * Named mutant "GATESPLIT" — revert ONE gate to a bare type test. Measured per
 * gate, 2026-08-26, at the shared 8-suite scope named in
 * tests/alias-shadow.test.js's header — 323 tests when these sets were first
 * taken at round 3, 330 after round 4 grew that file; all four variants were
 * re-run at 330 and every set below is UNCHANGED. Every gate has BEHAVIOURAL
 * cover; the
 * structural pins are what make the drift legible when it happens:
 *   · rse           RED 2 / 1 — the dishonest-number row above · "…spells the
 *                   SAME expression by hand"
 *   · fanout-leg    RED 3 / 2 — "…dropped on BOTH hops" and the `result &&`
 *                   shape pin (tests/sidecar/fanout.test.js) · "…gates import it"
 *   · leg-riders    RED 2 / 1 — "buildRunResult drops a dishonest
 *                   metadata.ttftMs" · "…gates import it". MEASURED while this
 *                   gate still stood in result-schema.js
 *                   (`src/utils/result-schema.js@7e2fc83f:83`); #257 moved it to
 *                   `src/utils/leg-riders.js :: legRiders`, which buildRunResult
 *                   spreads — so apply GATESPLIT there, and the same two tests
 *                   still red because the fixture drives buildRunResult.
 *   · headless      RED 2 / 2 — "CLOCK SKEW…"
 *                   (tests/no-output-backstop-wiring.test.js) · "…gates import it"
 * ⚠️ The result-schema fixture had to be written DIRECTLY against
 * `buildRunResult`, not driven through fanout: MEASURED, the fanout pin stays
 * GREEN under GATESPLIT:result-schema, because fanout-leg's gate drops the bad
 * value one hop earlier. A gate whose only exposure runs through another gate
 * has no cover at all.
 */
describe('the ttftMs emit gate is ONE predicate (PR #207 round 3, B3)', () => {
  const ROOT = path.join(__dirname, '..', '..');
  // #202: `council/tally.js` joined as the FIFTH gate and the FOURTH importer. It is a
  // RE-PROJECTION, not a producer — see utils/ttft.js. Its own pins live in tally.test.js
  // ('the TTFT probe reaches the published artifacts'), including the drift pin that fires
  // for ANY future buildRunStatsEntry key that allowlist is not taught to carry.
  // #257: the wave document's gate moved. `utils/result-schema.js` no longer imports the
  // predicate or calls it — its rider block (ttftMs included) was extracted to
  // `utils/leg-riders.js :: legRiders`, which `buildRunResult` spreads. The GATE is there
  // now, so the importer is leg-riders.js; result-schema.js kept only the words and moved
  // to MENTIONS_ONLY below. The count is unchanged: four importers, five gates.
  // Named mutant "ROSTERSTALE" — put `src/utils/result-schema.js` back into this list
  // (an extraction's classic residue: the roster still names the file the gate LEFT).
  // "the four importable gates import it" reds on it, because the file matches neither
  // the `require('./ttft')` nor the `isMeasuredTtft(` pattern any more.
  const IMPORTERS = ['src/headless.js', 'src/sidecar/fanout-leg.js', 'src/utils/leg-riders.js',
    'src/council/tally.js'];
  const INLINE = 'src/council/run-stats-entry.js';

  /**
   * Files that NAME `ttftMs` without being a site — comment mentions only, each
   * with a decision already made. The roster pin below fires on any file
   * containing the token, which is what gives it teeth; this list is where a
   * mention earns its exemption by carrying the DECISION, not by being quiet.
   *
   * `council/debate.js` (v4.9 W14): `mk` deliberately does NOT forward `ttftMs`
   * to debate rows, and the comment beside the fold says so and names the field.
   * The decision the pin exists to force was made and filed — widening `mk` is a
   * behaviour change with its own pins, recorded in BACKLOG. The absence itself
   * is pinned as G1e in tests/council/runstats-byte-order.test.js, so this is a
   * documented non-gate, not an unexamined sixth site. ⚠️ Do NOT move an entry
   * from here into IMPORTERS to silence a failure: that list also drives "the
   * four importable gates import it", which requires a real `isMeasuredTtft`
   * call. A file that gates belongs there; a file that talks belongs here.
   *
   * `utils/result-schema.js` (#257): it WAS the third importer until its rider
   * block — ttftMs, finish, variant, variantUnverified, backstop — was lifted
   * whole into `utils/leg-riders.js :: legRiders` so `promoted` could join it
   * (that file sat at the 300-line gate). `buildRunResult` now spreads
   * `legRiders(metadata)`, so it still PRODUCES the field and its docblock still
   * names it, but it neither imports the predicate nor calls it: the decision
   * here is that the gate travelled with the code and this file now only talks
   * about it. The behavioural pin stays where it was — "buildRunResult drops a
   * dishonest metadata.ttftMs" above drives the moved gate THROUGH
   * buildRunResult, which is the rebuild path a caller actually reaches.
   *
   * `sidecar/fanout-leg-meta.js`: `clearAttemptFields`, moved there verbatim from fanout-leg.js for the
   * size gate, deletes a dead attempt's `ttftMs` before a substitute runs; it never emits one.
   */
  const MENTIONS_ONLY = ['src/council/debate.js', 'src/utils/result-schema.js', 'src/sidecar/fanout-leg-meta.js'];

  /** Every .js file under src/, repo-relative, forward-slashed. */
  function srcFiles(dir = 'src') {
    const out = [];
    for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) { out.push(...srcFiles(rel)); }
      else if (e.name.endsWith('.js')) { out.push(rel); }
    }
    return out;
  }

  test('the shared predicate accepts non-negative INTEGERS and nothing else', () => {
    const { isMeasuredTtft } = require('../../src/utils/ttft');
    for (const ok of [0, 1, 1234, Number.MAX_SAFE_INTEGER]) { expect(isMeasuredTtft(ok)).toBe(true); }
    for (const bad of [NaN, Infinity, -Infinity, -1, -5, 1.5, 0.1,
      null, undefined, '1234', '', {}, [], true, false]) {
      expect(isMeasuredTtft(bad)).toBe(false);
    }
  });

  /**
   * `buildRunResult`'s gate needs its OWN fixture, MEASURED rather than assumed.
   * The fanout pin in tests/sidecar/fanout.test.js drives both on-disk and
   * wave-doc hops at once, but `fanout-leg.js`'s gate drops a dishonest value
   * FIRST — so under a mutant that reverts only this gate, that pin stays green
   * and the drift would be invisible. The real exposure is the rebuild path:
   * `buildRunResult` also serves `read <taskId> --json`, reading a metadata.json
   * written by some other producer, an older amicus, or a hand edit.
   */
  test('buildRunResult drops a dishonest metadata.ttftMs (the rebuild path has no upstream gate)', () => {
    const { buildRunResult } = require('../../src/utils/result-schema');
    for (const bad of [NaN, Infinity, -Infinity, -5, 1.5]) {
      const doc = buildRunResult({ taskId: 't1', metadata: { status: 'complete', ttftMs: bad } });
      expect(`${bad}: ${'ttftMs' in doc}`).toBe(`${bad}: false`);
    }
    // CONTROL: a real measurement, and a real 0, still ride the document.
    for (const ok of [0, 4321]) {
      expect(buildRunResult({ taskId: 't1', metadata: { status: 'complete', ttftMs: ok } }).ttftMs).toBe(ok);
    }
  });

  test('the four importable gates import it', () => {
    for (const f of IMPORTERS) {
      const src = fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\s+/g, ' ');
      expect(src).toMatch(/require\(['"][^'"]*ttft['"]\)/);
      expect(src).toMatch(/isMeasuredTtft\(/);
    }
  });

  // Matched as an ordered TOKEN sequence, not as a source line: the round-2 B2
  // lesson is that pinning formatting breaks the suite for reasons unrelated to
  // the property. Any spacing/wrapping of the same expression passes.
  test('the require-free gate spells the SAME expression by hand', () => {
    const src = fs.readFileSync(path.join(ROOT, INLINE), 'utf8').replace(/\s+/g, ' ');
    expect(src).toMatch(/Number\.isInteger\(\s*ttftMs\s*\)\s*&&\s*ttftMs\s*>=\s*0/);
    expect(src.match(/require\(/g)).toBeNull(); // P3's invariant is why it is hand-spelled
  });

  /**
   * The drift guard with real teeth: a SIXTH site cannot appear unnoticed. A new
   * producer that touches `ttftMs` fails here until someone decides whether it is
   * a gate, and if so gates it. This is the one pin that can see a file nobody
   * thought to add to the lists above. A comment-only mention lands here too, by
   * design — it is still a decision someone has to make; `MENTIONS_ONLY` is where
   * that decision is recorded, and every entry there carries its reason.
   */
  test('no ttftMs site in src/ escapes the roster', () => {
    // A file srcFiles() listed can be gone by this read: tests/scripts/check-file-sizes.test.js
    // writes and unlinks a REAL src/__sizecheck_tmp__.js in a parallel worker. c999a5e5 moved
    // three sibling walkers onto helpers/read-if-present for exactly this; this one was missed
    // and killed one `npm test` run on 2026-09-11 with ENOENT. A vanished file is another
    // worker's temp file, never a shipped source, so skipping it cannot hide a ttftMs site.
    const touching = srcFiles().filter((f) => {
      const src = readIfPresent(path.join(ROOT, f));
      return src !== null && src.includes('ttftMs');
    });
    expect(new Set(touching))
      .toEqual(new Set([...IMPORTERS, INLINE, 'src/utils/ttft.js', ...MENTIONS_ONLY]));
  });

  /**
   * The exemption cannot rot into a blanket one: an entry that stops mentioning
   * `ttftMs`, or that quietly grows a real gate, must be re-decided rather than
   * left standing. Same anti-rot shape as the F-1 doc pin's allowlist checks.
   */
  test('every MENTIONS_ONLY entry still mentions ttftMs and still gates nothing', () => {
    for (const f of MENTIONS_ONLY) {
      const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
      expect({ f, mentions: src.includes('ttftMs') }).toEqual({ f, mentions: true });
      expect({ f, gates: /isMeasuredTtft\(/.test(src) }).toEqual({ f, gates: false });
    }
  });
});

/**
 * #244 residue — a row says `clean` only when a check said so
 * (docs/superpowers/specs/2026-09-27-244-conformance-none-design.md). Every production
 * caller that relies on the default describes a leg nobody checked: a dead seat, a
 * superseded first attempt, a failed chair attempt, the chair give-up row. So the default
 * is `none`, and the one success on the default path — the Claude seat's validated file
 * review — passes `clean` itself.
 */
describe('run-stats-entry — conformance defaults to none (#244 residue)', () => {
  test('no conformance passed: none, whatever the leg (absent, dead, timed out, complete, promoted)', () => {
    const legs = [null, { status: 'error' }, { status: 'timeout' }, { status: 'complete' },
      { status: 'complete', promoted: true }];
    // one pair per leg shape, so a failure names the shape
    expect(legs.map(leg => [leg, rse.buildRunStatsEntry({ leg, model: 'alpha', role: 'seat' }).conformance]))
      .toEqual(legs.map(leg => [leg, 'none']));
  });

  test('an explicit conformance always wins, clean included (named mutant EXPLICITIGNORED)', () => {
    // EXPLICITIGNORED: replace `conformance || 'none'` with the constant `'none'`.
    for (const conformance of ['clean', 'repaired', 'unstructured', 'none']) {
      expect(rse.buildRunStatsEntry({ leg: { status: 'complete' }, model: 'alpha', role: 'seat', conformance })
        .conformance).toBe(conformance);
    }
  });

  test("the Claude seat's validated file review passes clean itself (named mutant CLAUDENOTCLEAN)", () => {
    // CLAUDENOTCLEAN: delete `conformance: 'clean'` from run-assemble.js :: claudeRunStatsRow.
    // The row then takes the builder's default and reads none: a valid review called unchecked.
    expect(asm.claudeRunStatsRow().conformance).toBe('clean');
  });
});
