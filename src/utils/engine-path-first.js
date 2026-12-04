/**
 * The engine's start, Windows-safe: a refusal in a folder holding an engine-named file, and the engine's folder first on its PATH.
 *
 * The engine is started by the SDK's server-create function, which names the engine by its bare
 * command name through its launcher (cross-spawn); amicus cannot change that command.
 *
 * engineFolderRefusal / refuseEngineFolder (opencode-client.js :: startServer runs it first, and
 * withEngineFirstOnPath again just before the SDK call; on
 * every engine start): on Windows the launcher looks in the process working folder first,
 * whatever the exe-search guard says, and a file it finds there decides what it starts: a file
 * whose first line names an interpreter is run as that interpreter's script (measured on
 * cross-spawn 7.0.6's parse function: `opencode.cmd` starting `#!/usr/bin/env node` gives the
 * command `node` with that file as its first argument, guard or not, engine folder first on PATH
 * or not). So on Windows amicus does not start the engine from a working folder holding a
 * non-folder entry whose name (any letter case, trailing dots and spaces dropped as Windows does
 * when opening a file) is the engine command, the engine command followed by a dot and anything,
 * or the engine command followed by any PATHEXT element as written; nor from a folder it cannot
 * list. The match does not depend on PATHEXT's form. ENGINE_FILE_EXCEPTIONS lists the ordinary
 * project files that begin with the engine name and a dot; each is refused only when PATHEXT
 * lists its extension. On POSIX the
 * launcher does not look in the working folder (read in cross-spawn 7.0.6 and which 2.0.2), so
 * nothing is checked there.
 *
 * withEngineFirstOnPath: around the one synchronous create call (the SDK spreads process.env into
 * the spawn before its first await; tests/opencode-client-sdk-spawn-timing.test.js pins that),
 * amicus finds the engine on PATH only (program-path.js :: findProgram) and puts the folder
 * holding it FIRST on PATH, then restores PATH. With no engine on PATH nothing changes. For a
 * folder that passed the refusal, the launcher hands the bare name to cmd.exe or to Node's own
 * lookup, which skip the working folder only because every amicus entry applies
 * exe-search-guard.js; tests/entry-exe-search-guard.test.js checks that.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { safeFragment } = require('./text-sanitize');

/** The engine command; the installed SDK starts the engine by this name (tests/engine-command-sdk.test.js). */
const ENGINE_COMMAND = 'opencode';
/**
 * Project files of the engine's own conventions that begin with `opencode.`, found in the engine
 * package and amicus's docs and fixtures: the project configuration file in its two spellings. The
 * engine's other `opencode.*` files (opencode.db, opencode.log) live in its data and log folders,
 * not in a project.
 */
const ENGINE_FILE_EXCEPTIONS = Object.freeze({
  'opencode.json': 'the engine project configuration file',
  'opencode.jsonc': 'the engine project configuration file (JSON with comments)',
});
const DEFAULT_PATHEXT = '.COM;.EXE;.BAT;.CMD';
const UNLISTED = 'amicus did not start the engine: the files in this folder could not be listed to check for one named '
  + 'like the engine program. Run amicus from another folder.';

/** True when a listed entry is a folder, or a link to one (a dangling link is not). */
function isFolder(fsx, dir, entry) {
  if (entry.isDirectory()) { return true; }
  if (!entry.isSymbolicLink()) { return false; }
  try { return fsx.statSync(path.join(dir, entry.name)).isDirectory(); } catch { return false; }
}

/**
 * @param {{cwd?: string, platform?: string, env?: object, fs?: object}} [deps]
 * @returns {string|null} the refusal sentence, or null when the engine may start from this folder
 */
function engineFolderRefusal(deps = {}) {
  const platform = deps.platform || process.platform;
  if (platform !== 'win32') { return null; }
  const fsx = deps.fs || fs;
  const dir = deps.cwd || process.cwd();
  const env = deps.env || process.env;
  let entries;
  try { entries = fsx.readdirSync(dir, { withFileTypes: true }); } catch { return UNLISTED; }
  const elements = String(env.PATHEXT || DEFAULT_PATHEXT).split(';').map((e) => e.trim().toLowerCase()).filter(Boolean);
  const engineNamed = (raw) => {
    const n = String(raw).replace(/[. ]+$/, '').toLowerCase();
    if (Object.prototype.hasOwnProperty.call(ENGINE_FILE_EXCEPTIONS, n)) { return elements.includes(n.slice(ENGINE_COMMAND.length)); }
    return n === ENGINE_COMMAND || n.startsWith(`${ENGINE_COMMAND}.`) || elements.some((e) => n === ENGINE_COMMAND + e);
  };
  const found = entries.filter((e) => engineNamed(e.name) && !isFolder(fsx, dir, e));
  if (!found.length) { return null; }
  return `amicus did not start the engine: a file in this folder has the same name as the engine program (${found.map((e) => safeFragment(e.name)).join(', ')}), `
    + 'and amicus will not start the engine from a folder that holds one. Run amicus from another folder or rename the file.';
}

/** Throws engineFolderRefusal's sentence (code ENGINE_FOLDER_REFUSED) when there is one. */
function refuseEngineFolder(deps) {
  const sentence = engineFolderRefusal(deps);
  if (sentence) { throw Object.assign(new Error(sentence), { code: 'ENGINE_FOLDER_REFUSED' }); }
}

/**
 * @param {() => *} fn the synchronous call that spawns the engine
 * @param {{env?: object, platform?: string, refuse?: Function, findProgram?: (name: string, deps: object) => (string|null)}} [deps]
 * @returns {*} fn's result
 */
function withEngineFirstOnPath(fn, deps = {}) {
  const env = deps.env || process.env;
  const platform = deps.platform || process.platform;
  const p = platform === 'win32' ? path.win32 : path.posix;
  const { findProgram, envPathKey } = require('./program-path');
  // PATH entries inside the working folder are kept here: amicus placed its own engine folders on
  // PATH (a project-local install lives inside the project), and engineFolderRefusal covers the folder.
  const engine = (deps.findProgram || findProgram)(ENGINE_COMMAND, { env, skipInside: false });
  // The folder check again, the last thing before the spawn (nothing awaits in between):
  // startServer's first check ran before the self-heal and the SDK load.
  const refuse = deps.refuse || refuseEngineFolder;
  if (!engine) { refuse(); return fn(); }
  const dir = p.dirname(engine);
  // Write through the key the spawn reads (a plain-object env may spell it Path on Windows).
  const key = envPathKey(env, platform) || 'PATH';
  const saved = env[key];
  // Never an empty element: on POSIX an empty PATH entry means the current folder.
  env[key] = saved ? `${dir}${p.delimiter}${saved}` : dir;
  try {
    refuse();
    return fn();
  } finally {
    if (saved === undefined) { delete env[key]; } else { env[key] = saved; }
  }
}

module.exports = { withEngineFirstOnPath, engineFolderRefusal, refuseEngineFolder, ENGINE_COMMAND, ENGINE_FILE_EXCEPTIONS };
