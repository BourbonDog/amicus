'use strict';

/**
 * @module council/doctor-seat-promotion
 * `doctor`'s `seat-promotion` row (#257 r3 C2, owner decision 2026-12-03): warns BEFORE the next
 * council when an alias (plus the model it resolved to) had a seat lost to promotion, that is it
 * answered only in its reasoning channel and the council did not count it as a review, in
 * PROMOTION_LOSS_THRESHOLD of its last PROMOTION_LOSS_WINDOW council runs. It reads the
 * `promoted` field that ledger.js :: buildLedgerRows writes, emit-when-true: a row without it (every
 * row written by 4.16.2 or earlier) counts as not lost, so the ok text claims only what is recorded.
 *
 * "Its last N runs" are the runs in which that (alias, resolvedModel) has a ledger row (a ledger
 * row is a bench membership), newest first by ledger APPEND order, the only recency signal the
 * ledger has: `date` is day-granular and free-form, as ledger-stats.js :: deriveReliability says.
 * A run is a non-empty string `runId`; a row without one is its own run, the rule of
 * ledger-stats.js :: countRuns. A run that wrote no ledger rows (`council tally --no-ledger`, a
 * lens or task run) is not a run here.
 *
 * WARN ONLY: never errors, never throws (a missing, empty, unreadable or partly malformed ledger is
 * `ok`), so `doctor`'s exit code never moves. It needs two council runs recorded after 4.16.2, and a
 * config directory that starts empty on every run (amicus's council-review workflow) has no history.
 * It lives in council/, not utils/: utils/ does not require council/ (utils/output-length.js).
 */
const { readRows } = require('./ledger-stats');
const { reasoningOnlyClause } = require('./promoted');
const { safeFragment } = require('../utils/text-sanitize');

/** Owner decision 2026-12-03 ("Approve #257"): warn when a seat was lost to promotion in 2 of its last 3 runs. */
const PROMOTION_LOSS_THRESHOLD = 2;
const PROMOTION_LOSS_WINDOW = 3;

const ID = 'seat-promotion';
const NAME = 'Reasoning-only seats';
const row = (status, message, hint = null) => ({ id: ID, name: NAME, status, message, hint });

/** The seat's label: the alias, plus the resolved model when the ledger recorded a different one. Bounded: ledger text can be hand-assembled. */
function seatLabel(alias, resolved) {
  return resolved && resolved !== alias ? `${safeFragment(alias)} (${safeFragment(resolved)})` : safeFragment(alias);
}

/**
 * Per seat, its runs in ledger append order (oldest first), each `true` when that run lost it to promotion.
 * @param {Array<object>} rows ledger rows in file order
 * @returns {Map<string, {alias:string, resolved:string, runs:Map<string, boolean>}>}
 */
function runsBySeat(rows) {
  const seats = new Map();
  rows.forEach((r, i) => {
    if (!r || typeof r !== 'object' || Array.isArray(r) || typeof r.model !== 'string' || !r.model) { return; }
    const resolved = typeof r.resolvedModel === 'string' ? r.resolvedModel : '';
    const key = JSON.stringify([r.model, resolved]);
    if (!seats.has(key)) { seats.set(key, { alias: r.model, resolved, runs: new Map() }); }
    const { runs } = seats.get(key);
    const run = typeof r.runId === 'string' && r.runId ? `run:${r.runId}` : `row:${i}`;
    const lost = runs.get(run) === true || r.promoted === true;
    runs.delete(run); // re-insert, so a run's position is that of its LAST row
    runs.set(run, lost);
  });
  return seats;
}

/**
 * @param {{getConfigDir:Function, readLedgerRows?:Function}} d doctor deps; `readLedgerRows` is the test seam
 * @returns {{id:string,name:string,status:string,message:string,hint:?string}}
 */
function evaluateSeatPromotion(d) {
  let rows;
  try {
    rows = typeof d.readLedgerRows === 'function' ? d.readLedgerRows() : readRows(d.getConfigDir());
  } catch (e) {
    return row('ok', `could not read the council ledger (${safeFragment((e && e.code) || 'unreadable')}) — nothing to check`);
  }
  if (!Array.isArray(rows) || rows.length === 0) { return row('ok', 'no council runs on the ledger yet'); }
  const flagged = [];
  for (const { alias, resolved, runs } of runsBySeat(rows).values()) {
    const recent = [...runs.values()].slice(-PROMOTION_LOSS_WINDOW);
    const lost = recent.filter(Boolean).length;
    if (lost >= PROMOTION_LOSS_THRESHOLD) {
      flagged.push(`${seatLabel(alias, resolved)} had a seat lost in ${lost} of its last ${recent.length} council runs${reasoningOnlyClause(true)}`);
    }
  }
  if (flagged.length === 0) { // say only what the ledger RECORDS: an absent field is not evidence (emit-when-true)
    const recorded = rows.some(r => !!r && r.promoted === true);
    return row('ok', recorded ? `no seat recorded as lost to its reasoning channel in ${PROMOTION_LOSS_THRESHOLD} of its last ${PROMOTION_LOSS_WINDOW} council runs`
      : 'no ledger row records a seat lost to its reasoning channel (rows written by 4.16.2 or earlier never do)');
  }
  return row('warn', flagged.join('; '),
    'Re-seat the model — the lever is the seat, not a timeout (docs/troubleshooting.md, "A Seat Answered Only in Its Reasoning Channel")');
}

module.exports = { evaluateSeatPromotion, PROMOTION_LOSS_THRESHOLD, PROMOTION_LOSS_WINDOW };
