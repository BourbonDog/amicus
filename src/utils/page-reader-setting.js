/**
 * @module utils/page-reader-setting
 * The `pageReader` setting (issue 377): whether a page a seat cannot read goes to an outside reading service, and to
 * which. Pure: the caller reads the config (web-search.js :: readAmicusConfig) and settles web search first.
 *
 * "auto" (both services), "parallel", "firecrawl", "off" or false. With none set it is "auto" exactly when the run's web
 * search service is not null. A value that cannot be understood, or a config that cannot be trusted, means off.
 *
 * The sentences about it live here (one home).
 */
'use strict';

const { settingValue, offReason, webSearchKeyNote } = require('./web-search');

const PAGE_READER_CONFIG_KEY = 'pageReader';
const SETTINGS = ['auto', 'parallel', 'firecrawl'];
const BAD_VALUE = `${PAGE_READER_CONFIG_KEY} in the amicus config must be "auto", "parallel", "firecrawl" or "off"`;

/**
 * @param {{config: object|null, problem: string|null, webSearchService: string|null}} run `problem`: why the config
 *   cannot be trusted; web search already says it, so it is not repeated here
 * @returns {{setting: 'auto'|'parallel'|'firecrawl'|null, problem: string|null}}
 */
function resolvePageReader({ config, problem, webSearchService }) {
  const answer = (setting, why = null) => ({ setting, problem: why });
  if (problem) { return answer(null); }
  const { set, value } = settingValue(config, PAGE_READER_CONFIG_KEY);
  if (!set) { return answer(webSearchService ? 'auto' : null); }
  if (value === false || value === 'off') { return answer(null); }
  // Named mutant "READERBADDEFAULTS": answer('auto') here; reddens tests/utils/page-reader-setting.test.js "a value it does not know ...".
  return SETTINGS.includes(value) ? answer(value) : answer(null, BAD_VALUE);
}

/**
 * The setting outside a run, for doctor and the saved-key note, with why it is off.
 * @param {{config: object|null, problem: string|null}} read @param {{service: string|null, source: string, problem: string|null}} search resolveWebSearch's answer
 * @returns {{setting: string|null, problem: string|null, why: string|null}} `why` null when it is on
 */
function pageReaderState(read, search) {
  const reader = resolvePageReader({ ...read, webSearchService: search.service });
  const problem = read.problem || reader.problem;
  if (reader.setting) { return { setting: reader.setting, problem: null, why: null }; }
  const why = problem || (settingValue(read.config, PAGE_READER_CONFIG_KEY).set
    ? `"${PAGE_READER_CONFIG_KEY}" is off in the amicus config`
    : `it follows web search, which is off (${offReason(search)})`);
  return { setting: null, problem, why };
}

const PARALLEL = 'Parallel (search.parallel.ai)';
const FIRECRAWL = 'Firecrawl (mcp.firecrawl.dev)';
const SENT_TO = Object.freeze({
  auto: `${PARALLEL} and ${FIRECRAWL}, which return`, parallel: `${PARALLEL}, which returns`, firecrawl: `${FIRECRAWL}, which returns`,
});

/** @param {'auto'|'parallel'|'firecrawl'} setting @param {string} configPath @returns {string} */
function pageReaderNotice(setting, configPath) {
  return `Notice: when a page a seat opens fails, is nearly empty or is a PDF, its address goes to ${SENT_TO[setting]} the text. ` +
    `To turn this off, set "${PAGE_READER_CONFIG_KEY}": "off" in ${configPath}.`;
}

/** @param {string} problem @returns {string} */
function pageReaderOffNotice(problem) {
  return `Notice: the page reader is off for this run: ${problem}.`;
}

/** What a Firecrawl key that was just saved does now. @param {{setting: string|null, why: string|null}} state pageReaderState's answer @param {string} configPath */
function pageReaderKeyNote({ setting, why }, configPath) {
  if (setting === 'auto' || setting === 'firecrawl') {
    return 'Failed pages and PDFs that council seats open are now read with this key and use that Firecrawl account\'s credits.';
  }
  return `The key is saved, but the page reader does not use it: ${setting ? 'it uses Parallel only' : why}. ` +
    `To use it there, set "${PAGE_READER_CONFIG_KEY}": "auto" or "firecrawl" in ${configPath}.`;
}

/**
 * The Parallel key serves web search and the page reader, so what a saved one does now is said for both. A setting is
 * advised only when neither uses it.
 * @param {{service: string|null, source: string, problem: string|null}} search resolveWebSearch's answer
 * @param {{setting: string|null}} state pageReaderState's answer @param {string} configPath
 * @returns {{used: boolean, note: string}}
 */
function parallelKeyUse(search, { setting }, configPath) {
  const searches = search.service === 'parallel';
  // Named mutant "READERUNSAID": false; reddens tests/service-key-status.test.js "the Parallel key: ...".
  const reads = setting === 'auto' || setting === 'parallel';
  const note = reads
    ? (searches ? 'Council searches and the page reader now use this key, billed to that Parallel account.'
      : 'The page reader now uses this key, billed to that Parallel account. Council searches do not use it.')
    : `${webSearchKeyNote(search, configPath)}${searches ? '' : ' The page reader does not use it either.'}`;
  return { used: searches || reads, note };
}

module.exports = { resolvePageReader, pageReaderState, pageReaderNotice, pageReaderOffNotice, pageReaderKeyNote, parallelKeyUse };
