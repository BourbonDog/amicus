/**
 * The setup window's web search key (issue 377): what the key handlers do when the card is a web service, not a model provider.
 * No catalog warm-up and no default-model offer: no model list depends on this key.
 */
'use strict';

const { loadEnvEntries } = require('../src/utils/api-key-store');
const { SERVICE_KEYS, readServiceKeyHints, saveServiceKey, removeServiceKey, validateServiceKey } = require('../src/utils/service-keys');
const { blocksSave } = require('./ipc-keys');

function createServiceKeys() {
  // The key the user's own environment holds, asked once, before the window's first save or removal: both write process.env, and
  // that hides it from the next question. Named mutant "OWNKEYASKEDLATE": ask on every call; reddens
  // tests/electron/ipc-service-keys.test.js "another key in the user's own environment ...".
  const own = new Map();
  const ownKey = (id) => {
    if (!own.has(id)) { own.set(id, require('../src/utils/service-key-status').ownEnvironmentKey(id)); }
    return own.get(id);
  };
  return {
    /** The key the window's hint shows: the file's, else the environment's. For the main process only. */
    stored(id) {
      // Nothing the hint does not show: the variable can hold a local provider's key, which is not Parallel's to see.
      // Named mutant "TESTSANYVALUE": drop this line; reddens tests/electron/ipc-service-keys.test.js "a value that is not shown ...".
      if (!readServiceKeyHints()[id]) { return ''; }
      const { envVar } = SERVICE_KEYS[id];
      return loadEnvEntries().get(envVar) || process.env[envVar] || '';
    },

    /** Test, then save under the rule for provider keys. @returns {Promise<{success: boolean, error?: string, notes?: string[]}>} */
    async save(id, rawKey) {
      const key = String(rawKey).trim();
      const tested = await validateServiceKey(id, key);
      // Named mutant "WINDOWSAVESREFUSED": drop this line; reddens tests/electron/ipc-service-keys.test.js "a 401 is refused ...".
      if (blocksSave(tested)) { return { success: false, error: tested.error }; }
      const before = ownKey(id);
      const result = saveServiceKey(id, key);
      if (!result.success) { return result; }
      const untested = tested.valid ? [] : [`The key could not be tested (${tested.error}). To test it later, click Save & Test again.`];
      return { success: true, notes: [...untested, ...require('../src/utils/service-key-status').savedKeyNotes(id, key, before)] };
    },

    /** @returns {{success: boolean, error?: string, message?: string, notes?: string[]}} */
    remove(id) {
      const before = ownKey(id);
      const wasSaved = loadEnvEntries().has(SERVICE_KEYS[id].envVar);
      const result = removeServiceKey(id);
      if (!result.success) { return result; }
      return {
        success: true, message: wasSaved ? 'Key removed' : 'No key was saved',
        notes: require('../src/utils/service-key-status').removedKeyNotes(id, before),
      };
    },
  };
}

module.exports = { createServiceKeys };
