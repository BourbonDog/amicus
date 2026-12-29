// src/council/task-record.js
'use strict';
// Issue 380: what each seat did in task runs, facts only. Task runs stay out of the reliability ledger (peers ranking
// answers is not defect finding), so this is a file of its own. Only `council stats` reads it.
const fs = require('fs');
const path = require('path');
const { getConfigDir } = require('../utils/config');
const { countRuns } = require('./ledger-stats');
const { safeFragment } = require('../utils/text-sanitize');

const CONFORMANCE = ['clean', 'repaired', 'unstructured', 'none'];

// Named mutant "ROWSSEEN": name it as ledger-stats.js :: LEDGER_FILE; reddens tests/council/task-record.test.js "chair choice and seat promotion see nothing of it".
// Named mutant "CHAIRREADS": require this module in chair-fallback.js; reddens tests/council/task-record.test.js "only the run that writes it and the two stats surfaces load the module".
const TASK_FILE = 'council-task-runs.jsonl';

function readText(file) {
  try { return fs.readFileSync(file, 'utf-8'); } catch (e) { if (e.code !== 'ENOENT') { throw e; } return ''; }
}

/** One line per seat fact of one run. */
function appendTaskRows({ runId, date, facts, dir = getConfigDir() }) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, TASK_FILE);
  const text = readText(file);
  // A torn last line has no newline; start on a fresh line, as ledger.js :: appendRun does.
  // Named mutant "TORNGLUED": `''`; reddens tests/council/task-record.test.js "a torn last line does not swallow the next row".
  const lead = text && !text.endsWith('\n') ? '\n' : '';
  fs.appendFileSync(file, lead + facts.map(f => JSON.stringify({ schemaVersion: 1, runId, date, ...f }) + '\n').join(''));
}

// Named mutant "ANYLINE": `.filter(Boolean)`; reddens tests/council/task-record.test.js "a line that is not an object, or has no string model, is skipped".
function readTaskRows(dir) {
  return readText(path.join(dir, TASK_FILE)).split('\n')
    .map(l => { try { return JSON.parse(l); } catch { return null; } })
    .filter(r => r && typeof r.model === 'string');
}

/** The sum over the rows that have the field; null when none has. */
// Named mutant "NOWEBZERO": `0` for `null`; reddens tests/council/task-record.test.js "the web sums cover only rows that have them, and are null when none has".
function sumOf(rows, key) {
  // Named mutant "ANYNUMBER": `typeof v === 'number'`; reddens tests/council/task-record.test.js "only the known conformance values are counted, and only whole numbers of zero or more are added".
  const values = rows.map(r => r[key]).filter(v => Number.isInteger(v) && v >= 0);
  return values.length ? values.reduce((s, v) => s + v, 0) : null;
}

/** Per model: sums only, nothing about which answer was better. */
function taskStats({ dir = getConfigDir() } = {}) {
  const byModel = new Map();
  for (const row of readTaskRows(dir)) {
    if (!byModel.has(row.model)) { byModel.set(row.model, []); }
    byModel.get(row.model).push(row);
  }
  return [...byModel].map(([model, rows]) => {
    // Named mutant "ROWSARERUNS": `rows.length`; reddens tests/council/task-record.test.js "twins in one run are one run and two seats; three runs are not low-N".
    const runs = countRuns(rows);
    return {
      model, runs, lowN: runs < 3, seats: rows.length,
      delivered: rows.filter(r => r.delivered === true).length,
      retried: rows.filter(r => r.retried === true).length,
      // Named mutant "ANYCONFORMANCE": drop the filter; reddens the same test.
      conformance: rows.filter(r => CONFORMANCE.includes(r.conformance))
        .reduce((acc, r) => { acc[r.conformance] = (acc[r.conformance] || 0) + 1; return acc; }, {}),
      pagesOpened: sumOf(rows, 'pagesOpened'), cited: sumOf(rows, 'cited'), citedNotOpened: sumOf(rows, 'citedNotOpened'),
    };
  });
}

/**
 * The stats surfaces' read: a record that cannot be read costs its own table only, never the review numbers.
 * @returns {{taskRuns: object[], taskRunsError?: string}}
 */
function readTaskStats() {
  // Named mutant "HIDESREVIEWS": drop the try; reddens tests/council/task-record.test.js "the review numbers still show: CLI text, CLI JSON and the MCP tool".
  try { return { taskRuns: taskStats() }; }
  catch (e) { return { taskRuns: [], taskRunsError: e.code || safeFragment(e.message) }; }
}

module.exports = { TASK_FILE, appendTaskRows, taskStats, readTaskStats };
