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

const { ANSI_SEQUENCE, BIDI_CONTROL } = require('../utils/text-sanitize');

/** The tier name. Not "Unverified": that word already names seat-level facts (seatsReviewed.unverified). */
const UNCHECKED_TIER = 'Unchecked';
/** The judge vote that counts toward `basis.u`. */
const UNVERIFIABLE = 'unverifiable';
/** Cap on a seat's `unchecked` sentence, in characters. */
const MAX_UNCHECKED_CHARS = 300;

// Control characters except tab, LF, VT, FF and CR, which collapse to a space with the other whitespace.
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u0008\u000e-\u001f\u007f-\u009f]/g;

// Zero-width characters (space, non-joiner, joiner, word joiner, byte-order mark): invisible, so a
// payload can hide in them. text-sanitize.js :: BIDI_CONTROL does not cover them, so they sit here.
const ZERO_WIDTH = /[\u200b-\u200d\u2060\ufeff]/g;

/**
 * A seat's `unchecked` value as a bounded one-line sentence, or null.
 * First text-sanitize.js :: ANSI_SEQUENCE is removed (CSI, OSC and bare two-character
 * escapes, so `ESC[31m` leaves no `[31m` behind; an escape the pattern does not match
 * loses its ESC byte below and the rest stays as text), then the Unicode bidirectional
 * controls (text-sanitize.js :: BIDI_CONTROL) and the zero-width characters, then the
 * remaining control characters (C0, DEL, C1) except the whitespace ones; every
 * whitespace run collapses to one space, the result is trimmed and cut to the cap.
 * Non-strings, and strings empty after that, are null.
 * @param {*} value
 * @returns {string|null}
 */
function normalizeUnchecked(value) {
  if (typeof value !== 'string') { return null; }
  const text = value.replace(ANSI_SEQUENCE, '').replace(BIDI_CONTROL, '').replace(ZERO_WIDTH, '').replace(CONTROL_CHARS, '').replace(/\s+/g, ' ').trim().slice(0, MAX_UNCHECKED_CHARS).trim();
  return text === '' ? null : text;
}

/** The seat-facing rule line, shared by the review and task findings shapes. */
const SEAT_UNCHECKED_RULE = '- "unchecked" — optional. Use it only when the claim would be false if something you were not shown turned out differently, and name that thing in one sentence (a file, a function, a config value). Do not use it for assumptions about how an attack would be carried out, for details that do not change whether the claim is true, or for a claim you checked against what you can see.';
/** The judge-facing rule, placed straight after the verdict list in the shared judge contract. */
const JUDGE_UNVERIFIABLE_RULE = '  unverifiable = the claim depends on something you have not been shown, so you cannot tell whether it is true. When what you were given lets you check the claim, check it and vote agree or dispute. neutral = no view, or a matter of taste.';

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
  // Normalized here too (idempotent), so no caller can print raw text: one line, whatever it is handed.
  const text = normalizeUnchecked(f && f.unchecked);
  return text === null ? '' : ` (raiser could not check: ${text})`;
}

/**
 * The chair-packet paragraph for a run that has at least one Unchecked finding.
 * One rule, two scales: the review chair's non-top verdicts and the task chair's
 * non-top answers are spelled out here as literals (src/council/briefings-chair.js ::
 * CHAIR_VERDICT_VALUES; the task rule names the top answer, CHAIR_ANSWER_VALUES[0] in
 * briefings-chair-task.js), because
 * requiring either module from here would close a cycle; the drift pin is
 * tests/council/chair-packet-unchecked.test.js.
 */
const CHAIR_UNCHECKED_RULE = 'Unchecked findings are claims the council could not check against what it was shown. You may name one as "check before merge". Do not rest "Fix these first" or "Fundamental rethink" on Unchecked findings alone.';
const TASK_CHAIR_UNCHECKED_RULE = 'Unchecked claims are claims the council could not check against what it was shown. You may name one as "check before relying on it". Do not call the answer "Converged" on Unchecked claims alone.';

/** How many findings the tier counts place in Unchecked (0 for an absent or malformed key). */
function uncheckedCount(tierCounts) {
  const n = tierCounts && tierCounts[UNCHECKED_TIER];
  return typeof n === 'number' && n >= 1 ? n : 0;
}

/**
 * What the Unchecked row of a summary table prints: the declared count, or (for a hand-written verdict
 * with an Unchecked finding but no count) the number of such findings; 0 means no row and no section.
 * @param {object} tierCounts
 * @param {Array<{tier?: string}>} findings
 * @returns {number}
 */
function uncheckedRowCount(tierCounts, findings) {
  const n = uncheckedCount(tierCounts);
  if (n >= 1) { return n; }
  return Array.isArray(findings) ? findings.filter(f => f && f.tier === UNCHECKED_TIER).length : 0;
}

/**
 * The chair paragraph for a run, or null when no finding is Unchecked, so the
 * packet of a run without one stays byte-identical to before #307. When the
 * tallied findings are handed over, the paragraph also names which ones are
 * Unchecked, each followed by the raiser's note when it left one.
 * @param {object} tierCounts
 * @param {?string} intent 'task' selects the task scale's wording
 * @param {Array<object>} [findings] the tallied findings (id, tier, unchecked)
 * @returns {?string}
 */
function chairUncheckedRule(tierCounts, intent, findings) {
  // Named mutant "CHAIRRULEALWAYS": return the rule whatever the count; reddens tests/council/chair-packet-unchecked.test.js "a run with no Unchecked finding has the packet it had before".
  if (uncheckedCount(tierCounts) === 0) { return null; }
  const task = intent === 'task';
  const rule = task ? TASK_CHAIR_UNCHECKED_RULE : CHAIR_UNCHECKED_RULE;
  // Named mutant "CHAIRUNCHECKEDIDSALWAYS": list every finding id, not only the Unchecked ones; reddens tests/council/chair-packet-unchecked.test.js "names the Unchecked findings and only those".
  const named = (findings || [])
    .filter(f => f && f.id && f.tier === UNCHECKED_TIER)
    .map(f => `${f.id}${uncheckedIndexSuffix(f)}`);
  if (named.length === 0) { return rule; }
  return `${rule} Unchecked ${task ? 'claims' : 'findings'} in this run: ${named.join(', ')}.`;
}

/** ' · Unchecked N' for a tier line that already ends in the four old tiers; '' when N is 0. */
function uncheckedTierSuffix(tierCounts) {
  // Named mutant "FOLDUNCHECKEDALWAYS": return ` · Unchecked ${uncheckedCount(tierCounts)}` unconditionally; reddens tests/workspace/fold-format.test.js "the tier line is unchanged without an Unchecked finding".
  const n = uncheckedCount(tierCounts);
  return n >= 1 ? ` · Unchecked ${n}` : '';
}

/** The basis as a/d/n, plus /uN only when the finding drew an unverifiable vote. */
function basisText(basis) {
  const b = basis || {};
  return `a${b.a || 0}/d${b.d || 0}/n${b.n || 0}${b.u >= 1 ? `/u${b.u}` : ''}`; // a missing count reads 0, never 'undefined'
}

/** The report model's optional field: {unchecked} for a finding carrying a usable sentence, else {}. */
function uncheckedField(f) {
  const text = normalizeUnchecked(f && f.unchecked);
  return text === null ? {} : { unchecked: text };
}

/** The label of a finding's note: 'Could not check' in the Unchecked tier, the raiser's own words about the past in any other. */
const UNCHECKED_NOTE_LABEL = 'Could not check';
const LIFTED_NOTE_LABEL = "Raiser's note (could not check at the time)";
/** @param {?string} tier */
function uncheckedNoteLabel(tier) { return typeof tier === 'string' && tier !== UNCHECKED_TIER ? LIFTED_NOTE_LABEL : UNCHECKED_NOTE_LABEL; } // no tier named: the label it always had

/**
 * The note line for a finding with a mark, else null. In the Unchecked tier it reads `Could not check: <text>`;
 * under any other named tier (a mark two peers lifted, or one a dispute kept out of Unchecked) it reads
 * `Raiser's note (could not check at the time): <text>`. Re-normalized: a verdict.json can be hand-written.
 */
function uncheckedLine(f) {
  const text = normalizeUnchecked(f && f.unchecked);
  return text === null ? null : `${uncheckedNoteLabel(f.tier)}: ${text}`;
}

/**
 * The same line for report.md: the label stays Markdown, the note is model text, so it is a code span (links,
 * images, emphasis and inline HTML in it cannot render) with its backticks turned into apostrophes, the way the PR
 * comment prints it (.github/workflows/council-review.yml, the `note` def). The text is already one line (normalizeUnchecked).
 * Named mutant "NOTERAWMD": return `uncheckedLine(f)` unchanged; reddens tests/council/report-unchecked.test.js "the note in report.md is a code span: a hostile note is inert".
 * @param {{tier?: string, unchecked?: string}} f
 * @returns {?string}
 */
function uncheckedLineMd(f) {
  const text = normalizeUnchecked(f && f.unchecked);
  return text === null ? null : `${uncheckedNoteLabel(f.tier)}: \`${text.replace(/`/g, "'")}\``;
}

/** Does any finding of the model carry an `unverifiable` vote in its matrix cells? */
function hasUnverifiableVote(findings) {
  return (findings || []).some(f => Object.values((f && f.byJudge) || {}).includes(UNVERIFIABLE));
}

module.exports = {
  UNCHECKED_TIER, UNVERIFIABLE, uncheckedRowCount, MAX_UNCHECKED_CHARS, normalizeUnchecked,
  SEAT_UNCHECKED_RULE, JUDGE_UNVERIFIABLE_RULE, uncheckedIndexSuffix,
  CHAIR_UNCHECKED_RULE, TASK_CHAIR_UNCHECKED_RULE, uncheckedCount, chairUncheckedRule, uncheckedTierSuffix,
  basisText, uncheckedField, uncheckedLine, uncheckedLineMd, uncheckedNoteLabel, hasUnverifiableVote,
};
