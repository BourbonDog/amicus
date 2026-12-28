/**
 * `amicus key parallel|firecrawl` (save, or --remove), `amicus key exa` (why there is none), and the "Web search and page
 * reader:" block of `amicus key` (issue 377).
 * Split out of cli-handlers.js for its 300-line gate, as cli-handlers-key-local.js is.
 */
'use strict';

const {
  SERVICE_KEYS, isServiceKey, serviceKeyHolder, serviceKeyRefusal, readServiceKeyHints, saveServiceKey, removeServiceKey, validateServiceKey,
} = require('./utils/service-keys');
const { ownEnvironmentKey, savedKeyNotes, removedKeyNotes } = require('./utils/service-key-status');
const { readAmicusConfig } = require('./utils/web-search');

const exaRefusal = () => [
  'Error: amicus does not save an Exa key. The engine it uses puts that key in the request address, so a dropped connection shows the whole key to the model.',
  'An EXA_API_KEY you set in your own environment still works, with that risk.',
  // With a local provider named `parallel` the command is about that provider, and would save the key as its own.
  // Named mutant "EXAADVICE": the command always; reddens tests/cli-key-service.test.js "beside a local provider named parallel ...".
  `To save a key for Parallel instead: ${require('./utils/local-providers').isLocalProvider('parallel')
    ? 'amicus setup, under "Web search and page reader (optional)"' : 'amicus key parallel <key>'}`,
].join('\n');

/** Whether `amicus key <id>` is about a web service: one amicus saves a key for, or Exa, which it explains. */
const isServiceKeyCommand = (id) => id === 'exa' || isServiceKey(id);

/** @param {{parallel: string|false, firecrawl: string|false}} [hints] @returns {string[]} the lines `amicus key` ends with */
function formatServiceKeyList(hints = readServiceKeyHints()) {
  const { problem, file } = readAmicusConfig();
  return ['', 'Web search and page reader:', ...Object.entries(hints).map(([id, hint]) => {
    const holder = serviceKeyHolder(id);
    const unset = problem ? `✗  cannot tell: ${problem} (${file})`
      : `✗  not set${holder ? ` (local provider '${holder}' uses ${SERVICE_KEYS[id].envVar})` : ''}`;
    return `  ${id.padEnd(12)} ${hint ? `✓  ${hint}` : unset}`;
  })];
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
  if (id === 'exa') { return fail(exaRefusal()); }
  const { envVar, keysUrl } = SERVICE_KEYS[id];
  const refusal = serviceKeyRefusal(id);
  if (refusal) { return fail(`Error: ${refusal}. Nothing was changed.`); }
  // Named mutant "OWNKEYIGNORED": own = null; reddens tests/cli-key-service.test.js "... wins on every later run ...".
  const own = ownEnvironmentKey(id);

  if (args.remove) {
    const stored = require('./utils/api-key-store').loadEnvEntries().get(envVar);
    const removed = removeServiceKey(id);
    if (!removed.success) { return fail(`Error: ${removed.error}`); }
    console.log(stored ? `${id} key removed.` : `No ${id} key was saved.`);
    for (const line of removedKeyNotes(id, own)) { console.log(line); }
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
  for (const line of savedKeyNotes(id, key, own)) { console.log(line); }
}

module.exports = { isServiceKeyCommand, handleServiceKey, formatServiceKeyList };
