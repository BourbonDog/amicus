/**
 * Inside a test run, refuse a write into the REAL user's amicus folders that the process record
 * (utils/process-record.js) and the machine token (utils/machine-token.js) would otherwise use: the real
 * config folder (where the records live) and the real local token folder. Unlike the key store's guard
 * (utils/env-write-guard.js, whose detection this reuses: JEST_WORKER_ID, the account home from
 * os.userInfo(), symlink-resolved segment comparison), an override does not stand it down: no test has a
 * reason to write a process record or a machine token into a real folder.
 */
'use strict';

const path = require('path');
const { isWithin, realHomedir } = require('./env-write-guard');

/**
 * The real default folders, from the account home (not HOME/USERPROFILE, which tests redirect).
 * @param {object} [deps] {homedir, platform}
 * @returns {{config: string, token: string}|null} null: no account home to read
 */
function realDefaultFolders({ homedir = realHomedir, platform = process.platform } = {}) {
  const home = homedir();
  if (!home) { return null; }
  const token = platform === 'win32' ? path.join(home, 'AppData', 'Local', 'amicus')
    : platform === 'darwin' ? path.join(home, 'Library', 'Application Support', 'amicus')
      : path.join(home, '.local', 'state', 'amicus');
  return { config: path.join(home, '.config', 'amicus'), token };
}

/**
 * Would a write at `target` land in a real default folder from inside a test run?
 * @param {string} target
 * @param {object} [deps] {env, homedir, platform}
 * @returns {boolean}
 */
function isTestWriteToRealUserFolder(target, { env = process.env, homedir = realHomedir, platform = process.platform } = {}) {
  if (!env.JEST_WORKER_ID) { return false; }
  const d = realDefaultFolders({ homedir, platform });
  if (!d) { return false; }
  // Also the token folder under the current LOCALAPPDATA / XDG_STATE_HOME, where machine-token.js looks first.
  const base = platform === 'win32' ? env.LOCALAPPDATA : (platform === 'darwin' ? null : env.XDG_STATE_HOME);
  const envToken = base && path.isAbsolute(base) ? path.join(base, 'amicus') : null;
  return isWithin(target, d.config, platform) || isWithin(target, d.token, platform)
    || (envToken !== null && isWithin(target, envToken, platform));
}

module.exports = { realDefaultFolders, isTestWriteToRealUserFolder };
