/**
 * @module mcp-root-sources
 * A filesystem root never counts as a SOURCE for the MCP project rule or read rule (mcp-path-door.js ::
 * mcpProjectRoots, mcpReadRoots): "at or below `/`" (or `C:\`, or a share root `\\host\share\`) is every folder on
 * that volume. That holds for the folder the server was started in, AMICUS_PROJECT_DIR, an AMICUS_PROJECT_ROOTS
 * entry and a root the MCP client declared. "Is a root" is judged on the PHYSICAL path: the text first, then the
 * source's real path (a trusted folder: utils/trusted-real.js), so a link to a root is a root. A source left out
 * is said once per process: one log line, and one notice on the next tool result (mcp-pending-notices.js).
 * The temp folder is not judged here: it is never a filesystem root.
 */
'use strict';

const path = require('path');

const noted = new Set();

/**
 * Is `p` a filesystem root, by its text or by its real path? False when its real path cannot be read (it then
 * counts as before: the doors judge it by their own rules).
 * @param {string} p
 * @param {{platform?: string, realpath?: (p: string) => string}} [deps] tests only
 * @returns {boolean}
 */
function isFilesystemRoot(p, deps = {}) {
  const P = (deps.platform || process.platform) === 'win32' ? path.win32 : path.posix;
  const isRoot = (x) => { const r = P.resolve(String(x)); return P.parse(r).root === r; };
  try { if (isRoot(p)) { return true; } } catch { return false; }
  let real;
  try { real = (deps.realpath || require('./utils/trusted-real').trustedRealpath)(String(p)); } catch { return false; }
  try { return !!real && isRoot(real); } catch { return false; }
}

/**
 * The values of `sources` that are not filesystem roots; each one left out is said once (log and notice).
 * @param {Array<[string, unknown]>} sources [label, value] pairs: the label names the source in the notice
 * @returns {string[]}
 */
function usableSources(sources) {
  const out = [];
  for (const [label, value] of sources) {
    if (!value) { continue; }
    if (module.exports.isFilesystemRoot(String(value))) { noteRootSource(label, String(value)); continue; }
    out.push(String(value));
  }
  return out;
}

/** Say once that `label` (`value`) is a filesystem root and is not used. */
function noteRootSource(label, value) {
  const key = `${label}\0${value}`;
  if (noted.has(key)) { return; }
  noted.add(key);
  const { runText } = require('./council/run-text');
  const line = `Notice: ${label} (${runText(value)}) is a filesystem root, so amicus does not count it as a folder that allows `
    + 'projects or file reads over MCP: it would allow every folder on that volume. Name a project inside a folder the MCP '
    + 'client opened or one listed in AMICUS_PROJECT_ROOTS.';
  require('./utils/logger').logger.warn('MCP source not used: it is a filesystem root', { source: label, path: value });
  require('./mcp-pending-notices').queueMcpNotice(line);
}

/** Forget which sources were said (a test seam). */
function resetRootSourceNotes() { noted.clear(); }

module.exports = { isFilesystemRoot, usableSources, resetRootSourceNotes };
