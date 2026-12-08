/**
 * @module council/tree-outcome
 * #307 step 3b: what the CLI child records in run.json about the repository copy a review run did not get (a skipped
 * default copy, a refused typed one), and how a reader names a run's copy from that record. The MCP server starts the
 * CLI with stdout discarded and stderr in a log, so run.json is the one place an MCP caller can learn either fact.
 * The copy's own path is never recorded.
 */
'use strict';

const { collapseExcerpt } = require('../utils/text-sanitize');

/** @param {string} reason a skip reason, as the notice names it @returns {{reason: string}} one line, <= 400 characters, no `Error: ` lead */
function skipRecord(reason) {
  return { reason: collapseExcerpt(String(reason).replace(/^Error:\s*/, ''), 400) };
}

/**
 * Write a refused tree into the MCP handler's live pre-seed (same runId, status running, no pid), so `run.json` ends
 * as an error run instead of staying `running` for a child that has exited. Any other record is left alone.
 * Named mutants: REFUSALANYRUN (drop the runId comparison), REFUSALOVERLIVE (drop the pid condition).
 * @param {string} runDir @param {string} runId @param {{code: string, message: string}} error
 * @returns {boolean} whether it wrote; never throws
 */
function recordTreeRefusal(runDir, runId, error) {
  try {
    const rs = require('./run-state');
    const rec = rs.readRun(runDir);
    if (!rec || rec.runId !== runId || rec.status !== 'running' || rec.pid) { return false; }
    rs.checkpoint(runDir, { status: 'error', exitCode: 1, error: { code: error.code, message: error.message }, completedAt: new Date().toISOString() });
    return true;
  } catch { return false; }
}

/**
 * What run.json says about the run's repository copy. Order: a recorded skip, a recorded copy, a run whose seats are
 * decided (or that is no longer running) and has neither (none), else not yet decided (pending).
 * @param {object} run @returns {{state: string}}
 */
function treeStatusOf(run) {
  const r = run || {};
  if (r.treeSkipped && typeof r.treeSkipped.reason === 'string') { return { state: 'skipped', reason: r.treeSkipped.reason }; }
  const t = r.tree;
  if (t && typeof t === 'object') {
    return { state: 'copied', source: t.source, files: t.files, bytes: t.bytes, ...(t.scope ? { scope: t.scope } : {}), ...(t.ref ? { ref: t.ref } : {}) };
  }
  if (Array.isArray(r.seats) || r.status !== 'running') { return { state: 'none' }; }
  return { state: 'pending' };
}

module.exports = { skipRecord, recordTreeRefusal, treeStatusOf };
