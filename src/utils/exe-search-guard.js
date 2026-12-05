/**
 * Sets NoDefaultCurrentDirectoryInExePath=1 in every amicus entry process on Windows, so programs started by name are looked up on PATH.
 *
 * Windows looks in the current folder first unless the environment variable
 * NoDefaultCurrentDirectoryInExePath is set; Node's child_process and cmd.exe honour it. The
 * engine SDK's launcher (cross-spawn) does not: it checks the working folder itself, which is why
 * engine-path-first.js :: engineFolderRefusal exists. Every amicus entry process calls applyExeSearchGuard() as its first
 * statement (tests/entry-exe-search-guard.test.js checks this), and every child it starts
 * inherits the variable. Elsewhere it does nothing: a POSIX lookup never uses the current folder
 * unless PATH names it.
 *
 * No requires, so it can run before anything else loads.
 */
'use strict';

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
