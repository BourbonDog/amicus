// src/council/stats-render.js
'use strict';
// The text of `amicus council stats`. Moved from cli-handlers-council.js (size gate), with the task-run table added.

const { safeFragment } = require('../utils/text-sanitize');
const { runText } = require('./run-text'); // safeFragment alone keeps zero-width and tag characters

function renderStats(agg, taskRuns = [], taskRunsError) {
  // With an unreadable record there may be task runs, so the first line must not deny them either.
  // Named mutant "UNREADDENIES": drop `|| Boolean(taskRunsError)`; reddens tests/council/task-record.test.js "with an empty ledger the first line claims nothing about task runs".
  return renderReliability(agg, taskRuns.length > 0 || Boolean(taskRunsError)) + renderTaskRuns(taskRuns);
}

function renderReliability(agg, hasTaskRuns) {
  // v4.9 W8 (ruling V5 / R10): an empty table is ambiguous — a fresh install and a
  // task-only install look the same, because task runs never append a row (the
  // intent gate in cli-handlers-council.js :: runTally). Say so here rather than let silence imply that
  // no council ever ran. Human render only; --json's doc shape is untouched.
  // ⚠️ v4.9 fix round 2 (council C5): the line must be true on ANY empty ledger,
  // and the first wording was not. "…a task-only install has no history here"
  // ASSERTS which of the two states the reader is in, and printed that assertion
  // on every fresh install, where it is false. An EXPLAINER of where rows come
  // from disambiguates the same pair without claiming anything about the reader.
  if (!agg.length) {
    // Issue 380: with task runs on record, "No council runs" would be false.
    // Named mutant "STILLSAYSNONE": drop `review `; reddens tests/council/task-record.test.js "with only task runs: the first line does not deny them, and the table follows".
    return `No council ${hasTaskRuns ? 'review ' : ''}runs recorded yet.\n`
      + '(reliability history comes from review runs; task runs never write rows here)\n';
  }
  // v4.7 GOA-7 D10: group keys may be executable ids (>16 chars) — size the
  // model column to the longest key; legacy (alias-keyed) groups get a notes
  // marker beside low-N.
  // Named mutant "RAWREVIEWNAME": `String(a.model)`; reddens tests/council/task-record.test.js "a model name cannot break the review table either".
  const names = agg.map(a => runText(String(a.model)));
  const w = Math.max(16, ...names.map(n => n.length));
  return 'model'.padEnd(w) + ' runs  avg-cred  confirm  fact-err  notes\n' +
    agg.map((a, i) => `${names[i].padEnd(w)} ${String(a.runs).padStart(4)}  ` +
      `${fmt(a.avgStreetCredPeersOnly)}     ${fmt(a.lifetimeConfirmRate)}    ${fmt(a.lifetimeFactErrorRate)}` +
      `${a.lowN ? '   low-N' : ''}${a.legacy ? '   legacy' : ''}`).join('\n') + '\n';
}
function fmt(v) { return (v === null || v === undefined) ? '  —  ' : v.toFixed(2); }

function renderTaskRuns(rows) {
  // Named mutant "HEADINGALWAYS": drop this line; reddens tests/council/task-record.test.js "with no file: no taskRuns key, and the text is what it was, byte for byte".
  if (!rows.length) { return ''; }
  // Named mutant "RAWNAME": `r.model`; reddens tests/council/task-record.test.js "a model name cannot break the table".
  const names = rows.map(r => safeFragment(runText(r.model)));
  const w = Math.max(16, ...names.map(n => n.length));
  const count = (v, width) => String(v === null ? '—' : v).padStart(width);
  return '\nTask runs (what each seat did; no peer ranking, and not counted above)\n'
    + 'model'.padEnd(w) + ' runs  delivered  retried  cited  not opened\n'
    + rows.map((r, i) => `${names[i].padEnd(w)} ${count(r.runs, 4)}  ${count(`${r.delivered}/${r.seats}`, 9)}  `
      + `${count(r.retried, 7)}  ${count(r.cited, 5)}  ${count(r.citedNotOpened, 10)}`).join('\n') + '\n';
}

module.exports = { renderStats };
