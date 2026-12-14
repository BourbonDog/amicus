/**
 * Declares the engine's plugin package in a config folder's package.json `dependencies`, so one npm run installs what the file says.
 *
 * `declarePlugin(dir, version)` makes `dependencies['@opencode-ai/plugin']` the exact version and removes the
 * package from devDependencies, peerDependencies and optionalDependencies, so no `.npmrc` save setting can
 * move the plugin elsewhere. The file is re-rendered with JSON.stringify at the detected indent, so one-line
 * arrays and objects are laid out again and string escapes are normalised; values, key order, the indent, the
 * line endings (CRLF stays CRLF), a leading BOM and the trailing newline are kept. A file that already says it is
 * not rewritten. A rewritten file keeps its permission bits where the file system lets amicus set them (Windows ACLs
 * are not copied). On win32 a rename refused
 * with EPERM, EACCES or EBUSY is retried for about a second.
 * It never throws: a file it cannot read as a JSON object, or cannot write, comes back as a cause naming the file.
 * `engineVersion` gives the version to declare (moved here from engine-prepare-folder.js to keep that file under the
 * 300-line gate; that module re-exports it), and VERSION is the plain release or prerelease number both accept.
 */
'use strict';

const nodeFs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PLUGIN = '@opencode-ai/plugin';
const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?$/;
const OTHER_KEYS = ['devDependencies', 'peerDependencies', 'optionalDependencies'];
const BOM = '\uFEFF';

/**
 * The engine's version, for the plugin npm installs: engine-skew.js :: installedEngineVersion, else the
 * declared `opencode-ai` version, else null (neither is a version engine-prepare-folder.js :: NPM_ARGS accepts). Never throws.
 * @param {{installedEngineVersion?: () => (string|undefined), declaredVersion?: string}} [deps]
 * @returns {string|null}
 */
function engineVersion(deps = {}) {
  const valid = (v) => typeof v === 'string' && VERSION.test(v);
  let installed;
  try { installed = (deps.installedEngineVersion || require('./engine-skew').installedEngineVersion)(); } catch { installed = undefined; }
  if (valid(installed)) { return installed; }
  const declared = 'declaredVersion' in deps ? deps.declaredVersion : require('../../package.json').dependencies['opencode-ai'];
  return valid(declared) ? declared : null;
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The first indented line's leading whitespace, else two spaces. */
function detectIndent(text) {
  const m = /\r?\n([ \t]+)\S/.exec(text);
  return m ? m[1] : '  ';
}

/** Put the plugin in `dependencies` and out of the other sections; true when anything changed. */
function applyPlugin(pkg, version) {
  let changed = false;
  if (!isObject(pkg.dependencies)) { pkg.dependencies = {}; changed = true; }
  if (pkg.dependencies[PLUGIN] !== version) { pkg.dependencies[PLUGIN] = version; changed = true; }
  for (const key of OTHER_KEYS) {
    if (isObject(pkg[key]) && Object.prototype.hasOwnProperty.call(pkg[key], PLUGIN)) {
      delete pkg[key][PLUGIN];
      changed = true;
    }
  }
  return changed;
}

const RETRY_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);
const RETRY_FIRST_MS = 10;
const RETRY_MAX_MS = 100;
const RETRY_BUDGET_MS = 1000;

/** Block the thread for `ms` without spinning. */
function sleepSync(ms) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }

/** renameSync; on win32 a brief lock (antivirus, the indexer) is retried with a doubling back-off, ~1 s in all. */
function renameWithRetry(fs, from, to, platform, sleep) {
  let delay = RETRY_FIRST_MS;
  let waited = 0;
  for (;;) {
    try { return fs.renameSync(from, to); } catch (err) {
      if (platform !== 'win32' || !err || !RETRY_CODES.has(err.code) || waited + delay > RETRY_BUDGET_MS) { throw err; }
      sleep(delay);
      waited += delay;
      delay = Math.min(delay * 2, RETRY_MAX_MS);
    }
  }
}

/** The permission bits of an existing `file`, or undefined when there is none (a new file: the umask decides, as before). */
function modeOf(fs, file) {
  try { return fs.statSync(file).mode & 0o777; } catch (err) {
    if (err && err.code === 'ENOENT') { return undefined; }
    throw err;
  }
}

/** chmod `file` to `mode`, best-effort (review M3): a file system that writes files but refuses chmod (some FUSE, CIFS or exFAT mounts) is logged at debug and the rewrite goes on, as before r1 C4. */
function keepMode(fs, file, mode) {
  try { fs.chmodSync(file, mode); } catch (err) {
    require('./logger').logger.debug('engine-prepare: the file mode could not be kept (chmod refused)', { file, code: (err && err.code) || String(err) });
  }
}

/**
 * Write `text` beside `file` and rename it over; the temporary file never outlives a failure. An existing `file` keeps
 * its permission bits (r1 C4): the temporary file is created with them and, on POSIX, chmod-ed to them before the
 * rename, as the umask can clear bits the create asked for. A chmod the file system refuses does not stop the rewrite
 * (keepMode). Windows ACLs are not copied: the new file inherits its folder's permissions, which under the user's
 * profile are the user's own.
 */
function writeAtomically(fs, dir, file, text, platform, sleep) {
  const tmpFile = path.join(dir, `.amicus-package-${process.pid}-${crypto.randomBytes(4).toString('hex')}.json`);
  try {
    const mode = modeOf(fs, file);
    fs.writeFileSync(tmpFile, text, mode === undefined ? { flag: 'wx' } : { flag: 'wx', mode });
    if (mode !== undefined && platform !== 'win32') { keepMode(fs, tmpFile, mode); }
    renameWithRetry(fs, tmpFile, file, platform, sleep);
  } catch (err) {
    try { fs.unlinkSync(tmpFile); } catch { /* it may never have been created */ }
    throw err;
  }
}

/**
 * @param {string} dir the config folder
 * @param {string} version the exact plugin version
 * @param {{ fs?: object, platform?: string, sleep?: (ms: number) => void }} [opts]
 * @returns {{ ok: true } | { ok: false, cause: string }}
 */
function declarePlugin(dir, version, { fs = nodeFs, platform = process.platform, sleep = sleepSync } = {}) {
  const file = path.join(dir, 'package.json');
  const fail = (what) => ({ ok: false, cause: `the folder's package.json (${file}) ${what}` });
  let raw = null;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (!err || err.code !== 'ENOENT') { return fail(`could not be read (${(err && err.code) || 'unknown'})`); }
    let dangling = false;
    try { fs.lstatSync(file); dangling = true; } catch { /* no package.json at all */ }
    if (dangling) { return fail('could not be read (ENOENT)'); } // a link whose target is gone: do not replace it
  }
  let pkg = {};
  let eol = '\n';
  let indent = '  ';
  let bom = '';
  let trailing = '\n';
  if (raw !== null) {
    bom = raw.startsWith(BOM) ? BOM : '';
    const text = raw.slice(bom.length);
    try { pkg = JSON.parse(text); } catch { return fail('is not valid JSON'); }
    if (!isObject(pkg)) { return fail('is not a JSON object'); }
    if (pkg.dependencies !== undefined && !isObject(pkg.dependencies)) { return fail('has a dependencies field that is not an object'); }
    eol = /\r?\n/.exec(text) ? /\r?\n/.exec(text)[0] : '\n';
    indent = detectIndent(text);
    trailing = /\r?\n$/.test(text) ? eol : '';
  }
  if (!applyPlugin(pkg, version) && raw !== null) { return { ok: true }; }
  let target = file;
  if (raw !== null) {
    try { target = fs.realpathSync(file); } catch (err) { return fail(`could not be read (${(err && err.code) || 'unknown'})`); }
  }
  const out = bom + JSON.stringify(pkg, null, indent).split('\n').join(eol) + trailing;
  try {
    writeAtomically(fs, path.dirname(target), target, out, platform, sleep);
  } catch (err) {
    return fail(`could not be written (${(err && err.code) || 'unknown'})`);
  }
  return { ok: true };
}

module.exports = { declarePlugin, PLUGIN, VERSION, engineVersion };
