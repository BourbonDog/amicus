/**
 * Where amicus finds the programs it runs by name (npm, claude, lsof, the engine): PATH only, as an absolute path.
 *
 * PATH only. An entry that is empty, `.` or any other relative folder is skipped, so the
 * current folder is never searched, whatever PATH says. On Windows each folder is tried with
 * every PATHEXT extension in PATHEXT order (cmd.exe's order); a name that already carries a
 * PATHEXT extension is tried as written. Returns an absolute path, or null when nothing on
 * PATH matches, so a caller says the program was not found instead of guessing. An absolute
 * entry inside the working folder (the folder the program is started from) is skipped too, like
 * a relative one: a project is not a source of programs. That rule is off when the working folder
 * is a filesystem root, the home folder or a folder above it, where every installed program lives.
 * The working folder those programs start in is neutral-cwd.js :: neutralCwd.
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const DEFAULT_PATHEXT = '.COM;.EXE;.BAT;.CMD';
const WIN_ABSOLUTE = /^(?:[A-Za-z]:[\\/]|\\\\)/;

/**
 * The key of `name` in `env` as Node's spawn picks it: on Windows, of the keys that match in any
 * letter case (Path, PATH), the first in sorted order; elsewhere `name` itself.
 */
function envKey(env, name, platform) {
  if (platform !== 'win32') { return name; }
  return Object.keys(env).sort().find((k) => k.toUpperCase() === name);
}

function envValue(env, name, platform) {
  const key = envKey(env, name, platform);
  return key === undefined ? undefined : env[key];
}

/** The key a plain-object env holds PATH under, as Node's spawn reads it (undefined when absent). */
function envPathKey(env, platform = process.platform) { return envKey(env, 'PATH', platform); }

/** A copy of `env` with PATH set to `value` under one key (on Windows any other letter case of it removed). */
function setEnvPath(env, value, platform = process.platform) {
  const out = { ...env };
  if (platform === 'win32') { for (const k of Object.keys(out)) { if (k.toUpperCase() === 'PATH') { delete out[k]; } } }
  out.PATH = value;
  return out;
}

/** True when `folder` is `dir` or inside it, by text. */
function isInside(folder, dir, p) {
  const r = p.relative(dir, folder);
  return r === '' || (r !== '..' && !r.startsWith(`..${p.sep}`) && !p.isAbsolute(r));
}

/**
 * isInside, or inside once each side's trusted-folder prefix (TEMP, home, the working folder ...) is spelled as
 * the file system stores it (utils/trusted-roots.js): a PATH entry spelled through the macOS /var link or a
 * Windows 8.3 short TEMP lies inside a working folder that process.cwd() spells canonically. Failing that, the
 * entry's and the folder's own real paths are compared (a local entry only: the lookup stats it anyway), so an
 * entry spelled otherwise BELOW a trusted folder is skipped too: the skip errs towards skipping.
 */
function isInsideAsStored(folder, dir, p, platform) {
  if (isInside(folder, dir, p)) { return true; }
  const { withTrustedPrefixReal } = require('./trusted-roots');
  if (isInside(withTrustedPrefixReal(folder, platform), withTrustedPrefixReal(dir, platform), p)) { return true; }
  if (platform !== process.platform || require('./root-gate').isRemoteRootText(folder, platform)) { return false; }
  try { return isInside(fs.realpathSync.native(folder), fs.realpathSync.native(dir), p); } catch { return false; }
}

/** The working folder whose PATH entries are skipped, or null (a root, the home folder or above it). */
function skippedFolder(deps, platform) {
  const p = platform === 'win32' ? path.win32 : path.posix;
  const cwd = deps.cwd || process.cwd();
  if (!cwd || !p.isAbsolute(cwd)) { return null; }
  const dir = p.normalize(cwd);
  if (p.dirname(dir) === dir) { return null; }
  const home = deps.home || os.homedir();
  if (home && isInside(p.normalize(home), dir, p)) { return null; }
  return dir;
}

/** isInside for a platform: `folder` is `dir` or inside it. */
function isInsideFolder(folder, dir, platform = process.platform) {
  return isInside(folder, dir, platform === 'win32' ? path.win32 : path.posix);
}

/**
 * The absolute PATH entries the lookup skips because they lie inside the working folder.
 * @param {object} env
 * @param {{cwd?: string, platform?: string, home?: string}} [deps]
 * @returns {string[]}
 */
function pathEntriesInside(env, deps = {}) {
  const platform = deps.platform || process.platform;
  const dir = skippedFolder(deps, platform);
  if (!dir) { return []; }
  const p = platform === 'win32' ? path.win32 : path.posix;
  return pathFolders(envValue(env, 'PATH', platform), platform).filter((f) => isInsideAsStored(f, dir, p, platform));
}

/** The absolute folders of a PATH value; empty, `.` and relative entries are dropped. */
function pathFolders(pathValue, platform) {
  const win = platform === 'win32';
  return String(pathValue || '').split(win ? ';' : ':')
    .map((e) => (win ? e.trim().replace(/^"(.*)"$/, '$1') : e))
    .filter((e) => (win ? WIN_ABSOLUTE.test(e) : e.startsWith('/')));
}

/** The PATHEXT extensions, in order, each a dot and at least one character. */
function pathExts(env, platform) {
  if (platform !== 'win32') { return ['']; }
  return String(envValue(env, 'PATHEXT', platform) || DEFAULT_PATHEXT).split(';')
    .map((e) => e.trim()).filter((e) => /^\.[^.\\/]+$/.test(e));
}

function isRunnable(fsx, file, platform) {
  try {
    if (!fsx.statSync(file).isFile()) { return false; }
    if (platform !== 'win32') { fsx.accessSync(file, fs.constants.X_OK); }
    return true;
  } catch {
    return false;
  }
}

/**
 * @param {string} name a bare program name (no folder part)
 * @param {{env?: object, platform?: string, fs?: object, cwd?: string, home?: string, skipInside?: boolean}} [deps]
 * @returns {string|null} the absolute path of the first match on PATH, or null
 */
function resolveOnPath(name, deps = {}) {
  const platform = deps.platform || process.platform;
  const env = deps.env || process.env;
  const fsx = deps.fs || fs;
  if (typeof name !== 'string' || name === '' || /[\\/]/.test(name)) { return null; }
  const p = platform === 'win32' ? path.win32 : path.posix;
  const exts = pathExts(env, platform);
  const lower = name.toLowerCase();
  const asWritten = platform !== 'win32' || exts.some((e) => lower.endsWith(e.toLowerCase()));
  const names = asWritten ? [name] : exts.map((e) => name + e);
  // skipInside: false keeps entries inside the working folder (the engine lookup: engine-path-first.js).
  const skip = deps.skipInside === false ? null : skippedFolder(deps, platform);
  for (const folder of pathFolders(envValue(env, 'PATH', platform), platform)) {
    if (skip && isInsideAsStored(folder, skip, p, platform)) { continue; }
    for (const n of names) {
      const file = p.join(folder, n);
      if (isRunnable(fsx, file, platform)) { return file; }
    }
  }
  return null;
}

/**
 * resolveOnPath, after the once-per-folder notice when the folder the program is started from
 * holds a file named like a program amicus runs (same-name-notice.js :: noticeSameNamePrograms).
 * @param {string} name
 * @param {{cwd?: string, env?: object, platform?: string, fs?: object, stderr?: object}} [deps]
 * @returns {string|null}
 */
function findProgram(name, deps = {}) {
  require('./same-name-notice').noticeSameNamePrograms(deps.cwd || process.cwd(), deps);
  return resolveOnPath(name, deps);
}

/**
 * A Windows system program's absolute path, the way unzip.js :: nativeUnzipPlan names tar; null
 * when the Windows folder (SystemRoot, else windir, else C:\\Windows) is not an absolute drive or
 * network folder.
 */
function system32Exe(base, env = process.env) {
  const root = env.SystemRoot || env.windir || 'C:\\Windows';
  if (!/^(?:[A-Za-z]:[\\/]|\\\\[^\\])/.test(root)) { return null; }
  return path.win32.join(root, 'System32', `${base}.exe`);
}

/** True when Node needs a shell to start `file` (a .cmd or .bat on Windows). */
function needsShell(file, platform = process.platform) {
  return platform === 'win32' && /\.(cmd|bat)$/i.test(file);
}

// cmd.exe expands %VAR% (and !VAR! under delayed expansion) even inside double quotes.
const UNQUOTABLE = /[%!"\r\n]/;
// Only fixed words amicus itself writes may follow the program on a shell line.
const FIXED_WORD = /^[A-Za-z0-9@._:/=-]+$/;

/**
 * The one command line for a .cmd/.bat target: the absolute path in double quotes, then the
 * fixed words. Null when the path holds a character cmd.exe expands inside quotes, or a word
 * is not a fixed word.
 */
function shellLine(file, args) {
  if (UNQUOTABLE.test(file) || !args.every((a) => FIXED_WORD.test(a))) { return null; }
  return [`"${file}"`, ...args].join(' ');
}

/**
 * How to start the program `name` with the fixed words `args`.
 * @returns {{command: string, args: string[], shell: boolean}|null}
 */
function commandFor(name, args, deps = {}) {
  const platform = deps.platform || process.platform;
  const file = (deps.resolve || findProgram)(name, deps);
  if (!file) { return null; }
  if (!needsShell(file, platform)) { return { command: file, args, shell: false }; }
  const line = shellLine(file, args);
  return line ? { command: line, args: [], shell: true } : null;
}

module.exports = {
  resolveOnPath, findProgram, envPathKey, setEnvPath, pathEntriesInside, isInsideFolder, pathFolders, system32Exe, needsShell, shellLine, commandFor,
};
