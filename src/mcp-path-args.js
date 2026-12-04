/**
 * amicus_council_run's path arguments, judged by their text before any filesystem call.
 *
 * `briefingFile` is read in-process, `claudeReviewFile` is handed to the spawned engine, and `pack`
 * may name a pack file: each comes from an agent's tool call, which hostile repository content can
 * steer. project-root-allowlist.js :: passesPathTextRule refuses a network, device or macOS /net path
 * unless it lies under an allowed project root by text. A local path or a pack NAME passes unchanged.
 */
'use strict';

const path = require('path');
const { passesPathTextRule, REMOTE_PATH_REFUSAL } = require('./project-root-allowlist');

/**
 * @param {{briefingFile?: unknown, claudeReviewFile?: unknown, pack?: unknown}} input the tool input
 * @param {string} project the resolved project dir (claudeReviewFile is resolved against it)
 * @returns {string|null} a fixed refusal naming the argument (never its value), or null
 */
function mcpPathArgsError(input, project) {
  const checks = [
    ['briefingFile', input.briefingFile],
    ['claudeReviewFile', input.claudeReviewFile ? path.resolve(project, String(input.claudeReviewFile)) : undefined],
    ['pack', input.pack],
  ];
  for (const [key, value] of checks) {
    if (value !== undefined && value !== null && !passesPathTextRule(String(value), [project])) { return `${key} ${REMOTE_PATH_REFUSAL}`; }
  }
  return null;
}

module.exports = { mcpPathArgsError };
