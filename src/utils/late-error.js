/**
 * @module utils/late-error
 * N-01 (owner decision 2026-12-03): an error the engine reported AFTER a leg had produced usable
 * output. Such a leg stays `complete` — `headless.js :: runHeadless`'s F1 rule — and carries the
 * error as one emit-when-set rider, `lateError`, on every record of the leg. This leaf owns the
 * rider's stored form, its one predicate and its one solo/fanout note, so no writer or reader
 * spells them twice.
 *
 * THE STORED FORM: `redactProviderError` FIRST, then `text-sanitize.js :: collapseExcerpt` at
 * LATE_ERROR_MAX_CHARS — one line, no ANSI, bidi or control characters, at most 800 characters
 * with a trailing `…`. Redaction must come first: a cap that cuts a key in half leaves a fragment
 * under the redactor's floor, which is then never redacted (lane sec, 2026-12-03). 800 is the cap
 * the sibling death reasons already use (`council/run-retry-notes.js :: MAX_LEG_ERROR_CHARS`;
 * `utils/` must not require `council/`, so the two are pinned equal in tests/utils/late-error.test.js).
 * A value that is not a non-blank string after all that is no rider at all.
 *
 * A non-string engine error (an object where the SDK promises a message string) is serialized,
 * never dropped: the fact that an error arrived is the point. A value that cannot be serialized
 * becomes a fixed placeholder, never a throw — the caller sits on the leg's success return.
 */

'use strict';

const { redactProviderError } = require('./redact-provider-error');
const { collapseExcerpt } = require('./text-sanitize');

/** The rider's cap: the sibling death reasons' 800 (run-retry-notes.js :: MAX_LEG_ERROR_CHARS). */
const LATE_ERROR_MAX_CHARS = 800;

/**
 * The rider's stored form, or null when there is nothing to store.
 * @param {*} raw the late `sessionError` (or a rider read back off a document)
 * @returns {string|null}
 */
function lateErrorText(raw) {
  if (raw === null || raw === undefined) { return null; }
  let text;
  if (typeof raw === 'string') {
    text = raw;
  } else {
    try { text = JSON.stringify(raw); } catch (_e) { text = '[unserializable error]'; }
  }
  if (typeof text !== 'string') { return null; }
  const out = collapseExcerpt(redactProviderError(text), LATE_ERROR_MAX_CHARS);
  return out ? out : null;
}

/**
 * The spread a leg's success return carries: `{ lateError }` when there is one, else `{}`, so a
 * leg without a late error is byte-identical to one written before N-01.
 * @param {*} raw
 * @returns {{lateError?: string}}
 */
function lateErrorRider(raw) {
  const lateError = lateErrorText(raw);
  return lateError ? { lateError } : {};
}

/** The one predicate every downstream hop uses: a rider is a non-blank string. */
function isLateError(v) {
  return typeof v === 'string' && v.trim().length > 0;
}

/**
 * The ONE note a solo or fanout surface prints beside a leg's text when its record carries a
 * late error. It never calls the text partial or failed: the leg completed, and the text above
 * it is whatever the model produced. The value is re-sanitized here, because a document read
 * back off disk may carry anything. The EMPTY STRING when there is no rider.
 * @param {*} value the record's `lateError`
 * @returns {string}
 */
function lateErrorNote(value) {
  const quote = isLateError(value) ? lateErrorText(value) : null;
  return quote ? `Note: the engine reported an error after this leg's text was produced: ${quote}` : '';
}

module.exports = { LATE_ERROR_MAX_CHARS, lateErrorText, lateErrorRider, isLateError, lateErrorNote };
