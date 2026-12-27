/**
 * @module utils/doctor-web-search-check
 * Doctor's 'web-search' row (issue 377): the service searches use now, and whether it has a key. No network, never a key.
 */
'use strict';

const path = require('path');
const { SERVICE_KEY_VARS, resolveWebSearch, keyHolder, offReason } = require('./web-search');

/**
 * The environment says whether there is a key: a saved one was loaded into it at start, and the engine reads it there. A local
 * provider's key under the same name is not one: the engine gets that under another name.
 * @param {{env?: object, getConfigDir: Function}} d @returns {{id,name,status,message,hint}}
 */
function evaluateWebSearch(d) {
  const env = d.env || process.env;
  const configPath = path.join(d.getConfigDir(), 'config.json');
  const row = (status, message, hint = null) => ({ id: 'web-search', name: 'Web search', status, message, hint });
  // Named mutant "PROVIDERKEYCOUNTS": drop the second half; reddens tests/doctor-web-search.test.js "a local provider's key ...".
  const has = (service) => Boolean((env[SERVICE_KEY_VARS[service]] || '').trim())
    && !keyHolder((require('./config').loadConfig() || {}).providers, service);

  const resolved = resolveWebSearch({ env, configPath });
  if (resolved.service === 'parallel') {
    return row('ok', has('parallel')
      ? 'Parallel, with your key: searches are billed to that Parallel account' : 'Parallel, no key: free, with lower limits');
  }
  if (resolved.service === 'exa') {
    return row('ok', has('exa')
      ? 'Exa, with the EXA_API_KEY from your environment. If a connection drops, the error can show that whole key to the model'
      : 'Exa, no key');
  }
  // Named mutant "PROBLEMOK": 'ok' here too; reddens tests/doctor-web-search.test.js "off because the config is ...".
  if (resolved.problem) { return row('warn', `off: ${resolved.problem}`, `web search stays off until this is corrected; the amicus config is ${configPath}`); }
  return row('ok', `off (${offReason(resolved)})`);
}

module.exports = { evaluateWebSearch };
