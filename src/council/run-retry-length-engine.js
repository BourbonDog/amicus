/**
 * @module council/run-retry-length-engine
 * #309 owner ruling 2026-12-05 ("Verify"): the output-length retry runs on ONE engine per length
 * pass, started by the council (never by fanout), at the pass's doubled budget, and VERIFIED like
 * the run's own engine before any seat is launched on it.
 *
 * Why: run.js refuses a run unless the shared engine rendered `council-seat`/`council-support`
 * exactly as registered (`run-seat-tools.js :: validateSeatToolsAgainstEngine`, rulings
 * P2-R33/R38/R53: a tree's opencode.json or .opencode/agent/*.md can alter them). A per-launch engine
 * that fanout starts for a budgeted launch was never checked, and seats run on it as `council-seat`.
 *
 * The engine is built from the inputs `run-server.js :: acquireRunServer` uses: the same MCP config
 * (`buildMcpConfig({ noMcp: true })`), the same model list (`resolveRunServerModels`, reused, not
 * copied), the run's council agents and settled search variables (#376), plus `outputBudget`. Unlike `acquireRunServer` this never
 * writes run.json: `sharedServer`/`sharedServerUnavailable` are the RUN's engine's mutually exclusive
 * records. A refusal is reported to the caller, which builds the user-facing note
 * (`run-retry-length.js`) and leaves the emitting to run-stages.js.
 *
 * BACKLOG B-CL-22: the same factory serves the findings repairs of a length-healed seat
 * (`findings-repair-engine.js`), which passes `{ purpose: 'repair' }`. Only the log lines differ: a
 * refused retry engine skips the retry, a refused repair engine sends the repairs to the run's own
 * engine, and each line says which (named mutant "PURPOSEBLIND": word every line for the retry).
 */
'use strict';

/** The log lines, per caller: each says what happens next, which differs by caller. */
const LOG_LINES = {
  retry: { failed: 'Output-length retry engine did not start — the retry is skipped',
    unverified: 'Output-length retry engine failed verification — closed, the retry is skipped',
    ok: 'Output-length retry running on its own verified engine' },
  repair: { failed: "Findings-repair engine did not start — the repairs run on the run's own engine",
    unverified: "Findings-repair engine failed verification — closed, the repairs run on the run's own engine",
    ok: 'Findings repairs running on their own verified engine' },
};

const { resolveRunServerModels } = require('./run-server');
const { validateSeatToolsAgainstEngine } = require('./run-seat-tools');

/**
 * Signals and exits. The normal interrupted path needs nothing extra: a signal mid-pass makes the
 * in-flight wave return its abort exit, the pass reports `aborted`, and run-retry-length.js's
 * `finally` releases this engine before run.js's finalize closes the run's. A force exit also reaps
 * it, because the engine is INJECTED into every wave (`sidecar/fanout-signals.js`'s watchdog SIGTERMs
 * an injected server's goPid). One path did not: a SECOND signal makes fanout-signals call
 * `process.exit` at once, and no `finally` runs. So while this engine is open a synchronous
 * process 'exit' hook SIGTERMs its goPid (process.exit emits 'exit' before the process ends), the
 * `utils/lifecycle.js :: exitReaping` idiom; closing the engine removes the hook.
 * Named mutant "EXITUNREAPED": never install the hook.
 * @param {{server: object}} engine
 * @param {{killFn?: Function}} deps test seam for process.kill
 * @returns {function(): void} the installed hook
 */
function reapOnExit(engine, deps) {
  // exitReaping's own guarded SIGTERM (the census-pinned kill site), with a no-op exit: the process
  // is already exiting, this only reaps on the way out.
  const hook = () => require('../utils/lifecycle').exitReaping(engine.server, { kill: deps.killFn, exit: () => {} })(0);
  process.once('exit', hook);
  return hook;
}

/**
 * Close an engine and remove its exit hook, best-effort; never throws.
 * @param {{server: object}} engine
 * @param {function(): void} hook from reapOnExit
 */
async function closeEngine(engine, hook) {
  process.removeListener('exit', hook);
  try { await engine.server.close(); } catch { /* best-effort: the pass is over */ }
}

/**
 * @param {object} o the council run's resolved options (models, critic, chair, councilAgents, webSearch, ...)
 * @param {object} [deps] run.js's deps: `startOpenCodeServerFn`, `resolveRouteFn`, `statsFn`, and the
 *   verifier's seams (`listEngineToolIdsFn`, `listEngineAgentsFn`), exactly as `acquireRunServer` and
 *   `validateSeatToolsAgainstEngine` read them; `killFn` (test seam for the exit hook)
 * @returns {function(number, {purpose?: ('retry'|'repair')}=): Promise<{engine: {serverClient: object, server: object},
 *   release: function(): Promise<void>}|{refused: ('engine-failed'|'engine-unverified'), detail: string}>}
 *   never rejects
 */
function makeLengthEngine(o, deps = {}) {
  return async function lengthEngine(budget, { purpose = 'retry' } = {}) {
    const { logger } = require('../utils/logger');
    const lines = LOG_LINES[purpose] || LOG_LINES.retry;
    let engine;
    try {
      const startFn = deps.startOpenCodeServerFn || require('../sidecar/session-utils').startOpenCodeServer;
      const { buildMcpConfig } = require('../sidecar/start');
      const { models } = await resolveRunServerModels(o, deps);
      const { client, server } = await startFn(buildMcpConfig({ noMcp: true }), {
        models, ...(o.councilAgents ? { agents: o.councilAgents, webSearchVars: (o.webSearch || {}).vars } : {}), outputBudget: budget,
      });
      engine = { serverClient: client, server };
    } catch (err) {
      logger.warn(lines.failed,
        { runId: o.runId, outputBudget: budget, error: err.message });
      return { refused: 'engine-failed', detail: err.message };
    }
    const hook = reapOnExit(engine, deps);
    let verdict;
    try {
      // Named mutant "VERIFIEDSHARED": verify anything but `engine` (the engine just started) here.
      verdict = await validateSeatToolsAgainstEngine(o, engine, deps);
    } catch (err) {
      verdict = { error: { message: err.message } };
    }
    if (verdict.error) {
      // Named mutant "UNVERIFIEDLEFTOPEN": drop this close (a refused engine outlives the pass).
      await closeEngine(engine, hook);
      logger.warn(lines.unverified,
        { runId: o.runId, outputBudget: budget, error: verdict.error.message });
      return { refused: 'engine-unverified', detail: verdict.error.message };
    }
    logger.info(lines.ok,
      { runId: o.runId, outputBudget: budget, goPid: (engine.server && engine.server.goPid) || null });
    let released = false;
    return {
      engine,
      release: async () => {
        if (released) { return; }
        released = true;
        await closeEngine(engine, hook);
      },
    };
  };
}

module.exports = { makeLengthEngine };
