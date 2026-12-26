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
 * Only null/undefined (no error at all) is no rider. The fact that an error arrived is the point,
 * so an error with no usable text is stored as `(no message)` (fix round 1, review M3), never dropped.
 *
 * A non-string engine error (an object where the SDK promises a message string) stores its own
 * `message` / `error.message` / `data.message` (an Error its message, named when the name adds
 * information), else its JSON. A value that cannot be serialized becomes a fixed placeholder,
 * never a throw — the caller sits on the leg's success return.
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
  const out = collapseExcerpt(redactProviderError(rawText(raw)), LATE_ERROR_MAX_CHARS);
  return out ? out : NO_MESSAGE; // named mutant "NOMESSAGEDROPPED" (tests/utils/late-error.test.js)
}

/**
 * Fix round 1 (review M3): what an error that arrived but carries no usable text is stored as. The
 * rider still exists — dropping it would be the silent degrade N-01 removes.
 */
const NO_MESSAGE = '(no message)';
const nonBlank = (v) => (typeof v === 'string' && v.trim() ? v : null);

/**
 * The text of an engine error value, before redaction. Every SDK error type carries a string
 * `data.message` (@opencode-ai/sdk types.gen.d.ts), which the mirror hands over; anything else is
 * defended here: an object's (or an Error's) own `message`, else `error.message`, else `data.message`,
 * prefixed by a `name` that adds information; with no usable message, its `name` and/or status code;
 * else its JSON, where an empty `{}` / `[]` or a blank message-shaped value says nothing.
 */
function rawText(raw) {
  if (typeof raw === 'string') { return raw; }
  if (typeof raw !== 'object') { return String(raw); }
  // Polish round (re-review N1): every property read sits inside the try — a throwing getter must
  // never escape onto the leg's success return (named mutant "GETTERUNGUARDED").
  try {
    const pick = nonBlank(raw.message) || nonBlank(raw.error && raw.error.message) || nonBlank(raw.data && raw.data.message);
    const name = nonBlank(raw.name) && raw.name !== 'Error' ? raw.name : null;
    if (pick) { return name && !pick.includes(name) ? `${name}: ${pick}` : pick; } // named mutant "ERRORSERIALIZED": drop this line
    // Polish round (re-review N2): no usable message — the identifying fields the shapes carry (the
    // SDK's APIError has `data.statusCode`), else the placeholder for a message-shaped value.
    const status = [raw.statusCode, raw.status, raw.data && raw.data.statusCode].find((v) => (typeof v === 'number' && Number.isFinite(v)) || nonBlank(v));
    if (name || status !== undefined) { return [name, status !== undefined ? (name ? `(status ${status})` : `status ${status}`) : null].filter(Boolean).join(' '); } // named mutant "BLANKIGNORESNAME"
    if ([raw, raw.error, raw.data].some((o) => o && typeof o === 'object' && 'message' in o)) { return ''; }
    const json = JSON.stringify(raw);
    return typeof json === 'string' && json !== '{}' && json !== '[]' ? json : '';
  } catch (_e) { return '[unserializable error]'; }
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

/** What `amicus read` and amicus_read say above a failed session's text: a failed resume leaves the earlier run's summary.md. */
const SAVED_TEXT_NOTE = 'The text below was saved before the failure and may be from an earlier run.';

module.exports = { LATE_ERROR_MAX_CHARS, lateErrorText, lateErrorRider, isLateError, lateErrorNote, SAVED_TEXT_NOTE };
