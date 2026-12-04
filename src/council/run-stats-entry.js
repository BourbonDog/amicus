// src/council/run-stats-entry.js
'use strict';

/**
 * @module council/run-stats-entry
 * One runStats row from a leg run document. Extracted verbatim from
 * ./run-assemble (v4.8 Phase 1 T1.1) to give that file headroom under the
 * 300-line gate, and re-exported there so every existing call spelling —
 * `asm.buildRunStatsEntry(...)` and pulling `buildRunStatsEntry` off
 * `./run-assemble`'s own exports — survives the move untouched.
 *
 * ⚠️ This module is REQUIRE-FREE by design, like ./seats. Consumers that cannot
 * take run-assemble's graph (./debate.js is dependency-injection-free) must be
 * able to import it. Do not add a `require` call here — the pin (P3,
 * tests/council/run-stats-entry.test.js) scans this file's raw text for the
 * word `require` immediately followed by an opening parenthesis, so it fires
 * on that sequence ANYWHERE, including inside a comment, not only inside a
 * real statement.
 */

/**
 * One runStats row from a leg run document. Verbatim copies only — a missing
 * leg doc yields durationMs/usage null (never invent a value). `model` (the
 * council alias) overrides leg.model (the resolved executable id) so ledger
 * rows join meta.models by exact string (ledger.js:20-24).
 * `resolvedModel` (v4.7 GOA-7) preserves leg.model — the executable id that
 * actually served, post-fallback-substitution — emit-only-when-set and never
 * sourced from modelInput (an alias must never masquerade as a resolved id).
 *
 * ⚠️ LC-11 / review F1: `findingsUnverified` and `repairRefused` are the same
 * class of fact as `conformance` and ride the same row. They are the two halves
 * of the repair contract's outcome: `findingsUnverified` marks a 'repaired' seat
 * whose contract could NOT be checked (the original block was absent or
 * unparseable, so there was no finding count to compare), and `repairRefused`
 * ({code, detail}) marks the stronger case — the contract WAS checked and broken,
 * which is otherwise indistinguishable from a seat that never emitted JSON at
 * all. Both are additive and present only when set, so a run without either is
 * byte-for-byte unchanged.
 *
 * `seat` (v4.8 PR4c §3.1) is the seat OBJECT — {id, alias, role, lens, position}
 * or null — never an id string. Callers pass `r.seat` / the dead-seat loop's own
 * `seat` verbatim, so the object IS the contract instead of a prose one.
 *
 * `summary` (v4.9 W11 / PR1F-2) is the one field the folded
 * `run-debate-revote.js :: legRow` needed that this entry did not emit. It is
 * EXPLICIT-ONLY and emit-when-set: it is deliberately NOT sourced from
 * `leg.summary`, because that is the model's raw review prose and no runStats
 * row has ever carried it — a leg-sourced default would push review text into
 * tally-input.json for every existing caller. It stops there: `tally.js ::
 * tally`'s re-projection allowlist does not name `summary`, so it reaches
 * neither tally.json/verdict.json nor the ledger (MEASURED). Passing nothing
 * leaves every row byte-for-byte unchanged (pins G4a/G4b/G4c,
 * tests/council/runstats-byte-order.test.js).
 *
 * `rescued` (#257 R-X45) is EXPLICIT-ONLY and emit-when-TRUE, like `summary`: the
 * Stage-2 judge loop is its only producer (run-assemble.js's judge row), and the
 * leg such a row is attributed to is the PROMOTED one (#83), so it is never read
 * off the leg. Its slot is deliberately the one `tally.js`'s re-projection
 * allowlist uses — see the comment at the spread itself.
 *
 * `ttftMs` (v4.9 W13 Task A) is time-to-first-token for this row's leg, read off
 * the leg document and emitted only when it is a NON-NEGATIVE INTEGER — the
 * shape council-tally.schema.json declares, and (PR #207 round 3, B3) a stricter
 * test than the bare type check this used to spell. PROBE ONLY — a probe- and forensics-only
 * measurement: nothing derives a backstop, threshold, or routing decision from it (ruling
 * R12: probe first, derive later; no derivation is planned). Absent means no substantive
 * tick was observed — or that the only reading taken was not an honest measurement — which is
 * neither `0` (a real measurement) nor `null`.
 *
 * `conformance` (#244 residue, 2026-09-27) is the asks-to-parse axis: `clean` (the
 * first ask parsed), `repaired` (a later ask parsed), `unstructured` (no ask parsed),
 * and its DEFAULT is `none`, meaning no ask was checked. Every production caller that
 * passes no conformance describes a leg nobody checked: a dead seat; a promoted seat
 * (#257: its text is its reasoning, which run-launch.js :: materializeReviews never
 * treats as a review); a superseded first attempt; a failed chair attempt; the chair
 * give-up row. So a row says `clean` only when a check said so. The one success on the
 * default path,
 * run-assemble.js :: claudeRunStatsRow (the orchestrator's validated review file),
 * passes `clean` itself. `none` ranks BELOW `clean` in both CONFORMANCE_RANK tables,
 * so it never wins a worst-wins merge.
 */
function buildRunStatsEntry({ leg, model, role, wasChair, conformance, findingsUnverified,
  repairRefused, seat, summary, rescued }) {
  // v4.9 W13 Task A: the TTFT probe's last hop, read off the LEG document the
  // same way `waveId` and `resolvedModel` below are. DEVIATION from the plan's
  // literal "thread from the leg at the callers": ten call sites across seven
  // council modules hold a leg, and threading a parameter through each would
  // (a) reach outside this task's file scope and (b) make a forgotten caller a
  // SILENT gap. Sourcing it here covers every caller that holds a leg by
  // construction, and a dead seat (`leg: null`) still carries no key.
  const ttftMs = leg ? leg.ttftMs : undefined;
  return {
    model: model !== undefined ? model : (leg ? leg.model : null),
    role,
    wasChair: !!wasChair,
    conformance: conformance || 'none', // #244: a row says clean only when a check said so (docblock)
    ...(findingsUnverified ? { findingsUnverified: true } : {}),
    ...(repairRefused ? { repairRefused } : {}),
    ...(summary ? { summary } : {}),
    ...(leg && leg.waveId ? { waveId: leg.waveId } : {}),
    ...(leg && leg.model ? { resolvedModel: leg.model } : {}),
    // v4.8 PR4c §3.1 / R4c-9: emit-when-DIFFERENT, compared against the seat's
    // OWN alias — never against `model`. buildSeats mints `alias#N` only when
    // an alias repeats (seats.js:67), so `id !== alias` IS "the bench repeats
    // this alias": the single predicate all four seat-emit producers now share,
    // which is what stops them disagreeing. `model` is the LEG's modelInput,
    // which is NOT the alias when a leg reports none (it falls back to the
    // RESOLVED id, the same fallback run-launch.js :: materializeReviews uses)
    // or when a --council preset carries a padded member — either would ship a
    // seat id with no seat table behind it, on a bench with no twin at all.
    ...(seat && seat.id !== seat.alias ? { seat: seat.id } : {}),
    status: leg ? leg.status : 'error',
    durationMs: leg && typeof leg.durationMs === 'number' ? leg.durationMs : null,
    // Emit-when-set, NOT `durationMs`'s null-coercion one line above: this row
    // carries ttftMs, a probe- and forensics-only measurement, and a null there
    // would be read as one. Absent means "never observed" and must stay absent.
    //
    // PR #207 round 3 (B3): emit-when-VALID too. The shared predicate is
    // `src/utils/ttft.js :: isMeasuredTtft`, and it is spelled out by HAND here
    // for one reason only — the module invariant at the top of this file forbids
    // importing anything, and the pin that enforces it fires on the character
    // sequence anywhere in the file, comments included. The structural pins that
    // keep this copy in step with the shared one are in this module's own test
    // file. Do not "simplify" it back to a bare type test: that admits NaN and
    // ±Infinity (both of which serialize to `null`), negatives from a backward
    // wall-clock jump at the probe, and fractions from a hand-edited artifact —
    // every one of them forbidden by council-tally.schema.json's
    // `integer, minimum 0`.
    ...(Number.isInteger(ttftMs) && ttftMs >= 0 ? { ttftMs } : {}),
    // #257: the engine answered only in its reasoning channel — carried off the leg document like
    // ttftMs above, emit-when-TRUE (the literal), so every row without it is byte-identical.
    ...(leg && leg.promoted === true ? { promoted: true } : {}),
    // #257 R-X45: the seat this row describes was rescued by a `relaunch` row after
    // its own leg answered only in its reasoning channel — the field that tells a
    // rescued judge's row, which legitimately carries `promoted: true` above, from a
    // judge that delivered no review at all. Emit-when-TRUE (the literal), so every
    // row without it is byte-identical. THIS SLOT is load-bearing: it is the one
    // `tally.js`'s re-projection allowlist also uses (between `promoted` and
    // `usage`), so the tally-input row and the tally.json/verdict.json row cannot
    // disagree about the row's shape — the G7b invariant, pinned for this row by
    // G7f (tests/council/runstats-byte-order.test.js).
    // EXPLICIT-ONLY, like `summary` and unlike `promoted`: it is deliberately NOT
    // read off the leg, because the leg a rescued judge row is attributed to is the
    // PROMOTED one (#83) — a leg-sourced default would be exactly backwards.
    ...(rescued === true ? { rescued: true } : {}),
    // N-01: an error the engine reported after this leg's text, carried off the leg document like
    // `promoted`, emit-when-set, in the slot tally.js's allowlist also uses (after `rescued`, before
    // `usage`: the G7b invariant, pinned by G7g). Hand-spelled because this module requires nothing;
    // it is the shared `utils/late-error.js :: isLateError` predicate, pinned equal in its tests.
    ...(leg && typeof leg.lateError === 'string' && leg.lateError.trim().length > 0 ? { lateError: leg.lateError } : {}),
    usage: (leg && leg.usage) || null,
  };
}

module.exports = { buildRunStatsEntry };
