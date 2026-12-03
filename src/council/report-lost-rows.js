// src/council/report-lost-rows.js
'use strict';

/**
 * @module council/report-lost-rows
 * "What was lost" rows the tally already knows (#242, spec §5): one per runStats seat whose
 * findings came from a repair nothing could verify (`findingsUnverified`), one per refused
 * repair (`repairRefused`). Derived at RENDER time from `verdict.runStats` — never written into
 * run.json or verdict.json's `degrades[]`, never handed to the degrade sink — so the run's exit
 * code, its `degraded` state and every on-disk artifact are unchanged, and re-rendering an
 * older verdict.json shows the rows too.
 *
 * A LEAF over utils/degrade: the rows are `makeDegrade` records so both renderers print them
 * through `formatDegrade`, the report's one voice, and their channels sit in DEGRADE_CHANNELS
 * (the degrade-contract drift pin reads this file's `channel:` literals).
 *
 * ⚠️ The wording never says "stub". The flag means exactly what run-stages.js :: runStage1 says:
 * the ORIGINAL response carried no parseable findings block, so nothing could check the repair —
 * true of a vacuous repair and of a good review whose trailing JSON was malformed alike (study
 * run B2: a 19,064-byte review carried it). Both facts are tested with `=== true` / a plain
 * object, matching what tally.js emits; a hand-assembled truthy string is not a flag.
 *
 * `data.seat` is the row's label — verdict-seats-reviewed.js :: seatLabel, shared with the end-of-run
 * stderr line so no row is ever named two ways (council #248 r2, A3).
 *
 * Role and status ARE consulted, through the census's own predicates (verdict-seats-reviewed.js ::
 * isUnverifiedSeat / isRefusedSeat — council #248 round 1, B1/C2/D2): a row renders here exactly
 * when the census counts it, so the report and `seatsReviewed` can never disagree, and the row's
 * "still counts as reviewed" is true of every row it is ever written for. A flagged row that is
 * not a completed bench seat renders nothing — no review happened; a real dead leg has the sink's
 * own dead-leg row. On engine-written records the gate is a no-op (run-launch.js ::
 * materializeReviews drops non-complete legs before any repair runs; run-stages.js :: roleFor and
 * seats.js :: buildSeats mint only bench roles).
 */

const { makeDegrade } = require('../utils/degrade');
// The census's own predicates — one function, two readers, so the report and
// `seatsReviewed` cannot disagree (a leaf that requires nothing; no cycle).
// … and the one seat label every human surface uses (P3-R18).
const { isUnverifiedSeat, isRefusedSeat, seatLabel, isBenchRole } = require('./verdict-seats-reviewed');
const { isLateError, lateErrorText } = require('../utils/late-error'); // N-01
const { safeFragment } = require('../utils/text-sanitize');

function unverifiedRow(r) {
  const seat = seatLabel(r);
  return makeDegrade({
    channel: 'unverified-repair',
    what: `seat ${seat}'s findings came from a repair of a response with no findings block`,
    why: 'nothing verified them',
    effect: 'the tiers they were given rest on the repair alone; the seat still counts as reviewed',
    data: { seat },
  });
}

// The engine's only refusal code today is REPAIR_CHANGED_FINDING_COUNT (run-stages.js); a
// hand-assembled row without one gets "code not recorded", never an invented code (council #248
// r2, C6).
function refusedRow(r) {
  const seat = seatLabel(r);
  const { code: rawCode, detail: rawDetail } = r.repairRefused;
  const code = (typeof rawCode === 'string' && rawCode.trim()) ? rawCode.trim() : null;
  const detail = (typeof rawDetail === 'string' && rawDetail.trim()) ? rawDetail.trim() : 'the repair broke its contract';
  return makeDegrade({
    channel: 'repair-refused',
    what: `seat ${seat}'s repair was refused (${code || 'code not recorded'})`,
    why: detail,
    effect: 'the seat contributed no findings; its review text still reached the judges and it counts as reviewed',
    data: { seat, code },
  });
}

function isPlainObject(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }

/**
 * N-01 (owner decision 2026-12-03): a leg that ended with its text AND an error the engine reported
 * after it. Render-only like the two rows above, so the exit code, `degraded` and `seatsReviewed`
 * never move. Every row carrying the rider renders, whatever its role: the error was observed on
 * that leg. A bench seat that completed and was not promoted is said to count as reviewed, because
 * it does (verdict-seats-reviewed.js :: seatsReviewedOf); a promoted seat's loss has its own row.
 * The quote is re-sanitized here: a verdict.json read back off disk may carry anything.
 */
function lateErrorRow(r, quote) {
  const seat = seatLabel(r);
  const bench = isBenchRole(r.role);
  return makeDegrade({
    channel: 'late-error',
    what: bench
      ? `seat ${seat}'s leg got an error from the engine after its text was produced`
      : `the ${safeFragment(r.role) || 'unknown'} leg for ${seat} got an error from the engine after its text was produced`,
    why: quote,
    effect: lateErrorEffect(r, bench),
    data: { seat, role: typeof r.role === 'string' ? r.role : null },
  });
}

/**
 * Polish round (re-review O1): what happened to the leg's text, true for every row kind. A superseded
 * or chair-attempt leg was replaced or walked past, and a judge / repair / relaunch / revote leg none of
 * whose asks parsed contributed nothing: the run did not use their text. Only a bench seat's counted
 * review (complete, not promoted: seatsReviewedOf) says the seat still counts. Named mutants
 * UNUSEDSAYSKEPT, UNPARSEDSAYSKEPT, COUNTCLAUSEWIDE (tests/council/late-error-notice.test.js).
 */
function lateErrorEffect(r, bench) {
  const unused = "the run did not use its text, which stays in the leg's own record";
  if (r.role === 'superseded' || r.role === 'chair-attempt') { return unused; }
  if (['judge', 'repair', 'relaunch', 'revote'].includes(r.role) && r.conformance === 'unstructured') { return unused; }
  return (bench && r.status === 'complete' && r.promoted !== true)
    ? 'its text was kept as it arrived; the seat still counts as reviewed'
    : 'its text was kept as it arrived';
}

/** The late-error rows alone, in runStats order — the end-of-run stderr lines (run-finish.js). */
function lateErrorRowsOf(runStats) {
  const rows = [];
  for (const r of (Array.isArray(runStats) ? runStats : [])) {
    if (!isPlainObject(r) || !isLateError(r.lateError)) { continue; }
    // formatDegrade adds the sentence's own period; a quote that is only punctuation is no quote.
    const quote = (lateErrorText(r.lateError) || '').replace(/[.\s]+$/, '');
    if (quote) { rows.push(lateErrorRow(r, quote)); }
  }
  return rows;
}

/**
 * @param {*} runStats `verdict.runStats` — any shape: the report's entry points are schema-free
 *   JSON.parse (see report.js :: isSeatSpace), so THIS LEAF yields no rows rather than a throw on a
 *   non-array. That is the leaf's contract only — the cost table (report-cost.js) still throws on a
 *   non-array runStats, pre-existing and untouched here.
 * @returns {Array<object>} frozen makeDegrade records, in runStats order; `[]` when none.
 */
function lostRowsOf(runStats) {
  const rows = [];
  for (const r of (Array.isArray(runStats) ? runStats : [])) {
    if (!isPlainObject(r)) { continue; }
    if (isUnverifiedSeat(r)) { rows.push(unverifiedRow(r)); }
    if (isRefusedSeat(r)) { rows.push(refusedRow(r)); }
    rows.push(...lateErrorRowsOf([r])); // N-01: after the row's other two, in runStats order
  }
  return rows;
}

module.exports = { lostRowsOf, lateErrorRowsOf };
