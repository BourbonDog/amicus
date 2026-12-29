/**
 * The setup window's web search and page reader keys (issue 377): what the key handlers do when the card is a web service, not a model provider.
 * No catalog warm-up and no default-model offer: no model list depends on this key.
 */
'use strict';

const { loadEnvEntries } = require('../src/utils/api-key-store');
const {
  SERVICE_KEYS, serviceKeyHolder, readServiceKeyHints, saveServiceKey, removeServiceKey, validateServiceKey,
} = require('../src/utils/service-keys');
const { ownEnvironmentKey, savedKeyNotes, removedKeyNotes } = require('../src/utils/service-key-status');
const { heldKeyProblem } = require('../src/utils/web-search');
const { blocksSave } = require('./ipc-keys');

/** The key the window's hint shows: the file's, else the environment's. For the main process only. */
function stored(id) {
  // Nothing the hint does not show: the variable can hold a local provider's key, which is not the service's to see.
  // Named mutant "TESTSANYVALUE": drop this line; reddens tests/electron/ipc-service-keys.test.js "a value that is not shown ...".
  if (!readServiceKeyHints()[id]) { return ''; }
  const { envVar } = SERVICE_KEYS[id];
  return loadEnvEntries().get(envVar) || process.env[envVar] || '';
}

/** Test, then save under the rule for provider keys. @returns {Promise<{success: boolean, error?: string, notes?: string[]}>} */
async function save(id, rawKey) {
  // Before the test: a key that cannot be saved is not sent anywhere.
  // Named mutant "TESTEDBEFOREHELD": drop these two lines; reddens tests/electron/ipc-service-keys.test.js "... refused before it is tested ...".
  const holder = serviceKeyHolder(id);
  if (holder) { return { success: false, error: heldKeyProblem(id, holder) }; }
  const key = String(rawKey).trim();
  const tested = await validateServiceKey(id, key);
  // Named mutant "WINDOWSAVESREFUSED": drop this line; reddens tests/electron/ipc-service-keys.test.js "a 401 is refused ...".
  if (blocksSave(tested)) { return { success: false, error: tested.error }; }
  const own = ownEnvironmentKey(id);
  const result = saveServiceKey(id, key);
  if (!result.success) { return result; }
  const untested = tested.valid ? [] : [`The key could not be tested (${tested.error}). To test it later, click Save & Test again.`];
  return { success: true, notes: [...untested, ...savedKeyNotes(id, key, own)] };
}

/** @returns {{success: boolean, error?: string, message?: string, notes?: string[]}} */
function remove(id) {
  const own = ownEnvironmentKey(id);
  const wasSaved = loadEnvEntries().has(SERVICE_KEYS[id].envVar);
  const result = removeServiceKey(id);
  if (!result.success) { return result; }
  return { success: true, message: wasSaved ? 'Key removed' : 'No key was saved', notes: removedKeyNotes(id, own) };
}

module.exports = { stored, save, remove };
