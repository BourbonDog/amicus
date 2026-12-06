'use strict';

/**
 * @module council/output-truncated-note
 * The `output-truncated` info note (#218 PR 3) for a Stage-1 review that reached the packet but was
 * cut at its output reservation. Moved out of `run-retry-notes.js` (#309 follow-up): it is not a
 * retry note, and that module, at the 300-line gate, needed the room. Byte-identical to the
 * function it replaces. One require, `./promoted`, a leaf.
 */
const { reportedTokens } = require('./promoted');

/**
 * #218 PR 3: a review that reached the packet but was cut at the reservation.
 * `kind: 'info'` -- announced, never a loss (utils/degrade.js on the channel). Both token guards
 * below are promoted.js's: `token usage not reported` when a count is not a non-negative integer
 * (#257 R-X44(b)), or when NO count in the record is positive (R-X44(c) — a length stop spent
 * tokens, so an all-zero record is an absence of observation, not a measurement).
 * @param {string} seat the alias every note renders — `materializeReviews` has
 *   already resolved it (`leg.modelInput || leg.model`), so the caller passes
 *   `m.modelInput` as-is
 * @param {object} leg the leg run document (finish === 'length')
 */
function truncatedReviewNote(seat, leg) {
  const t = (leg.usage && leg.usage.tokens) || {}; const reported = reportedTokens(t);
  const n = (v) => (reported && Number.isInteger(v) && v >= 0 ? v : null); const r = n(t.reasoning), o = n(t.output);
  return { kind: 'info', channel: 'output-truncated',
    what: `seat ${seat}'s review was cut at its output reservation`,
    why: `the provider stopped for length (finish 'length')${r === null || o === null ? ' — token usage not reported' : ` after ${r} reasoning / ${o} output tokens`}; the review ends where the reservation ended`,
    effect: 'The review is in the packet as far as it got, and its header in the chair packet says it was cut; nothing else changes',
    remedy: 'raise outputBudget in config.json or lower the reasoning effort (docs/configuration.md, Output budget)',
    data: { seat, finish: 'length', reasoningTokens: r, outputTokens: o } };
}

module.exports = { truncatedReviewNote };
