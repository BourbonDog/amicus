/**
 * @module council/judge-notes
 * What each judge wrote with its votes, for the chair packet (issue 378).
 * The chair used to get the votes alone, so a caveat every judge agreed with never reached it. ./findings requires nothing at load, so briefings-chair.js may load this module.
 */
'use strict';

const { findJsonBlock } = require('./findings');

/** The most of one judge's notes the chair is shown (owner ruling, 2026-12-27; the longest of 285 saved judges is 23,445). */
const JUDGE_NOTES_CAP_CHARS = 25000;

/**
 * Whether the counted block holds more than votes: a key beside `ranking` and `adjudications`, or beside a row's `id` and
 * `verdict`. Some judges write their reasons there.
 * Named mutant "NOTESINSIDETOP": drop `extra(votes, …) ||`; reddens tests/council/judge-notes.test.js "a key beside the ranking and the votes: the whole reply too".
 * Named mutant "NOTESINSIDEROW": drop `|| rows.some(…)`; reddens tests/council/judge-notes.test.js "reasons inside the adjudication rows: the whole reply, block included".
 */
function blockHoldsMore(body) {
  let votes;
  try { votes = JSON.parse(body); } catch { return false; }
  if (!votes || typeof votes !== 'object' || Array.isArray(votes)) { return false; }
  const extra = (obj, known) => Object.keys(obj || {}).some(k => !known.includes(k));
  const rows = Array.isArray(votes.adjudications) ? votes.adjudications : [];
  return extra(votes, ['ranking', 'adjudications']) || rows.some(row => extra(row, ['id', 'verdict']));
}

/**
 * A judge's reply without its votes block: the block that is counted, fences included. The text on both sides is kept.
 * A block that holds more than votes stays, and the whole reply is returned.
 * Named mutant "NOTESDROPTAIL": return `src.slice(0, start).trim()`; reddens tests/council/judge-notes.test.js "prose after the block is kept too".
 * @param {string} text the judge's own reply
 * @returns {string} '' when the reply is only a block of votes, or is not a string
 */
function judgeProse(text) {
  if (typeof text !== 'string') { return ''; }
  const block = findJsonBlock(text);
  if (!block || blockHoldsMore(block.body)) { return text.trim(); }
  // Named mutant "NOTESKEEPVOTES": return text.trim() here; reddens tests/council/judge-notes.test.js "only the block: empty".
  let start = block.start;
  while (text[start - 1] === '`') { start -= 1; }   // an opening fence longer than three
  const after = text.slice(block.end).replace(/^[ \t]*`{3,}/, '');
  return [text.slice(0, start).trim(), after.trim()].filter(Boolean).join('\n\n');
}

/** Notes at the cap or under it, else the first part and a line that says how much is shown. */
function capped(text) {
  // Named mutant "NOTESUNCAPPED": `return text;` always; reddens tests/council/judge-notes.test.js "exactly the cap is not cut; one more is, and says so".
  if (text.length <= JUDGE_NOTES_CAP_CHARS) { return text; }
  // Never half a surrogate pair. Named mutant "NOTESHALFPAIR": drop this test; reddens tests/council/judge-notes.test.js
  // "the cut never leaves half of a surrogate pair".
  const half = /[\uD800-\uDBFF]/.test(text[JUDGE_NOTES_CAP_CHARS - 1]);
  const kept = text.slice(0, JUDGE_NOTES_CAP_CHARS - (half ? 1 : 0));
  return `${kept}\n[notes cut to fit: ${kept.length} of ${text.length} characters shown]`;
}

const ASKED_AGAIN = ' (its votes were asked for again: the votes above are the ones counted, and these notes may stop part-way)';

/**
 * The chair packet's section, as packet parts. Judges and letters are named as the rankings name them: the seat id when
 * it differs from the alias, else the alias.
 * @param {{judgeNotes?: Array<{judge: string, seat?: string, text: string, askedAgain?: boolean}>,
 *   labels?: {labelMap: Object<string, string>, seatMap: Object<string, string>}, debated?: boolean}} args
 *   `labels` from anonymize.js :: assignLabels; required whenever a judge has notes. `askedAgain`: the counted votes come
 *   from a later reply than these notes (run-stage2-judge.js), and a judge that ran out of room is usually one of these.
 * @returns {string[]} [] when no judge has notes
 */
function judgeNotesSection({ judgeNotes, labels, debated }) {
  // Named mutant "NOTESEMPTYHEADING": drop this filter; reddens tests/council/judge-notes.test.js "a judge with no notes gets no heading".
  const notes = (judgeNotes || []).filter(n => n.text);
  if (notes.length === 0) { return []; }
  // Named mutant "NOTESLETTERALIAS": `${alias}` for `${labels.seatMap[label] || alias}`; reddens tests/council/judge-notes.test.js
  // "two seats on one model: notes and letters carry the seat ids the rankings use".
  const letters = Object.entries(labels.labelMap).map(([label, alias]) => `${label} = ${labels.seatMap[label] || alias}`);
  return [
    '--- JUDGES\' NOTES (what each judge wrote with its votes) ---',
    'Any votes above are the count; these notes are the reasons. A caveat in a judge\'s notes matters even when that judge '
    + `voted agree. The judges knew the reviews only by letter: ${letters.join(', ')}.`
    + (debated ? ' They were written before the debate below; a later re-vote changes the vote, not these notes.' : ''),
    // Named mutant "ASKEDAGAINUNSAID": `false ?` for `n.askedAgain ?`; reddens tests/council/judge-notes.test.js "a judge whose votes were asked for again is marked in its heading".
    ...notes.map(n => `--- Notes by ${n.seat || n.judge}${n.askedAgain ? ASKED_AGAIN : ''} ---\n${capped(n.text)}`),
  ];
}

module.exports = { JUDGE_NOTES_CAP_CHARS, judgeProse, judgeNotesSection };
