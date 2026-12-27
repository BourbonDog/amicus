/**
 * IPC Setup Handlers
 *
 * Extracted from main.js to keep file sizes under 300 lines.
 * Registers all setup-mode IPC handlers: remove-key, setup-done, save-config,
 * get-config, get-api-keys, get-catalog, refresh-catalog, plus the key pair
 * validate-key/save-key (ipc-keys.js, split out for issue 212) and
 * get-alias-review (ipc-aliases.js).
 * (sidecar:fetch-models was retired in B33/#12 — Step 3's alias editor now
 * shares the TTL-cached get-catalog data Step 2 loads instead of a second,
 * uncached live fetch.)
 */

const { logger } = require('../src/utils/logger');
const { isServiceKey, readServiceKeyHints } = require('../src/utils/service-keys');
const { registerLocalProviderHandlers } = require('./ipc-setup-local');
const { registerAliasHandlers, applyDismissals } = require('./ipc-aliases');
const { registerKeyHandlers } = require('./ipc-keys');
const { createServiceKeys } = require('./ipc-service-keys');

/**
 * Register all setup-related IPC handlers
 * @param {function} getMainWindow - Returns the current main BrowserWindow
 * @param {object} [injected] - DI overrides
 * @param {object} [injected.ipcMain] - Electron ipcMain (or a test double exposing
 *   .handle). Defaults to the real `require('electron').ipcMain` — production call
 *   sites (electron/main.js) pass none. Task 13 / C9: this parameter shadows what
 *   used to be a module-level `const { ipcMain } = require('electron');`, which is
 *   removed rather than left dead now that every ipcMain.handle(...) call below
 *   resolves through this local binding instead.
 */
function registerSetupHandlers(getMainWindow, { ipcMain = require('electron').ipcMain } = {}) {
  // Offer-session catalog snapshots (V17/A4 + PR 199 B1/D2/A1) — the full
  // lifetime contract lives in electron/offer-session.js.
  const offerCatalogs = require('./offer-session').createOfferSessions();

  // sidecar:validate-key + sidecar:save-key. Extracted to ipc-keys.js for
  // issue 212 (this file was at 294 of the 300-line gate and the fix did not
  // fit); registered on the SAME (possibly injected) ipcMain, in the place
  // they used to occupy, so registration order is unchanged.
  const serviceKeys = createServiceKeys(); // issue 377: the web search key
  registerKeyHandlers({ ipcMain, offerCatalogs, serviceKeys });

  // Task 8: apply a per-provider default picker choice. Read-modify-write,
  // no-clobber -- applyProviderDefault only ever writes aliases[vendor] and
  // seeds config.default when absent (see provider-default-picker.js).
  // Applies against the save-key offer's catalog snapshot (V17 / issue 195):
  // applyProviderDefault uses directFormIfProven (model-canonicalization.js)
  // to decide whether to strip an OpenRouter prefix off chosenId, and needs
  // the catalog the offer was built from to do it. Fetching fresh only when
  // no snapshot exists (no prior offer, or the offer session already ended
  // via setup-done).
  ipcMain.handle('sidecar:set-provider-default', async (_event, provider, chosenId) => {
    // Reads WITHOUT consuming (PR 199 B1/D2 re-ruled after review F1): the
    // user's pick is routinely the second-or-later apply for one offer
    // (auto-apply on render, re-apply per radio change), and each must see
    // the catalog the visible rows were built from. Staleness is bounded by
    // the offer session instead: setup-done clears the map, a re-offer
    // overwrites the entry.
    let catalog = offerCatalogs.get(_event, provider);
    if (!catalog) {
      catalog = [];
      try {
        const { getCatalog } = require('../src/utils/model-catalog');
        catalog = await getCatalog();
      } catch (err) {
        // Best-effort only -- a fetch failure leaves `catalog` empty, which
        // directFormIfProven (F1, council review of PR 198) reads as NO
        // evidence, never as license to strip: chosenId is persisted exactly
        // as given, not re-derived. Applying an already-made picker choice
        // must never abort on a catalog hiccup, and must never fabricate an
        // id on one either -- that was the exact bug issue 195 fixed.
        logger.error('set-provider-default catalog fetch error', { error: err.message });
      }
    }
    try {
      const { applyProviderDefault } = require('../src/utils/provider-default-picker');
      return applyProviderDefault(provider, chosenId, { seedDefaultIfAbsent: true, catalog });
    } catch (err) {
      logger.error('set-provider-default handler error', { error: err.message });
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('sidecar:remove-key', async (_event, provider) => {
    try {
      // Never in auth.json: that is OpenCode's own file, and amicus imports no web search key from it.
      if (isServiceKey(provider)) { return serviceKeys.remove(provider); }
      const { removeApiKey } = require('../src/utils/api-key-store');
      const { removeFromAuthJson } = require('../src/utils/auth-json');
      const result = removeApiKey(provider);
      if (!result.success) { return result; }
      // Always clean auth.json too — prevents auto-import from re-adding the key. Not gated on
      // alsoInAuthJson: that is false when auth.json could not be read.
      try { removeFromAuthJson(provider); } catch (err) {
        logger.error('remove-key auth.json error', { error: err.message });
        return { success: false, alsoInAuthJson: true, error: `The key is no longer in amicus's .env. ${err.message}` };
      }
      result.alsoInAuthJson = false;
      return result;
    } catch (err) {
      logger.error('remove-key handler error', { error: err.message });
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('sidecar:remove-from-opencode', async (_event, provider) => {
    try {
      const { removeFromAuthJson } = require('../src/utils/auth-json');
      removeFromAuthJson(provider);
      return { success: true };
    } catch (err) {
      logger.error('remove-from-opencode handler error', { error: err.message });
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('sidecar:setup-done', (_event, defaultModel, keyCount) => {
    // The offer session ends with the wizard: any apply after this fetches
    // fresh evidence rather than reusing a closed offer's catalog (B1/D2).
    // A1: only THIS sender's offer sessions end here — never another window's.
    offerCatalogs.endSession(_event);
    const { BrowserWindow } = require('electron');
    const senderWindow = BrowserWindow.fromWebContents(_event.sender);
    const mainWin = getMainWindow();

    // If sent from main window → stdout + close (CLI setup flow)
    // If sent from child window → just close it (settings flow)
    if (senderWindow === mainWin) {
      const result = JSON.stringify({
        status: 'complete',
        default: defaultModel || undefined,
        keyCount: keyCount || undefined
      });
      process.stdout.write(result + '\n');
      if (mainWin) { mainWin.close(); }
    } else if (senderWindow) {
      senderWindow.close();
    }
  });

  // Read-modify-write: never rewrite an alias the renderer didn't send.
  // aliasWrites values: string = set, null = delete. First run starts from
  // an empty alias map (issue 238 Q9).
  // councilPicks (optional): when length >= 2, seeds the free council via seedFreeCouncil, in the same save.
  // dismissals (optional, issue 238 D9): the page's staged "never ask again" keys, stamped into the same save -- Finish is all-or-nothing.
  ipcMain.handle('sidecar:save-config', async (_event, defaultModel, aliasWrites, councilPicks, dismissals) => {
    try {
      const { loadConfigForWrite, saveConfig } = require('../src/utils/config');
      let cfg = loadConfigForWrite();
      if (!cfg) {
        // issue 238 Q9: nothing is seeded — a curated alias follows the
        // shipped pin by being absent (D1). Only the renderer's explicit
        // writes land.
        cfg = { aliases: {} };
      }
      if (!cfg.aliases) { cfg.aliases = {}; }
      if (defaultModel) { cfg.default = defaultModel; }
      if (aliasWrites && typeof aliasWrites === 'object') {
        for (const [alias, model] of Object.entries(aliasWrites)) {
          if (model === null) { delete cfg.aliases[alias]; }
          // empty string: ignore (use null to delete)
          else if (typeof model === 'string' && model) { cfg.aliases[alias] = model; }
        }
      }
      applyDismissals(cfg, dismissals);   // before the save: a malformed key rejects with nothing written (council review of PR 253, B1/C4/A5/D3)
      // One write either way, so a failure means nothing was saved, as its message says.
      if (Array.isArray(councilPicks) && councilPicks.length >= 2) {
        require('../src/sidecar/setup').seedFreeCouncil(councilPicks, cfg);   // saves cfg
      } else { saveConfig(cfg); }
      return { success: true, default: cfg.default };   // the default now on disk: the page's own copy may be older
    } catch (err) {
      logger.error('save-config handler error', { error: err.message });
      throw err; // renderer invoke() rejects; its catch re-enables Finish
    }
  });

  ipcMain.handle('sidecar:get-config', () => {
    // Finish writes back over what this returns: an unreadable file must reject, not look like a first run.
    const { loadConfigForWrite } = require('../src/utils/config');
    return loadConfigForWrite();
  });

  ipcMain.handle('sidecar:get-api-keys', () => {
    try {
      const { loadEnvEntries, readApiKeys, readApiKeyHints, saveApiKey } = require('../src/utils/api-key-store');
      const { importFromAuthJson } = require('../src/utils/auth-json');
      // One strict read decides both the status and what is "missing": a .env that cannot be read must not
      // look empty, or the import below would replace the user's own key once the file is readable again.
      let entries = new Map();
      let unreadable = null; // why .env could not be read: the page says it, or stored keys would look like none
      try { entries = loadEnvEntries({ strict: true }); } catch (err) {
        unreadable = err.message;
        logger.error('get-api-keys: .env unreadable, auth.json import skipped', { error: err.message });
      }
      const status = readApiKeys(entries);
      const hints = { ...readApiKeyHints(entries), ...readServiceKeyHints(entries) }; // a hint only: `status` is for model keys

      // Auto-import keys from auth.json that sidecar doesn't have yet.
      // Issue 212 deliberately does NOT gate this second saveApiKey call: it
      // takes no caller input (this channel has no key argument), so it is not a
      // bypass — importFromAuthJson only migrates credentials the user already
      // stored locally via OpenCode. Probing them here would also put up to
      // five 10s network calls in front of the wizard's first render and would
      // silently drop a key that answered 401 for reasons of the moment. The
      // key-auth doctor row (issue 210) is where stored keys get re-checked.
      const imported = unreadable ? [] : importFromAuthJson(status).imported;
      for (const entry of imported) {
        // One failed save must not blank the whole status; it is logged and not reported as imported.
        let result;
        try { result = saveApiKey(entry.provider, entry.key); } catch (err) {
          result = { success: false };
          logger.error('auth.json import error', { provider: entry.provider, error: err.message });
        }
        if (result && result.success !== false) {
          status[entry.provider] = true;
          const visible = entry.key.slice(0, 8);
          hints[entry.provider] = visible + '\u2022'.repeat(Math.max(0, Math.min(entry.key.length - 8, 12)));
        }
      }

      return { status, hints, imported: imported.map(e => e.provider).filter((p) => status[p]), unreadable };
    } catch (err) {
      logger.error('get-api-keys handler error', { error: err.message });
      return { status: {}, hints: {}, imported: [], unreadable: err.message };
    }
  });

  // F5: wizard Step 2 reads the catalog CACHE (self-refreshing when stale).
  ipcMain.handle('sidecar:get-catalog', async () => {
    try {
      const { getCatalogInfo } = require('../src/utils/model-catalog');
      return await getCatalogInfo();
    } catch (err) {
      logger.error('get-catalog handler error', { error: err.message });
      return { models: [], fetchedAt: null };
    }
  });

  ipcMain.handle('sidecar:refresh-catalog', async () => {
    try {
      const { refreshCatalog, getCatalogInfo } = require('../src/utils/model-catalog');
      await refreshCatalog();
      // maxAgeMs: Infinity — report whatever the cache now holds without
      // re-triggering a second fetch when the refresh just failed.
      return await getCatalogInfo({ maxAgeMs: Number.POSITIVE_INFINITY });
    } catch (err) {
      logger.error('refresh-catalog handler error', { error: err.message });
      return { models: [], fetchedAt: null };
    }
  });

  // Free OpenRouter council: returns all free models from the catalog,
  // marking those in the vendor-diverse suggested set with suggested:true.
  ipcMain.handle('sidecar:fetch-free-models', async () => {
    try {
      const { getCatalog } = require('../src/utils/model-catalog');
      const { listFreeModels, suggestFreeCouncil } = require('../src/utils/free-models');
      const catalog = await getCatalog();
      const free = listFreeModels(catalog);
      const suggested = new Set(suggestFreeCouncil(free, 3).map(r => r.id));
      return free.map(r => ({
        id: r.id,
        suggested: suggested.has(r.id),
        name: r.name,
        vendor: r.id.split('/')[1] || '',
      }));
    } catch (_err) { return []; }
  });

  // Task 13 (v4.2 §4.6): Electron wizard "Local server" card — probe + save.
  // Extracted to ipc-setup-local.js to keep this file under the size gate (see its
  // header comment); registered on the SAME (possibly injected) ipcMain as above.
  registerLocalProviderHandlers(ipcMain);
  registerAliasHandlers(ipcMain); // issue 238 D9: the "Needs review" section's read channel (ipc-aliases.js)
}

module.exports = { registerSetupHandlers };
