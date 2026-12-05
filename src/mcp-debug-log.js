/**
 * The MCP server's child log: `<dir>/debug.log`, the descriptor a CLI child's stderr is written to
 * (mcp-server.js :: spawnSidecarProcess). `dir` is a session directory (start, resume, continue, a
 * fanout wave) or a council run dir, and may already exist (a resume), so the file is opened through the
 * link-refusing write helper (utils/run-file-write.js :: openRunFileForWrite): a link or a file with
 * another name on disk is refused, and the open carries O_NOFOLLOW where the platform has it.
 * A log that cannot be opened does not stop the run: the child starts without a log file, and the caller
 * shows `notice` once in the tool result (one sanitized line, mcp-agent-doc.js :: agentLine).
 * Leaf module: fs, path, ./utils/run-file-write, ./mcp-agent-doc.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { openRunFileForWrite } = require('./utils/run-file-write');
const { agentLine } = require('./mcp-agent-doc');

/**
 * @param {string} dir the session (or run) directory
 * @param {'sessions'|'run'} [where] which directory a refusal names
 * @returns {{fd: number|'ignore', notice: string|null}}
 */
function openDebugLog(dir, where = 'sessions') {
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    return { fd: openRunFileForWrite(path.join(dir, 'debug.log'), 'w', where), notice: null };
  } catch (err) {
    return { fd: 'ignore', notice: agentLine('Notice: this run started without a log file (debug.log was not opened):', err && err.message) };
  }
}

/**
 * The tool-result block for a child whose log was not opened (spawnSidecarProcess stamps `logNotice`), or none.
 * @param {{logNotice?: string}|null|undefined} child
 * @returns {Array<{type: 'text', text: string}>}
 */
function logNoticeBlocks(child) {
  return child && typeof child.logNotice === 'string' ? [{ type: 'text', text: child.logNotice }] : [];
}

module.exports = { openDebugLog, logNoticeBlocks };
