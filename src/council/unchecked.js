// src/council/unchecked.js
'use strict';

/**
 * @module council/unchecked
 * #307: the one home for the names behind the Unchecked tier. A seat may mark a
 * finding it could not check (`unchecked`, a sentence), a judge may vote
 * `unverifiable`, and the tally counts that vote as `basis.u` and can place a
 * finding in the `Unchecked` tier. Pure: no I/O; its one require is the house ANSI pattern.
 *
 * Provider and model text is untrusted: `normalizeUnchecked` is where a seat's
 * sentence enters the system, so it is bounded and stripped of control bytes
 * here, once. Also the one home for the wording a seat and a judge are shown.
 */

const { ANSI_SEQUENCE } = require('../utils/text-sanitize');

/** The tier name. Not "Unverified": that word already names seat-level facts (seatsReviewed.unverified). */
const UNCHECKED_TIER = 'Unchecked';
/** The judge vote that counts toward `basis.u`. */
const UNVERIFIABLE = 'unverifiable';
/** Cap on a seat's `unchecked` sentence, in characters. */
const MAX_UNCHECKED_CHARS = 300;

// Control characters except tab, LF, VT, FF and CR, which collapse to a space with the other whitespace.
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u0008\u000e-\u001f\u007f-\u009f]/g;

/**
 * A seat's `unchecked` value as a bounded one-line sentence, or null.
 * Whole ANSI escape sequences are removed first (text-sanitize.js :: ANSI_SEQUENCE,
 * so `ESC[31m` leaves no `[31m` behind), then the remaining control characters
 * (C0, DEL, C1) except the whitespace ones; every whitespace run collapses to one space, the result is
 * trimmed and cut to the cap.
 * Non-strings, and strings empty after that, are null.
 * @param {*} value
 * @returns {string|null}
 */
function normalizeUnchecked(value) {
  if (typeof value !== 'string') { return null; }
  const text = value.replace(ANSI_SEQUENCE, '').replace(CONTROL_CHARS, '').replace(/\s+/g, ' ').trim().slice(0, MAX_UNCHECKED_CHARS).trim();
  return text === '' ? null : text;
}

/** The seat-facing rule line, shared by the review and task findings shapes. */
const SEAT_UNCHECKED_RULE = '- "unchecked" — optional. One sentence naming what this claim depends on that you were not shown (a file, a function, a config value). Add it whenever a claim rests on code or facts outside the material; leave it out when you checked the claim against what you can see.';
/** The judge-facing rule, placed straight after the verdict list in the shared judge contract. */
const JUDGE_UNVERIFIABLE_RULE = '  unverifiable = this is a claim of fact and you cannot tell from what you can see whether it is true. Use it instead of agree when you cannot check. neutral = no view, or a matter of taste.';

/**
 * The judge-index / defense-block suffix for a finding its raiser marked
 * unchecked; '' for an unmarked one, so an unmarked finding renders exactly as
 * it did before #307. `f.unchecked` was normalized where it entered
 * (anonymize.js :: toGlobalFindings).
 * @param {{unchecked?: string}} f
 * @returns {string}
 */
function uncheckedIndexSuffix(f) {
  // Named mutant "SUFFIXALWAYS": drop the typeof guard; reddens tests/council/unchecked-briefings.test.js "an unmarked finding's index line is byte-identical to before".
  return f && typeof f.unchecked === 'string' && f.unchecked !== '' ? ` (raiser could not check: ${f.unchecked})` : '';
}

module.exports = {
  UNCHECKED_TIER, UNVERIFIABLE, MAX_UNCHECKED_CHARS, normalizeUnchecked,
  SEAT_UNCHECKED_RULE, JUDGE_UNVERIFIABLE_RULE, uncheckedIndexSuffix,
};
