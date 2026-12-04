/**
 * The working folder for programs amicus starts that do not need the project: a dedicated, empty folder under amicus's config folder.
 *
 * Used by every such start (npm, claude, netstat, lsof, setup-hooks, the detached catalog
 * refresh). The folder is `<config folder>/empty-workdir`, created on first use with mode 0700;
 * the OS temp folder is shared on POSIX, and some programs read configuration from their working
 * folder. Before each use it must be a plain folder (lstat: not a link, not a file) and empty;
 * otherwise amicus does not start the program and says why, and never falls back to another
 * folder. It is never the project and never the package an update replaces.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const NEUTRAL_FOLDER_NAME = 'empty-workdir';

function refused(program, dir, what, code = 'NEUTRAL_CWD_REFUSED') {
  return Object.assign(new Error(`amicus did not start ${program}: its working folder ${dir} ${what}`), { code });
}

/**
 * @param {string} program the program about to start, named in a refusal
 * @param {{dir?: string, fs?: object}} [deps]
 * @returns {string} the folder, plain and empty
 * @throws {Error} code NEUTRAL_CWD_REFUSED when the folder is not a plain, empty folder
 */
function neutralCwd(program, deps = {}) {
  const fsx = deps.fs || fs;
  const dir = deps.dir || path.join(require('./config').getConfigDir(), NEUTRAL_FOLDER_NAME);
  let st;
  try {
    st = fsx.lstatSync(dir);
  } catch (err) {
    if (!err || err.code !== 'ENOENT') { throw refused(program, dir, `could not be checked (${err && err.code}).`); }
    try {
      fsx.mkdirSync(dir, { recursive: true, mode: 0o700 });
      fsx.chmodSync(dir, 0o700);
      st = fsx.lstatSync(dir);
    } catch (e) {
      throw refused(program, dir, `could not be created (${e && e.code}).`);
    }
  }
  if (st.isSymbolicLink() || !st.isDirectory()) {
    throw refused(program, dir, 'is not a plain folder. Remove it and amicus will create it again.');
  }
  if (fsx.readdirSync(dir).length > 0) {
    throw refused(program, dir, 'is not empty. amicus starts programs there only while it is empty; empty it, or remove it and amicus will create it again.');
  }
  return dir;
}

module.exports = { neutralCwd, NEUTRAL_FOLDER_NAME };
