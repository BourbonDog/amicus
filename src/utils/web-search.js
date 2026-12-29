/**
 * @module utils/web-search
 * Which web search service a run's seats may use, and the engine variables that turn it on (#376).
 *
 * The engine offers its `websearch` tool only when it is SPAWNED with one of its search variables.
 * The setting, first match decides: the amicus config key `webSearch` ("parallel", "exa", "off" or
 * false); else the user's own engine search variables, left as they are; else Parallel. A setting
 * that cannot be read or understood, or an empty config file, means no search.
 *
 * A local provider may keep its own key in the variable the engine reads as a service's key (issue 377). It never
 * reaches the service: the one engine start passes it under another name (heldKeyVars), and search works without a key.
 *
 * The sentences about it live here (one home).
 */
'use strict';

const realFs = require('fs');

const WEB_SEARCH_CONFIG_KEY = 'webSearch';

const PROBLEMS = Object.freeze({
  configUnreadable: 'the amicus config could not be read',
  configEmpty: 'the amicus config file is empty',
  configValue: `${WEB_SEARCH_CONFIG_KEY} in the amicus config must be "parallel", "exa" or "off"`,
});

/** The variable each service's key is read from. Firecrawl is the page reader's alone: `webSearch` does not take it. */
const SERVICE_KEY_VARS = Object.freeze({ parallel: 'PARALLEL_API_KEY', exa: 'EXA_API_KEY', firecrawl: 'FIRECRAWL_API_KEY' });
const KEY_NAMES = Object.freeze({ parallel: 'a Parallel search key', exa: 'an Exa search key', firecrawl: 'a Firecrawl key' });

/** What the engine needs for each service. */
const SERVICE_VARS = Object.freeze({
  parallel: Object.freeze({ OPENCODE_ENABLE_PARALLEL: '1', OPENCODE_WEBSEARCH_PROVIDER: 'parallel' }),
  exa: Object.freeze({ OPENCODE_ENABLE_EXA: '1', OPENCODE_WEBSEARCH_PROVIDER: 'exa' }),
});

const PARALLEL_NAMES = ['OPENCODE_ENABLE_PARALLEL', 'OPENCODE_EXPERIMENTAL_PARALLEL'];
const EXA_NAMES = ['OPENCODE_ENABLE_EXA', 'OPENCODE_EXPERIMENTAL_EXA'];

/** The engine's reading of a variable as on. */
const isOn = (v) => typeof v === 'string' && ['true', 'yes', 'on', '1', 'y'].includes(v.toLowerCase());

const off = (source, problem = null) => ({ service: null, source, vars: {}, problem });

/** The service whose key the engine reads from this variable, or undefined. Any case: Windows takes it for the same variable. */
function serviceOfVar(name) {
  return Object.keys(SERVICE_KEY_VARS).find((s) => typeof name === 'string' && name.toUpperCase() === SERVICE_KEY_VARS[s]);
}

/** @param {object} [providers] the raw `config.providers` @param {string} service @returns {string|null} the provider that keeps its key in that service's variable */
function keyHolder(providers, service) {
  return Object.keys(providers || {}).find((id) => providers[id] && serviceOfVar(providers[id].apiKeyEnv) === service) || null;
}

/** Why no search key can be saved or removed there. @param {string} service @param {string} id the provider keyHolder found @returns {string} */
function heldKeyProblem(service, id) {
  return `local provider '${id}' already keeps its own key under ${SERVICE_KEY_VARS[service]}, the name ${KEY_NAMES[service]} needs. ` +
    `To free it, run: amicus key ${id} --remove, then: amicus key ${id} <its key>. Or remove the provider: amicus provider remove ${id}`;
}

/**
 * One name per spelling: outside Windows PARALLEL_API_KEY and parallel_api_key are two variables, and can hold two providers' keys.
 * A name that already starts like ours gets the start once more, so that no two names can become one.
 * Named mutants "ONEENGINENAME": one name for both spellings; reddens tests/utils/web-search.test.js "two providers, two spellings ...".
 * "ENGINENAMETAKEN": drop the second half of the condition; reddens "a provider's own variable that starts like ours ...".
 * @param {string} name a local provider's `apiKeyEnv` @returns {string} the name its key has inside the engine: never one a search service reads
 */
function engineKeyName(name) {
  return serviceOfVar(name) || /^AMICUS_ENGINE_/i.test(name) ? `AMICUS_ENGINE_${name}` : name;
}

/** The names under which .env can hold a local provider's key: its own, and the one a search service reads when it differs only in case. @param {string} name its `apiKeyEnv` @returns {string[]} */
function keyLinesOf(name) {
  return [...new Set([name, SERVICE_KEY_VARS[serviceOfVar(name)] || name])];
}

/**
 * For the engine spawn: a local provider's key moved off a search service's variable, or the engine would send it to that
 * service with each search. With a config that cannot be read neither variable reaches the engine, not even one the user
 * exported: nothing can tell whose key it is.
 * Named mutant "SPAWNUNKNOWN": ignore `problem`; reddens tests/opencode-client-sdk-spawn-timing.test.js "... not even one the shell exports".
 * @param {{config: object|null, problem: string|null}} [read] readAmicusConfig's answer @param {object} [env]
 * @returns {Object<string, string|undefined>} for withWebSearchVars
 */
function heldKeyVars({ config, problem } = readAmicusConfig(), env = process.env) {
  const vars = {};
  if (problem) { for (const name of Object.values(SERVICE_KEY_VARS)) { vars[name] = undefined; } }
  for (const entry of Object.values((config && config.providers) || {})) {
    const name = entry && entry.apiKeyEnv;
    if (!name || engineKeyName(name) === name) { continue; }
    vars[engineKeyName(name)] = env[name];
    const service = serviceOfVar(name);
    if (service) { vars[SERVICE_KEY_VARS[service]] = undefined; }
  }
  return vars;
}

/**
 * The amicus config, and whether it can be trusted to say what is in it: the one home for "there is a file, but nothing can
 * be learned from it", which is not the same as "no file". Never throws.
 * @param {{configPath?: string, fs?: object}} [deps]
 * @returns {{config: object|null, problem: string|null, file: string}} `config` null with no problem: there is no file
 */
function readAmicusConfig({ configPath, fs = realFs } = {}) {
  let file = configPath || '';
  const answer = (config, problem = null) => ({ config, problem, file });
  let parsed;
  try {
    if (configPath === undefined) { file = require('./config').getConfigPath(); }
    // Read straight away: existsSync answers false for EACCES, EPERM and ELOOP too, which would turn search on.
    // Named mutant "EXISTSFIRST": answer(null) when existsSync is false; reddens "... cannot be reached ... is off".
    const text = fs.readFileSync(file, 'utf-8');
    // Named mutant "EMPTYDEFAULTS": answer(null) here; reddens tests/utils/web-search.test.js "an empty file ... is off".
    if (!text.trim()) { return answer(null, PROBLEMS.configEmpty); } // a crash can empty a file that said "off"
    parsed = JSON.parse(text);
  } catch (err) {
    if (err && err.code === 'ENOENT') { return answer(null); }
    // Named mutant "BROKENDEFAULTS": answer(null) here; reddens tests/utils/web-search.test.js
    // "a file holding ... is off, not the default".
    return answer(null, PROBLEMS.configUnreadable);
  }
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? answer(parsed) : answer(null, PROBLEMS.configUnreadable);
}

/** @param {object|null} parsed the config @param {string} key @returns {{set: boolean, value?: *}} a text value trimmed and lower-cased */
function settingValue(parsed, key) {
  // Any spelling of the key counts: a mistyped off switch must not send anything. The exact one decides.
  // Named mutant "EXACTKEYONLY": drop the case-blind match; reddens "the key spelled ... counts as the setting".
  const spelled = Object.keys(parsed || {}).filter((k) => k.toLowerCase() === key.toLowerCase());
  if (spelled.length === 0) { return { set: false }; }
  const raw = parsed[spelled.includes(key) ? key : spelled[0]];
  return { set: true, value: typeof raw === 'string' ? raw.trim().toLowerCase() : raw };
}

/** @returns {object|null} the resolution the config decides, or null when it says nothing */
function configChoice(parsed) {
  const { set, value } = settingValue(parsed, WEB_SEARCH_CONFIG_KEY);
  if (!set) { return null; }
  if (value === false || value === 'off') { return off('config'); }
  if (value === 'parallel' || value === 'exa') {
    return { service: value, source: 'config', vars: { ...SERVICE_VARS[value] }, problem: null };
  }
  // Named mutant "BADVALUEDEFAULTS": return null here; reddens "... is off, with a problem".
  return off('config', PROBLEMS.configValue);
}

/**
 * Never throws.
 * @param {{env?: object, configPath?: string, fs?: object, read?: object}} [deps] `read`: a readAmicusConfig answer the caller already has
 * @returns {{service: 'parallel'|'exa'|null, source: 'config'|'env'|'default',
 *   vars: Object<string,string>, problem: string|null}} `vars` go around the engine spawn
 */
function resolveWebSearch({ env = process.env, configPath, fs, read } = {}) {
  const { config, problem } = read || readAmicusConfig({ configPath, fs });
  if (problem) { return off('config', problem); }
  const fromConfig = config && configChoice(config);
  if (fromConfig) { return fromConfig; }

  const provider = env.OPENCODE_WEBSEARCH_PROVIDER;
  const chosen = provider === 'exa' || provider === 'parallel' ? provider : null;
  // An empty value counts as not set: the engine will not start on an empty one, and the default replaces it.
  // Named mutant "EMPTYISSET": test `!== undefined` alone; reddens "an empty variable counts as not set".
  const userSet = [...PARALLEL_NAMES, ...EXA_NAMES].some((n) => env[n] !== undefined && env[n] !== '');
  const experimental = isOn(env.OPENCODE_EXPERIMENTAL);
  if (userSet || experimental) {
    const parallel = PARALLEL_NAMES.some((n) => isOn(env[n]));
    const named = parallel || EXA_NAMES.some((n) => isOn(env[n]));
    // The broad switch turns the engine's search on, but setting it is not choosing search: 'default' keeps an all-local run offline.
    // Named mutant "EXPERIMENTALCHOOSES": 'env' always; reddens "... is not the user choosing search".
    return { service: named || experimental ? chosen || (parallel ? 'parallel' : 'exa') : null,
      source: experimental && !named ? 'default' : 'env', vars: {}, problem: null };
  }
  return { service: chosen || 'parallel', source: 'default', vars: { OPENCODE_ENABLE_PARALLEL: '1' }, problem: null };
}

/** @param {object} [agents] the run's agent map @returns {boolean} whether any agent has the websearch tool */
function agentsMaySearch(agents) {
  return Object.values(agents || {}).some((a) => Boolean(a && a.tools && a.tools.websearch === true));
}

/**
 * Run `fn` (the synchronous engine spawn) with `vars` in `env`, restoring each name before
 * returning, as engine-output-flag.js :: withOutputTokenFlag does and for the same reason.
 * @template T
 * @param {Object<string,string|undefined>} vars undefined: absent for the call
 * @param {() => T} fn
 * @param {object} [env]
 * @returns {T}
 */
function withWebSearchVars(vars, fn, env = process.env) {
  const saved = Object.keys(vars).map((name) => [name, Object.prototype.hasOwnProperty.call(env, name), env[name]]);
  for (const [name, value] of Object.entries(vars)) { if (value === undefined) { delete env[name]; } else { env[name] = value; } }
  try {
    return fn();
  } finally {
    // Named mutant "NORESTORE": drop this loop; reddens "restores absent as absent" and the start tests.
    // `delete`, not `= undefined`: process.env would store the string 'undefined'.
    for (const [name, had, value] of saved) {
      if (had) { env[name] = value; } else { delete env[name]; }
    }
  }
}

const SENT = Object.freeze({
  parallel: 'Parallel (search.parallel.ai). Their search queries, which can quote your briefing or files they read, go there with a session id and the model\'s name',
  exa: 'Exa (mcp.exa.ai). Their search queries, which can quote your briefing or files they read, go there',
});

/** @param {'parallel'|'exa'} service @param {string} configPath @returns {string} */
function webSearchNotice(service, configPath) {
  return `Notice: seats can search the web through ${SENT[service]}. To turn web search off, set "${WEB_SEARCH_CONFIG_KEY}": "off" in ${configPath}.`;
}

/** @param {string} problem @returns {string} */
function webSearchOffNotice(problem) {
  return `Notice: web search is off for this run: ${problem}.`;
}

/** @param {{source: string, problem: string|null}} resolved an off resolution @returns {string} why it is off */
function offReason(resolved) {
  return resolved.problem || (resolved.source === 'config'
    ? `"${WEB_SEARCH_CONFIG_KEY}" is off in the amicus config`
    : 'this environment sets the engine\'s search variables to off');
}

/**
 * What a Parallel key that was just saved does now: saving one never changes the setting (issue 377).
 * @param {{service: string|null, source: string, problem: string|null}} resolved @param {string} configPath @returns {string}
 */
function webSearchKeyNote(resolved, configPath) {
  if (resolved.service === 'parallel') { return 'Council searches now use this key and are billed to that Parallel account.'; }
  const why = resolved.service ? 'they go to Exa' : `web search is off (${offReason(resolved)})`;
  return `The key is saved, but council searches do not use it: ${why}. To use it there, set "${WEB_SEARCH_CONFIG_KEY}": "parallel" in ${configPath}.`;
}

/** @param {{source: string, problem: string|null}} resolved an off resolution @param {string} configPath */
function webSearchRefusal(resolved, configPath) {
  return `--tools websearch: web search is off (${offReason(resolved)}); nothing was launched. To turn it on, set "${WEB_SEARCH_CONFIG_KEY}": "parallel" or "exa" in ${configPath}`;
}

module.exports = {
  WEB_SEARCH_CONFIG_KEY, SERVICE_KEY_VARS, resolveWebSearch, agentsMaySearch, withWebSearchVars,
  settingValue, readAmicusConfig, serviceOfVar, keyHolder, heldKeyProblem, heldKeyVars, engineKeyName, keyLinesOf,
  webSearchNotice, webSearchOffNotice, webSearchRefusal, webSearchKeyNote, offReason,
};
