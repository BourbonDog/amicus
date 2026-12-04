'use strict';

/**
 * Temp roots for the fence tests, spelled the way the product spells a trusted root
 * (src/utils/trusted-real.js): through fs.realpathSync.native, which expands an 8.3 short name (Node's JS
 * fs.realpathSync keeps one). A tree built under a short-spelled TEMP (a GitHub Windows runner's
 * `C:\Users\RUNNER~1\...`) is then spelled long, as every directory listing on the way spells it, so a
 * walk from the filesystem root finds each component by its listed name.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

/**
 * A fresh temp dir under os.tmpdir(), canonical (fs.realpathSync.native).
 * @param {string} prefix
 * @returns {string}
 */
function tempRoot(prefix) {
  return fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}

/**
 * The 8.3 short spelling Windows gives the existing path `p` (the whole path), or null: not Windows, short
 * names not created on this volume, or no component long enough to have one.
 * @param {string} p
 * @returns {string|null}
 */
function shortPath(p) {
  if (process.platform !== 'win32') { return null; }
  try {
    const s = require('child_process').execFileSync('cmd', ['/d', '/s', '/c', `for %I in ("${p}") do @echo %~sI`],
      { encoding: 'utf8', windowsVerbatimArguments: true }).trim();
    return s && s.toLowerCase() !== p.toLowerCase() ? s : null;
  } catch { return null; }
}

module.exports = { tempRoot, shortPath };
