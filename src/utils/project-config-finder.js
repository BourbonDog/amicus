// src/utils/project-config-finder.js
'use strict';

/**
 * @module utils/project-config-finder
 * Finds the project-level engine-config entries a directory would load, for the notice in
 * `utils/project-config-trust.js` (which re-exports both names below). lstat only.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

/** The project-level entries the engine loads by walking up from a directory. */
const ENGINE_CONFIG_ENTRIES = Object.freeze(['opencode.json', 'opencode.jsonc', '.opencode']);

/** @param {string} a @param {string} b @returns {boolean} */
function samePath(a, b) {
  const norm = (p) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));
  return norm(a) === norm(b);
}

/**
 * The project-level engine-config entries present from `startDir` up to the nearest directory
 * holding `.git` (inclusive), or the filesystem root. lstat only: nothing is read or followed, so a
 * link or a directory named `opencode.json` counts as present. The home directory's `.opencode` is
 * skipped (the engine loads it as user configuration, not project configuration).
 * @param {string} startDir
 * @param {{fs?: object, home?: string}} [deps]
 * @returns {string[]} kinds, in ENGINE_CONFIG_ENTRIES order, `.opencode` spelled `.opencode/`
 */
function findProjectEngineConfig(startDir, deps = {}) {
  const fsImpl = deps.fs || fs;
  const home = deps.home === undefined ? os.homedir() : deps.home;
  const present = (p) => {
    try { fsImpl.lstatSync(p); return true; } catch (err) { return !(err && err.code === 'ENOENT'); }
  };
  const found = new Set();
  let dir = path.resolve(startDir);
  for (;;) {
    for (const name of ENGINE_CONFIG_ENTRIES) {
      if (name === '.opencode' && home && samePath(dir, home)) { continue; }
      if (present(path.join(dir, name))) { found.add(name); }
    }
    if (present(path.join(dir, '.git'))) { break; }
    const parent = path.dirname(dir);
    if (parent === dir) { break; }
    dir = parent;
  }
  return ENGINE_CONFIG_ENTRIES.filter((n) => found.has(n)).map((n) => (n === '.opencode' ? '.opencode/' : n));
}

module.exports = { ENGINE_CONFIG_ENTRIES, findProjectEngineConfig };
