/**
 * The engine's config folders, whether each is prepared, and one npm install into one (BACKLOG B-CL-32 (a)).
 *
 * On its first start the engine (opencode-ai) installs its plugin package `@opencode-ai/plugin` into each
 * config folder it can write to, with npm inside its own process, and a session waits for it (51 s locally,
 * about 100 s on CI). engine-prepare.js :: prepareEngine installs the package first, with a visible notice;
 * this module holds what touches one folder:
 * - engineFolders: the folders the engine installs into that amicus prepares, in the engine's order (the
 *   global folder, `~/.opencode` when it exists, OPENCODE_CONFIG_DIR). A trusted project's `.opencode/` is
 *   left to the engine.
 * - isFolderPrepared: the engine's own skip test. Names only: an older plugin does not make it reinstall.
 * - isFolderWritable: whether amicus can write into a folder (a probe file); a folder it cannot write is
 *   skipped, as the engine skips it.
 * - runNpmInstall: npm found by program-path.js :: commandFor (its installed location, never the working
 *   folder), run with THE ENGINE FOLDER AS ITS WORKING FOLDER and `--prefix .`, not from
 *   neutral-cwd.js :: neutralCwd with `--prefix <folder>`: commandFor takes only fixed words
 *   (program-path.js :: shellLine), and a Windows path or a path with a space is not one. The engine folder
 *   is already a code trust root: the engine loads plugins and tools from it. npm's stdout is never
 *   inherited or piped: under MCP the parent's stdout is the protocol. npm's environment never carries
 *   npm_config_allow_scripts (npmEnv: EALLOWSCRIPTS under npx). npm run through a shell (npm.cmd on
 *   Windows) is never started in a network-share folder, which cmd.exe cannot use as its working folder.
 * - killTree: stops npm and every process it started, before it returns, when its time is up or preparation
 *   is stopped.
 */
'use strict';

const fsDefault = require('fs');
const os = require('os');
const path = require('path');
const { collapseExcerpt } = require('./text-sanitize');

const PLUGIN = '@opencode-ai/plugin';
const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?$/;
const NOT_STARTED = 'npm could not be started from its installed location';
const STOPPED = 'the preparation was stopped';
const VERSION_UNREAD = 'the engine version could not be read';
/** How much of npm's stderr is kept: a cause quotes only its last line. */
const STDERR_TAIL_CHARS = 16384;

/**
 * The engine's config folders amicus prepares, absolute, in the engine's order, without duplicates (by
 * resolved path; case-insensitively on win32).
 * @param {{env?: object, homedir?: () => string, fs?: object}} [opts]
 * @returns {string[]}
 */
function engineFolders({ env = process.env, homedir = os.homedir, fs = fsDefault } = {}) {
  const home = homedir();
  const list = [path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'opencode')];
  const legacy = path.join(home, '.opencode');
  try { if (fs.statSync(legacy).isDirectory()) { list.push(legacy); } } catch { /* absent: the engine does not use it */ }
  if (env.OPENCODE_CONFIG_DIR) { list.push(env.OPENCODE_CONFIG_DIR); }
  const seen = new Set();
  return list.map((f) => path.resolve(f)).filter((f) => {
    const key = process.platform === 'win32' ? f.toLowerCase() : f;
    if (seen.has(key)) { return false; }
    seen.add(key);
    return true;
  });
}

function readJson(fs, file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }

/** package.json's dependencies; a folder without package.json counts as `{}` (the engine writes one). */
function declaredDependencies(fs, dir) {
  let pkg;
  try { pkg = readJson(fs, path.join(dir, 'package.json')); } catch (err) {
    if (err && err.code === 'ENOENT') { return {}; }
    throw err;
  }
  const deps = pkg && pkg.dependencies;
  return deps && typeof deps === 'object' ? deps : {};
}

/**
 * True exactly when the engine would skip its install: `node_modules` is a folder, and the lock's root
 * entry (`packages[''].dependencies`) lists, by name, every dependency package.json names, the plugin
 * included. Missing or invalid files give false, never a throw.
 * @param {string} dir
 * @param {{fs?: object}} [opts]
 * @returns {boolean}
 */
function isFolderPrepared(dir, { fs = fsDefault } = {}) {
  try {
    if (!fs.statSync(path.join(dir, 'node_modules')).isDirectory()) { return false; }
    const lock = readJson(fs, path.join(dir, 'package-lock.json'));
    const root = lock && lock.packages && lock.packages[''];
    const locked = root && root.dependencies;
    if (!locked || typeof locked !== 'object') { return false; }
    const names = new Set([...Object.keys(declaredDependencies(fs, dir)), PLUGIN]);
    return [...names].every((name) => Object.prototype.hasOwnProperty.call(locked, name));
  } catch {
    return false;
  }
}

/**
 * npm's arguments, exactly, for the plugin at the engine's version. Every word is a fixed word
 * (program-path.js :: shellLine), so the version must be a plain release or prerelease number.
 * @param {string} version
 * @returns {string[]}
 */
function NPM_ARGS(version) {
  if (typeof version !== 'string' || !VERSION.test(version)) {
    throw new Error(`not an engine version: ${collapseExcerpt(version, 40)}`);
  }
  return ['install', '--prefix', '.', '--save-exact', '--ignore-scripts', '--no-audit', '--no-fund',
    '--fetch-timeout=30000', '--fetch-retries=1', `${PLUGIN}@${version}`];
}

/**
 * The engine's version, for the plugin npm installs: engine-skew.js :: installedEngineVersion, else the
 * declared `opencode-ai` version, else null (neither is a version NPM_ARGS accepts). Never throws.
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

/** npm's closing line, which names its log file, never the cause (npm 10+ adds the path; npm 7-9 put it on the next line). */
const LOG_TRAILER = /^npm (?:error|ERR!) A complete log of this run can be found in/i;

/**
 * The last non-empty line of `text` before npm's log trailer (LOG_TRAILER; the whole text when there is
 * none, or when the trailer is all there is), ANSI and control characters removed, collapsed, at most 200
 * characters.
 */
function lastLine(text) {
  const lines = text.split(/\r\n|\r|\n/).map((l) => collapseExcerpt(l)).filter(Boolean);
  const trailer = lines.findLastIndex((l) => LOG_TRAILER.test(l));
  return (trailer > 0 ? lines[trailer - 1] : lines[lines.length - 1]) || '';
}

/** npm_config_allow_scripts in any case, `-` or `_` (npm reads both). */
const ALLOW_SCRIPTS_KEY = /^npm_config_allow[-_]scripts$/i;

/**
 * npm's environment: a copy of `env` without npm_config_allow_scripts, every other key as given. npm exec,
 * npm run and npx (the MCP server runs under `npx -y amicus@latest`) put the user's .npmrc `allow-scripts`
 * into a child's environment under that key, and npm 11.16 refuses it for a project-scoped install: exit 1,
 * `error code EALLOWSCRIPTS`, "--allow-scripts is not allowed in project-scoped installs" (measured
 * 2026-12-12: 0.85 s under `npm exec`, success in 5.4 s under plain node). `--ignore-scripts` makes the
 * setting moot here, and npm still reads the user's .npmrc itself.
 */
function npmEnv(env) {
  const out = {};
  for (const [key, value] of Object.entries(env)) { if (!ALLOW_SCRIPTS_KEY.test(key)) { out[key] = value; } }
  return out;
}

/** How long the synchronous taskkill may take before it is given up. */
const TASKKILL_TIMEOUT_MS = 5000;

/**
 * Stop npm and every process it started, before returning (synchronous), so a caller that releases the lock
 * or exits right after leaves nothing running. win32: System32's taskkill /T /F by its absolute path, run to
 * completion (spawnSync, at most TASKKILL_TIMEOUT_MS). npm.cmd runs under cmd.exe, so npm's node is a
 * grandchild that the exit of this process does not take down (libuv's job object reaches direct children
 * only); an asynchronous taskkill lost that race to an MCP shutdown's immediate exit (measured 2026-12-12:
 * the grandchild survived 3/3, and died 3/3 with this). Elsewhere SIGKILL to npm's own pid: it is never
 * started detached (superviseNpm), so it has no process group of its own, and under --ignore-scripts it
 * starts no children. Only a pid that may be signalled (abort-coordinator.js :: isSignallablePid); never throws.
 * @param {number} pid the npm child this process started (its in-memory handle's pid)
 * @param {{platform?: string, spawnSync?: Function}} [deps]
 */
function killTree(pid, { platform = process.platform, spawnSync } = {}) {
  const ac = require('./abort-coordinator');
  if (!ac.isSignallablePid(pid)) { return; }
  if (platform !== 'win32') {
    ac.killPidHard(pid);
    return;
  }
  const exe = require('./program-path').system32Exe('taskkill');
  if (!exe) { return; }
  try {
    (spawnSync || require('child_process').spawnSync)(exe, ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: TASKKILL_TIMEOUT_MS });
  } catch { /* best effort: the stop has already been decided and is reported */ }
}

/**
 * Can amicus write into `dir`, as npm must? The one writability check: prepareEngine and isEngineReady
 * (engine-prepare.js) skip a folder it rejects, as the engine skips a folder it cannot write, and
 * runNpmInstall refuses one. A missing folder is created (recursively, as npm and the engine would); one
 * that cannot be created is not writable. Then an empty probe file (`.amicus-write-probe-<pid>-<hex>`,
 * exclusive create) is written into the folder and removed at once. A probe, not `fs.accessSync(W_OK)`: on
 * Windows that sees only the read-only attribute, not the folder's permissions (measured 2026-12-12: under a
 * deny-write ACL it passed while the probe got EPERM). Never throws.
 * @param {string} dir
 * @param {{fs?: object}} [opts]
 * @returns {boolean}
 */
function isFolderWritable(dir, { fs = fsDefault } = {}) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const probe = path.join(dir, `.amicus-write-probe-${process.pid}-${require('crypto').randomBytes(4).toString('hex')}`);
    fs.writeFileSync(probe, '', { flag: 'wx' });
    try { fs.rmSync(probe, { force: true }); } catch { /* the folder took a write: still writable */ }
    return true;
  } catch {
    return false;
  }
}

/** The cause for an npm that exited unsuccessfully: its code (or signal) and its last stderr line. */
function exitCause(code, sig, tail) {
  const shown = code === null || code === undefined ? sig : code;
  const line = lastLine(tail);
  return line ? `npm exited with code ${shown}: ${line}` : `npm exited with code ${shown}`;
}

/** npm ended by a signal, by exit 130 (SIGINT caught) or by 0xC000013A (a Windows console Ctrl+C, either sign). */
const interrupted = (code, sig) => (code === null || code === undefined ? Boolean(sig) : [130, 3221225786, -1073741510].includes(code));

/**
 * Start npm and watch it until it exits, its time is up or `signal` aborts; `done` gets the result once.
 * The clock is read once a second (at most), so a clock past the time limit stops npm within a second.
 * npm is never detached: in a process group of its own (POSIX) a terminal's Ctrl+C would not reach it, and it
 * would go on installing after amicus died while the next run read the lock as stale. So a Ctrl+C that amicus
 * survives (a council run's SIGINT handler) ends npm: `interrupted` gives `stopped`, as an abort does, and no
 * failure is recorded. The time limit's kill is ours and keeps its cause (settled before npm closes). Exit 0
 * counts only when the folder then passes isFolderPrepared: an inherited npm_config_dry_run exits 0 having written nothing.
 */
function superviseNpm({ dir, cmd, env, timeoutMs, signal, deps, now, start }, done) {
  let child = null;
  let tail = '';
  let timer = null;
  let settled = false;
  const finish = (result) => {
    if (settled) { return; }
    settled = true;
    if (timer) { clearInterval(timer); }
    if (signal) { signal.removeEventListener('abort', onAbort); }
    done({ ...result, ms: now() - start });
  };
  const stop = (cause, extra) => {
    const kill = deps.killTree || ((pid) => killTree(pid, { platform: deps.platform, spawnSync: deps.spawnSync }));
    try { kill(child.pid); } catch { /* best effort */ }
    finish({ ok: false, cause, ...extra });
  };
  function onAbort() { stop(STOPPED, { stopped: true }); }
  try {
    child = (deps.spawn || require('child_process').spawn)(cmd.command, cmd.args, {
      cwd: dir, env, stdio: ['ignore', 'ignore', 'pipe'], shell: cmd.shell, windowsHide: true, detached: false,
    });
    child.on('error', () => finish({ ok: false, cause: NOT_STARTED }));
  } catch {
    finish({ ok: false, cause: NOT_STARTED });
    return;
  }
  if (child.stderr) {
    if (typeof child.stderr.setEncoding === 'function') { child.stderr.setEncoding('utf8'); }
    child.stderr.on('data', (d) => { tail = (tail + String(d)).slice(-STDERR_TAIL_CHARS); });
  }
  const prepared = () => (deps.isFolderPrepared || isFolderPrepared)(dir, { fs: deps.fs });
  child.on('close', (code, sig) => {
    if (interrupted(code, sig)) { finish({ ok: false, stopped: true, cause: `npm was interrupted (${sig || code})` }); return; }
    if (code !== 0) { finish({ ok: false, cause: exitCause(code, sig, tail) }); return; }
    finish(prepared() ? { ok: true } : { ok: false, cause: `npm finished but ${dir} is still not prepared (the plugin package is not in its lock file)` });
  });
  timer = setInterval(() => { if (now() - start >= timeoutMs) { stop(`npm did not finish within ${timeoutMs / 1000} s`); } },
    Math.max(1, Math.min(1000, timeoutMs)));
  if (typeof timer.unref === 'function') { timer.unref(); }
  if (signal) { signal.addEventListener('abort', onAbort, { once: true }); }
}

/**
 * Install the plugin package into `dir` with npm; ok only when npm exits 0 AND `dir` is then prepared. Never throws.
 * @param {string} dir the engine folder: npm's working folder, never an argument
 * @param {{version: string, timeoutMs?: number, env?: object, signal?: AbortSignal,
 *   deps?: {commandFor?: Function, spawn?: Function, now?: () => number, killTree?: Function, fs?: object,
 *   isFolderWritable?: Function, isFolderPrepared?: Function, platform?: string, spawnSync?: Function}}} opts
 *   (platform and spawnSync: killTree's)
 *   `env` is npm's environment, copied without npm_config_allow_scripts (npmEnv), never changed; an aborted
 *   `signal` stops npm.
 * @returns {Promise<{ok: true, ms: number}|{ok: false, ms: number, cause: string, stopped?: true}>} stopped: aborted or interrupted
 */
function runNpmInstall(dir, { version, timeoutMs = 300000, env = process.env, signal, deps = {} } = {}) {
  const now = deps.now || Date.now;
  const start = now();
  const fail = (cause, extra) => Promise.resolve({ ok: false, ms: now() - start, cause, ...extra });
  let args;
  try { args = NPM_ARGS(version); } catch { return fail(VERSION_UNREAD); }
  // Defensive: prepareEngine never chooses a folder this check rejects (engine-prepare.js :: prepare).
  if (!(deps.isFolderWritable || isFolderWritable)(dir, { fs: deps.fs })) { return fail(`the folder ${dir} cannot be written`); }
  let cmd;
  try { cmd = (deps.commandFor || require('./program-path').commandFor)('npm', args); } catch { cmd = null; }
  if (!cmd) { return fail(NOT_STARTED); }
  // npm.cmd runs under cmd.exe, which cannot use a network share (\\server\share) as its working folder: it
  // runs in %SystemRoot% instead, where `--prefix .` would install into C:\Windows. Nothing is started.
  if (cmd.shell && /^[\\/]{2}/.test(dir)) { return fail(`npm cannot run in the network-share folder ${dir} on Windows`); }
  if (signal && signal.aborted) { return fail(STOPPED, { stopped: true }); }
  return new Promise((resolve) => superviseNpm({ dir, cmd, env: npmEnv(env), timeoutMs, signal, deps, now, start }, resolve));
}

module.exports = { engineFolders, isFolderPrepared, isFolderWritable, NPM_ARGS, runNpmInstall, killTree, engineVersion };
