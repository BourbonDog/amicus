/**
 * @module council/launch-refusal
 * Issue 328: why the CLI child refused a council run, recorded in run.json. The MCP server starts the child with stdout
 * discarded, and stdout is where `--json` puts a refusal, so without this record an MCP caller is told only that the
 * process exited. Covers every refusal before the engine starts; from there the engine records its own errors
 * (council/run-finalize.js :: writeRunTerminal).
 */
'use strict';

const path = require('path');
const { collapseExcerpt } = require('../utils/text-sanitize');
const { ERROR_CODES, takeLastFailure } = require('../utils/error-doc');

/**
 * Write a refusal over the MCP handler's live pre-seed (same runId, status running, no pid). Any other record is left
 * alone. Named mutants: RECORDOVEROTHERRUN (drop the runId comparison), RECORDOVERLIVE (drop the pid condition),
 * RECORDOVERENDED (drop the status condition).
 * @param {string} runDir @param {string} runId @param {{code: string, message: string}} error
 * @param {object} [extra] more keys for the recorded error
 * @returns {boolean} whether it wrote; never throws
 */
function recordRefusal(runDir, runId, error, extra = {}) {
  try {
    const rs = require('./run-state');
    const rec = rs.readRun(runDir);
    if (!rec || rec.runId !== runId || rec.status !== 'running' || rec.pid) { return false; }
    rs.checkpoint(runDir, { status: 'error', exitCode: 1, error: { code: error.code, message: collapseExcerpt(error.message, 600), ...extra }, completedAt: new Date().toISOString() });
    return true;
  } catch { return false; }
}

/**
 * Run `council run` and record why it was refused. Does nothing extra unless both --run-id and --out-dir were given: only
 * then can a pre-seed of this run exist.
 * @param {object} args parsed CLI args @param {() => Promise<number>} run
 * @returns {Promise<number>} run's exit code; run's throw is rethrown
 */
async function withRefusalRecord(args, run) {
  const given = (v) => typeof v === 'string' && v !== '';
  const record = (error) => {
    if (!given(args['run-id']) || !given(args['out-dir'])) { return; }
    recordRefusal(path.resolve(args.cwd || process.cwd(), args['out-dir']), args['run-id'], error);
  };
  takeLastFailure(); // a failure from an earlier call in this process is not this run's
  let exitCode;
  try { exitCode = await run(); } catch (err) {
    record({ code: ERROR_CODES.INTERNAL, message: (err && err.message) || String(err) });
    throw err;
  }
  const failure = takeLastFailure();
  if (exitCode && failure) { record(failure); }
  return exitCode;
}

module.exports = { recordRefusal, withRefusalRecord };
