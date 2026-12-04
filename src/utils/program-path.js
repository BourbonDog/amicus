'use strict';

/**
 * Where amicus finds the programs it runs by name (npm, claude, lsof, the engine).
 *
 * PATH only. An entry that is empty, `.` or any other relative folder is skipped, so the
 * current folder is never searched, whatever PATH says. On Windows each folder is tried with
 * every PATHEXT extension in PATHEXT order (cmd.exe's order); a name that already carries a
 * PATHEXT extension is tried as written. Returns an absolute path, or null when nothing on
 * PATH matches, so a caller says the program was not found instead of guessing.
 *
 * NEUTRAL_CWD is the working folder for every child that does not need the project as its
 * folder: the OS temp folder, which always exists, is never the project, and is never the
 * package an update replaces.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const NEUTRAL_CWD = os.tmpdir();
const DEFAULT_PATHEXT = '.COM;.EXE;.BAT;.CMD';
const WIN_ABSOLUTE = /^(?:[A-Za-z]:[\\/]|\\\\)/;

/** The value of `name` in `env`, matched case-insensitively on Windows (Path vs PATH). */
function envValue(env, name, platform) {
  if (platform !== 'win32') { return env[name]; }
  const key = Object.keys(env).find((k) => k.toUpperCase() === name);
  return key === undefined ? undefined : env[key];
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
 * @param {{env?: object, platform?: string, fs?: object}} [deps]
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
  for (const folder of pathFolders(envValue(env, 'PATH', platform), platform)) {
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

/** A Windows system program's absolute path, the way unzip.js :: nativeUnzipPlan names tar. */
function system32Exe(base, env = process.env) {
  return path.win32.join(env.SystemRoot || env.windir || 'C:\\Windows', 'System32', `${base}.exe`);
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
  NEUTRAL_CWD, resolveOnPath, findProgram, pathFolders, system32Exe, needsShell, shellLine, commandFor,
};
