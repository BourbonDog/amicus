/**
 * `amicus key parallel` (save, or --remove), `amicus key exa` (why there is none), and the "Web search:" block of `amicus key` (issue 377).
 * Split out of cli-handlers.js for its 300-line gate, as cli-handlers-key-local.js is.
 */
'use strict';

const { SERVICE_KEYS, isServiceKey, readServiceKeyHints, saveServiceKey, removeServiceKey, validateServiceKey } = require('./utils/service-keys');

const EXA_REFUSAL = [
  'Error: amicus does not save an Exa key. The engine it uses puts that key in the request address, so a dropped connection shows the whole key to the model.',
  'An EXA_API_KEY you set in your own environment still works, with that risk.',
  'To save a key for Parallel instead: amicus key parallel <key>',
].join('\n');

/** Whether `amicus key <id>` is about a web search service: one amicus saves a key for, or Exa, which it explains. */
const isServiceKeyCommand = (id) => id === 'exa' || isServiceKey(id);

/** @param {{parallel: string|false}} [hints] @returns {string[]} the lines `amicus key` ends with */
function formatServiceKeyList(hints = readServiceKeyHints()) {
  return ['', 'Web search:',
    ...Object.entries(hints).map(([id, hint]) => `  ${id.padEnd(12)} ${hint ? `✓  ${hint}` : '✗  not set'}`)];
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

/**
 * @param {string} id one isServiceKeyCommand accepts
 * @param {object} args parsed CLI args (args._[2] = key, args.remove)
 */
async function handleServiceKey(id, args) {
  // Never the typed key in the answer, whatever came after `exa`.
  if (id === 'exa') { return fail(EXA_REFUSAL); }
  const { envVar, keysUrl } = SERVICE_KEYS[id];
  // Named mutant "OWNKEYIGNORED": own = false; reddens tests/cli-key-service.test.js "... wins on every later run ...".
  // The loader fills the variable from the file, so another value there is one the user set, and it wins on every run.
  const stored = require('./utils/api-key-store').loadEnvEntries().get(envVar);
  const inEnv = process.env[envVar];
  const own = Boolean(inEnv) && inEnv !== stored;

  if (args.remove) {
    removeServiceKey(id);
    console.log(stored ? `${id} key removed.` : `No ${id} key was saved.`);
    if (own) { console.log(`${envVar} is still set in your own environment. amicus cannot remove that one: unset ${envVar} where you set it.`); }
    return;
  }

  const key = String(args._[2] === undefined ? '' : args._[2]).trim();
  if (!key) { return fail(`Error: API key is required. Usage: amicus key ${id} <apikey>  (get one at ${keysUrl})`); }

  console.log(`Testing the ${id} key...`);
  const tested = await validateServiceKey(id, key);
  // Only a refusal of the key itself blocks (a 401, or characters no key has), as for providers.
  if (tested.keyRejected) { return fail(`Error: ${tested.error}. Nothing was saved.`); }
  if (!tested.valid) {
    console.warn(`Warning: ${tested.error}`);
    console.warn('The key could not be tested. Saving it anyway; to test it later, run the same command again.');
  }
  const result = saveServiceKey(id, key);
  if (!result.success) { return fail(`Error: ${result.error}`); }
  console.log(`${id} key ${tested.valid ? 'tested and ' : ''}saved.`);

  const { resolveWebSearch, webSearchKeyNote } = require('./utils/web-search');
  const resolved = resolveWebSearch();
  const shadowed = own && inEnv !== key;
  if (!shadowed || resolved.service !== id) { console.log(webSearchKeyNote(resolved, require('./utils/config').getConfigPath())); }
  if (shadowed) {
    console.log(`The key is saved but not used: your environment sets ${envVar} to another key, and that one is used first. ` +
      `To use the saved key, unset ${envVar}.`);
  }
}

module.exports = { isServiceKeyCommand, handleServiceKey, formatServiceKeyList };
