// src/council/findings-lost-note.js
'use strict';

/**
 * @module council/findings-lost-note
 * #309 round 2 (A1/C1/B1), owner ruling 2026-12-05: a Stage-1 seat whose findings never reach the
 * tally is ANNOUNCED, and the run exits degraded (2).
 *
 * The outcome: the seat's review carried no valid findings block, and every findings repair
 * `run-stages.js :: runStage1` gave it (at most two `-p<N>` solos) failed, or was skipped because
 * `ctx.overBudget()` said `--max-cost` had no room. The seat ends `conformance: 'unstructured'` with
 * zero findings: its prose still reaches the judges and the chair, but it raises nothing. Before
 * this module nothing said so — no Notice, no `degrades[]` record, no "What was lost" row, exit 0 —
 * and a seat healed by a retry kept its earlier `Recovered: ... nothing was lost` line (the sink is
 * append-only, so that line cannot be withdrawn; this note is its correction). Same for any seat on
 * origin/main; #309 made it likelier (a review healed at double the budget is often itself cut, and
 * its repair rides the run's shared engine at the ORIGINAL budget: BACKLOG B-CL-22).
 *
 * ONE note per such seat: channel `findings-lost`, kind 'degrade' (run-degrade.js flips `degraded`
 * on that kind alone, which is what moves the exit code). It is NOT a lost seat — its review was
 * read — so `verdict-seat-loss.js`'s allowlist (dead-leg, dead-wave, gated seat-unbound) never
 * counts it, and `seatsReviewed` still counts it reviewed: the note is the record (a new census
 * field would change the verdict schema and the CI title). Not covered, each already announced or
 * not a loss: a repair that SUCCEEDED (`findingsUnverified`, the `unverified-repair` row), a refused
 * repair (`repairRefused`, the `repair-refused` row and `seatsReviewed.refused`), a dead seat (its
 * dead-leg note), a valid block (no repair ran). The caller decides that: it calls here only where
 * its repair loop ended with the findings still invalid, which a refused repair never does (its
 * repair validated; the count check refuses it afterwards).
 *
 * Provider text in the prose is bounded by `run-retry-notes.js :: boundReason`, as every
 * neighbouring note's is; `data` carries the raw values.
 */

const { validateFindings } = require('./findings');
const { isPromotedLeg } = require('./promoted');
const { boundReason } = require('./run-retry-notes');
const { budgetInForce } = require('./run-retry-length');
const { OUTPUT_LENGTH_PREFIX } = require('../utils/output-length');

// The two levers a repair's own death can name — spelled as the notes that already name them do
// (output-truncated-note.js and the OUTPUT_LENGTH reason; run-chair.js's cost-ceiling remedy).
const BUDGET_LEVER = 'raise outputBudget in config.json or lower the reasoning effort (docs/configuration.md, Output budget)';
const COST_LEVER = 'raise --max-cost';
const COST_SKIP = 'skipped: --max-cost had no room';

/** The distinct validation codes of a text's findings block, in order. */
function codesOf(text) {
  const res = validateFindings(typeof text === 'string' ? text : '');
  return [...new Set((res.errors || []).map((e) => (e && e.code) || 'INVALID'))];
}

/** Did this repair leg die of its output reservation? */
function diedOfLength(leg) {
  return !!leg && (leg.finish === 'length'
    || (typeof leg.error === 'string' && leg.error.startsWith(OUTPUT_LENGTH_PREFIX)));
}

/**
 * One repair attempt: its prose (bounded) and its raw record.
 * @param {{waveId: string, leg: ?object}} t
 */
function attemptOf({ waveId, leg }) {
  if (!leg) { return { prose: `${waveId} returned no leg`, raw: { waveId, status: null, reason: null } }; }
  const finish = leg.finish === 'length' ? " (finish 'length')" : '';
  const raw = { waveId, status: leg.status || null, ...(leg.finish ? { finish: leg.finish } : {}), reason: leg.error || null };
  if (isPromotedLeg(leg)) {
    return { prose: `${waveId} ended '${leg.status}'${finish} and answered only in its reasoning channel`, raw };
  }
  if (leg.status !== 'complete') {
    return { prose: `${waveId} ended '${leg.status}'${finish}${leg.error ? `: ${boundReason(leg.error)}` : ''}`, raw };
  }
  const codes = codesOf(leg.summary);
  return { prose: `${waveId} ended 'complete'${finish} but its findings block did not validate (${codes.join(', ')})`,
    raw: { ...raw, findingsErrors: codes } };
}

/**
 * The heal clause and its data, when the seat's review came from a retry in this run. A length
 * heal names both budgets, each the one an engine was STARTED with: the retry's (`retry.lengthRecovered.budget`) and the one its repair rode
 * — the run's shared engine's budget in force (`ctx.engineServer()`, read as the length pass reads
 * it), or "the run's own budget" when that is not known. Never a guessed number.
 */
function healOf(ctx, m, retry) {
  const lr = retry && retry.lengthRecovered;
  if (lr && Array.isArray(lr.legs) && lr.legs.includes(m.leg)) { // named mutant "LENGTHHEALBLIND": delete this arm
    const handle = typeof ctx.engineServer === 'function' ? ctx.engineServer() : null;
    const repairBudget = budgetInForce(handle);
    // Named mutant "REPAIRBUDGETGUESS": always the number arm (prints "null" for an unknown budget).
    // Both figures are budgets an engine was STARTED with (requested); the engine may clamp either (#309 G2).
    const at = repairBudget === null ? "at the run's own budget" : `on the run's own engine, started at ${repairBudget}`;
    return { clause: `; its review was retried with ${lr.budget} output tokens requested and its repair ran ${at}, `
      + 'so the earlier Recovered line for this seat no longer holds',
    data: { healedOn: m.leg.waveId || null, outputBudget: lr.budget, repairOutputBudget: repairBudget } };
  }
  if (retry && Array.isArray(retry.recoveredLegs) && retry.recoveredLegs.includes(m.leg)) {
    return { clause: '; the seat had been healed by its retry, so the earlier Recovered line for it no longer holds',
      data: { healedOn: m.leg.waveId || null } };
  }
  return { clause: '', data: {} };
}

/**
 * The note for one seat. `tried` is every `-p<N>` launch the loop made for it, in order; fewer than
 * two means the loop stopped on `ctx.overBudget()` (its only other exit with the findings invalid).
 * @param {object} ctx run-stages.js's ctx (`engineServer` optional)
 * @param {{m: object, tried: Array<{waveId: string, leg: ?object}>, retry: object}} p
 * @returns {object} a degrade-sink input
 */
function findingsLostNote(ctx, { m, tried, retry }) {
  const seat = (m.seat && m.seat.id) || m.modelInput;
  const attempts = tried.map(attemptOf);
  const skipped = tried.length < 2; // named mutant "SKIPINVERTED": `<= 2` (a two-attempt failure reads as skipped)
  const repairs = attempts.length === 0 ? `its findings repair was ${COST_SKIP}`
    : attempts.length === 1
      ? `its findings repair ${attempts[0].prose}${skipped ? `, and the second was ${COST_SKIP}` : ''}`
      : `both findings repairs failed: ${attempts.map((a) => a.prose).join('; ')}`;
  const heal = healOf(ctx, m, retry);
  // Named mutant "LEVERDROPPED": drop the BUDGET_LEVER entry (a repair that died OUTPUT_LENGTH names no lever).
  const levers = [...(tried.some((t) => diedOfLength(t.leg)) ? [BUDGET_LEVER] : []), ...(skipped ? [COST_LEVER] : [])];
  return {
    channel: 'findings-lost', kind: 'degrade',
    what: `seat ${seat}'s findings did not reach the tally`,
    why: `its review's findings block did not validate (${codesOf(m.text).join(', ')}) and ${repairs}${heal.clause}`,
    effect: "its review was read by the judges and the chair, but none of its findings were tallied: the tiers and the verdict rest on the other seats' findings; "
      + 'the seat still counts as reviewed, and the run will exit degraded (2)',
    ...(levers.length ? { remedy: levers.join(', or ') } : {}),
    data: { seat, repairWaveIds: tried.map((t) => t.waveId), repairs: attempts.map((a) => a.raw),
      skipped: skipped ? 'max-cost' : null, ...heal.data },
  };
}

/** Emit it (the caller's one-line hook). Named mutant "LOSTSILENT": make this a no-op. */
function noteFindingsLost(ctx, p) { ctx.degrade.note(findingsLostNote(ctx, p)); }

module.exports = { findingsLostNote, noteFindingsLost };
