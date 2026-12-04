'use strict';

/**
 * On Windows, the programs amicus and its child processes start by name (node, npm, git, the
 * engine, netstat, taskkill) are looked up on PATH only, never in the current folder.
 *
 * Windows looks in the current folder first unless the environment variable
 * NoDefaultCurrentDirectoryInExePath is set; Node's child_process, cmd.exe and the engine SDK's
 * launcher all honour it. Every amicus entry process calls applyExeSearchGuard() as its first
 * statement (tests/entry-exe-search-guard.test.js checks this), and every child it starts
 * inherits the variable. Elsewhere it does nothing: a POSIX lookup never uses the current folder
 * unless PATH names it.
 *
 * No requires, so it can run before anything else loads.
 */
const EXE_SEARCH_VAR = 'NoDefaultCurrentDirectoryInExePath';

/**
 * @param {object} [env] the environment to change (default process.env)
 * @param {string} [platform] default process.platform
 * @returns {boolean} true when the variable was set
 */
function applyExeSearchGuard(env = process.env, platform = process.platform) {
  if (platform !== 'win32') { return false; }
  env[EXE_SEARCH_VAR] = '1';
  return true;
}

module.exports = { applyExeSearchGuard, EXE_SEARCH_VAR };
