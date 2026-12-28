'use strict';

/**
 * @module council/search-limited-note
 * Issue 377: the `web-search-limited` info note, once per run, when the search service refused seats' searches for too
 * many requests. `kind: 'info'`: the seats still answered, so the exit code does not move. It counts what the recorded
 * rows count (seat-sources.js) and names nothing a seat searched for.
 */
const { plural } = require('./source-lines');
const { webSearchRecord } = require('./seat-web-search');

/** The reason, by the service the run settled on; under --agent it has none. */
function reasonFor(service, hasKey) {
  if (service !== 'parallel') { return `${service === 'exa' ? 'Exa' : 'the search service'} takes only so many`; }
  return hasKey ? 'the Parallel account your key belongs to reached its limit'
    : 'Parallel takes only so many without a key, and a Parallel key of your own raises the limit';
}

/**
 * How to add a key. With a local provider named `parallel` the command is about that provider, and would save the key as its own.
 * Named mutant "LIMITEDPROVIDERNAMED": the command always; reddens tests/council/search-limited-note.test.js "a local provider named parallel ...".
 */
function howToAdd() {
  const where = require('../utils/local-providers').isLocalProvider('parallel')
    ? '`amicus setup`, under "Web search and page reader (optional)"' : '`amicus key parallel <key>`'; // in backticks, or Markdown hides <key> in the report
  return `${where}, with a key from platform.parallel.ai`;
}

/**
 * @param {{sources?: Array<?object>, seatTools?: string[], webSearch?: ?object}} o the run's options, after recordSeatSources set `sources`
 * @param {object} [env]
 * @returns {?object} a degrade input for `ctx.degrade.note`; null when no search was refused
 */
function searchLimitedNote(o, env = process.env) {
  const limited = (o.sources || []).reduce((n, row) => n + (row?.searches.limited || 0), 0);
  if (!limited) { return null; }
  // The run's own service, as run.json records it: the setting may have changed since. Named mutant "LIMITEDFRESHSETTING":
  // `require('../utils/web-search').resolveWebSearch().service`; reddens tests/council/search-limited-note.test.js "service "exa": the count and the reason, no key advice".
  const { webSearch: service } = webSearchRecord(o);
  // A local provider can keep its own key under that name: the engine never gets it as a search key, and no search key can be saved then.
  // Named mutant "LIMITEDPROVIDERKEY": `held = false`; reddens tests/council/search-limited-note.test.js "a local provider's key under the name ...".
  const held = service === 'parallel' && Boolean(require('../utils/service-keys').serviceKeyHolder(service));
  const hasKey = Boolean((env.PARALLEL_API_KEY || '').trim()) && !held;
  return { kind: 'info', channel: 'web-search-limited',
    what: `${plural(limited, 'web search was', 'web searches were')} refused for too many requests`,
    why: reasonFor(service, hasKey),
    effect: 'The seats worked without those results',
    // amicus offers no Exa key.
    // Named mutant "LIMITEDKEYADVICE": drop `&& !hasKey`; reddens tests/council/search-limited-note.test.js "Parallel with a key: the account's limit, no command, nothing of the key".
    ...(service === 'parallel' && !hasKey && !held && { remedy: howToAdd() }),
    data: { limited, ...(service && { service }) } };
}

module.exports = { searchLimitedNote };
