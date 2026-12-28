/**
 * What to tell the user about a web service's key (issue 377), for `amicus key` and the setup window alike: whether the
 * value in the environment is their own, and the lines to show after a save or a removal.
 */
'use strict';

const { SERVICE_KEY_VARS, serviceOfVar, keyLinesOf, readAmicusConfig, resolveWebSearch, webSearchKeyNote } = require('./web-search');
const { pageReaderState, pageReaderKeyNote } = require('./page-reader-setting');

/**
 * The key the user's own environment holds, or null. Call it BEFORE a save or a removal. The loader knows what it put there.
 * A process that never loaded (the setup window, started by a CLI that did, so it inherits the file's value) compares with
 * the file instead; there, a value the user set that equals the saved one cannot be told apart.
 * Named mutant "FILEDECIDES": always compare with the file; reddens tests/service-key-status.test.js "... the value that is also saved".
 * @param {string} id @param {string} [spelled] the variable as a provider's entry spells it: on Windows its .env line, in that
 *   letter case, sets the same variable @returns {string|null}
 */
function ownEnvironmentKey(id, spelled) {
  const name = Object.prototype.hasOwnProperty.call(SERVICE_KEY_VARS, id) ? SERVICE_KEY_VARS[id] : null;
  const value = name && process.env[name];
  if (!value) { return null; }
  const { suppliedValue } = require('./env-loader'); // lazy: the loader loads service-keys.js, which loads this
  const given = keyLinesOf(spelled || name).map((n) => {
    const supplied = suppliedValue(n);
    return supplied === undefined ? require('./api-key-store').loadEnvEntries().get(n) : supplied;
  });
  return given.includes(value) ? null : value;
}

/** @param {string} id @returns {{used: boolean, note: string}} whether the service gets this key now, and the sentence that says so */
function keyUse(id) {
  const read = readAmicusConfig();
  const search = resolveWebSearch({ read });
  const configPath = require('./config').getConfigPath();
  if (id !== 'firecrawl') { return { used: search.service === id, note: webSearchKeyNote(search, configPath) }; }
  const state = pageReaderState(read, search);
  return { used: state.setting === 'auto' || state.setting === 'firecrawl', note: pageReaderKeyNote(state, configPath) };
}

/** @param {string} id @param {string} key the key just saved @param {string|null} own ownEnvironmentKey(id) before the save @returns {string[]} */
function savedKeyNotes(id, key, own) {
  const { used, note } = keyUse(id);
  const shadowed = Boolean(own) && own !== String(key).trim();
  const name = SERVICE_KEY_VARS[id];
  return [
    ...(shadowed && used ? [] : [note]),
    ...(shadowed ? [`The key is saved but not used: your environment sets ${name} to another key, and that one is used first. ` +
      `To use the saved key, unset ${name}.`] : []),
  ];
}

/** @param {string} id @param {string|null} own ownEnvironmentKey(id) before the removal @returns {string[]} [] when there is nothing to say */
function removedKeyNotes(id, own) {
  const name = SERVICE_KEY_VARS[id];
  return own ? [`${name} is still set in your own environment. amicus cannot remove that one: unset ${name} where you set it.`] : [];
}

/**
 * The same lines when a local provider lets go of the variable: the shell can export it too, and the engine then reads that
 * value as a search key. Call it BEFORE the removal.
 * @param {string} [envVar] the provider's old `apiKeyEnv` @returns {string[]} [] for a name no search service reads
 */
function releasedKeyNotes(envVar) {
  const service = serviceOfVar(envVar);
  return service ? removedKeyNotes(service, ownEnvironmentKey(service, envVar)) : [];
}

module.exports = { ownEnvironmentKey, savedKeyNotes, removedKeyNotes, releasedKeyNotes };
