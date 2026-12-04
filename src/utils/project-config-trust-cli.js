// src/utils/project-config-trust-cli.js
'use strict';

/**
 * @module utils/project-config-trust-cli
 * The CLI side of `utils/project-config-trust.js`: which commands start an engine, recording
 * `--trust-project-config` for this process, and printing the one notice line. The decision and
 * the sentence itself live in `project-config-trust.js`.
 */

const T = require('./project-config-trust');

/** The flag's accepted inline values (`--trust-project-config=<v>`); the bare flag is `true`. */
const FLAG_VALUES = new Map([[true, true], ['true', true], ['1', true], ['false', false], ['0', false]]);
const FLAG_VALUE_ERROR = `Error: --${T.TRUST_FLAG} takes no value, or one of true, 1, false, 0`;
const FLAG_COMMAND_ERROR = `Error: --${T.TRUST_FLAG} applies only to commands that start the engine: `
  + 'start, continue, resume, fanout, council run, models --check --live';

/**
 * @param {*} value `args['trust-project-config']` as parseArgs left it
 * @returns {boolean} true only for the bare flag, `=true` or `=1`
 */
function readTrustFlag(value) { return FLAG_VALUES.get(value) === true; }

/**
 * The usage error for this command's `--trust-project-config`, or null. The value is never echoed.
 * @param {object} args parsed CLI args
 * @returns {{code: string, message: string, hint: string|null}|null}
 */
function trustFlagUsageError(args) {
  if (!Object.prototype.hasOwnProperty.call(args, T.TRUST_FLAG) || args[T.TRUST_FLAG] === undefined) { return null; }
  if (!FLAG_VALUES.has(args[T.TRUST_FLAG])) { return { code: 'BAD_ARGS', message: FLAG_VALUE_ERROR, hint: null }; }
  if (!startsEngine(args)) { return { code: 'BAD_ARGS', message: FLAG_COMMAND_ERROR, hint: null }; }
  return null;
}

/** CLI commands that start an engine scoped to the project (`council` only with `run`; `models`
 * only for its live probe, `models --check --live` without `--refresh`, which starts fanout legs). */
const ENGINE_COMMANDS = Object.freeze(['start', 'continue', 'resume', 'fanout']);

/**
 * @param {object} args parsed CLI args
 * @returns {boolean} true when this command starts an engine for a project
 */
function startsEngine(args) {
  const command = args._ && args._[0];
  if (command === 'models') { return !!(args.check && args.live === true && !args.refresh); }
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
  T.setCliTrustFlag(readTrustFlag(args[T.TRUST_FLAG]));
  if (!startsEngine(args)) { return null; }
  const dir = typeof args.cwd === 'string' && args.cwd ? args.cwd : process.cwd();
  const line = T.projectConfigNotice(dir, deps);
  if (line) {
    try { write(`${line}\n`); } catch { /* a dead stderr never blocks the run */ }
    T.setTrustProblemSurfaced(true);
  }
  return line;
}

module.exports = { ENGINE_COMMANDS, startsEngine, readTrustFlag, trustFlagUsageError, applyCliTrust };
