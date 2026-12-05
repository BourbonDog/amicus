/**
 * @module mcp-default-project
 * The MCP server's DEFAULT project, for a call with no `project` argument (mcp-server.js :: getProjectDir,
 * resolveProjectDir): the first of AMICUS_PROJECT_DIR (when it exists), the root the MCP client declared, the
 * folder the server's process is in (when it exists) and the home folder that is not a filesystem root
 * (mcp-root-sources.js :: isFilesystemRoot, on the physical path). A root that is passed over is said once (a log
 * line and a notice on the tool result). When every one of them is a root (a container whose home folder is `/`,
 * started in `/`, say), the call is refused with a sentence that says what to set.
 */
'use strict';

const fs = require('fs');
const os = require('os');
const { canonicalProjectPath } = require('./utils/project-path');

/** The refusal when no source can be the default project. */
const NO_PROJECT = 'amicus has no project folder to use: AMICUS_PROJECT_DIR, the root the MCP client declared, the folder '
  + 'the MCP server was started in and the home folder are each missing or a filesystem root. Pass a project, or set '
  + "AMICUS_PROJECT_DIR in the MCP server's environment to the project folder.";

/** Is `p` usable as the default project? A root is said once and passed over. */
function usable(label, p, mustExist) {
  if (!p || (mustExist && !fs.existsSync(p))) { return false; }
  const rs = require('./mcp-root-sources');
  if (rs.isFilesystemRoot(String(p))) { rs.noteRootSource(label, String(p)); return false; }
  return true;
}

/** AMICUS_PROJECT_DIR, canonical, when it exists and is not a filesystem root; else null. */
function envProject() {
  const env = process.env.AMICUS_PROJECT_DIR;
  return usable('AMICUS_PROJECT_DIR', env, true) ? canonicalProjectPath(env) : null;
}

/**
 * @param {{clientRoot?: string|null}} [o] the client's declared root, when the caller asked for it (canonical)
 * @returns {string} the default project, canonical; throws NO_PROJECT when there is none
 */
function defaultProjectDir({ clientRoot = null } = {}) {
  const env = envProject();
  if (env) { return env; }
  if (usable('the root the MCP client declared', clientRoot, false)) { return clientRoot; }
  const cwd = process.cwd();
  if (usable('the folder the MCP server was started in', cwd, true)) { return canonicalProjectPath(cwd); }
  const home = os.homedir();
  if (usable('the home folder', home, false)) { return canonicalProjectPath(home); }
  throw new Error(NO_PROJECT);
}

module.exports = { defaultProjectDir, envProject, NO_PROJECT };
