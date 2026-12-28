// src/utils/local-providers.js
'use strict';

/**
 * @module local-providers
 * The merge layer beside the static provider-registry (v4.2 §4.1). Reads
 * user-defined OpenAI-compatible providers from config.providers, validates
 * and normalizes them. Forgiving: an invalid entry is skipped with a one-line
 * stderr warning, never fatal (config.js posture). Leaf-ish: only lazy-requires
 * ./config, and the leaf ./web-search; NEVER requires provider-registry (no cycle, no static-table edits).
 */

// Mirrors PROVIDERS ids in provider-registry.js; duplicated (not imported) per the leaf-module rule — update both together.
const RESERVED_IDS = Object.freeze(['openrouter', 'google', 'openai', 'anthropic', 'deepseek']);
const { serviceOfVar, keyHolder, keyLinesOf } = require('./web-search');

const VALID_FLAVORS = Object.freeze(['ollama', 'lmstudio', 'vllm', 'generic']);
const ID_RE = /^[a-z][a-z0-9_-]{1,31}$/;

/**
 * Preset id → partial entry (baseURL + flavor). ALL THREE carry a baseURL (D15):
 * vLLM's own default `vllm serve` port is 8000, so `--preset vllm` works alone;
 * `--url` overrides any preset for a non-default port or a remote host.
 * 127.0.0.1 never `localhost` (IPv6-first `::1` gotcha, spec §4.1/§4.10).
 */
const PRESETS = Object.freeze({
  ollama: { baseURL: 'http://127.0.0.1:11434/v1', flavor: 'ollama' },
  lmstudio: { baseURL: 'http://127.0.0.1:1234/v1', flavor: 'lmstudio' },
  vllm: { baseURL: 'http://127.0.0.1:8000/v1', flavor: 'vllm' },
});

/**
 * `vllm-lab` → `VLLM_LAB_API_KEY`. An id named like a search service gets a name no id can produce, so that
 * PARALLEL_API_KEY and EXA_API_KEY stay free for that service's own key (issue 377). @param {string} id @returns {string}
 */
function deriveKeyEnv(id) {
  const base = String(id).toUpperCase().replace(/[^A-Z0-9]/g, '_');
  // Named mutant "SEARCHNAMEDERIVED": the plain name always; reddens tests/local-providers.test.js "... a name the engine does not read ...".
  return serviceOfVar(`${base}_API_KEY`) ? `AMICUS_LOCAL_${base}_KEY` : `${base}_API_KEY`;
}

/**
 * The .env lines that must go when provider `id` stops using a search service's variable, before the config is saved: left
 * behind, one would become a search key. An entry edited by hand can spell the name in another letter case; its own
 * spelling comes first, then the one the loader and the engine read.
 * Named mutant "EXACTCASE": compare the names as written; reddens tests/local-key-search-variable.test.js "... spelled parallel_api_key ...".
 * @param {object} [providers] the raw `config.providers`, still holding the old entry
 * @param {string} id
 * @param {string} [nextEnv] the new entry's apiKeyEnv
 * @returns {string[]} [] too when another provider still uses the variable
 */
function abandonedKeyLines(providers, id, nextEnv) {
  const entries = Object.entries(providers || {});
  const [, old] = entries.find(([other]) => other === id) || [];
  const service = serviceOfVar(old && old.apiKeyEnv);
  if (!service || serviceOfVar(nextEnv) === service) { return []; }
  return keyHolder(Object.fromEntries(entries.filter(([other]) => other !== id)), service) ? [] : keyLinesOf(old.apiKeyEnv);
}

/**
 * Another provider that reads its key from the same variable, so that the .env line must stay when `id` lets go of it.
 * Named mutant "SIBLINGLOST": null always; reddens tests/local-key-search-variable.test.js "key --remove: ...".
 * @param {object} [providers] the raw `config.providers` @param {string} id @param {string} envVar @returns {string|null}
 */
function sharedKeyHolder(providers, id, envVar) {
  return Object.keys(providers || {}).find((other) => other !== id && providers[other] &&
    keyLinesOf(providers[other].apiKeyEnv).some((name) => keyLinesOf(envVar).includes(name))) || null;
}

/** Absolute http:/https: only. @param {string} u @returns {boolean} */
function isAllowedUrl(u) {
  try {
    const parsed = new URL(u);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch { return false; }
}

/**
 * Validate + normalize a provider entry (id-agnostic — id is checked at the map level).
 * @param {object} entry @returns {{ok:true, normalized:object}|{ok:false, error:string}}
 */
function validateProviderEntry(entry) {
  if (!entry || typeof entry !== 'object') { return { ok: false, error: 'entry must be an object' }; }
  if (entry.type !== 'openai-compatible') { return { ok: false, error: `unsupported type '${entry.type}'` }; }
  if (typeof entry.baseURL !== 'string' || !isAllowedUrl(entry.baseURL)) {
    return { ok: false, error: `baseURL must be an absolute http:/https: URL (got '${entry.baseURL}')` };
  }
  const flavor = entry.flavor === undefined ? 'generic' : entry.flavor;
  if (!VALID_FLAVORS.includes(flavor)) { return { ok: false, error: `invalid flavor '${entry.flavor}'` }; }
  let pricing = { prompt: 0, completion: 0 };
  if (entry.pricing !== undefined) {
    const p = entry.pricing;
    const prompt = Number(p && p.prompt);
    const completion = Number(p && p.completion);
    if (!Number.isFinite(prompt) || !Number.isFinite(completion) || prompt < 0 || completion < 0) {
      return { ok: false, error: 'pricing.prompt/completion must be non-negative numbers' };
    }
    pricing = { prompt, completion };
  }
  const normalized = {
    type: 'openai-compatible',
    baseURL: entry.baseURL,
    flavor,
    name: typeof entry.name === 'string' && entry.name ? entry.name : undefined,
    apiKeyEnv: typeof entry.apiKeyEnv === 'string' && entry.apiKeyEnv ? entry.apiKeyEnv : undefined,
    pricing,
  };
  return { ok: true, normalized };
}

const noticed = new Set();
/** Once per process and wording: the MCP server re-reads the providers on every tool call (issue 374). */
function noticeOnce(line) {
  if (noticed.has(line)) { return; }
  noticed.add(line);
  process.stderr.write(line);
}

/**
 * Validated, normalized local-provider map from config.providers.
 * Invalid/reserved/malformed-id entries are skipped with a stderr warning.
 * @returns {Object<string, object>} id → normalized entry (id stamped on; name defaulted to id)
 */
function getLocalProviders() {
  let config;
  try { config = require('./config').loadConfig(); } catch { config = null; }
  const raw = (config && config.providers && typeof config.providers === 'object') ? config.providers : {};
  const out = {};
  for (const [id, entry] of Object.entries(raw)) {
    if (!ID_RE.test(id) || RESERVED_IDS.includes(id)) {
      noticeOnce(`Notice: skipping invalid provider id '${id}' in config.providers.\n`);
      continue;
    }
    const v = validateProviderEntry(entry);
    if (!v.ok) {
      noticeOnce(`Notice: skipping provider '${id}' — ${v.error}.\n`);
      continue;
    }
    out[id] = { ...v.normalized, id, name: v.normalized.name || id };
  }
  return out;
}

/** @param {string} id @returns {boolean} */
function isLocalProvider(id) {
  return !!id && Object.prototype.hasOwnProperty.call(getLocalProviders(), id);
}

/**
 * v4.2: assemble the router's local inputs for one descriptor.
 * Lives here (not in route-launch.js) so route-launch stays under the 300-line gate.
 * `providers` is a PARAMETER, not a bare same-module `getLocalProviders()` call, so
 * callers/tests control the map (cf. B3: bare identifiers are unmockable via the exports object).
 * @returns {Promise<{localProviders?: Object, localLive?: Object}>} — `{}` for a non-local vendor.
 */
async function resolveLocalRouteInputs(descriptor, { validateModel, providers } = {}) {
  const all = providers || getLocalProviders();
  const vendor = descriptor && descriptor.vendor;
  const entry = vendor && all && Object.prototype.hasOwnProperty.call(all, vendor) ? all[vendor] : undefined;
  if (!entry) { return {}; }
  let bearer;
  if (entry.apiKeyEnv) {
    // Sole source: env-loader.js's loadCredentials() already projects every
    // configured apiKeyEnv from the .env into process.env at CLI bootstrap.
    // (B1, whole-branch review: do NOT add a readApiKeyValues()[vendor]
    // fallback here. That map is keyed only by the 5 static PROVIDER_ENV_MAP
    // vendor ids, so for a real local id the lookup is always an own-property
    // miss -- and for a local id colliding with an Object.prototype member
    // (e.g. 'constructor') it walks the prototype chain to a truthy inherited
    // value, fabricating a bearer and defeating gateway-router.js's
    // no_local_key check. Never use a bare `map[vendor]`-shaped lookup here.)
    bearer = process.env[entry.apiKeyEnv] || undefined;
  }
  const localProviders = { [vendor]: { ...entry, keyPresent: !!bearer } };
  const localLive = validateModel === false
    ? { status: 'skipped', models: [] }
    : await require('./local-probe').probeLocalProvider(entry, { timeoutMs: 2000, bearer });
  return { localProviders, localLive };
}

module.exports = {
  getLocalProviders, isLocalProvider, deriveKeyEnv, abandonedKeyLines, sharedKeyHolder, validateProviderEntry, resolveLocalRouteInputs,
  PRESETS, RESERVED_IDS, VALID_FLAVORS, ID_RE,
};
