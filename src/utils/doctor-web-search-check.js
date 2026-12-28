/**
 * @module utils/doctor-web-search-check
 * Doctor's 'web-search' and 'page-reader' rows (issue 377): the services in use now, and whether each has a key. No
 * network, never a key.
 */
'use strict';

const path = require('path');
const { SERVICE_KEY_VARS, resolveWebSearch, readAmicusConfig, keyHolder, offReason } = require('./web-search');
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
 * A run of local models only keeps the reader off with no `pageReader` set; doctor knows no run, so it says what a
 * hosted one would get.
 * @param {{env?: object, getConfigDir: Function}} d @returns {{id,name,status,message,hint}}
 */
function evaluatePageReader(d) {
  const env = d.env || process.env;
  const configPath = path.join(d.getConfigDir(), 'config.json');
  const row = (status, message, hint = null) => ({ id: 'page-reader', name: 'Page reader', status, message, hint });
  const read = readAmicusConfig({ configPath });
  const { setting, problem, why } = pageReaderState(read, resolveWebSearch({ env, read }));
  if (problem) { return row('warn', `off: ${problem}`, `the page reader stays off until this is corrected; the amicus config is ${configPath}`); }
  if (!setting) { return row('ok', `off (${why})`); }
  if (setting === 'parallel') { return row('ok', 'Parallel only'); }
  const { has, held } = keys(env);
  const key = has('firecrawl') ? 'with your key' : `no key: free, with a daily limit${held('firecrawl', 'the page reader')}`;
  return row('ok', `${setting === 'auto' ? 'Parallel and Firecrawl' : 'Firecrawl only'}; Firecrawl ${key}`);
}

module.exports = { evaluateWebSearch, evaluatePageReader };
