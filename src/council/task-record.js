// src/council/task-record.js
'use strict';
// Issue 380: what each seat did in task runs, facts only. Task runs stay out of the reliability ledger (peers ranking
// answers is not defect finding), so this is a file of its own. Only `council stats` reads it.
const fs = require('fs');
const path = require('path');
const { getConfigDir } = require('../utils/config');
const { countRuns } = require('./ledger-stats');

const TASK_FILE = 'council-task-runs.jsonl';

function readText(file) {
  try { return fs.readFileSync(file, 'utf-8'); } catch (e) { if (e.code !== 'ENOENT') { throw e; } return ''; }
}

/** One line per seat fact of one run. */
function appendTaskRows({ runId, date, facts, dir = getConfigDir() }) {
  if (!facts.length) { return; }
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, TASK_FILE);
  const text = readText(file);
  // A torn last line has no newline; start on a fresh line, as ledger.js :: appendRun does.
  const lead = text && !text.endsWith('\n') ? '\n' : '';
  fs.appendFileSync(file, lead + facts.map(f => JSON.stringify({ schemaVersion: 1, runId, date, ...f }) + '\n').join(''));
}

function readTaskRows(dir) {
  return readText(path.join(dir, TASK_FILE)).split('\n')
    .map(l => { try { return JSON.parse(l); } catch { return null; } })
    .filter(r => r && typeof r.model === 'string');
}

/** The sum over the rows that have the field; null when none has. */
function sumOf(rows, key) {
  const values = rows.map(r => r[key]).filter(v => typeof v === 'number');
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
    const runs = countRuns(rows);
    return {
      model, runs, lowN: runs < 3, seats: rows.length,
      delivered: rows.filter(r => r.delivered === true).length,
      retried: rows.filter(r => r.retried === true).length,
      conformance: rows.reduce((acc, r) => { acc[r.conformance] = (acc[r.conformance] || 0) + 1; return acc; }, {}),
      pagesOpened: sumOf(rows, 'pagesOpened'), cited: sumOf(rows, 'cited'), citedNotOpened: sumOf(rows, 'citedNotOpened'),
    };
  });
}

module.exports = { TASK_FILE, appendTaskRows, taskStats };
