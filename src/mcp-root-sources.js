/**
 * @module mcp-root-sources
 * A filesystem root never counts as a SOURCE for the MCP project rule or read rule (mcp-path-door.js ::
 * mcpProjectRoots, mcpReadRoots): "at or below `/`" (or `C:\`, or a share root `\\host\share\`) is every folder on
 * that volume. That holds for the folder the server was started in, AMICUS_PROJECT_DIR, an AMICUS_PROJECT_ROOTS
 * entry and a root the MCP client declared; none of them is the default project either (mcp-default-project.js).
 * "Is a root" is judged on the PHYSICAL path: the source's real path through the trusted realpath
 * (utils/trusted-real.js, Node's native realpath), so a link to a root is a root, and a drive whose real path is a
 * folder (a subst drive, when the native realpath answers with the folder it stands for) is not. Only a source whose
 * real path cannot be read is judged by its text (such a source cannot be used by the doors anyway). A volume mounted
 * on a folder (/Volumes/USB, a Linux mount point, an NTFS mounted folder) is NOT a root here: amicus judges paths,
 * not volumes, so such a folder counts like any other folder; list a folder inside it instead.
 * A source left out is said once per process and source: one log line, and one notice on the next tool result, or
 * on the refusal it explains (mcp-pending-notices.js). The temp folder is not judged here.
 */
'use strict';

const path = require('path');

const noted = new Set();

/**
 * Is `p` a filesystem root, judged on its real path (by its text only when the real path cannot be read)?
 * @param {string} p
 * @param {{platform?: string, realpath?: (p: string) => string}} [deps] tests only
 * @returns {boolean}
 */
function isFilesystemRoot(p, deps = {}) {
  const P = (deps.platform || process.platform) === 'win32' ? path.win32 : path.posix;
  // A share spelled in the device namespace (`\\?\UNC\host\share\`, `\\.\UNC\host\share\`) is judged as `\\host\share\`:
  // path.win32.parse stops such a path at `\\?\UNC\`. (`\\?\C:\` needs nothing: parse already reads it as a root.)
  const plain = (r) => (P === path.win32 ? r.replace(/^\\\\[?.]\\UNC\\/i, '\\\\') : r);
  const isRoot = (x) => { const r = plain(P.resolve(String(x))); return P.parse(r).root === r; };
  let real = null;
  try { real = (deps.realpath || require('./utils/trusted-real').trustedRealpath)(String(p)); } catch { real = null; }
  try { return isRoot(real || p); } catch { return false; }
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
    + 'projects or file reads over MCP, nor use it as the default project: it would allow every folder on that volume. Name a project inside a folder the MCP '
    + 'client opened or one listed in AMICUS_PROJECT_ROOTS.';
  require('./utils/logger').logger.warn('MCP source not used: it is a filesystem root', { source: label, path: value });
  require('./mcp-pending-notices').queueMcpNotice(line);
}

/** Forget which sources were said (a test seam). */
function resetRootSourceNotes() { noted.clear(); }

module.exports = { isFilesystemRoot, usableSources, noteRootSource, resetRootSourceNotes };
