/**
 * Keys for web services that are not model providers (issue 377): the user's own Parallel key, for web search and the page
 * reader, and their Firecrawl key, for the page reader.
 * Kept in the same amicus .env as provider keys, but apart from provider-registry.js, which feeds routing and model lists.
 * The engine reads the variable from its environment; amicus only stores it. Exa is left out on purpose: the pinned engine
 * puts an Exa key in the request address, and a dropped connection then shows the whole key to the model.
 */
'use strict';

const { loadEnvEntries } = require('./api-key-store');
const { probeEndpoint } = require('./api-key-validation');
const { saveRawEnv, removeRawEnv, isBlankSecret, maskKey } = require('./env-raw-store');
const { SERVICE_KEY_VARS, readAmicusConfig, keyHolder, heldKeyProblem } = require('./web-search');

const SERVICE_KEYS = Object.freeze({
  parallel: Object.freeze({ envVar: SERVICE_KEY_VARS.parallel, label: 'Parallel (web search)', keysUrl: 'https://platform.parallel.ai' }),
  firecrawl: Object.freeze({ envVar: SERVICE_KEY_VARS.firecrawl, label: 'Firecrawl (page reader)', keysUrl: 'https://www.firecrawl.dev/app/api-keys' }),
});

/**
 * The free test of each key. Parallel answers an MCP `initialize` with 401 for a wrong key, and 200 for a good one or none.
 * Firecrawl's `initialize` accepts a wrong key, so its credit balance is asked instead: 401 for a wrong key, and no page
 * credit is used.
 */
const PROBES = {
  parallel: {
    url: 'https://search.parallel.ai/mcp',
    authHeader: (key) => ({
      'content-type': 'application/json', accept: 'application/json, text/event-stream', Authorization: `Bearer ${key}`,
    }),
    body: JSON.stringify({
      jsonrpc: '2.0', id: 1, method: 'initialize',
      params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'amicus', version: require('../../package.json').version } },
    }),
  },
  firecrawl: { url: 'https://api.firecrawl.dev/v2/team/credit-usage', authHeader: (key) => ({ Authorization: `Bearer ${key}` }) },
};

/** hasOwnProperty: `constructor`, typed by a user, must not find Object.prototype's. */
const isServiceKey = (id) => Object.prototype.hasOwnProperty.call(SERVICE_KEYS, id);
const unknown = (id) => ({ success: false, error: `Unknown service: ${id}` });

/** @param {string} id @returns {string|null} the local provider that keeps its own key in this service's variable */
function serviceKeyHolder(id) {
  return isServiceKey(id) ? keyHolder((readAmicusConfig().config || {}).providers, id) : null;
}

/**
 * Why this service's key can not be tested, saved, removed or shown now, or null: a local provider keeps its own key under
 * that name, or the config that would say so cannot be read.
 * Named mutant "UNKNOWNISNONE": ignore `problem`; reddens tests/service-keys-unreadable-config.test.js.
 * @param {string} id one isServiceKey accepts @returns {string|null}
 */
function serviceKeyRefusal(id) {
  const { config, problem, file } = readAmicusConfig();
  if (problem) {
    return `${problem} (${file}), so amicus cannot tell whether a local provider keeps its own key under ${SERVICE_KEYS[id].envVar}. ` +
      'Correct that file, then try again';
  }
  const holder = keyHolder((config || {}).providers, id);
  return holder && heldKeyProblem(id, holder);
}

/**
 * Change the stored key of a service with `change(envVar)`, unless serviceKeyRefusal says no. A value the
 * user set in the environment stays there: it wins, now as on every later run.
 * Named mutants "HELDOVERWRITTEN": drop the refusal. "OWNLOST": drop the line that puts `own` back. Both redden tests/service-keys.test.js.
 */
function changeServiceKey(id, change) {
  if (!isServiceKey(id)) { return unknown(id); }
  const refusal = serviceKeyRefusal(id);
  if (refusal) { return { success: false, error: refusal }; }
  const { envVar } = SERVICE_KEYS[id];
  const own = require('./service-key-status').ownEnvironmentKey(id); // lazy: it loads this module
  const result = change(envVar);
  if (own) { process.env[envVar] = own; }
  return result;
}

/**
 * @param {Map<string, string>} [entries] an earlier loadEnvEntries() result
 * @returns {{parallel: string|false, firecrawl: string|false}} masked; the file wins over the environment, as in readApiKeyHints; false when the key
 *   there is, or may be, a local provider's (serviceKeyRefusal)
 */
function readServiceKeyHints(entries = loadEnvEntries()) {
  return Object.fromEntries(Object.entries(SERVICE_KEYS).map(([id, { envVar }]) => {
    const key = entries.get(envVar) || process.env[envVar];
    return [id, key && !serviceKeyRefusal(id) ? maskKey(key) : false];
  }));
}

/**
 * Save a key to the amicus .env and process.env. It is NOT tested here: call validateServiceKey first. Refused when
 * serviceKeyRefusal says so. Throws when the file cannot be read or written, as saveApiKey does.
 * @param {string} id @param {string} key @param {object} [deps] see isTestWriteToRealKeyStore
 * @returns {{success: boolean, error?: string}}
 */
function saveServiceKey(id, key, deps) {
  return changeServiceKey(id, (envVar) => saveRawEnv(envVar, isBlankSecret(key) ? '' : String(key).trim(), deps)); // trimmed, as it was tested
}

/** Remove a key from the amicus .env and process.env. @returns {{success: boolean, error?: string}} */
function removeServiceKey(id, deps) {
  return changeServiceKey(id, (envVar) => removeRawEnv(envVar, deps));
}

/** Test a key with one free request, which serviceKeyRefusal stops: the key may not be the service's to see. Always resolves, with the shape validateApiKey returns. */
async function validateServiceKey(id, key) {
  if (!isServiceKey(id)) { return { valid: false, status: null, error: unknown(id).error }; }
  if (isBlankSecret(key)) { return { valid: false, status: null, error: 'API key is required' }; }
  const refusal = serviceKeyRefusal(id);
  if (refusal) { return { valid: false, status: null, error: refusal }; }
  return probeEndpoint(PROBES[id], String(key).trim());
}

module.exports = {
  SERVICE_KEYS, isServiceKey, serviceKeyHolder, serviceKeyRefusal, readServiceKeyHints, saveServiceKey, removeServiceKey, validateServiceKey,
};
