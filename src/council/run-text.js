/**
 * A council run's own text, with control and bidi characters removed before it is shown.
 *
 * run.json, a leg's metadata.json and events.jsonl are files in the project tree, so anyone who can
 * write the tree can write them, and their strings reach `amicus status`, `amicus list`,
 * `amicus watch`, amicus_status, amicus_list and the Council Workspace run list. A string holding
 * none of those characters is returned AS IS, the same string, so ordinary output does not change
 * by a byte. One holding any of them goes through the house sanitizer
 * (utils/text-sanitize.js :: collapseExcerpt) with no length cap: escape sequences and bidi controls
 * dropped, every other control character (newline and tab included) turned into a space, one line.
 * Prose is not rewritten, fenced or shortened: only control and bidi characters are in scope.
 */
'use strict';

const { collapseExcerpt } = require('../utils/text-sanitize');

/** Every character collapseExcerpt drops or replaces: C0, DEL and C1 (ESC opens every ANSI/OSC
 *  sequence), and the bidi embedding, override, isolate and mark characters. */
// eslint-disable-next-line no-control-regex
const UNSAFE = /[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩‎‏؜]/;
/** No cap: shortening a field would change ordinary output, which is not this module's business. */
const NO_CAP = Number.MAX_SAFE_INTEGER;
/** A JSON document from a run is never this deep; a deeper value becomes null instead of recursing. */
const MAX_DEPTH = 32;

/**
 * One value: a string with a control or bidi character is sanitized; anything else is returned as is.
 * @param {unknown} value
 * @returns {unknown}
 */
function runText(value) {
  if (typeof value !== 'string' || !UNSAFE.test(value)) { return value; }
  return collapseExcerpt(value, NO_CAP);
}

/**
 * Multi-line text (a chair body): each line through runText, so line breaks stay but no line can
 * carry a control or bidi character. CR LF is read as one break. A line whose only such character
 * is a tab is left as is, so ordinary indented text does not change.
 * @param {unknown} value
 * @returns {unknown}
 */
function runTextBlock(value) {
  if (typeof value !== 'string' || !UNSAFE.test(value.replace(/[\n\t]/g, ''))) { return value; }
  return value.split(/\r?\n/).map((line) => (UNSAFE.test(line.replace(/\t/g, '')) ? runText(line) : line)).join('\n');
}

/**
 * A copy of a JSON-shaped document with every string (keys included) through runText. `runDir` is a
 * path: sanitizing it would silently name another directory, so a `runDir` holding such a character
 * becomes null instead. Values deeper than MAX_DEPTH become null.
 * @param {unknown} doc
 * @param {number} [depth]
 * @returns {unknown}
 */
function sanitizeRunText(doc, depth = 0) {
  if (typeof doc === 'string') { return runText(doc); }
  if (!doc || typeof doc !== 'object') { return doc; }
  if (depth >= MAX_DEPTH) { return null; }
  if (Array.isArray(doc)) { return doc.map((v) => sanitizeRunText(v, depth + 1)); }
  const out = {};
  for (const [k, v] of Object.entries(doc)) {
    const value = k === 'runDir' && typeof v === 'string' && UNSAFE.test(v) ? null : sanitizeRunText(v, depth + 1);
    // defineProperty, not assignment: a key spelled `__proto__` stays an ordinary own property.
    Object.defineProperty(out, runText(k), { value, enumerable: true, writable: true, configurable: true });
  }
  return out;
}

module.exports = { runText, runTextBlock, sanitizeRunText };
