/**
 * A once-per-folder stderr notice on Windows when the working folder holds a file named like a program amicus uses.
 *
 * The names are PROGRAM_NAMES, each with any PATHEXT extension or none. The notice says amicus
 * starts the installed program (program-path.js :: resolveOnPath, exe-search-guard.js) and asks
 * the user to check that the file is one they expect; it never stops a start. The engine command
 * is not listed: a file named like it stops the engine start instead
 * (engine-path-first.js :: engineFolderRefusal). The same check also says when a PATH entry
 * inside the folder was not used (program-path.js :: pathEntriesInside). Once per folder per process (a long-lived MCP
 * server serving several projects mentions each folder once). One readdir per folder per
 * process; never throws.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { safeFragment } = require('./text-sanitize');

// The programs Windows looks up by name for amicus: npm and claude through amicus's own lookup
// (program-path.js :: findProgram), git, powershell and taskkill started by name (the guard keeps
// that lookup on PATH). Node and netstat are started by absolute path, so they are not listed.
const PROGRAM_NAMES = Object.freeze(['npm', 'claude', 'git', 'powershell', 'taskkill']);
const PATH_LINE = 'Notice: a PATH entry inside this folder was not used to find the programs amicus uses.';

/**
 * @param {string[]} fileNames entries of one folder
 * @param {string} pathExt the PATHEXT value
 * @returns {string[]} the PROGRAM_NAMES that some entry matches, in PROGRAM_NAMES order
 */
function sameNamePrograms(fileNames, pathExt) {
  const exts = String(pathExt || '.COM;.EXE;.BAT;.CMD').split(';')
    .map((e) => e.trim().toLowerCase()).filter((e) => /^\.[^.\\/]+$/.test(e));
  const seen = new Set(fileNames.map((f) => String(f).toLowerCase()));
  return PROGRAM_NAMES.filter((n) => seen.has(n) || exts.some((e) => seen.has(n + e)));
}

/** amicus's own install folders: the node_modules roots it puts on PATH (path-setup.js :: opencodeRoots). */
function ownRoots() {
  return require('./path-setup').opencodeRoots({ pkgDir: path.join(__dirname, '..', '..') });
}

const checked = new Set();

/** Test seam: forget which folders this process has checked. */
function _resetForTests() { checked.clear(); }

/**
 * @param {string} [dir] the folder a program is about to be started from
 * @param {{platform?: string, env?: object, fs?: object, home?: string, ownRoots?: string[], stderr?: {write: Function}}} [deps]
 * @returns {string|null} the notice lines this call printed (joined by a newline), else null
 */
function noticeSameNamePrograms(dir = process.cwd(), deps = {}) {
  const platform = deps.platform || process.platform;
  if (platform !== 'win32' || checked.has(dir)) { return null; }
  checked.add(dir);
  let names;
  try { names = (deps.fs || fs).readdirSync(dir); } catch { names = []; }
  const env = deps.env || process.env;
  const found = sameNamePrograms(names, env.PATHEXT);
  const lines = [];
  if (found.length) {
    lines.push(`Notice: a file in this folder is named like a program amicus uses (${found.map(safeFragment).join(', ')}). `
      + 'amicus starts the installed program; check that the file is one you expect.');
  }
  // Entries inside amicus's own install folders are the ones amicus itself put on PATH: no line for them.
  const { pathEntriesInside, isInsideFolder } = require('./program-path');
  const own = deps.ownRoots || ownRoots();
  const foreign = pathEntriesInside(env, { cwd: dir, platform, home: deps.home })
    .filter((e) => !own.some((r) => isInsideFolder(e, r, platform)));
  if (foreign.length) { lines.push(PATH_LINE); }
  if (!lines.length) { return null; }
  for (const line of lines) {
    try { (deps.stderr || process.stderr).write(`${line}\n`); } catch { /* a dead stderr never blocks a start */ }
  }
  return lines.join('\n');
}

module.exports = { PROGRAM_NAMES, sameNamePrograms, noticeSameNamePrograms, _resetForTests };
