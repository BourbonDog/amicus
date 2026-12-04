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
 * Ids are taken in the record's order, so an abort of a real wave launched under a higher fan-out cap than
 * the aborting process has marks the first legCap() legs and reports the list as cut.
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

/** The terminal sentence for a cut list. */
function cutSentence(cap) {
  return `The wave record lists more legs than amicus reads from one call (${cap}); only those were handled. `
    + 'Abort or read any other leg by its own id.';
}

module.exports = { legBudget, legCap, MAX_WAVES, cutSentence };
