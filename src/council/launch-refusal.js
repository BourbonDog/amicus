/**
 * @module council/launch-refusal
 * Issue 328: records in run.json why the CLI child refused a council run.
 * The MCP server starts the child with stdout discarded, and stdout is where `--json` puts a refusal, so without this
 * record an MCP caller is told only that the process exited. Covers what `council run` refuses, or throws, before
 * run-state.js :: initCouncilRun writes the child's pid. After that the engine records its own errors (run-finalize.js ::
 * writeRunTerminal), and a throw it does not catch is recorded by nobody. Nor is a refusal made before `council run` is
 * reached (bin/amicus.js: an unknown flag, a `--cwd` with no value).
 */
'use strict';

const path = require('path');
const { collapseExcerpt, safeFragment } = require('../utils/text-sanitize');
const { ERROR_CODES, takeLastFailure } = require('../utils/error-doc');

/**
 * Write a refusal over the MCP handler's live pre-seed (same runId, status running, no pid). Any other record is left
 * alone. Named mutants: RECORDOVEROTHERRUN (drop the runId comparison), RECORDOVERLIVE (drop the pid condition),
 * RECORDOVERENDED (drop the status condition).
 * @param {string} runDir @param {string} runId @param {{code: string, message: string, hint?: string}} error
 * @param {object} [extra] more keys for the recorded error
 * @returns {boolean} whether it wrote; never throws
 */
function recordRefusal(runDir, runId, error, extra = {}) {
  try {
    const rs = require('./run-state');
    const rec = rs.readRun(runDir);
    if (!rec || rec.runId !== runId || rec.status !== 'running' || rec.pid) { return false; }
    const hint = collapseExcerpt(error.hint, 600);
    rs.checkpoint(runDir, { status: 'error', exitCode: 1, error: { code: error.code, message: collapseExcerpt(error.message, 600), ...(hint ? { hint } : {}), ...extra }, completedAt: new Date().toISOString() });
    return true;
  } catch (err) {
    // Said by code only: a message can hold a path. The MCP server keeps this child's stderr in debug.log.
    try { process.stderr.write(`Notice: why council run ${safeFragment(runId)} was refused could not be recorded in its run.json (${(err && err.code) || 'error'}).\n`); } catch { /* a dead stderr must not mask the refusal */ }
    return false;
  }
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
    const project = args.cwd || process.cwd();
    // The refusal may be this folder's own: ask the run-dir door again, and write only where it leads. An MCP pre-seed is always inside the project.
    const door = require('./run-dir-guard').guardRunDir(project, path.resolve(project, args['out-dir']), { inside: true });
    if (door.ok) { recordRefusal(door.physical, args['run-id'], error); }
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
