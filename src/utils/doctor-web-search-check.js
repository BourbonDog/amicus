/**
 * @module utils/doctor-web-search-check
 * Doctor's 'web-search' row (issue 377): the service searches use now, and whether it has a key. No network, never a key.
 */
'use strict';

const path = require('path');
const { resolveWebSearch, offReason } = require('./web-search');

/**
 * The environment alone says whether there is a key: a saved one was loaded into it at start, and the engine reads it there.
 * @param {{env?: object, getConfigDir: Function}} d @returns {{id,name,status,message,hint}}
 */
function evaluateWebSearch(d) {
  const env = d.env || process.env;
  const configPath = path.join(d.getConfigDir(), 'config.json');
  const row = (status, message, hint = null) => ({ id: 'web-search', name: 'Web search', status, message, hint });
  const has = (name) => Boolean((env[name] || '').trim());

  const resolved = resolveWebSearch({ env, configPath });
  if (resolved.service === 'parallel') {
    return row('ok', has('PARALLEL_API_KEY')
      ? 'Parallel, with your key: searches are billed to that Parallel account' : 'Parallel, no key: free, with lower limits');
  }
  if (resolved.service === 'exa') {
    return row('ok', has('EXA_API_KEY')
      ? 'Exa, with the EXA_API_KEY from your environment. If a connection drops, the error can show that whole key to the model'
      : 'Exa, no key (EXA_API_KEY is not set)');
  }
  // Named mutant "PROBLEMOK": 'ok' here too; reddens tests/doctor-web-search.test.js "off because the config is ...".
  if (resolved.problem) { return row('warn', `off: ${resolved.problem}`, `web search stays off until this is corrected; the amicus config is ${configPath}`); }
  return row('ok', `off (${offReason(resolved)})`);
}

module.exports = { evaluateWebSearch };
