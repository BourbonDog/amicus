/**
 * The path arguments of MCP tools that name a FILE the MCP server opens on an agent's word: amicus_council_run's
 * `briefingFile` (read in-process) and `claudeReviewFile` (handed, as its physical path, to the spawned
 * engine), and a path-form `pack` of amicus_start / amicus_fanout / amicus_council_run (read in-process).
 * Each comes from an agent's tool call, which hostile repository content can steer.
 * 1. mcpPathArgsError: the text rule, before any filesystem call (project-root-allowlist.js ::
 *    passesPathTextRule refuses a network, device or macOS /net path unless it lies under an allowed project
 *    root by text, and a path longer than the platform can open: utils/path-length.js). A local path or a pack
 *    NAME passes unchanged.
 * 2. mcpFileArgs / mcpPackRef: the door (mcp-path-door.js :: agentPath, kind 'file'): resolved component by
 *    component from the allowed root that holds it, no link anywhere below that root, a regular file. The
 *    caller operates on the physical paths returned, never on the text it was given.
 */
'use strict';

const path = require('path');
const { pathTextError } = require('./project-root-allowlist');

/**
 * @param {{briefingFile?: unknown, claudeReviewFile?: unknown, pack?: unknown}} input the tool input
 * @param {string} project the resolved project dir (claudeReviewFile is resolved against it)
 * @returns {string|null} a fixed refusal naming the argument (never its value), or null
 */
function mcpPathArgsError(input, project) {
  // claudeReviewFile is judged as written and as resolved against the project (on POSIX a written
  // `\\host\share` resolves to a local name below the project).
  const checks = [
    ['briefingFile', input.briefingFile],
    ['claudeReviewFile', input.claudeReviewFile],
    ['claudeReviewFile', input.claudeReviewFile ? path.resolve(project, String(input.claudeReviewFile)) : undefined],
    ['pack', input.pack],
  ];
  for (const [key, value] of checks) {
    if (value !== undefined && value !== null) {
      const error = pathTextError(key, String(value), [project]);
      if (error) { return error; }
    }
  }
  return null;
}

/**
 * A `pack` argument through the door when it names a FILE (pack/pack-store.js :: resolvePackRef's path form,
 * resolved against the process cwd as readPack resolves it); a pack NAME is returned unchanged (it names a
 * file in the user's own packs folder). The text rule comes first.
 * @param {unknown} pack
 * @param {string} [project]
 * @returns {{ref: string|undefined} | {error: string}}
 */
function mcpPackRef(pack, project, clientRoots = []) {
  if (pack === undefined) { return { ref: undefined }; }
  const textError = pathTextError('pack', String(pack), [project]);
  if (textError) { return { error: textError }; }
  const r = require('./pack/pack-store').resolvePackRef(pack);
  if (r.kind !== 'path') { return { ref: pack }; } // a name (or a malformed one, which readPack refuses)
  const door = require('./mcp-path-door');
  const d = door.agentPath(r.path, { label: 'pack', roots: door.mcpReadRoots({ project, clientRoots }) });
  return d.ok ? { ref: d.physical } : { error: d.message };
}

/**
 * amicus_council_run's file arguments through the door, after mcpPathArgsError.
 * @param {{briefingFile: string, claudeReviewFile?: unknown, pack?: unknown}} input
 * @param {string} project
 * @returns {{briefingFile: string, claudeReviewFile?: string, pack?: string} | {error: string}}
 */
function mcpFileArgs(input, project, clientRoots = []) {
  const { agentPath, mcpReadRoots } = require('./mcp-path-door');
  const roots = mcpReadRoots({ project, clientRoots }); // the one root policy for these reads
  const out = {};
  const files = [['briefingFile', input.briefingFile, undefined], ['claudeReviewFile', input.claudeReviewFile, project]];
  for (const [key, value, base] of files) {
    if (value === undefined || value === null || value === '') { continue; }
    const d = agentPath(String(value), { label: key, base, roots });
    if (!d.ok) { return { error: d.message }; }
    out[key] = d.physical;
  }
  const pk = mcpPackRef(input.pack, project, clientRoots);
  if (pk.error) { return { error: pk.error }; }
  if (pk.ref !== undefined) { out.pack = pk.ref; }
  out.roots = roots; // for a template path inside the pack (mcp-pack-apply.js)
  return out;
}

module.exports = { mcpPathArgsError, mcpPackRef, mcpFileArgs };
