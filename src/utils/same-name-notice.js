/**
 * A once-per-folder stderr notice on Windows when the working folder holds a file named like a program amicus uses.
 *
 * The names are PROGRAM_NAMES, each with any PATHEXT extension or none. The notice says amicus
 * starts the installed program (program-path.js :: resolveOnPath, exe-search-guard.js) and asks
 * the user to check that the file is one they expect; it never stops a start. The engine command
 * is not listed: a file named like it stops the engine start instead
 * (engine-path-first.js :: engineFolderRefusal). Once per folder per process (a long-lived MCP
 * server serving several projects mentions each folder once). One readdir per folder per
 * process; never throws.
 */
'use strict';

const fs = require('fs');
const { safeFragment } = require('./text-sanitize');

const PROGRAM_NAMES = Object.freeze(['node', 'npm', 'claude', 'netstat', 'taskkill']);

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

const checked = new Set();

/** Test seam: forget which folders this process has checked. */
function _resetForTests() { checked.clear(); }

/**
 * @param {string} [dir] the folder a program is about to be started from
 * @param {{platform?: string, env?: object, fs?: object, stderr?: {write: Function}}} [deps]
 * @returns {string|null} the notice when this call printed it, else null
 */
function noticeSameNamePrograms(dir = process.cwd(), deps = {}) {
  const platform = deps.platform || process.platform;
  if (platform !== 'win32' || checked.has(dir)) { return null; }
  checked.add(dir);
  let names;
  try { names = (deps.fs || fs).readdirSync(dir); } catch { return null; }
  const env = deps.env || process.env;
  const found = sameNamePrograms(names, env.PATHEXT);
  if (!found.length) { return null; }
  const line = `Notice: a file in this folder is named like a program amicus uses (${found.map(safeFragment).join(', ')}). `
    + 'amicus starts the installed program; check that the file is one you expect.';
  try { (deps.stderr || process.stderr).write(`${line}\n`); } catch { /* a dead stderr never blocks a start */ }
  return line;
}

module.exports = { PROGRAM_NAMES, sameNamePrograms, noticeSameNamePrograms, _resetForTests };
