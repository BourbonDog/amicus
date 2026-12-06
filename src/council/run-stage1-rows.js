// src/council/run-stage1-rows.js
'use strict';
// Superseded-seat rows + primary-error dead-seat rows (v4.7 D2/E4), moved
// verbatim from run-stages.js:218-267 (v4.8 PR0 size-gate split, zero
// behavior). The code ran inline in runStage1; it is now a function.
// roleFor and seatOf are PARAMETERS, not requires — requiring them back from
// run-stages would recreate the parent-child cycle that file's tail comment
// documents eliminating (v4.4.1 F5).
const { buildRunStatsEntry } = require('./run-assemble');
// The one keyspace. It lives in ./run-retry-keys (v4.8 Phase 2 T-A1), which IS require-free;
// run-retry-group.js re-exports it and requires two leaves of its own — ./run-retry-keys and
// ./promoted (#257; its own header says so at :5-6), each require-free and pinned so by a test —
// plus ./run-retry-gate (D-06), whose one require is ../utils/output-length; no src/utils module
// requires council/, so this closure still cannot re-create the parent-child cycle the header
// above documents eliminating. (v4.9 W3, SI-DUP b: `seatKey` joined this destructure — see keyOf.)
const { seatKey, twinAliases, legLossKey } = require('./run-retry-group');
// v4.8 T-A6 size-gate split: the SUPERSEDED half of these rows moved to
// ./run-stage1-superseded, taking `../utils/degrade` and the default stderr sink with it.
// `degrade` is still a parameter HERE, forwarded unchanged, so a caller that omits it still
// gets that stderr sink — and since council C1 so does one that passes `null` or a `.note`-less
// object, because that module now resolves the sink by testing the method rather than by a
// destructuring default. That module requires exactly the two modules the moved block already
// required from this file — ./run-assemble and ../utils/degrade — so the split adds no import
// edge the tree did not already carry, and the parent-child cycle the header above documents
// eliminating stays eliminated. Re-exported at the foot of this file, which is what gives the
// extraction a second import path to pin function identity across.
const { supersededRows } = require('./run-stage1-superseded');
// D-06: the one spelling of the held death class, for the held-leg row below. A leaf for this
// file: its one require is ../utils/output-length, and nothing under src/utils requires council/.
const { isOutputLengthLoss } = require('./run-retry-gate');

/**
 * Push superseded-seat and primary-error dead-seat rows onto extraRows.
 *
 * v4.8 PR2b Task 8: every alias->leg join below is SEAT-keyed. An alias is not
 * a seat identity: two dead twins used to collapse into ONE dead-seat row, and
 * one twin's first leg could be handed to the other twin as its "final" leg.
 *
 * ⚠️ `seatOf` MUST be the Stage-1 ∪ retry union (run-stages.js's `allSeatOf`).
 * `retry.recoveredLegs` and `retry.stillDeadRetryLegs` are RETRY-wave leg
 * objects that Stage-1's own object-keyed map has never seen, so a Stage-1-only
 * map makes every lookup here return undefined and the whole re-key inert.
 *
 * ⚠️ The row's `model` stays the ALIAS (spec §4.7): a seat id must never appear
 * in a ledger row, because pickFallbackChair launches `top.aliases[0]` and
 * 'deepseek#2' is not routable. Two RUNSTATS rows both reading
 * `model: 'deepseek'` remains the CORRECT outcome for two dead twins — runStats
 * is row-per-launch and both seats were paid for. What changed in v4.8 PR4b is
 * downstream: the ledger now groups by (model, resolvedModel), so the LEDGER row
 * count for two dead twins depends on whether their seats produced a leg at all.
 * Two dead twins whose seats produced NO leg (`finalLeg` null — the srcLegStillDead
 * and missingLegStillDead classes below) share the empty resolved key and collapse
 * into ONE ledger row. Two whose still-dead RETRY legs came back resolved
 * DIFFERENTLY still produce TWO, keyed by executable: retryLegBySeat (below)
 * surfaces a real leg, and buildRunStatsEntry stamps `resolvedModel` from
 * `leg.model` whether that leg succeeded or not. Either way runStats keeps two rows.
 * ⚠️ v4.8 council A1 NARROWED that second sentence: it holds for a twin whose retry leg
 * was IDENTIFIED (the retryLegBySeat path). An UNATTRIBUTED twin's row now takes only a
 * borrowed leg's `usage` and NO `resolvedModel`, so two of those share the empty resolved
 * key and collapse into ONE ledger row — the same outcome as the no-leg classes above.
 * MEASURED against buildLedgerRows, not reasoned: two such rows whose borrowed legs
 * resolved DIFFERENTLY gave 2 ledger rows before and give 1 now; two that resolved the
 * SAME gave 1 either way. Nothing about spend moves — a ledger row carries no cost field
 * at all (`buildLedgerRows`' keys are stats, not usage), and runStats, which IS what the
 * run total is summed from, still keeps two rows carrying both legs' `usage`. What the
 * ledger loses is an executable split that `shift()` assigned by arrival order.
 */
function pushDeadSeatRows({ o, retry, deadLegs0, stillDeadLegs, stillDeadWaves, extraRows,
  roleFor, seatOf, degrade, twins = twinAliases(o.seats) }) {
  // A leg's join key: its bound seat's id, else its alias — the same fallback
  // `run-retry-keys.js :: seatKey` (imported by run-retry.js since v4.8 T-A1, and by
  // this file since v4.9 W3 for the dead-wave slot join below) uses for a roster slot
  // it could not identify, so both sides of every lookup agree. keyOf itself stays
  // hand-written on purpose: its else branch is `l.modelInput || l.model`, a LEG read
  // with no bare alias in scope — a sibling form, not a re-spelling of that rule.
  const keyOf = (leg) => { const s = seatOf.get(leg); return s ? s.id : (leg.modelInput || leg.model); };
  // v4.8 T2.2 ruling R2, the LEG arms' MINT branch: on an alias the roster repeats, an
  // unbound leg's `keyOf` names BOTH twins, so N dead legs collapsed into ONE row.
  // `legLossKey` falls back to the leg's own taskId there — a real per-leg id, not an
  // inferred seat. It is identical to `keyOf` everywhere else, so only the twin case
  // moves. Deliberately NOT used for `supersededKeys` — which since v4.8 T-A6 lives in
  // `run-stage1-superseded.js :: supersededRows` — nor for `retryLegBySeat` below:
  // those join FIRST-attempt legs against RETRY legs, two different leg populations
  // whose taskIds can never match, and minting there would silently drop the
  // superseded row of every twin whose retry healed.
  // v4.8 T-A6 (SI-TWINS): `twins` is the run's ONE `twinAliases`, threaded in — run-stages.js
  // passes `retry.twins`, the very collection `run-retry.js :: retryStage1Losses` minted every
  // `attemptedSeats` key with. The default is for direct callers (several suites hand this
  // function a fixture `retry` with no `twins` at all), and it re-derives from the SAME roster,
  // so it agrees by construction — but only the threaded value agrees by IDENTITY.
  const rowKeyOf = (l) => legLossKey(seatOf.get(l) || null, l.modelInput || l.model, l, twins);

  // v4.7 D2/E4 superseded rows + the T-A5 invariant guard: ./run-stage1-superseded (T-A6 split).
  // Appended HERE, before the dead-seat loop, exactly where the moved loop stood — and handed the
  // SAME `keyOf`/`rowKeyOf` this function built, never a second derivation of either.
  extraRows.push(...supersededRows({ retry, deadLegs0, keyOf, rowKeyOf, degrade }));

  // v4.7 D2/E4 — primary error rows: one per SEAT with NO surviving review
  // (every seat still in stillDeadLegs/stillDeadWaves after retry). E5 amended
  // (Task-4 review, owner-ruled): run-retry.js surfaces the real retry leg
  // (stillDeadRetryLegs), from the ONE branch it exists in —
  // retryLegStillDeadNote, a retry leg that came back unusable. Prefer that
  // REAL leg: status/waveId/usage/duration all real, all from the SAME attempt
  // (no more pairing a retry's waveId with a different attempt's status). The
  // other two dead classes — the retry wave died wholesale (srcLegStillDead),
  // and a partial return that never named this seat (missingLegStillDead) —
  // never get a real leg, so `leg: null` (no phantom waveId: one must never
  // appear without a real billed leg).
  // v4.8 T2.2: a still-dead RETRY leg that named no seat on a twin alias cannot be
  // MATCHED to a row — but it was billed, and dropping it hides the spend that this
  // whole change exists to record. Every unattributed row on that alias is equally
  // dead, so they are handed out one apiece below: the SET of billed legs on the
  // record is exact, and no row claims a seat identity (all carry seat: null).
  // ⚠️ Which row gets which spare is arbitrary in BOTH directions, and stays arbitrary:
  // `shift()` takes the next spare in arrival order, and the rows it feeds are the `!exact`
  // rows of BOTH arms — so a LEG-origin retry leg can be claimed by a WAVE-origin row (a
  // `Symbol('unattributed-seat')` slot below) whose seat produced no leg at all, and two
  // leg-origin rows can swap. v4.8 council A1 bounds what that arbitrariness can SAY: a
  // claimed spare is BILLING ONLY. Its `usage` rides the row, because the run paid for it
  // and dropping it re-opens the spend hole this change exists to close; its `waveId`,
  // `resolvedModel`, `status` and `durationMs` do NOT, because those are one seat's
  // execution and the row is another's — a row that produced no leg would otherwise be
  // emitted with a real attempt's duration and outcome. What remains, disclosed: the SPLIT
  // of a known alias total across its anonymous rows is still arbitrary (row order, not
  // identity). The SET, COUNT and SUM of billed legs are exact, and no row now asserts an
  // execution it cannot own. Pinned by BORROWALL (a row must never differ from the leg-less
  // row by anything but `usage`) — deleting the `usage` line reds the spend half instead.
  const retryLegBySeat = new Map();
  const spareRetryLegs = new Map();   // alias -> still-dead retry legs naming no seat
  for (const leg of retry.stillDeadRetryLegs) {
    const alias = leg.modelInput || leg.model;
    if (seatOf.get(leg) || !twins.has(alias)) { retryLegBySeat.set(keyOf(leg), leg); continue; }
    if (!spareRetryLegs.has(alias)) { spareRetryLegs.set(alias, []); }
    spareRetryLegs.get(alias).push(leg);
  }

  // `exact` says the key names ONE seat; `join` is what the lookups below ask with.
  // D-06: a HELD leg (skipped, and of the class `run-retry-gate.js :: isOutputLengthLoss` names) was
  // never relaunched, so its OWN first leg is its row. Since #309 the length pass relaunches eligible
  // class legs, and "skipped" must mean skipped by BOTH passes: that invariant, and why it holds, is
  // stated once in the `run-retry-gate.js` module docblock ("THE INVARIANT SINCE #309"). It is keyed by the leg itself, never by
  // `rowKeyOf`, so no twin's entry can share its key; and the never-retried fallback below skips
  // held legs, so no twin's row can borrow one either (council round 2). Scope, disclosed: two
  // NON-held taskId-less twins can still collapse onto one row, R2's floor, identical on main.
  const skipped = new Set(retry.skippedDeadLegs || []);
  const isHeld = (l) => skipped.has(l) && isOutputLengthLoss(l);
  const deadSeats = new Map();   // row key -> { seat, alias, exact, join, own }
  for (const l of stillDeadLegs) {
    const seat = seatOf.get(l) || null;
    const alias = l.modelInput || l.model;
    const own = isHeld(l) ? l : null;
    const key = own || rowKeyOf(l);
    deadSeats.set(key, { seat, alias, exact: !!seat || !twins.has(alias), join: key, own });
  }
  for (const w of stillDeadWaves) {
    // `models` and `seats` are narrowed in LOCKSTEP by run-retry.js's
    // reconcile, so index-zipping them is safe here and nowhere else.
    (w.models || []).forEach((alias, i) => {
      const s = (w.seats || [])[i] || null;
      const join = seatKey(s, alias);
      // R2's MARK branch. This arm has no leg to mint from, and `(waveId, i)` is
      // measurably NOT unique — missingSeatDeadWave emits several records under one
      // waveId each with i === 0, and run-retry.js re-indexes when it narrows a
      // partially healed wave — so inventing an id here would silently merge two
      // distinct seats. A Symbol marks the slot instead: it cannot be joined,
      // compared to a seat id, or mistaken for one, and the row it makes attributes
      // nothing. The ANNOUNCEMENT is the wave's own dead-wave note, whose
      // `data.models`/`data.seats` already carry one entry per slot (PR5c), null for
      // the unnamed ones — which is what a reader sees instead of an id.
      const exact = !!s || !twins.has(alias);
      deadSeats.set(exact ? join : Symbol('unattributed-seat'), { seat: s, alias, exact, join });
    });
  }

  for (const [, { seat, alias, exact, join, own }] of deadSeats) {
    // ⚠️ Safe only because `stage1-bind.js :: bindPaddedWave` — which
    // `run-retry-launch.js :: bindRetryWave` calls — DROPS every placeholder bind and keeps
    // placeholder ids unique. Together they guarantee a BOUND still-dead retry leg always
    // resolves `exact` here, never the branch below. Break that conjunction and a bound retry
    // leg's usage is lost silently. Measured unreachable today — see BACKLOG.md's PR #170
    // T2.2 section (the retry-leg-drop finding).
    // ⚠️ Symbol anchors, never bare line numbers. This comment used to name those two
    // guarantees as `(:59)`/`(:53)` into run-retry-launch.js; v4.8 SI-27 moved the block and
    // both went out of range, and `check:citations` stayed GREEN — its CITATION regex
    // requires a `.js` path immediately before `:NNN`, so a bare-paren line ref is invisible
    // to the gate. A green citation gate proves nothing about that form.
    let finalLeg = own || (exact ? retryLegBySeat.get(join) : undefined);
    // v4.8 council A1: claim the spare HERE, and never as `finalLeg`. It is consumed exactly
    // as before — same pool, same `shift()`, same one-apiece hand-out, so the SET of billed
    // legs on the record is unchanged — but it reaches the row through `usage` alone below.
    // Mutually exclusive with the `deadLegs0` fallback: that branch runs only when
    // `attemptedSeats` does NOT hold `join`, which is the condition this one requires.
    const borrowed = !finalLeg && !exact && retry.attemptedSeats.has(join)
      ? (spareRetryLegs.get(alias) || []).shift() || null
      : null;
    if (!finalLeg) {
      // `retry.attemptedSeats` — never a scan of stillDeadNotes. Those notes'
      // `data.seat` is ALIAS-valued by contract, so no twin's seat id could
      // ever match one, and this fallback would re-attach a first-attempt leg
      // to a seat that WAS retried. It is also channel-blind on purpose: a
      // still-dead seat rides `dead-leg`, `dead-wave` OR `seat-unbound`
      // depending on how it was lost, and all three mean "we retried it".
      // ⚠️ v4.8 T2.2: `join` and `attemptedSeats` MUST move in lockstep. run-retry.js
      // adds BOTH spellings (the seat key AND legLossKey's), so a minted row asks a
      // question this Set can answer. Mint here alone and the predicate flips: every
      // retried twin re-acquires its own first-attempt leg — which already has its
      // own `superseded` row above, so that leg's cost lands in runStats twice.
      finalLeg = retry.attemptedSeats.has(join)
        ? null
        : (deadLegs0.find(l => rowKeyOf(l) === join && !isHeld(l)) || null);    // never retried; never a held leg (D-06)
    }
    // Seat-space role (spec §4.5), matching the review push in run-stages.js:
    // the SEAT's own role, NOT roleAt(o.seats, seat.id) — o.seats is absent on
    // the buildSeats fallback path while the seat is not, so roleAt's unknown-id
    // 'seat' collapses every critic/lens role. Unidentified seats keep the shim.
    // v4.8 PR4c §3.1: `seat` is the seat OBJECT (buildRunStatsEntry compares
    // its id to its own alias) — never `seat.id`, which would make both sides
    // of that comparison undefined and the stamp silently inert. Null here is an
    // orphaned seat: since v4.8 T2.2 two orphaned twins that BOTH reach this loop get
    // TWO rows (they are two seats the run paid for), each carrying no seat at all.
    // ⚠️ Scoped on purpose — this function emits one row per still-dead input it is GIVEN, and
    // cannot emit a row for a seat that never arrives. When a retry wave returned FEWER legs than
    // it launched, `run-retry.js`'s alias-granular `launched` reconcile passed only ONE of two
    // unattributable twins, so the run showed one row. v4.8 T-A4 closed that half in the PRODUCER:
    // it emits `max(slots, 1) - seen` notes now, so both twins arrive here. Nothing here changed.
    const row = buildRunStatsEntry({ leg: finalLeg, model: alias, seat,
      role: seat ? seat.role : roleFor(o, alias), wasChair: false });
    // Overwrite rather than synthesize a leg: `buildRunStatsEntry({leg: null})` is the ONE
    // definition of "a dead seat with nothing to report", so a borrowed row is that row plus
    // one field, and it stays that way if the leg-less defaults ever change. A synthetic
    // `{usage, status}` stub would fork them silently — and a bare `{usage}` stub is worse,
    // because `leg ? leg.status : 'error'` would then stamp `status: undefined`.
    if (borrowed) { row.usage = borrowed.usage || null; }
    extraRows.push(row);
  }
}

module.exports = { pushDeadSeatRows, supersededRows };
