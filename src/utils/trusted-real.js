/**
 * A TRUSTED folder's real path (utils/fence-resolver.js contract point 3: the project root, which is the user's
 * own cwd, --cwd or --project, or an MCP argument that passed the text gate and the allowlist; a trusted folder
 * of utils/trusted-roots.js (TEMP, home, the process folder, the AMICUS_* folders); the part of a host-declared
 * root up to a component spelled otherwise (mcp-client-root.js). Never a path that comes from a file). fs.realpathSync.native, because Node's JS fs.realpathSync keeps an 8.3 short name
 * (`C:\PROGRA~1` stays so) while every directory listing spells the long one: a project opened through a
 * short spelling (a cwd or TEMP spelled `C:\Users\RUNNER~1\...`) would otherwise see its own runs, recorded
 * with the long spelling, as lying outside it. One exception: a root that was not opened as a network share
 * but whose native answer is one (a mapped drive `Z:\` answers `\\server\share\...`) keeps Node's JS answer,
 * the root as the user opened it, so the text gate keeps judging the project's paths against that root.
 * Leaf module: fs, ./root-gate.
 */
'use strict';

const { isRemoteRootText } = require('./root-gate');

/**
 * @param {string} p the trusted root
 * @returns {string} its real path; throws as realpath does
 */
function trustedRealpath(p) {
  const fs = require('fs');
  const native = fs.realpathSync.native;
  if (typeof native !== 'function') { return fs.realpathSync(p); } // a stand-in for realpathSync without one (tests)
  const real = native(p);
  return isRemoteRootText(String(real)) && !isRemoteRootText(String(p)) ? fs.realpathSync(p) : real;
}

module.exports = { trustedRealpath };
