/**
 * amicus key <localId> — bearer lifecycle for a config-defined local /
 * OpenAI-compatible provider (v4.2 §4.6, Task 11). Split out of
 * cli-handlers.js to keep that file under the 300-line gate (mirrors the
 * cli-handlers-abort.js extraction). Local ids never touch PROVIDER_ENV_MAP
 * or VALIDATION_ENDPOINTS — they're config-defined (local-providers.js) and
 * validated with a bearer-attached reachability probe instead.
 *
 * Errors here write to stderr and RETURN rather than process.exit(1): the
 * malformed-env-var case is exercised by a test that spies on
 * process.stderr.write without mocking process.exit, and a real exit() call
 * tears down the whole Jest worker (confirmed while TDD'ing this file — the
 * pre-Task-11 "Unknown provider" path really does kill an unmocked test run).
 */
'use strict';

const { maskKey } = require('./utils/env-raw-store');

/**
 * Render the 'Local providers:' block appended to 'amicus key' (no-args list
 * view). A provider with no apiKeyEnv needs no bearer at all; one with
 * apiKeyEnv shows a masked hint (never the raw token) or 'not set'.
 * @param {Object<string,object>} localProviders id -> normalized entry (getLocalProviders())
 * @param {Map<string,string>} envEntries file-backed env values (api-key-store's loadEnvEntries())
 * @returns {string[]} lines to print (empty when there are no local providers)
 */
function formatLocalKeyList(localProviders, envEntries) {
  const ids = Object.keys(localProviders);
  if (ids.length === 0) { return []; }
  const lines = ['', 'Local providers:'];
  for (const id of ids) {
    const entry = localProviders[id];
    let status;
    if (!entry.apiKeyEnv) {
      status = 'no key required';
    } else {
      const raw = envEntries.get(entry.apiKeyEnv) || process.env[entry.apiKeyEnv] || '';
      status = raw ? `✓  ${maskKey(raw)}` : '✗  not set';
    }
    lines.push(`  ${id.padEnd(12)} ${status}`);
  }
  return lines;
}

/**
 * amicus key <localId> [<token>|--remove]. Called only after the caller has
 * already confirmed `provider` is an own key of getLocalProviders() (never a
 * bare map[id] — a provider named 'constructor' must resolve to its real
 * entry, not the inherited Object.prototype.constructor).
 * @param {object} entry normalized local-provider entry (getLocalProviders()[provider])
 * @param {string} provider the local id
 * @param {object} args parsed CLI args (args._[2] = token, args.remove, args.json)
 */
async function handleLocalKey(entry, provider, args) {
  const { saveRawEnv, removeRawEnv } = require('./utils/api-key-store');
  const { deriveKeyEnv, sharedKeyHolder } = require('./utils/local-providers');
  const envVar = entry.apiKeyEnv || deriveKeyEnv(provider);

  if (args.remove) {
    // Loaded before the .env line goes: an unreadable config must stop here, with nothing changed.
    const { loadConfigForWrite, saveConfig } = require('./utils/config');
    const config = loadConfigForWrite() || {};
    // As `provider remove` does: the line stays for another provider that uses it.
    const sharedWith = sharedKeyHolder(config.providers, provider, envVar);
    const notes = sharedWith ? [] : require('./utils/service-key-status').releasedKeyNotes(envVar);
    if (!sharedWith) { for (const name of require('./utils/web-search').keyLinesOf(envVar)) { removeRawEnv(name); } }
    // B3 (whole-branch review): clear the apiKeyEnv stamp too, not just the .env
    // line, so --remove is symmetric with `amicus key <token>` (which stamps
    // apiKeyEnv onto config.providers[id] the first time a bearer is added — see
    // below). Leaving apiKeyEnv on config after the .env line is gone bricks the
    // provider: gateway-router.js's resolveLocal treats
    // `entry.apiKeyEnv && !entry.keyPresent` as a hard no_local_key error, so a
    // provider that started keyless would never again resolve without the user
    // re-adding a key or removing/re-adding the whole provider — "remove
    // doesn't undo add". config.providers[id] has no field recording WHY
    // apiKeyEnv is set (auto-stamped by `key <token>` vs. required via
    // `provider add --bearer-env`), so this can't be done selectively; clearing
    // it unconditionally is the safest, most predictable behavior — --remove
    // fully reverts the provider to the no-auth state it was in before `amicus
    // key <token>`. A user who wants the provider to require auth again can
    // reconfigure it (`provider add --bearer-env` or another `amicus key <token>`).
    if (config.providers && Object.prototype.hasOwnProperty.call(config.providers, provider) &&
        config.providers[provider].apiKeyEnv) {
      delete config.providers[provider].apiKeyEnv;
      saveConfig(config);
    }
    if (args.json) { process.stdout.write(`${JSON.stringify({ ok: true, removed: provider })}\n`); }
    else { process.stdout.write(`Removed bearer for '${provider}'.${sharedWith ? ` Kept '${envVar}' in .env — still used by provider '${sharedWith}'.` : ''}\n`); }
    for (const line of notes) { process.stderr.write(`${line}\n`); }
    return;
  }

  const token = args._[2];
  if (!token) {
    process.stderr.write(`This local provider needs a bearer token: amicus key ${provider} <token>\n`);
    return;
  }

  // B2 (whole-branch review, security consistency): a bearer headed to a plain
  // http:// non-loopback host travels in cleartext. `provider add` (doAdd) and
  // the Electron save handler (ipc-setup-local.js) both warn about this; this
  // surface never did. Reuse their exact-hostname check (not a new
  // substring-based one) so 127.0.0.1.evil.com still correctly warns. Warn
  // BEFORE the probe below, which is itself the first thing to send the token
  // over the wire.
  const { isPlaintextRemote } = require('./cli-handlers-provider');
  if (isPlaintextRemote(entry.baseURL)) {
    process.stderr.write('Warning: sending a bearer token over plain http:// to a non-loopback host transmits it in cleartext.\n');
  }

  const { probeLocalProvider } = require('./utils/local-probe');
  const probe = await probeLocalProvider(entry, { timeoutMs: 2000, bearer: token });

  // Loaded after the probe's wait (never save an older copy) and before the
  // bearer is stored: an unreadable config must stop here, with nothing changed.
  const { loadConfigForWrite, saveConfig } = require('./utils/config');
  const config = entry.apiKeyEnv ? null : loadConfigForWrite();

  // M12: saveRawEnv validates envVar against /^[A-Z][A-Z0-9_]*$/ and returns
  // {success:false, error} WITHOUT throwing — bail BEFORE stamping apiKeyEnv
  // onto config, mirroring the direct-vendor check in cli-handlers.js.
  const saved = saveRawEnv(envVar, token);
  if (saved && saved.success === false) {
    process.stderr.write(`${saved.error}\n`);
    return;
  }

  // If the entry had no apiKeyEnv yet, stamp it so buildProviderModels interpolates it.
  if (config && config.providers && Object.prototype.hasOwnProperty.call(config.providers, provider)) {
    config.providers[provider].apiKeyEnv = envVar;
    saveConfig(config);
  }

  const msg = probe.status === 'ok'
    ? `Bearer saved for '${provider}' (${probe.models.length} model(s) reachable).`
    : `Bearer saved for '${provider}' (endpoint unreachable — check the server).`;
  if (args.json) { process.stdout.write(`${JSON.stringify({ ok: true, provider, reachable: probe.status === 'ok' })}\n`); }
  else { process.stdout.write(`${msg}\n`); }
}

module.exports = { handleLocalKey, formatLocalKeyList, maskKey };
