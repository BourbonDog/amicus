/**
 * One call's budget for what amicus takes from wave records on disk (a record's `legs` is a file's word):
 * a status, abort or read call inspects at most MAX_WAVES wave records and takes at most legCap() leg ids
 * in TOTAL across them, so the work it does and the payload it returns are bounded however many waves
 * run.json names and however many legs a record lists. Past either bound `cut` is set and the caller
 * says so (`legsCut: true`, or a sentence for the terminal).
 *
 * legCap() is 256, or the fan-out cap when AMICUS_FANOUT_MAX_LEGS sets it higher
 * (sidecar/fanout-validate.js :: maxFanoutLegs: a wave amicus launches under that setting lists no more
 * legs than that). MAX_WAVES is 64: no documented limit on sub-waves per stage exists to derive it from.
 * An ABORT or a --retry-failed is not bounded by legCap(): it acts on every leg a wave lists, up to
 * ACTION_CEILING (no documented maximum of AMICUS_FANOUT_MAX_LEGS exists, so 4096), and on at most MAX_WAVES
 * sub-waves of a council run; above either it refuses the whole operation before changing anything
 * (actionLegs, ceilingSentence, wavesSentence). The list it then returns is cut at legCap() (reportList).
 * Leaf module: ../sidecar/fanout-validate only lazily.
 */
'use strict';

/** At most this many wave records are inspected in one call. */
const MAX_WAVES = 64;

/** At most this many leg ids are taken from wave records in one call: 256, or the fan-out cap if higher. */
function legCap() { return Math.max(256, require('../sidecar/fanout-validate').maxFanoutLegs()); }

/**
 * A fresh budget for one call.
 * @returns {{cut: boolean, cap: number, wave: () => boolean, legs: (ids: unknown) => string[]}}
 *   `wave()`: may one more wave record be inspected (false, and `cut`, past MAX_WAVES);
 *   `legs(ids)`: the ids that still fit (a non-array is none), `cut` set when some did not.
 */
function legBudget() {
  const cap = legCap();
  let legsLeft = cap; let wavesLeft = MAX_WAVES;
  const b = { cut: false, cap };
  b.wave = () => {
    if (wavesLeft <= 0) { b.cut = true; return false; }
    wavesLeft -= 1;
    return true;
  };
  b.legs = (ids) => {
    const list = Array.isArray(ids) ? ids : [];
    if (list.length > legsLeft) { b.cut = true; }
    const take = list.slice(0, legsLeft);
    legsLeft -= take.length;
    return take;
  };
  return b;
}

/** An abort or a retry acts on at most this many legs; above it the operation is refused, nothing changed. */
const ACTION_CEILING = 4096;

/** Every leg id an abort or a retry acts on, or null when the record lists more than ACTION_CEILING (refuse). */
function actionLegs(ids) {
  const list = Array.isArray(ids) ? ids : [];
  return list.length > ACTION_CEILING ? null : list;
}

/** A list an abort returns: at most legCap() entries; `cut` and the true `count` when it held more. */
function reportList(list) {
  const cap = legCap();
  return list.length > cap ? { list: list.slice(0, cap), cut: true, count: list.length } : { list, cut: false, count: list.length };
}

/** The refusal for a wave record over ACTION_CEILING. */
function ceilingSentence() {
  return `The wave record lists more legs than amicus acts on in one abort or retry (${ACTION_CEILING}); nothing was changed. `
    + 'Abort or retry its legs by their own ids.';
}

/** The refusal for a council run over MAX_WAVES sub-waves. */
function wavesSentence() {
  return `The run lists more sub-waves than amicus acts on in one abort (${MAX_WAVES}); nothing was changed. Abort its waves by their own ids.`;
}

module.exports = {
  legBudget, legCap, MAX_WAVES, ACTION_CEILING, actionLegs, reportList, ceilingSentence, wavesSentence,
};
