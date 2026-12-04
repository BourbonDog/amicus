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
const os = require('os');
const path = require('path');

const TRUST_FLAG = 'trust-project-config';
const TRUST_ENV = 'AMICUS_TRUST_PROJECT_CONFIG';
const TRUST_CONFIG_KEY = 'trustProjectConfig';
/** Set to '1' by `cli-handlers.js :: handleMcp` in the MCP server process; every CLI child it
 * spawns inherits it, so a flag that reached a child's argv from a tool call is not honoured. */
const MCP_SERVER_ENV = 'AMICUS_UNDER_MCP_SERVER';
const ENGINE_DISABLE_ENV = 'OPENCODE_DISABLE_PROJECT_CONFIG';
/** The project-level entries the engine loads by walking up from a directory. */
const ENGINE_CONFIG_ENTRIES = Object.freeze(['opencode.json', 'opencode.jsonc', '.opencode']);

const PROBLEMS = Object.freeze({
  flagUnderMcp: `--${TRUST_FLAG} is not accepted when amicus runs under its MCP server`,
  envValue: `${TRUST_ENV} must be 1, true, 0 or false`,
  configUnreadable: 'the amicus config could not be read',
  configValue: `${TRUST_CONFIG_KEY} in the amicus config must be true or false`,
  engineEnvSet: `your environment sets ${ENGINE_DISABLE_ENV}, so project-level engine configuration stays ignored`,
});

let cliFlag = false;
/** True once this process has written a trust problem (or the CLI notice) to stderr. */
let problemSurfaced = false;

/** @param {boolean} on true only when `--trust-project-config` was typed on this CLI process */
function setCliTrustFlag(on) { cliFlag = on === true; }

/** @returns {boolean} */
function getCliTrustFlag() { return cliFlag; }

/** @param {boolean} on true once this process's stderr already carries the notice line */
function setTrustProblemSurfaced(on) { problemSurfaced = on === true; }

/** @returns {boolean} */
function getTrustProblemSurfaced() { return problemSurfaced; }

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
 * @param {{configPath?: string, flag?: boolean, fs?: object}} deps
 * @returns {{trusted: boolean, source: 'flag'|'env'|'config'|null, problem: string|null}}
 */
function readOptIn(env, deps) {
  const flag = deps.flag === undefined ? cliFlag : deps.flag === true;
  if (flag) {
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

/** @param {string} a @param {string} b @returns {boolean} */
function samePath(a, b) {
  const norm = (p) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));
  return norm(a) === norm(b);
}

/**
 * The project-level engine-config entries present from `startDir` up to the nearest directory
 * holding `.git` (inclusive), or the filesystem root. lstat only: nothing is read or followed, so a
 * link or a directory named `opencode.json` counts as present. The home directory's `.opencode` is
 * skipped (the engine loads it as user configuration, not project configuration).
 * @param {string} startDir
 * @param {{fs?: object, home?: string}} [deps]
 * @returns {string[]} kinds, in ENGINE_CONFIG_ENTRIES order, `.opencode` spelled `.opencode/`
 */
function findProjectEngineConfig(startDir, deps = {}) {
  const fsImpl = deps.fs || fs;
  const home = deps.home === undefined ? os.homedir() : deps.home;
  const present = (p) => {
    try { fsImpl.lstatSync(p); return true; } catch (err) { return !(err && err.code === 'ENOENT'); }
  };
  const found = new Set();
  let dir = path.resolve(startDir);
  for (;;) {
    for (const name of ENGINE_CONFIG_ENTRIES) {
      if (name === '.opencode' && home && samePath(dir, home)) { continue; }
      if (present(path.join(dir, name))) { found.add(name); }
    }
    if (present(path.join(dir, '.git'))) { break; }
    const parent = path.dirname(dir);
    if (parent === dir) { break; }
    dir = parent;
  }
  return ENGINE_CONFIG_ENTRIES.filter((n) => found.has(n)).map((n) => (n === '.opencode' ? '.opencode/' : n));
}

/**
 * THE notice sentence (one home).
 * @param {{kinds: string[], problem?: string|null, viaMcp?: boolean}} o
 * @returns {string} one line, no trailing newline
 */
function formatIgnoredNotice({ kinds, problem = null, viaMcp = false }) {
  const how = viaMcp
    ? `To trust it, set ${TRUST_ENV}=1 in the MCP server's environment or "${TRUST_CONFIG_KEY}": true in the amicus config.`
    : `To trust it, pass --${TRUST_FLAG}, set ${TRUST_ENV}=1, or set "${TRUST_CONFIG_KEY}": true in the amicus config.`;
  const why = problem ? ` The trust setting was not applied: ${problem}.` : '';
  const where = kinds.length ? `; ignored here: ${kinds.join(', ')}.` : '.';
  return `Notice: project-level engine configuration is no longer loaded unless trusted${where} ${how}${why}`;
}

/**
 * @param {string} dir the project directory
 * @param {{env?: object, configPath?: string, flag?: boolean, fs?: object, home?: string}} [deps]
 * @returns {string|null} the notice, or null when trusted, or when there is nothing to ignore and
 *   no trust setting failed to apply (a failed one is always surfaced)
 */
function projectConfigNotice(dir, deps = {}) {
  const env = deps.env || process.env;
  const t = resolveProjectConfigTrust({ env, configPath: deps.configPath, flag: deps.flag });
  if (t.trusted) { return null; }
  const kinds = findProjectEngineConfig(dir, { fs: deps.fs, home: deps.home });
  if (!kinds.length && !t.problem) { return null; }
  return formatIgnoredNotice({ kinds, problem: t.problem, viaMcp: env[MCP_SERVER_ENV] === '1' });
}

/**
 * Engine start (`opencode-client.js :: startServer`): a trust setting that was not applied is never
 * silent. The sentence goes to logger.warn (debug.log for an MCP-spawned CLI child, whose LOG_LEVEL
 * is info) and, once per process, to stderr unless the CLI notice already put it there: the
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
  if (!problemSurfaced) {
    problemSurfaced = true;
    try { process.stderr.write(`${line}\n`); } catch { /* a dead stderr never blocks an engine start */ }
  }
  return line;
}

module.exports = {
  TRUST_FLAG, TRUST_ENV, TRUST_CONFIG_KEY, MCP_SERVER_ENV, ENGINE_DISABLE_ENV, ENGINE_CONFIG_ENTRIES,
  PROBLEMS,
  setCliTrustFlag, getCliTrustFlag, setTrustProblemSurfaced, getTrustProblemSurfaced,
  resolveProjectConfigTrust, withProjectConfigFlag, findProjectEngineConfig, formatIgnoredNotice,
  projectConfigNotice, reportTrustProblem,
};
