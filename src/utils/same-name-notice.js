'use strict';

/**
 * On Windows, a file in the working folder named like a program amicus runs (node, the engine,
 * npm, claude, netstat, taskkill; with any PATHEXT extension or none) is mentioned on stderr,
 * once per folder per process (a long-lived MCP server serving several projects mentions each
 * folder once). Amicus runs the installed program either way (program-path.js :: resolveOnPath
 * and exe-search-guard.js); the notice only says so. One readdir per folder per process; never
 * throws.
 */
const fs = require('fs');
const { safeFragment } = require('./text-sanitize');

const PROGRAM_NAMES = Object.freeze(['node', 'opencode', 'npm', 'claude', 'netstat', 'taskkill']);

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
  const line = `Notice: a file in this folder has the same name as a program amicus runs (${found.map(safeFragment).join(', ')}); `
    + 'amicus runs the installed program, not the file.';
  try { (deps.stderr || process.stderr).write(`${line}\n`); } catch { /* a dead stderr never blocks a start */ }
  return line;
}

module.exports = { PROGRAM_NAMES, sameNamePrograms, noticeSameNamePrograms, _resetForTests };
