'use strict';

/**
 * The engine is started by the SDK's server-create function, which names the engine by its bare
 * command name; amicus cannot change that command. So, around that one synchronous call (the SDK
 * spreads process.env into the spawn before its first await; tests/opencode-client-sdk-spawn-timing.test.js
 * pins that), amicus finds the engine on PATH only (program-path.js :: findProgram) and puts the
 * folder holding it FIRST on PATH, then restores PATH. The working folder is not searched on
 * Windows because every amicus entry process applies exe-search-guard.js, which the engine
 * spawn inherits. With no engine on PATH nothing changes: startServer has already checked the
 * engine binary, and the SDK reports a missing engine itself.
 *
 * What remains if that guard were ever absent from an entry process: the SDK's launcher looks in
 * the process working folder first on Windows whatever the guard says, and then hands the bare
 * name to cmd.exe or to Node's own lookup; only the guard keeps those two from taking a file named
 * like the engine in the working folder. tests/entry-exe-search-guard.test.js and the
 * `Windows only:` rows of tests/opencode-client-engine-lookup.test.js check it.
 */
const path = require('path');

/**
 * @param {() => *} fn the synchronous call that spawns the engine
 * @param {{env?: object, findProgram?: (name: string, deps: object) => (string|null)}} [deps]
 * @returns {*} fn's result
 */
function withEngineFirstOnPath(fn, deps = {}) {
  const env = deps.env || process.env;
  const find = deps.findProgram || require('./program-path').findProgram;
  const engine = find('opencode', { env });
  if (!engine) { return fn(); }
  const dir = path.dirname(engine);
  const saved = env.PATH;
  // Never an empty element: on POSIX an empty PATH entry means the current folder.
  env.PATH = saved ? `${dir}${path.delimiter}${saved}` : dir;
  try {
    return fn();
  } finally {
    if (saved === undefined) { delete env.PATH; } else { env.PATH = saved; }
  }
}

module.exports = { withEngineFirstOnPath };
