/**
 * This machine's token: a random id (128 bits, hex) amicus creates once per machine and user, so a process
 * record (utils/process-record.js) made on another machine is never taken for this one's, even when the
 * amicus config folder that holds the records is synced between machines. The token lives in a per-user
 * LOCAL folder that file sync and roaming do not normally carry, never in the config folder:
 *   Windows        %LOCALAPPDATA%\amicus\
 *   macOS          ~/Library/Application Support/amicus/
 *   other POSIX    $XDG_STATE_HOME/amicus/, else ~/.local/state/amicus/
 * AMICUS_MACHINE_TOKEN_DIR moves it (an absolute path only; the unit suite pins it to a scratch folder);
 * AMICUS_CONFIG_DIR does not. The token is written whole to a temp file and published with a hard link,
 * which never replaces an existing file, so a reader never sees a half-written token; an existing token
 * is only read. A token file that is empty or ill-shaped and older than STALE_MS (a crash during an
 * earlier create) is replaced; a fresh one is left alone (no token this time). A loose token folder this
 * user owns is tightened to 0700 on POSIX. A folder or file that is a link, a file with another name on
 * disk, one owned by another user or open to others (POSIX), or a relative override is "no token":
 * nothing is recorded, nothing is signalled. Inside a test run the real default folder is never written
 * (utils/test-write-guard.js). Copying or syncing this folder between machines defeats the check.
 */
'use strict';

const fsDefault = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const TOKEN_FILE = 'machine-token';
const TOKEN_RE = /^[0-9a-f]{32,128}$/;
const STALE_MS = 10_000;

/**
 * @param {object} [deps] tests only: {env, platform, homedir}
 * @returns {string|null} the folder that holds the token; null for a relative override
 */
function tokenDir(deps = {}) {
  const env = deps.env || process.env;
  const platform = deps.platform || process.platform;
  const home = (deps.homedir || os.homedir)();
  const o = env.AMICUS_MACHINE_TOKEN_DIR;
  if (o) { return path.isAbsolute(o) ? path.resolve(o) : null; }
  if (platform === 'win32') { return path.join(env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'amicus'); }
  if (platform === 'darwin') { return path.join(home, 'Library', 'Application Support', 'amicus'); }
  return path.join(env.XDG_STATE_HOME || path.join(home, '.local', 'state'), 'amicus');
}

const posix = (platform) => platform !== 'win32' && typeof process.getuid === 'function';

/** A folder or file stat that may be trusted: not a link, and on POSIX ours and closed to others. */
function trusted(st, isDir, platform) {
  if (!st || st.isSymbolicLink() || (isDir ? !st.isDirectory() : (!st.isFile() || st.nlink > 1))) { return false; }
  if (!posix(platform)) { return true; }
  return st.uid === process.getuid() && (st.mode & 0o077) === 0;
}

/** The token in `file`: the string, 'stale' (bad content, old enough to replace), or null. */
function readToken(fs, file, platform) {
  let st;
  try { st = fs.lstatSync(file); } catch { return null; }
  if (!trusted(st, false, platform)) { return null; }
  const token = fs.readFileSync(file, 'utf-8').trim();
  if (TOKEN_RE.test(token)) { return token; }
  return Date.now() - st.mtimeMs > STALE_MS ? 'stale' : null;
}

/** Write a new token whole and publish it with a hard link (never replaces a file that is there). */
function publish(fs, dir, file) {
  const tmp = path.join(dir, `.${TOKEN_FILE}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`);
  try {
    fs.writeFileSync(tmp, crypto.randomBytes(16).toString('hex'), { flag: 'wx', mode: 0o600 });
    try { fs.linkSync(tmp, file); } catch (err) { if (!err || err.code !== 'EEXIST') { throw err; } } // another process won
  } finally { try { fs.unlinkSync(tmp); } catch { /* gone */ } }
}

/**
 * This machine's token, created on first use. Never throws.
 * @param {object} [deps] tests only: {env, platform, homedir, fs, realHomedir}
 * @returns {string|null} null: no usable token (nothing may be recorded or signalled on its strength)
 */
function machineToken(deps = {}) {
  const fs = deps.fs || fsDefault;
  const platform = deps.platform || process.platform;
  const dir = tokenDir(deps);
  if (!dir) { return null; }
  const guardDeps = { env: deps.env || process.env, ...(deps.realHomedir ? { homedir: deps.realHomedir } : {}) };
  if (require('./test-write-guard').isTestWriteToRealUserFolder(dir, guardDeps)) { return null; } // a test run never writes the real folder
  const file = path.join(dir, TOKEN_FILE);
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    let st = fs.lstatSync(dir);
    if (posix(platform) && st.isDirectory() && !st.isSymbolicLink() && st.uid === process.getuid() && (st.mode & 0o077) !== 0) {
      fs.chmodSync(dir, 0o700); st = fs.lstatSync(dir); // a loose folder of ours: tightened, then judged
    }
    if (!trusted(st, true, platform)) { return null; }
    let token = readToken(fs, file, platform);
    if (token === 'stale') { fs.unlinkSync(file); token = null; }
    if (token === null && !fs.existsSync(file)) { publish(fs, dir, file); token = readToken(fs, file, platform); }
    return token === 'stale' ? null : token;
  } catch { return null; }
}

module.exports = { TOKEN_FILE, STALE_MS, tokenDir, machineToken };
