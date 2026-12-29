/**
 * @module utils/doctor-web-search-check
 * Doctor's 'web-search' and 'page-reader' rows (issue 377): the services in use now, and whether each has a key. No
 * network, never a key.
 */
'use strict';

const path = require('path');
const { SERVICE_KEY_VARS, resolveWebSearch, readAmicusConfig, keyHolder, offReason, settingValue } = require('./web-search');
const { pageReaderState } = require('./page-reader-setting');

/**
 * The environment says whether there is a key: a saved one was loaded into it at start, and the engine reads it there. A local
 * provider's key under the same name is not one: the engine gets that under another name.
 * @param {object} env @returns {{has: function(string): boolean, held: function(string, string): string}}
 */
function keys(env) {
  // Named mutant "PROVIDERKEYCOUNTS": drop the second half; reddens tests/doctor-web-search.test.js "a local provider's key ...".
  const isSet = (service) => Boolean((env[SERVICE_KEY_VARS[service]] || '').trim());
  const holder = (service) => keyHolder((require('./config').loadConfig() || {}).providers, service);
  // It can be a search key the user exported: amicus cannot tell, so it says whose it takes it for.
  // Named mutant "HOLDERUNSAID": '' always; reddens tests/doctor-web-search.test.js "a local provider's key ...".
  return {
    has: (service) => isSet(service) && !holder(service),
    held: (service, use) => (isSet(service) && holder(service)
      ? `. ${SERVICE_KEY_VARS[service]} is set, but amicus takes it for the key of local provider '${holder(service)}' and does not use it for ${use}` : ''),
  };
}

/** @param {{env?: object, getConfigDir: Function}} d @returns {{id,name,status,message,hint}} */
function evaluateWebSearch(d) {
  const env = d.env || process.env;
  const configPath = path.join(d.getConfigDir(), 'config.json');
  const row = (status, message, hint = null) => ({ id: 'web-search', name: 'Web search', status, message, hint });
  const { has, held } = keys(env);

  const resolved = resolveWebSearch({ env, configPath });
  if (resolved.service === 'parallel') {
    return row('ok', has('parallel')
      ? 'Parallel, with your key: searches are billed to that Parallel account' : `Parallel, no key: free, with lower limits${held('parallel', 'search')}`);
  }
  if (resolved.service === 'exa') {
    return row('ok', has('exa')
      ? 'Exa, with the EXA_API_KEY from your environment. If a connection drops, the error can show that whole key to the model'
      : `Exa, no key${held('exa', 'search')}`);
  }
  // Named mutant "PROBLEMOK": 'ok' here too; reddens tests/doctor-web-search.test.js "off because the config is ...".
  if (resolved.problem) { return row('warn', `off: ${resolved.problem}`, `web search stays off until this is corrected; the amicus config is ${configPath}`); }
  return row('ok', `off (${offReason(resolved)})`);
}

/**
 * What keeps the page reader from starting though its setting is on. A folder that the next run prepares first does not:
 * the "Engine prepared" row tells of that one. @param {object} env @returns {?{why: string, hint: string}}
 */
function readerStopped(env) {
  if (/^(?:true|1)$/i.test(env.OPENCODE_PURE || '')) { // as the engine reads it
    return { why: 'OPENCODE_PURE is set, which turns the engine\'s plugins off', hint: 'unset OPENCODE_PURE to use the page reader' };
  }
  const folder = require('../page-reader/engine-start').unpreparedFolder(env);
  // Named mutant "FRESHFOLDERWARNS": drop the second half; reddens tests/doctor-web-search.test.js "a folder the next run prepares is no warning here".
  if (!folder || (!require('./engine-prepare').preparationDisabled(env) && require('./engine-prepare-folder').engineFolders({ env }).includes(folder))) { return null; }
  return { why: `${folder} is not prepared, and amicus does not prepare it`,
    hint: 'a run without the page reader lets the engine install into that folder itself, which needs npm; later runs then have the page reader' };
}

/**
 * A run of local models only keeps the reader off with no `pageReader` set and search on by default
 * (seat-web-search.js :: settleWebSearch); doctor knows no run, so it says what a hosted one would get, and that.
 * @param {{env?: object, getConfigDir: Function}} d @returns {{id,name,status,message,hint}}
 */
function evaluatePageReader(d) {
  const env = d.env || process.env;
  const configPath = path.join(d.getConfigDir(), 'config.json');
  const row = (status, message, hint = null) => ({ id: 'page-reader', name: 'Page reader', status, message, hint });
  const read = readAmicusConfig({ configPath });
  const search = resolveWebSearch({ env, read });
  const { setting, problem, why } = pageReaderState(read, search);
  if (problem) { return row('warn', `off: ${problem}`, `the page reader stays off until this is corrected; the amicus config is ${configPath}`); }
  if (!setting) { return row('ok', `off (${why})`); }
  const stopped = readerStopped(env);
  if (stopped) { return row('warn', `off: ${stopped.why}`, stopped.hint); }
  const { has, held } = keys(env);
  const used = setting === 'auto' ? ['parallel', 'firecrawl'] : [setting];
  const NAMES = { parallel: 'Parallel', firecrawl: 'Firecrawl' };
  const NO_KEY = { parallel: 'no key', firecrawl: 'no key: free, with a daily limit' };
  const named = used.map((s) => `${NAMES[s]}${used.length === 1 ? ' only' : ''} (${has(s) ? 'your key' : NO_KEY[s]})`).join(' and ');
  const local = search.source === 'default' && !settingValue(read.config, 'pageReader').set ? '; off for a council of local models only' : '';
  return row('ok', `${named}${local}${used.map((s) => held(s, 'the page reader')).join('')}`);
}

module.exports = { evaluateWebSearch, evaluatePageReader };
