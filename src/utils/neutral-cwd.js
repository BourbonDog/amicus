/**
 * The working folder for programs amicus starts that do not need the project: a dedicated, empty folder under amicus's config folder.
 *
 * Used by every such start (npm, claude, netstat, lsof, setup-hooks, the detached catalog
 * refresh). The folder is `<config folder>/empty-workdir`, created on first use with mode 0700;
 * the OS temp folder is shared on POSIX, and some programs read configuration from their working
 * folder. Before each use it must be a plain folder (lstat: not a link, not a file) and empty;
 * otherwise amicus does not start the program, throws a sentence saying why, and never falls back
 * to another folder or empties it. Each caller's refusal is also reported once per process on
 * stderr, with what the caller does instead (`consequence`), and `amicus doctor` has a row for the
 * folder (evaluateNeutralCwd).
 *
 * What runs there writes nothing into it, by reading: npm writes its logs under its cache
 * (`_logs`, npm's documented default) and ignores project configuration with `-g`; netstat and
 * lsof only print; setup-hooks' git calls run with amicus's package root as their folder; the
 * catalog refresh writes into the config folder. `claude mcp add-json` was not verified.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const NEUTRAL_FOLDER_NAME = 'empty-workdir';
const reported = new Set();

/** Test seam: forget which refusals this process has reported. */
function _resetForTests() { reported.clear(); }

/** The folder's path: `<config folder>/empty-workdir`. */
function neutralDir(configDir) {
  return path.join(configDir || require('./config').getConfigDir(), NEUTRAL_FOLDER_NAME);
}

const STATE = {
  'not-empty': ['holds something', 'amicus does not use the folder while it holds something; you can delete its contents.'],
  'not-plain': ['is not a plain folder', 'you can delete it; amicus creates the folder again, empty.'],
  unchecked: ['could not be checked or created', 'check that amicus can create and read that folder.'],
};

function refused(program, dir, kind, what, code) {
  return Object.assign(new Error(`amicus did not start ${program}: its working folder ${dir} ${what}`),
    { code: 'NEUTRAL_CWD_REFUSED', kind, dir, program, errno: code });
}

/** The once-per-process stderr line for one caller's refusal. */
function report(err, deps) {
  if (deps.quiet) { return; }
  const key = `${err.program}\0${deps.consequence || ''}`;
  if (reported.has(key)) { return; }
  reported.add(key);
  const [state, advice] = STATE[err.kind];
  const code = err.errno ? ` (${err.errno})` : '';
  const line = `Notice: amicus starts ${err.program} in its own empty folder, ${err.dir}, and that folder ${state}${code}, `
    + `so amicus did not start ${err.program}.${deps.consequence ? ` ${deps.consequence}` : ''} ${advice[0].toUpperCase()}${advice.slice(1)}`;
  try { (deps.stderr || process.stderr).write(`${line}\n`); } catch { /* a dead stderr never blocks a caller */ }
}

/**
 * @param {string} program the program about to start, named in a refusal
 * @param {{dir?: string, fs?: object, consequence?: string, quiet?: boolean, stderr?: {write: Function}}} [deps]
 *   consequence: one sentence on what this caller does instead, for the stderr line
 * @returns {string} the folder, plain and empty
 * @throws {Error} code NEUTRAL_CWD_REFUSED when the folder is not a plain, empty folder
 */
function neutralCwd(program, deps = {}) {
  try {
    return check(program, deps);
  } catch (err) {
    if (err && err.code === 'NEUTRAL_CWD_REFUSED') { report(err, deps); }
    throw err;
  }
}

function check(program, deps) {
  const fsx = deps.fs || fs;
  const dir = deps.dir || neutralDir();
  let st;
  try {
    st = fsx.lstatSync(dir);
  } catch (err) {
    if (!err || err.code !== 'ENOENT') { throw refused(program, dir, 'unchecked', `could not be checked (${err && err.code}).`, err && err.code); }
    try {
      fsx.mkdirSync(dir, { recursive: true, mode: 0o700 });
      fsx.chmodSync(dir, 0o700);
      st = fsx.lstatSync(dir);
    } catch (e) {
      throw refused(program, dir, 'unchecked', `could not be created (${e && e.code}).`, e && e.code);
    }
  }
  if (st.isSymbolicLink() || !st.isDirectory()) {
    throw refused(program, dir, 'not-plain', 'is not a plain folder. Remove it and amicus will create it again.');
  }
  if (fsx.readdirSync(dir).length > 0) {
    throw refused(program, dir, 'not-empty', 'is not empty. amicus starts programs there only while it is empty; empty it, or remove it and amicus will create it again.');
  }
  return dir;
}

/**
 * The `amicus doctor` row for the folder (never deletes anything).
 * @param {{getConfigDir?: Function, fs?: object}} [d]
 * @returns {{id: string, name: string, status: string, message: string, hint: string|null}}
 */
function evaluateNeutralCwd(d = {}) {
  const id = 'empty-workdir';
  const name = 'Empty working folder';
  const dir = neutralDir(d.getConfigDir && d.getConfigDir());
  try {
    neutralCwd('programs', { dir, fs: d.fs, quiet: true });
    return { id, name, status: 'ok', message: dir, hint: null };
  } catch (err) {
    const hint = err.kind === 'not-empty' ? `delete the contents of ${dir}` : err.kind === 'not-plain' ? `delete ${dir}; amicus creates it again` : null;
    return { id, name, status: 'warn', message: `${err.message} amicus does not start npm, claude, netstat or lsof there until it is.`, hint };
  }
}

module.exports = { neutralCwd, neutralDir, evaluateNeutralCwd, NEUTRAL_FOLDER_NAME, _resetForTests };
