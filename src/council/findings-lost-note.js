// src/council/findings-lost-note.js
'use strict';

/**
 * @module council/findings-lost-note
 * #309 round 2 (A1/C1/B1), owner ruling 2026-12-05: a Stage-1 seat whose findings never reach the
 * tally is ANNOUNCED, and the run exits degraded (2).
 *
 * The outcome: the seat's review carried no valid findings block, and every findings repair
 * `run-stages.js :: runStage1` gave it (at most two `-p<N>` solos) failed, or was skipped because
 * `ctx.overBudget()` said `--max-cost` had no room (or, B-CL-29, its pre-launch estimate was refused). The seat ends `conformance: 'unstructured'` with
 * zero findings: its prose still reaches the judges and the chair, but it raises nothing. Before
 * this module nothing said so — no Notice, no `degrades[]` record, no "What was lost" row, exit 0 —
 * and a seat healed by a retry kept its earlier `Recovered: ... nothing was lost` line (the sink is
 * append-only, so that line cannot be withdrawn; this note is its correction). Same for any seat on
 * origin/main; #309 made it likelier (a review healed at double the budget is often itself cut). Since
 * BACKLOG B-CL-22 such a seat's repairs run at that doubled budget on an engine of their own
 * (`findings-repair-engine.js`), or, when that engine is refused, on the run's own engine at its
 * budget, and an attempt whose doubled estimate `--max-cost` refused runs there too (owner ruling
 * 2026-12-06, PR #314); the note says which, per attempt (`place`, below).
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
// B-CL-29: a repair the pre-launch estimate refused (`sidecar/fanout.js` mints BUDGET_EXCEEDED; the
// per-$/Mtok cap shares the code but already passed these models at Stage 1) ran nothing.
const COST_REFUSED = 'was refused before launch: --max-cost had no room for its estimate';
const refusedOf = (t) => !t.leg && t.code === 'BUDGET_EXCEEDED';
// B-CL-22: why a length-healed seat's repairs fell back to the run's own engine.
// The two-attempt header, by how many of the two actually launched (the other was refused before
// launch). Named mutant "MIXEDREADSFAILED": map 1 to the 2 header.
const TWO_HEADER = { 0: 'neither findings repair ran', 1: 'one findings repair failed and the other was refused before launch',
  2: 'both findings repairs failed' };
const FALLBACK_WHY = { 'engine-failed': 'did not start', 'engine-unverified': 'could not be verified' };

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

const engineHandle = (ctx) => (typeof ctx.engineServer === 'function' ? ctx.engineServer() : null);

/**
 * One repair attempt: its prose (bounded) and its raw record.
 * @param {{waveId: string, leg: ?object, code?: ?string}} t
 * @param {?number} [both] the doubled budget, when this attempt was refused there AND at the run's own
 */
function attemptOf(t, both = null) {
  const { waveId, leg } = t;
  // Named mutant "REFUSEDASNOLEG": delete this arm (a cost refusal reads "returned no leg").
  if (refusedOf(t)) {
    // Named mutant "BOTHUNNAMED": drop the `both` suffix (a refused cost fallback reads as one refusal).
    const at = both ? `, at ${both} output tokens or at the run's own budget` : '';
    return { prose: `${waveId} ${COST_REFUSED}${at}`, raw: { waveId, status: null, reason: null, refused: 'max-cost' } };
  }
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
 * heal names the budgets its launches were STARTED with (requested; the engine may clamp either,
 * #309 G2), never a guessed number: the retry's (`retry.lengthRecovered.budget`) and where the
 * repairs ran (`place`, from `findings-repair-engine.js :: placeOf`): on the repair engine at that
 * same budget, or on the run's shared engine at its budget in force (`ctx.engineServer()`, read as
 * the length pass reads it; "the run's own budget" when unknown), with the reason it fell back.
 * B-CL-30: when no repair launched (`ran === 0`) it says so and records no repair budget.
 * Owner ruling 2026-12-06 (PR #314): a repair whose doubled estimate --max-cost refused ran on the
 * run's own engine instead (`place.costFallback`); the clause names which attempts ran where, and
 * `repairOutputBudget` is set only when every attempt that ran shares one budget (per attempt it
 * is in `data.repairs[].outputBudget`).
 * @param {object} ctx @param {object} m @param {object} retry
 * @param {string[]} ranIds waveIds of the repairs actually launched @param {?object} place
 */
function healOf(ctx, m, retry, ranIds, place) {
  const ran = ranIds.length;
  const lr = retry && retry.lengthRecovered;
  if (lr && Array.isArray(lr.legs) && lr.legs.includes(m.leg)) { // named mutant "LENGTHHEALBLIND": delete this arm
    const tail = 'so the earlier Recovered line for this seat no longer holds';
    const data = { healedOn: m.leg.waveId || null, outputBudget: lr.budget };
    if (ran === 0) { // named mutant "NOREPAIRRAN": delete this arm
      return { clause: `; its review was retried with ${lr.budget} output tokens requested and no findings repair ran, ${tail}`, data };
    }
    const its = ran === 1 ? 'its repair' : 'its repairs';
    const cf = (place && place.costFallback) || {};
    const fellBack = ranIds.filter((id) => cf[id]);
    if (place && place.budget && fellBack.length) { // named mutant "COSTPLACEBLIND": delete this arm
      const inForce = budgetInForce(engineHandle(ctx));
      const at = inForce === null ? "at the run's own budget" : `on the run's own engine, started at ${inForce}`;
      const doubled = ranIds.filter((id) => !cf[id]);
      const because = `because --max-cost had no room for ${fellBack.length === 1 ? 'its' : 'their'} estimate at ${lr.budget}`;
      return doubled.length === 0
        ? { clause: `; its review was retried with ${lr.budget} output tokens requested and ${its} ran ${at}, ${because}, ${tail}`,
          data: { ...data, repairOutputBudget: inForce } }
        : { clause: `; its review was retried with ${lr.budget} output tokens requested; ${doubled.join(' and ')} ran at that budget on an engine started at it, `
          + `and ${fellBack.join(' and ')} ran ${at}, ${because}, ${tail}`, data };
    }
    if (place && place.budget) {
      return { clause: `; its review was retried and ${its} ran with ${lr.budget} output tokens requested, on an engine started at that budget, ${tail}`,
        data: { ...data, repairOutputBudget: place.budget } };
    }
    const repairBudget = budgetInForce(engineHandle(ctx));
    // Named mutant "REPAIRBUDGETGUESS": always the number arm (prints "null" for an unknown budget).
    const at = repairBudget === null ? "at the run's own budget" : `on the run's own engine, started at ${repairBudget}`;
    const refused = (place && place.refused) || 'no-engine';
    // Named mutant "FALLBACKUNBOUNDED": interpolate `place.detail` raw (engine text, unbounded, in prose).
    const why = FALLBACK_WHY[refused]
      ? `the repair engine at ${lr.budget} ${FALLBACK_WHY[refused]}: ${place.detail ? boundReason(place.detail) : 'no detail was given'}`
      : `no repair engine at ${lr.budget} was available`;
    return { clause: `; its review was retried with ${lr.budget} output tokens requested and ${its} ran ${at}, because ${why}, ${tail}`,
      data: { ...data, repairOutputBudget: repairBudget, repairEngineRefused: refused,
        ...(place && place.detail ? { repairEngineDetail: place.detail } : {}) } };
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
 * An entry the pre-launch estimate refused (B-CL-29) is a cost skip too: nothing ran.
 * @param {object} ctx run-stages.js's ctx (`engineServer` optional)
 * @param {{m: object, tried: Array<{waveId: string, leg: ?object, code?: ?string}>, retry: object,
 *   place?: ?object}} p `place`: findings-repair-engine.js :: placeOf for this seat
 * @returns {object} a degrade-sink input
 */
function findingsLostNote(ctx, { m, tried, retry, place = null }) {
  const seat = (m.seat && m.seat.id) || m.modelInput;
  const cf = (place && place.costFallback) || {};
  const lrBudget = retry && retry.lengthRecovered ? retry.lengthRecovered.budget : null;
  const attempts = tried.map((t) => attemptOf(t, cf[t.waveId] === 'here' ? lrBudget : null));
  if (Object.keys(cf).length) { // per-attempt budgets: the attempts ran at different ones (named mutant "PERATTEMPTDROPPED")
    const inForce = budgetInForce(engineHandle(ctx));
    tried.forEach((t, i) => { if (!refusedOf(t)) { Object.assign(attempts[i].raw, cf[t.waveId] ? { outputBudget: inForce, costFallback: true } : { outputBudget: lrBudget }); } });
  }
  const refusedAny = tried.some(refusedOf);
  const ran = tried.filter((t) => !refusedOf(t)).length;
  const short = tried.length < 2; // named mutant "SKIPINVERTED": `<= 2` (a two-attempt failure reads as skipped)
  const skipped = short || refusedAny; // named mutant "REFUSEDNOLEVER": drop `|| refusedAny`
  const repairs = attempts.length === 0 ? `its findings repair was ${COST_SKIP}`
    : attempts.length === 1
      ? `its findings repair ${attempts[0].prose}${short ? `, and the second was ${COST_SKIP}` : ''}`
      : `${TWO_HEADER[ran]}: ${attempts.map((a) => a.prose).join('; ')}`;
  const heal = healOf(ctx, m, retry, tried.filter((t) => !refusedOf(t)).map((t) => t.waveId), place);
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
