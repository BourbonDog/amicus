/**
 * @module page-reader/engine-start
 * What an engine start gets for the backup page reader (issue 377): the plugin in its config, and its variables around the spawn.
 */
'use strict';

const path = require('node:path');
const { pathToFileURL } = require('node:url');

const READER_VAR = 'AMICUS_PAGE_READER';
const PLUGIN_URL = pathToFileURL(path.join(__dirname, 'plugin.mjs')).href;

/** The reader setting the run settled, when one of its agents opens pages; never the user's own environment. @returns {string|undefined} */
function readerSetting({ agents, webSearchVars } = {}) {
  const opensPages = Object.values(agents || {}).some(a => a?.tools?.webfetch === true);
  return opensPages ? webSearchVars?.[READER_VAR] : undefined;
}

/** @param {object} options startServer's @returns {string[]|undefined} the engine config's `plugin` */
function readerPlugin(options) {
  return readerSetting(options) ? [PLUGIN_URL] : undefined;
}

/**
 * @param {object} options startServer's
 * @param {object} [env]
 * @returns {Object<string, string>} for withWebSearchVars: the setting, and NO_PROXY with the page copies' address added, or a
 *   user's proxy would be sent them
 */
function readerVars(options, env = process.env) {
  const setting = readerSetting(options);
  if (!setting) { return {}; }
  const vars = { [READER_VAR]: setting };
  const set = Object.keys(env).filter(name => name.toUpperCase() === 'NO_PROXY'); // no_proxy is another variable outside Windows
  for (const name of set.length ? set : ['NO_PROXY']) {
    const value = env[name] ?? '';
    const covered = value.split(',').some(host => ['*', '127.0.0.1'].includes(host.trim()));
    vars[name] = covered ? value : [value, '127.0.0.1'].filter(Boolean).join(',');
  }
  return vars;
}

module.exports = { READER_VAR, readerPlugin, readerVars };
