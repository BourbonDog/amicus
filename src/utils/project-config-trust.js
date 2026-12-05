// src/utils/project-config-trust.js
'use strict';

/**
 * @module utils/project-config-trust
 * Project-level engine configuration (a project's `opencode.json`, `opencode.jsonc` and
 * `.opencode/` directory) is no longer loaded unless the project is trusted.
 *
 * Two layers honour that one decision:
 *  - the engine: `opencode-client.js :: startServer` spawns it inside `withProjectConfigFlag`, which
 *    sets OPENCODE_DISABLE_PROJECT_CONFIG=1 for the synchronous spawn only (the pinned SDK copies
 *    process.env into the child before its first await; the same pattern as
 *    `engine-output-flag.js :: withOutputTokenFlag`);
 *  - amicus itself: `opencode-client.js :: loadMcpConfig` reads `<project>/opencode.json` only when
 *    trusted.
 *
 * The opt-in, highest precedence first; the first source that is SET decides, and a malformed value
 * at that source fails closed (untrusted, with a problem the notice names):
 *  1. the CLI flag `--trust-project-config` (never honoured under the MCP server: see
 *     MCP_SERVER_ENV);
 *  2. the env var AMICUS_TRUST_PROJECT_CONFIG: `1`/`true` trust, `0`/`false`/empty do not;
 *  3. the amicus config key `trustProjectConfig`: `true` trusts, `false` does not.
 *
 * `formatIgnoredNotice` is the ONE home of the notice sentence.
 */

const fs = require('fs');
const { ENGINE_CONFIG_ENTRIES, findProjectEngineConfig } = require('./project-config-finder');

const TRUST_FLAG = 'trust-project-config';
const TRUST_ENV = 'AMICUS_TRUST_PROJECT_CONFIG';
const TRUST_CONFIG_KEY = 'trustProjectConfig';
/** Set to '1' by `cli-handlers.js :: handleMcp` in the MCP server process; every CLI child it
 * spawns inherits it, so a flag that reached a child's argv from a tool call is not honoured. */
const MCP_SERVER_ENV = 'AMICUS_UNDER_MCP_SERVER';
const ENGINE_DISABLE_ENV = 'OPENCODE_DISABLE_PROJECT_CONFIG';

const PROBLEMS = Object.freeze({
  flagUnderMcp: `--${TRUST_FLAG} is not accepted when amicus runs under its MCP server`,
  envValue: `${TRUST_ENV} must be 1, true, 0 or false`,
  configUnreadable: 'the amicus config could not be read',
  configValue: `${TRUST_CONFIG_KEY} in the amicus config must be true or false`,
  engineEnvSet: `your environment sets ${ENGINE_DISABLE_ENV}, so project-level engine configuration stays ignored`,
});
/** The same reasons for the MCP form of the sentence, which names no flag, variable or key. */
const MCP_REASONS = Object.freeze({
  [PROBLEMS.flagUnderMcp]: 'a command-line trust flag is not accepted under the MCP server',
  [PROBLEMS.envValue]: 'the environment setting has a value that is not accepted',
  [PROBLEMS.configUnreadable]: 'the amicus config could not be read',
  [PROBLEMS.configValue]: 'the config setting is not true or false',
  [PROBLEMS.engineEnvSet]: 'the environment keeps project-level engine configuration disabled',
});

/** This CLI process's flag: true (trust), false (an explicit no, which decides), null (unset). */
let cliFlag = null;
/** The problems this process has already written to stderr (one line per distinct problem). */
const surfaced = new Set();

/** @param {boolean|null} on true or false as typed on this CLI process; anything else is unset */
function setCliTrustFlag(on) { cliFlag = on === true || on === false ? on : null; }

/** @returns {boolean|null} */
function getCliTrustFlag() { return cliFlag; }

/** @param {string} problem a PROBLEMS value this process's stderr already carries */
function markProblemSurfaced(problem) { surfaced.add(problem); }

/** @param {string} problem @returns {boolean} */
function isProblemSurfaced(problem) { return surfaced.has(problem); }

function resetProblemsSurfaced() { surfaced.clear(); }

/**
 * @param {object} env
 * @returns {{set: boolean, trusted: boolean, problem: string|null}}
 */
function readEnvOptIn(env) {
  if (!Object.prototype.hasOwnProperty.call(env, TRUST_ENV) || env[TRUST_ENV] === undefined) {
    return { set: false, trusted: false, problem: null };
  }
  const raw = env[TRUST_ENV];
  if (raw === '1' || raw === 'true') { return { set: true, trusted: true, problem: null }; }
  if (raw === '0' || raw === 'false' || raw === '') { return { set: true, trusted: false, problem: null }; }
  return { set: true, trusted: false, problem: PROBLEMS.envValue };
}

/**
 * @param {string} configPath the amicus config.json path
 * @param {object} fsImpl
 * @returns {{set: boolean, trusted: boolean, problem: string|null}}
 */
function readConfigOptIn(configPath, fsImpl) {
  let parsed;
  try {
    if (!fsImpl.existsSync(configPath)) { return { set: false, trusted: false, problem: null }; }
    const text = fsImpl.readFileSync(configPath, 'utf-8');
    if (!text || !text.trim()) { return { set: false, trusted: false, problem: null }; }
    parsed = JSON.parse(text);
  } catch {
    return { set: true, trusted: false, problem: PROBLEMS.configUnreadable };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { set: true, trusted: false, problem: PROBLEMS.configUnreadable };
  }
  if (!Object.prototype.hasOwnProperty.call(parsed, TRUST_CONFIG_KEY)) {
    return { set: false, trusted: false, problem: null };
  }
  const v = parsed[TRUST_CONFIG_KEY];
  if (v === true) { return { set: true, trusted: true, problem: null }; }
  if (v === false) { return { set: true, trusted: false, problem: null }; }
  return { set: true, trusted: false, problem: PROBLEMS.configValue };
}

/**
 * True when the user's own environment already sets the engine variable to a value the engine
 * reads as set (its parser: lower-cased `true`, or `1`).
 * @param {object} env
 * @returns {boolean}
 */
function engineEnvDisables(env) {
  const v = env[ENGINE_DISABLE_ENV];
  return typeof v === 'string' && (v.toLowerCase() === 'true' || v === '1');
}

/**
 * Decide whether project-level engine configuration is trusted. Never throws. An opt-in is not
 * applied when the user's own environment sets OPENCODE_DISABLE_PROJECT_CONFIG: that variable is
 * respected (the engine ignores project configuration), and the result says so.
 * @param {{env?: object, configPath?: string, flag?: boolean, fs?: object}} [deps]
 * @returns {{trusted: boolean, source: 'flag'|'env'|'config'|null, problem: string|null}}
 */
function resolveProjectConfigTrust(deps = {}) {
  const env = deps.env || process.env;
  const t = readOptIn(env, deps);
  if (t.trusted && engineEnvDisables(env)) { return { trusted: false, source: t.source, problem: PROBLEMS.engineEnvSet }; }
  return t;
}

/**
 * @param {object} env
 * @param {{configPath?: string, flag?: boolean|null, fs?: object}} deps
 * @returns {{trusted: boolean, source: 'flag'|'env'|'config'|null, problem: string|null}}
 */
function readOptIn(env, deps) {
  const flag = deps.flag === undefined ? cliFlag : (deps.flag === true || deps.flag === false ? deps.flag : null);
  // An explicit no on the command line decides, also under the MCP server (it can only lower trust).
  if (flag === false) { return { trusted: false, source: 'flag', problem: null }; }
  if (flag === true) {
    if (env[MCP_SERVER_ENV] === '1') { return { trusted: false, source: 'flag', problem: PROBLEMS.flagUnderMcp }; }
    return { trusted: true, source: 'flag', problem: null };
  }
  const e = readEnvOptIn(env);
  if (e.set) { return { trusted: e.trusted, source: 'env', problem: e.problem }; }
  let configPath = deps.configPath;
  if (configPath === undefined) {
    try { configPath = require('./config').getConfigPath(); } catch {
      return { trusted: false, source: 'config', problem: PROBLEMS.configUnreadable };
    }
  }
  const c = readConfigOptIn(configPath, deps.fs || fs);
  return { trusted: c.trusted, source: c.set ? 'config' : null, problem: c.problem };
}

/**
 * Run `fn` (the synchronous engine spawn) with OPENCODE_DISABLE_PROJECT_CONFIG=1 in `env` unless
 * trusted, restoring the prior value before returning. Trusted leaves `env` untouched.
 * @template T
 * @param {boolean} trusted
 * @param {() => T} fn
 * @param {object} [env]
 * @returns {T}
 */
function withProjectConfigFlag(trusted, fn, env = process.env) {
  if (trusted === true) { return fn(); }
  const had = Object.prototype.hasOwnProperty.call(env, ENGINE_DISABLE_ENV);
  const saved = env[ENGINE_DISABLE_ENV];
  env[ENGINE_DISABLE_ENV] = '1';
  try {
    return fn();
  } finally {
    if (had) { env[ENGINE_DISABLE_ENV] = saved; } else { delete env[ENGINE_DISABLE_ENV]; }
  }
}

/** The MCP shared engine's trust was decided when it started; the present setting differs (noticeFor's engineTrusted). */
const ENGINE_RESTART = 'The engine serving this call was started under a different trust setting; restarting the MCP server applies the current one.';

/**
 * THE notice sentence (one home).
 * `engineTrusted` (MCP wording only): the trust the MCP shared engine serving the call was started under, given
 * only when it differs from the present setting. true: the line says the configuration is loaded for this call;
 * false: that it was not loaded. Either way it ends with what restarting the MCP server does, in place of the
 * route sentence.
 * @param {{kinds: string[], problem?: string|null, viaMcp?: boolean, engineTrusted?: boolean}} o
 * @returns {string} one line, no trailing newline
 */
function formatIgnoredNotice({ kinds, problem = null, viaMcp = false, engineTrusted }) {
  const where = kinds.length ? `; ignored here: ${kinds.join(', ')}.` : '.';
  if (viaMcp) {
    // Read by whoever reads the MCP server's output, an agent included: no route is named.
    const why = problem ? ` The trust setting was not applied: ${MCP_REASONS[problem] || 'it could not be read'}.` : '';
    if (engineTrusted === true) {
      const found = kinds.length ? `: ${kinds.join(', ')}.` : '.';
      return `Notice: project-level engine configuration is loaded for this call${found} ${ENGINE_RESTART}${why}`;
    }
    if (engineTrusted === false) { return `Notice: project-level engine configuration was not loaded${where} ${ENGINE_RESTART}${why}`; }
    return `Notice: project-level engine configuration was not loaded${where} The person running amicus can `
      + `choose to trust this project: see "Project-level engine configuration" in docs/configuration.md.${why}`;
  }
  const how = `To trust it, pass --${TRUST_FLAG}, set ${TRUST_ENV}=1, or set "${TRUST_CONFIG_KEY}": true in the amicus config.`;
  const why = problem ? ` The trust setting was not applied: ${problem}.` : '';
  return `Notice: project-level engine configuration is no longer loaded unless trusted${where} ${how}${why}`;
}

/**
 * @param {string} dir the project directory
 * @param {{env?: object, configPath?: string, flag?: boolean, fs?: object, home?: string, viaMcp?: boolean, engineTrusted?: boolean}} [deps] viaMcp: the MCP wording whatever the environment (mcp-notices.js); engineTrusted: the trust the MCP shared engine serving the call was started under (its handle's projectConfigTrusted), which decides over the present setting
 * @returns {string|null} the notice, or null when trusted, or when there is nothing to ignore and
 *   no trust setting failed to apply (a failed one is always surfaced)
 */
function projectConfigNotice(dir, deps = {}) { return noticeFor(dir, deps).line; }

/**
 * projectConfigNotice plus the problem it names (the CLI marks that problem as surfaced).
 * @param {string} dir
 * @param {object} [deps] as projectConfigNotice
 * @returns {{line: string|null, problem: string|null}}
 */
function noticeFor(dir, deps = {}) {
  const env = deps.env || process.env;
  const t = resolveProjectConfigTrust({ env, configPath: deps.configPath, flag: deps.flag });
  // The shared engine serves the call with the trust it started under; a present setting that differs is named.
  const engine = typeof deps.engineTrusted === 'boolean' && deps.engineTrusted !== t.trusted ? deps.engineTrusted : undefined;
  if (engine === undefined && t.trusted) { return { line: null, problem: null }; }
  const kinds = findProjectEngineConfig(dir, { fs: deps.fs, home: deps.home });
  if (!kinds.length && !t.problem) { return { line: null, problem: null }; }
  const viaMcp = deps.viaMcp === true || env[MCP_SERVER_ENV] === '1';
  return { line: formatIgnoredNotice({ kinds, problem: t.problem, viaMcp, engineTrusted: viaMcp ? engine : undefined }), problem: t.problem };
}

/**
 * Engine start (`opencode-client.js :: startServer`): a trust setting that was not applied is never
 * silent. The sentence goes to logger.warn (debug.log for an MCP-spawned CLI child, whose LOG_LEVEL
 * is info) and, once per process per distinct problem, to stderr unless the CLI notice already put it there: the
 * logger's default level is `error`, so warn alone is dropped in the MCP server's own process.
 * @param {{problem: string|null}} trust resolveProjectConfigTrust's result
 * @param {{env?: object}} [deps]
 * @returns {string|null} the sentence, or null when there is no problem
 */
function reportTrustProblem(trust, deps = {}) {
  if (!trust || !trust.problem) { return null; }
  const env = deps.env || process.env;
  const line = formatIgnoredNotice({ kinds: [], problem: trust.problem, viaMcp: env[MCP_SERVER_ENV] === '1' });
  try { require('./logger').logger.warn(line); } catch { /* logging never blocks an engine start */ }
  if (!surfaced.has(trust.problem)) {
    surfaced.add(trust.problem);
    try { process.stderr.write(`${line}\n`); } catch { /* a dead stderr never blocks an engine start */ }
  }
  return line;
}

module.exports = {
  TRUST_FLAG, TRUST_ENV, TRUST_CONFIG_KEY, MCP_SERVER_ENV, ENGINE_DISABLE_ENV, ENGINE_CONFIG_ENTRIES,
  PROBLEMS,
  setCliTrustFlag, getCliTrustFlag, markProblemSurfaced, isProblemSurfaced, resetProblemsSurfaced,
  resolveProjectConfigTrust, withProjectConfigFlag, findProjectEngineConfig, formatIgnoredNotice,
  projectConfigNotice, noticeFor, reportTrustProblem,
};
