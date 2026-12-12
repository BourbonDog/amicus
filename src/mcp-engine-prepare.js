/**
 * The MCP server's side of engine preparation (BACKLOG B-CL-32 (a)): the server prepares the engine in the
 * background and shows the stage, and no tool call waits for it.
 *
 * - startBackgroundPreparation: mcp-server.js :: startMcpServer starts utils/engine-prepare.js :: prepareEngine
 *   once, fire-and-forget, beside the update check. Its lines go to stderr as `Notice: <line>` (the client's MCP
 *   log), never to stdout: under MCP, stdout is the protocol.
 * - withEnginePreparation: amicus_status's payload (a session, a wave, a council run) with the stage. While
 *   preparing it says so and drops the stall fields: a run started now waits on the preparation lock, so its
 *   silence is the preparation, not a stall. amicus_wait polls amicus_status, so it shows the same.
 * - enginePreparationNotice: the line mcp-server.js :: callTool adds to every tool result while preparing
 *   (through mcp-pending-notices.js :: queueMcpNotice), read when the call ends: a long amicus_wait shows the stage
 *   it ended in, and two calls at once each carry it. A failure is said once per process.
 * The rest of the wiring is in mcp-server.js: amicus_start's in-process branch is taken only when
 * utils/engine-prepare.js :: isEngineReady says so (otherwise its spawn branch returns at once and the child waits
 * on the lock), and SIGTERM/SIGINT call utils/engine-prepare.js :: abortPreparation before the shared engine shuts
 * down. Everything reads the real environment: AMICUS_ENGINE_PREPARE=0 (set for unit runs by
 * tests/setup/global-setup.js) leaves the stage 'disabled', so all of it does nothing.
 */
'use strict';

const ep = require('./utils/engine-prepare');
const { agentLine } = require('./mcp-agent-doc');

const PREPARING_NOTICE = 'Notice: amicus is preparing its engine (one time); runs started now begin when it finishes.';
/** A run's stall fields; `recovery` goes with them when it is the stall's (a session's). */
const STALL_KEYS = ['stalled', 'stalledForSeconds'];

let failedNoticeShown = false; // this process has put the failed line on a tool result

/**
 * Start preparing the engine in the background. Returns at once; never throws, and leaves no rejection.
 * @param {{stderr?: {write: (text: string) => unknown}}} [opts] where each line goes, as `Notice: <line>`
 * @returns {void}
 */
function startBackgroundPreparation({ stderr = process.stderr } = {}) {
  const notify = (line) => {
    try { stderr.write(`Notice: ${line}\n`); } catch { /* a closed stderr never stops preparation */ }
  };
  try {
    Promise.resolve(ep.prepareEngine({ notify })).catch(() => { /* prepareEngine never rejects; this is a guard */ });
  } catch { /* the server starts whatever preparation does */ }
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** A copy of `row` without its stall fields; any other value as it is. */
function withoutStall(row) {
  if (!isObject(row)) { return row; }
  const out = { ...row };
  if (out.stalled === true) { delete out.recovery; }
  for (const key of STALL_KEYS) { delete out[key]; }
  return out;
}

/**
 * amicus_status's payload with the preparation stage. While preparing: a copy with
 * `enginePreparation: PREPARING_TEXT` and no stall fields, on the run or on any of its `legs`. When failed: a copy
 * with `enginePreparation: <the FAILED or SKIPPED line>`. Otherwise, and for a payload that is not an object, the
 * payload itself. The input is not changed.
 * @param {object} payload
 * @returns {object}
 */
function withEnginePreparation(payload) {
  if (!isObject(payload)) { return payload; }
  const stage = ep.preparationState();
  if (stage.state === 'preparing') {
    const out = withoutStall(payload);
    if (Array.isArray(out.legs)) { out.legs = out.legs.map(withoutStall); }
    out.enginePreparation = ep.PREPARING_TEXT;
    return out;
  }
  if (stage.state === 'failed' && stage.line) { return { ...payload, enginePreparation: stage.line }; }
  return payload;
}

/**
 * The notice for a tool result: PREPARING_NOTICE while preparing; when failed, `Notice: <the failed line>` (its
 * cause is npm's text, so it goes through mcp-agent-doc.js :: agentLine) once per process; otherwise null.
 * @returns {string|null}
 */
function enginePreparationNotice() {
  const stage = ep.preparationState();
  if (stage.state === 'preparing') { return PREPARING_NOTICE; }
  if (stage.state === 'failed' && stage.line && !failedNoticeShown) {
    failedNoticeShown = true;
    return agentLine('Notice:', stage.line);
  }
  return null;
}

module.exports = { startBackgroundPreparation, withEnginePreparation, enginePreparationNotice };
