// src/council/unchecked.js
'use strict';

/**
 * @module council/unchecked
 * #307: the one home for the names behind the Unchecked tier. A seat may mark a
 * finding it could not check (`unchecked`, a sentence), a judge may vote
 * `unverifiable`, and the tally counts that vote as `basis.u` and can place a
 * finding in the `Unchecked` tier. Pure leaf: no I/O, no requires.
 *
 * Provider and model text is untrusted: `normalizeUnchecked` is where a seat's
 * sentence enters the system, so it is bounded and stripped of control bytes
 * here, once.
 */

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
 * Control characters (C0, DEL, C1, so ESC included) are removed, except the
 * whitespace ones; every whitespace run collapses to one space, the result is
 * trimmed and cut to the cap.
 * Non-strings, and strings empty after that, are null.
 * @param {*} value
 * @returns {string|null}
 */
function normalizeUnchecked(value) {
  if (typeof value !== 'string') { return null; }
  const text = value.replace(CONTROL_CHARS, '').replace(/\s+/g, ' ').trim().slice(0, MAX_UNCHECKED_CHARS).trim();
  return text === '' ? null : text;
}

module.exports = { UNCHECKED_TIER, UNVERIFIABLE, MAX_UNCHECKED_CHARS, normalizeUnchecked };
