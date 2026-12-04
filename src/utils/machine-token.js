/**
 * This machine's token: a random id (128 bits, hex) amicus creates once per machine and user, so a process
 * record (utils/process-record.js) made on another machine is never taken for this one's, even when the
 * amicus config folder that holds the records is synced between machines. The token lives in a per-user
 * LOCAL folder that file sync and roaming do not normally carry, never in the config folder:
 *   Windows        %LOCALAPPDATA%\amicus\
 *   macOS          ~/Library/Application Support/amicus/
 *   other POSIX    $XDG_STATE_HOME/amicus/, else ~/.local/state/amicus/
 * AMICUS_MACHINE_TOKEN_DIR moves it (the unit suite pins it to a scratch folder); AMICUS_CONFIG_DIR does
 * not. The file is created once with exclusive create (folder 0700, file 0600 on POSIX) and only read
 * afterwards. A folder or file that is a link, a file with another name on disk, one owned by another user
 * or open to others (POSIX), or content of the wrong shape is "no token": nothing is recorded, nothing is
 * signalled. Copying or syncing this folder between machines defeats the check.
 */
'use strict';

const fsDefault = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const TOKEN_FILE = 'machine-token';
const TOKEN_RE = /^[0-9a-f]{32,128}$/;

/**
 * @param {object} [deps] tests only: {env, platform, homedir}
 * @returns {string} the folder that holds the token
 */
function tokenDir(deps = {}) {
  const env = deps.env || process.env;
  const platform = deps.platform || process.platform;
  const home = (deps.homedir || os.homedir)();
  if (env.AMICUS_MACHINE_TOKEN_DIR) { return path.resolve(env.AMICUS_MACHINE_TOKEN_DIR); }
  if (platform === 'win32') { return path.join(env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'amicus'); }
  if (platform === 'darwin') { return path.join(home, 'Library', 'Application Support', 'amicus'); }
  return path.join(env.XDG_STATE_HOME || path.join(home, '.local', 'state'), 'amicus');
}

/** A folder or file stat that may be trusted: not a link, and on POSIX ours and closed to others. */
function trusted(st, isDir, platform) {
  if (!st || st.isSymbolicLink() || (isDir ? !st.isDirectory() : (!st.isFile() || st.nlink > 1))) { return false; }
  if (platform === 'win32' || typeof process.getuid !== 'function') { return true; }
  return st.uid === process.getuid() && (st.mode & 0o077) === 0;
}

/**
 * This machine's token, created on first use. Never throws.
 * @param {object} [deps] tests only: {env, platform, homedir, fs}
 * @returns {string|null} null: no usable token (nothing may be recorded or signalled on its strength)
 */
function machineToken(deps = {}) {
  const fs = deps.fs || fsDefault;
  const platform = deps.platform || process.platform;
  const dir = tokenDir(deps);
  const file = path.join(dir, TOKEN_FILE);
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (!trusted(fs.lstatSync(dir), true, platform)) { return null; }
    try { fs.writeFileSync(file, crypto.randomBytes(16).toString('hex'), { flag: 'wx', mode: 0o600 }); } catch (err) {
      if (!err || err.code !== 'EEXIST') { return null; }
    }
    if (!trusted(fs.lstatSync(file), false, platform)) { return null; }
    const token = fs.readFileSync(file, 'utf-8').trim();
    return TOKEN_RE.test(token) ? token : null;
  } catch { return null; }
}

module.exports = { TOKEN_FILE, tokenDir, machineToken };
