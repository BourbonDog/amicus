/**
 * Credential Loader
 *
 * Loads API keys from multiple sources into process.env at CLI bootstrap.
 * Priority: process.env (already set) > amicus .env > auth.json
 * Never overwrites existing process.env values, except those Amicus itself set, when refreshCredentials() re-reads the files.
 */
const { logger } = require('./logger');
const { loadEnvEntries, PROVIDER_ENV_MAP, LEGACY_KEY_NAMES } = require('./api-key-store');
const { readAuthJsonKeys } = require('./auth-json');
const { SERVICE_KEYS } = require('./service-keys');
const { readAmicusConfig, serviceOfVar } = require('./web-search');
const { holdKeyName, holdReleasedKey } = require('./redact-provider-error');

/** Variable -> the value Amicus gave it. null until loadCredentials() runs, so a refresh cannot pull keys into a process that never loaded any. */
let owned = null;
let generation = 0;
/** The config problem last named for a search key that was left out: said once, not on every refresh. */
let saidUnsure = null;

/**
 * Fill every unset variable from its highest-priority source.
 * @param {Map<string, string>} fileEntries amicus .env
 * @param {Object<string, string>} authKeys auth.json, by provider
 * @param {Map<string, string>} [previous] what a refresh just released
 * @returns {boolean} true when a variable now differs from `previous`
 */
function fillUnset(fileEntries, authKeys, previous = new Map()) {
  let changed = false;
  const fill = (name, value, message, own = true) => {
    if (!value || process.env[name]) { return; }
    process.env[name] = value;
    if (own) { owned.set(name, value); }
    if (previous.get(name) !== value) { changed = true; logger.info(message); }
  };

  // Step 1: Load from amicus .env file. `previous` keeps a local provider's variable while config.json is unreadable,
  // but not under a search service's name: nothing can then tell whose key it is, and it must not be sent as a search key.
  // Named mutant "UNSUREFILLED": `unsure` always false; reddens tests/service-keys-unreadable-config.test.js "the loader ...".
  const { problem } = readAmicusConfig();
  const unsure = (name) => Boolean(problem && serviceOfVar(name));
  // Named mutant "SERVICEKEYNOTLOADED": drop the service names; reddens tests/env-loader.test.js "loads a saved Parallel key ...".
  const serviceVars = Object.values(SERVICE_KEYS).map((s) => s.envVar);
  for (const envVar of [...Object.values(PROVIDER_ENV_MAP), ...serviceVars, ...previous.keys()]) {
    if (unsure(envVar)) {
      if (fileEntries.get(envVar) && !process.env[envVar] && saidUnsure !== problem) {
        saidUnsure = problem;
        logger.warn(`${envVar} was not loaded: ${problem}, so amicus cannot tell whose key it is`);
      }
      continue;
    }
    fill(envVar, fileEntries.get(envVar), `Loaded ${envVar} from amicus .env`);
  }

  // Step 1b: Handle legacy key names in process.env. The value is the user's own, so it is never refreshed.
  for (const [oldName, newName] of Object.entries(LEGACY_KEY_NAMES)) {
    fill(newName, process.env[oldName], `Migrated ${oldName} to ${newName}`, false);
  }

  // Step 2: Import from auth.json (lowest priority)
  for (const [provider, key] of Object.entries(authKeys)) {
    const envVar = PROVIDER_ENV_MAP[provider];
    if (envVar) { fill(envVar, key, `Loaded ${envVar} from auth.json`); }
  }

  // v4.2: project each configured local-provider apiKeyEnv from amicus .env into
  // process.env (same never-overwrite rule) so the engine's {env:VAR} finds it.
  try {
    const { getLocalProviders } = require('./local-providers');
    for (const { apiKeyEnv } of Object.values(getLocalProviders())) {
      if (!apiKeyEnv) { continue; }
      holdKeyName(apiKeyEnv); // masked in error text from here on
      fill(apiKeyEnv, fileEntries.get(apiKeyEnv), `Loaded ${apiKeyEnv} from amicus .env`);
    }
  } catch (_err) { /* best-effort: a bad providers block must never break credential load */ }

  for (const name of previous.keys()) {
    if (process.env[name]) { continue; }
    changed = true;
    if (!unsure(name)) { logger.info(`Removed ${name}: no longer in amicus .env or auth.json`); }
  }
  if (!problem) { saidUnsure = null; }
  return changed;
}

/**
 * Load credentials from all sources into process.env.
 * Call once at CLI startup, before any validation.
 *
 * Sources (in priority order):
 * 1. process.env - already set, never overwritten
 * 2. ~/.config/amicus/.env - user-configured via `amicus setup`
 * 3. ~/.local/share/opencode/auth.json - OpenCode SDK fallback
 */
function loadCredentials() {
  owned = owned || new Map();
  fillUnset(loadEnvEntries(), readAuthJsonKeys());
}

/**
 * Re-read the sources in a long-lived process (issue 374). Only variables that still hold the value
 * Amicus gave them, and unset ones, can change. Never throws.
 * @returns {boolean} true when any variable changed
 */
function refreshCredentials() {
  if (!owned) { return false; }
  let fileEntries;
  let authKeys;
  try {
    fileEntries = loadEnvEntries({ strict: true });
    authKeys = readAuthJsonKeys({ strict: true });
  } catch (err) {
    logger.warn('Keys were not refreshed: a key file could not be read', { code: err.code });
    return false;
  }
  const previous = new Map([...owned].filter(([name, value]) => process.env[name] === value));
  owned = new Map();
  for (const name of previous.keys()) { delete process.env[name]; }
  const changed = fillUnset(fileEntries, authKeys, previous);
  // An engine started with an old key can still run, and quote it in an error.
  for (const [name, value] of previous) { if (process.env[name] !== value) { holdReleasedKey(value); } }
  if (changed) { generation += 1; }
  return changed;
}

/** @returns {number} how many refreshes have changed a key in this process */
function credentialGeneration() { return generation; }

/**
 * @param {string} name
 * @returns {string|null|undefined} the value amicus gave this variable, null when it gave none (one that is set is then the
 *   user's own); undefined in a process that never loaded any
 */
function suppliedValue(name) { return owned ? owned.get(name) || null : undefined; }

module.exports = { suppliedValue, loadCredentials, refreshCredentials, credentialGeneration };
