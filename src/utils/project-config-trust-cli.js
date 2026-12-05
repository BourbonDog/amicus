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
/** `--no-trust-project-config`: an explicit no, like `=false`; it takes no value. */
const NO_FLAG = `no-${T.TRUST_FLAG}`;
const FLAG_VALUE_ERROR = `Error: --${T.TRUST_FLAG} takes no value, or one of true, 1, false, 0`;
const NO_FLAG_VALUE_ERROR = `Error: --${NO_FLAG} takes no value`;
const FLAG_SPACED_ERROR = `Error: --${T.TRUST_FLAG} does not take a separate value: write `
  + `--${T.TRUST_FLAG}=<value>, or use --${NO_FLAG}`;
const FLAG_CONFLICT_ERROR = `Error: --${T.TRUST_FLAG} was given both to trust and not to trust the project`;
const FLAG_COMMAND_ERROR = `Error: --${T.TRUST_FLAG} applies only to commands that start the engine: `
  + 'start, continue, resume, fanout, council run, models --check --live';

/**
 * Every occurrence of either form, in typing order (parseArgs keeps repeats as an array).
 * @param {object} args parsed CLI args
 * @returns {Array<'yes'|'no'|'bad'|'badNo'>}
 */
function occurrences(args) {
  const list = (k) => (Object.prototype.hasOwnProperty.call(args, k) && args[k] !== undefined ? [].concat(args[k]) : []);
  const yesNo = list(T.TRUST_FLAG).map((v) => (FLAG_VALUES.has(v) ? (FLAG_VALUES.get(v) ? 'yes' : 'no') : 'bad'));
  return yesNo.concat(list(NO_FLAG).map((v) => (v === true ? 'no' : 'badNo')));
}

/**
 * True when either form was typed bare and immediately followed by a boolean-looking positional
 * (cli.js :: parseArgs records it without consuming the token: a prompt word keeps its meaning).
 * @param {object} args parsed CLI args
 * @returns {boolean}
 */
function spaced(args) {
  const s = args.__spacedValues;
  return !!s && typeof s.has === 'function' && (s.has(T.TRUST_FLAG) || s.has(NO_FLAG));
}

/**
 * This process's choice: true (trust), false (an explicit no, which decides), null (not given).
 * Anything a usage error would refuse reads as false, so it never trusts.
 * @param {object} args parsed CLI args
 * @returns {boolean|null}
 */
function readTrustFlag(args) {
  const occ = occurrences(args);
  if (!occ.length) { return null; }
  if (spaced(args)) { return false; }
  return occ.every((o) => o === 'yes');
}

/**
 * The usage error for this command's `--trust-project-config` / `--no-trust-project-config`, or
 * null. Any invalid occurrence, or a trust and a no together, is an error whatever the order (never
 * last-wins). The value is never echoed.
 * @param {object} args parsed CLI args
 * @returns {{code: string, message: string, hint: string|null}|null}
 */
function trustFlagUsageError(args) {
  const occ = occurrences(args);
  const err = (message) => ({ code: 'BAD_ARGS', message, hint: null });
  if (!occ.length) { return null; }
  if (spaced(args)) { return err(FLAG_SPACED_ERROR); }
  if (occ.includes('bad')) { return err(FLAG_VALUE_ERROR); }
  if (occ.includes('badNo')) { return err(NO_FLAG_VALUE_ERROR); }
  if (occ.includes('yes') && occ.includes('no')) { return err(FLAG_CONFLICT_ERROR); }
  if (!startsEngine(args)) { return err(FLAG_COMMAND_ERROR); }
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
  T.setCliTrustFlag(readTrustFlag(args));
  if (!startsEngine(args)) { return null; }
  const dir = typeof args.cwd === 'string' && args.cwd ? args.cwd : process.cwd();
  const { line, problem } = T.noticeFor(dir, deps);
  if (line) {
    try { write(`${line}\n`); } catch { /* a dead stderr never blocks the run */ }
    if (problem) { T.markProblemSurfaced(problem); }
  }
  return line;
}

module.exports = { ENGINE_COMMANDS, startsEngine, readTrustFlag, trustFlagUsageError, applyCliTrust };
