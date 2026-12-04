// src/utils/project-config-trust-cli.js
'use strict';

/**
 * @module utils/project-config-trust-cli
 * The CLI side of `utils/project-config-trust.js`: which commands start an engine, recording
 * `--trust-project-config` for this process, and printing the one notice line. The decision and
 * the sentence itself live in `project-config-trust.js`.
 */

const T = require('./project-config-trust');

/** CLI commands that start an engine scoped to the project (`council` only with `run`). */
const ENGINE_COMMANDS = Object.freeze(['start', 'continue', 'resume', 'fanout']);

/**
 * @param {object} args parsed CLI args
 * @returns {boolean} true when this command starts an engine for a project
 */
function startsEngine(args) {
  const command = args._ && args._[0];
  return ENGINE_COMMANDS.includes(command) || (command === 'council' && args._[1] === 'run');
}

/**
 * CLI entry (bin/amicus.js): record the flag for this process and, for a command that starts an
 * engine for a project, write the notice to `write` once. `mcp` never records the flag.
 * @param {object} args parsed CLI args (`args._[0]` command, `args.cwd` project)
 * @param {(line: string) => void} write
 * @param {object} [deps] forwarded to projectConfigNotice
 * @returns {string|null} the line written, or null
 */
function applyCliTrust(args, write, deps = {}) {
  const command = args._ && args._[0];
  if (command === 'mcp') { return null; }
  T.setCliTrustFlag(args[T.TRUST_FLAG] === true);
  if (!startsEngine(args)) { return null; }
  const dir = typeof args.cwd === 'string' && args.cwd ? args.cwd : process.cwd();
  const line = T.projectConfigNotice(dir, deps);
  if (line) { try { write(`${line}\n`); } catch { /* a dead stderr never blocks the run */ } }
  return line;
}

module.exports = { ENGINE_COMMANDS, startsEngine, applyCliTrust };
