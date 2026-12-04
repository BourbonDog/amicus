// src/utils/process-notices.js
'use strict';

/**
 * @module utils/process-notices
 * The notices THIS CLI process wrote to stderr that its `--json` document on stdout must also
 * carry, so a reader of stdout alone does not miss them: today the project-level engine
 * configuration notice, which `bin/amicus.js` records as `utils/project-config-trust-cli.js ::
 * applyCliTrust` writes it (recordingWriter). Only the CLI records: the MCP server process
 * (`amicus mcp`) never does, so an MCP tool's error text is unchanged.
 *
 * Entries are sentences without their `Notice: ` prefix (the wave document's `notices`
 * convention). A run, council-run or error document gains a top-level `notices` array only when
 * there is something to carry (additive: absent otherwise); a wave document always had one.
 */

const PREFIX = 'Notice: ';
const lines = [];

/** @param {*} line a stderr line, with or without its `Notice: ` prefix and trailing newline */
function recordProcessNotice(line) {
  const text = String(line === null || line === undefined ? '' : line).replace(/\s+$/, '');
  const entry = text.startsWith(PREFIX) ? text.slice(PREFIX.length) : text;
  if (entry && !lines.includes(entry)) { lines.push(entry); }
}

/** @returns {string[]} a copy of this process's notices, in recording order */
function processNotices() { return lines.slice(); }

/** Forget every recorded notice (a test seam). */
function resetProcessNotices() { lines.length = 0; }

/**
 * `extra`'s non-empty strings, then this process's notices; each sentence once.
 * @param {unknown} extra
 * @returns {string[]}
 */
function mergeNotices(extra) {
  const own = Array.isArray(extra) ? extra.filter((n) => typeof n === 'string' && n) : [];
  return [...new Set([...own, ...lines])];
}

/**
 * `doc` plus a top-level `notices` (its own `notices`, then `extra`, then this process's) when
 * there is any; `doc` itself otherwise. Never mutates `doc`.
 * @param {object} doc
 * @param {unknown} [extra]
 * @returns {object}
 */
function withProcessNotices(doc, extra) {
  const notices = mergeNotices([
    ...(doc && Array.isArray(doc.notices) ? doc.notices : []),
    ...(Array.isArray(extra) ? extra : []),
  ]);
  return notices.length ? { ...doc, notices } : doc;
}

/**
 * A stderr writer that also records every line it writes.
 * @param {(line: string) => void} write
 * @returns {(line: string) => void}
 */
function recordingWriter(write) {
  return (line) => { write(line); recordProcessNotice(line); };
}

module.exports = {
  recordProcessNotice, processNotices, resetProcessNotices, mergeNotices, withProcessNotices, recordingWriter,
};
