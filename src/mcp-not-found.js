// src/mcp-not-found.js
'use strict';

/**
 * @module mcp-not-found
 * The "not found" result of the MCP readers (amicus_status, amicus_read, amicus_abort): the
 * sentence they have always returned, then, when the launch directory's pointer names a council
 * run whose directory is outside the project, the #281 hint the CLI's not-found prints. The hint
 * has one home, `council/outside-run-hint.js :: outsideRunHintForId`: it reads that one pointer
 * and nothing else, names an id only when it meets the task-id pattern and a directory only when
 * isSafeDisplayDir vouches for it, and otherwise says `<your --out-dir>`.
 * `amicus status` reads amicus_status and prints the hint itself (cli-handlers-status.js), so it
 * takes the sentence alone from this result.
 */

/**
 * @param {string} taskId the id the caller asked for
 * @param {string} cwd the project directory asked from
 * @param {object} [opts] the handler's option argument: for an agent the path goes through agentText
 * @returns {{content: Array<{type: 'text', text: string}>, isError: true}}
 */
function notFoundResult(taskId, cwd, opts) {
  const shown = opts && opts.agentFacing === true ? require('./mcp-agent-text').agentText(cwd) : cwd;
  const base = `Session ${taskId} not found in project ${shown}. `
    + 'If you ran it in a different project, pass the original "project".';
  let hint = null;
  try { hint = require('./council/outside-run-hint').outsideRunHintForId(cwd, String(taskId)); }
  catch { hint = null; } // a hint never turns a not-found into a crash
  return { content: [{ type: 'text', text: hint ? `${base}\n${hint}` : base }], isError: true };
}

module.exports = { notFoundResult };
