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

/** Every character this module removes or replaces:
 *  - C0, DEL and C1 (ESC opens every ANSI/OSC sequence), newline and tab included;
 *  - the bidi embedding, override, isolate and mark characters (U+202A-202E, U+2066-2069,
 *    U+200E, U+200F, U+061C);
 *  - the line and paragraph separators U+2028, U+2029 (read as a line break by some consumers);
 *  - the invisible format characters: SOFT HYPHEN U+00AD, MONGOLIAN VOWEL SEPARATOR U+180E,
 *    ZERO WIDTH SPACE U+200B, U+2060-2064 (word joiner, invisible operators), U+206A-206F,
 *    ZERO WIDTH NO-BREAK SPACE U+FEFF, the interlinear annotation characters U+FFF9-FFFB;
 *  - the Unicode tag block U+E0000-E007F (invisible text an agent may still read).
 *  ZERO WIDTH JOINER U+200D and NON-JOINER U+200C are KEPT: names in several scripts and emoji
 *  sequences need them, and they hide no text. Variation selectors are kept too. */
// eslint-disable-next-line no-control-regex, no-misleading-character-class
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\u200e\u200f\u061c\u2028\u2029\u00ad\u180e\u200b\u2060-\u2064\u206a-\u206f\ufeff\ufff9-\ufffb\u{E0000}-\u{E007F}]/u;
/** The subset collapseExcerpt does not itself remove: dropped before it runs. (It turns U+2028 and
 *  U+2029 into a space through its whitespace pass, which is what a line break should become.) */
const INVISIBLE = /[\u00ad\u180e\u200b\u2060-\u2064\u206a-\u206f\ufeff\ufff9-\ufffb\u{E0000}-\u{E007F}]/gu;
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
  return collapseExcerpt(value.replace(INVISIBLE, ''), NO_CAP);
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

/** Every character UNSAFE names, for a global replace. */
const UNSAFE_ALL = new RegExp(UNSAFE.source, 'gu');
const BACKSLASH = String.fromCharCode(92);

/**
 * A serialized JSON document for a terminal: every character UNSAFE names (bidi, invisible, DEL, C1; C0 is left
 * alone: JSON.stringify escapes it inside strings, and outside them it is the layout) is written as its JSON escape (backslash, u, four hex digits per UTF-16 unit). Such a
 * character can only stand inside a JSON string, so the text stays valid JSON and parses back to the same value.
 * @param {string} json
 * @returns {string}
 */
function escapeJsonText(json) {
  return String(json).replace(UNSAFE_ALL, (ch) => (ch.charCodeAt(0) < 0x20 ? ch : Array.from({ length: ch.length },
    (_, i) => `${BACKSLASH}u${ch.charCodeAt(i).toString(16).padStart(4, '0')}`).join('')));
}

/**
 * THE serializer for CLI --json output that can carry text from files (read, list, status, abort, the --follow
 * event lines): JSON.stringify, then escapeJsonText. Valid JSON; parses back to the same value.
 * @param {unknown} value
 * @param {number} [indent]
 * @returns {string}
 */
function terminalJson(value, indent) {
  return escapeJsonText(JSON.stringify(value, null, indent));
}

module.exports = { runText, runTextBlock, sanitizeRunText, escapeJsonText, terminalJson };
