/**
 * @module page-reader/engine-start
 * What an engine start gets for the backup page reader (issue 377): the plugin in its config, and its variables around the spawn.
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const READER_VAR = 'AMICUS_PAGE_READER';
const PLUGIN_URL = pathToFileURL(path.join(__dirname, 'plugin.mjs')).href;

/** The reader setting the run settled, when one of its agents opens pages; never the user's own environment. @returns {string|undefined} */
function readerSetting({ agents, webSearchVars } = {}) {
  const opensPages = Object.values(agents || {}).some(a => a?.tools?.webfetch === true);
  return opensPages ? webSearchVars?.[READER_VAR] : undefined;
}

/** A trusted project's `.opencode` folders, from the working folder up to its repository's top: the engine installs into them too. */
function projectFolders() {
  const found = [];
  for (let dir = process.cwd(), last; dir !== last; last = dir, dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, '.opencode'))) { found.push(path.join(dir, '.opencode')); }
    if (fs.existsSync(path.join(dir, '.git'))) { break; }
  }
  return found;
}

/**
 * A folder the engine would install into at its next start, which a plugin makes it wait for.
 * @param {object} [env] @param {boolean} [own] false: leave out the folders amicus prepares @returns {string|undefined}
 */
function unpreparedFolder(env = process.env, own = true) {
  const { engineFolders, isFolderPrepared, isFolderWritableWithoutCreating } = require('../utils/engine-prepare-folder');
  const { trusted } = require('../utils/project-config-trust').resolveProjectConfigTrust({ env });
  // The engine's own test, and not the lock or the unfinished marker: it installs exactly where this is false and it can write.
  return [...(own ? engineFolders({ env }) : []), ...(trusted ? projectFolders() : [])].find(f => !isFolderPrepared(f) && isFolderWritableWithoutCreating(f));
}

/**
 * startServer's options once the engine's folders have been prepared: without the reader's setting when one of them is not. A plugin
 * makes the engine wait for its own npm install there, which can outlast the time amicus gives it to answer (measured: 77 s, then no
 * start), so that engine starts as with the reader off. council/page-reader-note.js tells the user.
 * Named mutant "UNPREPAREDPLUGIN": `return options;` first; reddens tests/page-reader/engine-start.test.js "the global folder is not prepared: ...".
 */
function readerIfPrepared(options) {
  if (!readerSetting(options) || !unpreparedFolder()) { return options; }
  const webSearchVars = { ...options.webSearchVars };
  delete webSearchVars[READER_VAR];
  return { ...options, webSearchVars };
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

module.exports = { READER_VAR, unpreparedFolder, readerIfPrepared, readerPlugin, readerVars };
