/**
 * @module mcp-pending-notices
 * One-shot notices the MCP server raises outside a tool's own result (a source left out for being a filesystem root:
 * mcp-root-sources.js; a file in a session folder that was not read: utils/run-file-read.js). Each sentence is queued
 * once and appended to the NEXT tool result as one more text block (the registration wrapper in
 * mcp-server.js :: startMcpServer, beside the client-root notice). Sentences are built sanitized by their callers.
 */
'use strict';

const pending = [];

/** Queue `line` for the next tool result (once while it waits). */
function queueMcpNotice(line) {
  const text = String(line || '');
  if (text && !pending.includes(text)) { pending.push(text); }
}

/** The queued notices, emptied. */
function takeMcpNotices() { return pending.splice(0); }

/** `result` with every queued notice appended as a text block; the queue is kept when `result` has no content list. */
function withMcpNotices(result) {
  if (!pending.length || !result || !Array.isArray(result.content)) { return result; }
  return { ...result, content: [...result.content, ...takeMcpNotices().map((text) => ({ type: 'text', text }))] };
}

module.exports = { queueMcpNotice, takeMcpNotices, withMcpNotices };
