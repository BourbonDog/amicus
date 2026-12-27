/**
 * Keys for web services that are not model providers (issue 377): today the user's own Parallel key, for web search.
 * Kept in the same amicus .env as provider keys, but apart from provider-registry.js, which feeds routing and model lists.
 * The engine reads the variable from its environment; amicus only stores it. Exa is left out on purpose: the pinned engine
 * puts an Exa key in the request address, and a dropped connection then shows the whole key to the model.
 */
'use strict';

const { loadEnvEntries } = require('./api-key-store');
const { probeEndpoint } = require('./api-key-validation');
const { saveRawEnv, removeRawEnv, isBlankSecret, maskKey } = require('./env-raw-store');

const SERVICE_KEYS = Object.freeze({
  parallel: Object.freeze({ envVar: 'PARALLEL_API_KEY', label: 'Parallel (web search)', keysUrl: 'https://platform.parallel.ai' }),
});

/** The free test of each key. Parallel answers an MCP `initialize` with 401 for a wrong key, and 200 for a good one or none. */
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
};

/** hasOwnProperty: `constructor`, typed by a user, must not find Object.prototype's. */
const isServiceKey = (id) => Object.prototype.hasOwnProperty.call(SERVICE_KEYS, id);
const unknown = (id) => ({ success: false, error: `Unknown service: ${id}` });

/**
 * @param {Map<string, string>} [entries] an earlier loadEnvEntries() result
 * @returns {{parallel: string|false}} masked; the file wins over the environment, as in readApiKeyHints
 */
function readServiceKeyHints(entries = loadEnvEntries()) {
  return Object.fromEntries(Object.entries(SERVICE_KEYS).map(([id, { envVar }]) => {
    const key = entries.get(envVar) || process.env[envVar];
    return [id, key ? maskKey(key) : false];
  }));
}

/**
 * Save a key to the amicus .env and process.env. It is NOT tested here: call validateServiceKey first. Throws when the file
 * cannot be read or written, as saveApiKey does.
 * @param {string} id @param {string} key @param {object} [deps] see isTestWriteToRealKeyStore
 * @returns {{success: boolean, error?: string}}
 */
function saveServiceKey(id, key, deps) {
  if (!isServiceKey(id)) { return unknown(id); }
  return saveRawEnv(SERVICE_KEYS[id].envVar, isBlankSecret(key) ? '' : String(key).trim(), deps); // trimmed, as it was tested
}

/** Remove a key from the amicus .env and process.env. @returns {{success: boolean, error?: string}} */
function removeServiceKey(id, deps) {
  return isServiceKey(id) ? removeRawEnv(SERVICE_KEYS[id].envVar, deps) : unknown(id);
}

/** Test a key with one free request. Always resolves, with the shape validateApiKey returns. */
async function validateServiceKey(id, key) {
  if (!isServiceKey(id)) { return { valid: false, status: null, error: unknown(id).error }; }
  if (isBlankSecret(key)) { return { valid: false, status: null, error: 'API key is required' }; }
  return probeEndpoint(PROBES[id], String(key).trim());
}

module.exports = { SERVICE_KEYS, isServiceKey, readServiceKeyHints, saveServiceKey, removeServiceKey, validateServiceKey };
