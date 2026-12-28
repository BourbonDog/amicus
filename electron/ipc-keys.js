/**
 * Key IPC handlers for the setup window: `sidecar:validate-key`,
 * `sidecar:save-key` and `sidecar:test-stored-key`.
 *
 * Split out of electron/ipc-setup.js for issue 212. That file was at 294 of
 * the 300-line gate, and issue 212's fix — save-key validating in the MAIN
 * process before it persists — does not fit there. The two handlers are the
 * pair the issue is about, so they move together rather than being carved
 * arbitrarily.
 * Everything here arrived VERBATIM from electron/ipc-setup.js@3cc8cbe7:33-84
 * (channel names, return shapes, the F5 catalog warm-up and the Task 8
 * providerDefault picker logic are unchanged); the validation gate below is
 * the only addition.
 *
 * Registered on the SAME (possibly injected) ipcMain as the rest of the setup
 * handlers — mirrors ipc-setup-local.js / ipc-aliases.js.
 */

'use strict';

const { logger: defaultLogger } = require('../src/utils/logger');
const { isServiceKey, validateServiceKey } = require('../src/utils/service-keys');

/**
 * The statuses that BLOCK a save, mirroring the CLI (src/cli-handlers.js ::
 * handleKey) rather than inventing a second rule for the same credential
 * store — the asymmetry between the two entry points IS issue 212.
 *
 * An ALLOWLIST of what blocks, deliberately: 401 is the only status that
 * means "this credential is not accepted". 403 (a disabled API, a quota, a
 * region/bot block), 429, any 5xx, a 404 from a moved endpoint, or no status
 * at all because the machine is offline all say something about the REQUEST,
 * not the key. Refusing on those would be the false ALARM the doctor
 * classifier stopped raising.
 *
 * `keyRejected: true` (src/utils/api-key-rejection.js) carries the same
 * verdict where the status cannot: google's 400 with reason API_KEY_INVALID
 * — google's 401, in effect — and a key holding characters no API key
 * contains, refused before any request (status null). The second is what
 * keeps the wizard's masked hint out of .env: it validated to `status: null`,
 * which never blocked, so a direct save-key call wrote it. The CLI blocks on
 * both too.
 */
const BLOCKS_SAVE = new Set([401]);

/**
 * Would the CLI refuse to persist this key?
 * @param {{valid: boolean, status: number|null, keyRejected?: true}} validation validateApiKey's result
 * @returns {boolean}
 */
function blocksSave(validation) {
  return !validation.valid && (BLOCKS_SAVE.has(validation.status) || validation.keyRejected === true);
}

/**
 * The verdict fields of a validateApiKey result, and nothing else, with the
 * key redacted from the error. sidecar:test-stored-key answers the RENDERER
 * about a key the renderer must never see, so it does not lean on the
 * validator's own redaction: a field added there later cannot carry the key
 * across.
 */
function verdictOnly(validation, key) {
  const { redactSecret } = require('../src/utils/api-key-validation');
  const v = validation || {};
  const out = { valid: v.valid === true, status: typeof v.status === 'number' ? v.status : null };
  if (v.keyRejected === true) { out.keyRejected = true; }
  if (v.error !== undefined) { out.error = redactSecret(v.error, key); }
  return out;
}

/**
 * Register the setup window's key handlers.
 * @param {object} deps
 * @param {object} deps.ipcMain Electron ipcMain, or a test double exposing .handle
 * @param {object} deps.offerCatalogs offer-session store (electron/offer-session.js)
 * @param {object} deps.serviceKeys the web search key's side (electron/ipc-service-keys.js)
 * @param {object} [deps.logger] structured logger (injectable for tests)
 */
function registerKeyHandlers({ ipcMain, offerCatalogs, serviceKeys, logger = defaultLogger }) {
  ipcMain.handle('sidecar:validate-key', async (_event, provider, key) => {
    try {
      const { validateApiKey } = require('../src/utils/api-key-store');
      return await validateApiKey(provider, key);
    } catch (err) {
      logger.error('validate-key handler error', { error: err.message });
      return { valid: false, error: err.message };
    }
  });

  // Save & Test on a configured provider's EMPTY box (2026-10-14). The box used
  // to hold the masked hint (8 chars + bullets) as its VALUE, and Save & Test
  // sent that as the key: every vendor failed, each its own way. The hint is
  // only the placeholder now, and this re-tests the STORED key here, in the
  // main process. The renderer gets a verdict back, never the key, and
  // nothing is written.
  ipcMain.handle('sidecar:test-stored-key', async (_event, provider) => {
    let key = '';
    try {
      const { readApiKeyValues, validateApiKey } = require('../src/utils/api-key-store');
      const values = isServiceKey(provider) ? { [provider]: serviceKeys.stored(provider) } : readApiKeyValues() || {};
      // hasOwnProperty: a provider named 'constructor' must not read
      // Object.prototype.constructor as a stored key.
      key = Object.prototype.hasOwnProperty.call(values, provider) ? values[provider] : '';
      if (!key) { return { valid: false, status: null, error: 'No key is stored for this provider' }; }
      return verdictOnly(await (isServiceKey(provider) ? validateServiceKey : validateApiKey)(provider, key), key);
    } catch (err) {
      const { redactSecret } = require('../src/utils/api-key-validation');
      const error = redactSecret(err && err.message ? err.message : err, key);
      logger.error('test-stored-key handler error', { provider, error });
      return { valid: false, status: null, error };
    }
  });

  ipcMain.handle('sidecar:save-key', async (_event, provider, key) => {
    try {
      // A FAST PATH for the falsy case, not the rule itself. A blank key is a
      // WIPE, not a save: it validates to { valid: false, status: null }, null
      // is NOT in BLOCKS_SAVE, so the 401 gate below would wave it through and
      // upsertEnvLine (env-raw-store.js) would rewrite a stored
      // `ANTHROPIC_API_KEY=<real key>` line with a blank value while still
      // returning success. Reachable only by a direct IPC call (the renderer
      // trims and returns early), which is the bypass issue 212 is about.
      //
      // The AUTHORITATIVE refusal is at the store boundary —
      // api-key-store.js :: saveApiKey refuses anything empty after trim, via
      // env-raw-store.js's isBlankSecret — which is the same check `amicus key`
      // goes through, so the two entry points cannot drift. That is why this
      // one does not trim: it would be a second, parallel definition of
      // "blank". It exists only to answer a null/empty call without a network
      // probe. Council review of PR 262, round 1.
      if (!key) { return { success: false, error: 'API key is required' }; }
      if (isServiceKey(provider)) { return await serviceKeys.save(provider, key); }
      const { saveApiKey, validateApiKey } = require('../src/utils/api-key-store');
      // Issue 212: validate HERE, in the main process, before anything is written.
      // sidecar:validate-key is a sibling handler the RENDERER calls first
      // (setup-ui-keys-script.js), which made the wizard's validate-then-save
      // order discipline rather than enforcement: anything with renderer
      // access -- notably a CDP automation session on AMICUS_DEBUG_PORT, how
      // the GUI smoke runs are driven -- could invoke this channel directly
      // and land an arbitrary unvalidated string in the real
      // ~/.config/amicus/.env. That is the demonstrated bypass in issue 212,
      // and it fits the fixture-shaped deepseek key found in a real key store.
      const validation = await validateApiKey(provider, key);
      if (blocksSave(validation)) {
        logger.warn('save-key refused: the provider rejected the credential', {
          provider, status: validation.status,
        });
        return { success: false, error: validation.error || 'Invalid API key', validation };
      }
      const result = saveApiKey(provider, key);
      // F5: warm the model catalog as soon as a key lands so the Step 2
      // picker renders instantly. Fire-and-forget; failures are silent
      // (a failed warm-up never clobbers the cache; Step 2's get-catalog or
      // the refresh button retry it).
      if (result && result.success !== false) {
        setImmediate(() => {
          try {
            require('../src/utils/model-catalog').refreshCatalog().catch(() => {});
          } catch { /* best-effort */ }
        });
        // Task 8: per-provider default picker choices for the key step.
        // Per-provider defaults only make sense for DIRECT model vendors --
        // openrouter is the GATEWAY, not a vendor, so it's skipped entirely
        // (mirrors provider-default-prompt.js's runProviderDefaultFlow gate;
        // this path calls the picker core directly instead of that
        // readline-oriented helper, so it re-checks isDirectProvider itself).
        const { isDirectProvider } = require('../src/utils/provider-registry');
        if (isDirectProvider(provider)) {
          try {
            const { getCatalog } = require('../src/utils/model-catalog');
            const { buildProviderDefaultChoices } = require('../src/utils/provider-default-picker');
            const catalog = await getCatalog();
            result.providerDefault = buildProviderDefaultChoices(provider, { catalog });
            offerCatalogs.set(_event, provider, catalog);
          } catch (err) {
            logger.error('save-key providerDefault error', { error: err.message });
            result.providerDefault = null;
          }
        } else {
          result.providerDefault = null;
        }
      }
      return result;
    } catch (err) {
      logger.error('save-key handler error', { error: err.message });
      return { success: false, error: err.message };
    }
  });
}

module.exports = { registerKeyHandlers, blocksSave, BLOCKS_SAVE };
