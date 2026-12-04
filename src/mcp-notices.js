// src/mcp-notices.js
'use strict';

/**
 * @module mcp-notices
 * The project-level engine configuration notice on the results of the MCP tools that start a run
 * (amicus_start on either of its paths, amicus_resume, amicus_continue, amicus_fanout,
 * amicus_council_run). The sentence has one home, `utils/project-config-trust.js ::
 * formatIgnoredNotice`, asked here for its MCP wording, which names no flag, variable or key. A
 * result carries it once: as the one entry of a `notices` array in its JSON (the sentence without
 * its `Notice: ` prefix, the wave document's convention) and as one text block (the whole line).
 * On amicus_start's shared-engine path the caller passes `engineTrusted`, the trust that engine was started
 * under (its handle's `projectConfigTrusted`): the notice describes that engine, and says when the present
 * setting differs that restarting the MCP server applies it. Every other path starts a fresh engine under the
 * present setting.
 */

const PREFIX = 'Notice: ';

/**
 * @param {string} cwd the project directory the run uses
 * @param {object} [deps] forwarded to `project-config-trust.js :: noticeFor` (env, configPath, flag, fs, home, engineTrusted)
 * @returns {{fields: {notices?: string[]}, blocks: Array<{type: 'text', text: string}>}}
 *   both empty when the project is trusted, or there is nothing to ignore and no trust setting failed
 */
function projectConfigNotice(cwd, deps = {}) {
  let line = null;
  try { line = require('./utils/project-config-trust').noticeFor(cwd, { ...deps, viaMcp: true }).line; }
  catch { line = null; } // a notice never fails the tool call
  if (!line) { return { fields: {}, blocks: [] }; }
  const sentence = line.startsWith(PREFIX) ? line.slice(PREFIX.length) : line;
  return { fields: { notices: [sentence] }, blocks: [{ type: 'text', text: line }] };
}

module.exports = { projectConfigNotice };
