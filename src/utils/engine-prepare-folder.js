/**
 * The engine's config folders, whether each is prepared, and one npm install into one (BACKLOG B-CL-32 (a)).
 *
 * On its first start the engine (opencode-ai) installs its plugin package `@opencode-ai/plugin` into each
 * config folder it can write to, with npm inside its own process, and a session waits for it (51 s locally,
 * about 100 s on CI). engine-prepare.js :: prepareEngine installs the package first, with a visible notice;
 * this module holds what touches one folder:
 * - engineFolders: the folders the engine installs into that amicus prepares, in the engine's order (the global folder,
 *   `~/.opencode` when it exists, OPENCODE_CONFIG_DIR). A trusted project's `.opencode/` is left to the engine.
 * - isFolderPrepared: the engine's own skip test. Names only: an older plugin does not make it reinstall.
 * - isFolderWritable (isFolderWritableWithoutCreating on the read-only paths, which never makes a folder):
 *   whether amicus can write into a folder (a probe file); a folder it cannot write is skipped, as the engine skips it.
 * - runNpmInstall: engine-prepare-manifest.js :: declarePlugin puts the plugin into package.json, and
 *   engine-prepare-marker.js :: markUnfinished marks the folder until a verified success (B-ENG-10 (a)); then npm, found by
 *   program-path.js :: commandFor (its installed location, never the working folder), runs with THE ENGINE FOLDER AS ITS
 *   WORKING FOLDER and no `--prefix` (NPM_ARGS says why), not from neutral-cwd.js :: neutralCwd with a folder argument:
 *   commandFor takes only fixed words (program-path.js :: shellLine), and a Windows path or a path with a space is not one.
 *   The engine folder is already a code trust root: the engine loads plugins and tools from it. npm's stdout is never
 *   inherited or piped: under MCP the parent's stdout is the protocol. npm's environment drops allow_scripts (EALLOWSCRIPTS
 *   under npx), the save types and the workspace settings (engine-prepare-npm.js :: npmEnv). npm run through a shell
 *   (npm.cmd on Windows) is never started in a network-share folder, which cmd.exe cannot use as its working folder.
 * - killTree: stops npm and every process it started, before it returns, when its time is up or preparation is stopped.
 */
'use strict';

const fsDefault = require('fs');
const os = require('os');
const path = require('path');
const { collapseExcerpt } = require('./text-sanitize');
const { STDERR_TAIL_CHARS, npmEnv, exitCause, interrupted } = require('./engine-prepare-npm');

const { PLUGIN, VERSION, declarePlugin, engineVersion } = require('./engine-prepare-manifest');
const { markUnfinished, clearUnfinished } = require('./engine-prepare-marker');
const NOT_STARTED = 'npm could not be started from its installed location';
const STOPPED = 'the preparation was stopped';
const VERSION_UNREAD = 'the engine version could not be read';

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
 * npm's arguments, exactly. No package spec and no save type: npm installs what package.json declares (declarePlugin
 * wrote the plugin there at `version`, exact), so no .npmrc save setting can move it. `--save` stays: Arborist writes
 * no package-lock.json when `save` is false. No `--prefix` (R-E6): it sets npm's global prefix too, and npm 10 on Windows
 * (whose global folder is that prefix) then installs the folder into itself: exit 1, "Cannot read properties of undefined
 * (reading 'spec')", measured on 10.9.11. npm's folder is its working folder: npm uses the nearest folder, its own first,
 * with a package.json (declarePlugin has just written one there); --no-workspaces stops it looking higher for a workspace root.
 * Without --prefix npm reads its global config (<global prefix>/etc/npmrc) under every launcher, not only under npx
 * (npm_config_globalconfig); the words here still outrank it. Every word is a fixed word (program-path.js :: shellLine), so
 * the version must be a plain release or prerelease number. The words pin the install's own semantics on npm's command line,
 * which outranks an inherited npm_config_* setting (dry_run, package_lock_only, package_lock=false, global, location=global,
 * save=false would leave no plugin or put it elsewhere; location=global sets `global` past --no-global, so --location=user
 * too). --ignore-scripts is deliberate (K4): the engine's own installer (opencode-ai 1.18.15: npm's Arborist with
 * `ignoreScripts: true`, measured at design time) skips install scripts too, so amicus installs what the engine would.
 * @param {string} version
 * @returns {string[]}
 */
function NPM_ARGS(version) {
  if (typeof version !== 'string' || !VERSION.test(version)) {
    throw new Error(`not an engine version: ${collapseExcerpt(version, 40)}`);
  }
  return ['install', '--no-workspaces', '--ignore-scripts', '--no-audit', '--no-fund', '--fetch-timeout=30000', '--fetch-retries=1',
    '--no-dry-run', '--no-package-lock-only', '--package-lock', '--no-global', '--save', '--location=user'];
}

/** npm put the plugin's own files in place: `node_modules/@opencode-ai/plugin/package.json` is a file. Never throws. */
function pluginInstalled(dir, fs) {
  try { return fs.statSync(path.join(dir, 'node_modules', PLUGIN, 'package.json')).isFile(); } catch { return false; }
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
 * Can amicus write into `dir`, as npm must? The preparation path's writability check: prepareEngine
 * (engine-prepare.js) skips a folder it rejects, as the engine skips a folder it cannot write, and
 * runNpmInstall refuses one; the read-only callers use isFolderWritableWithoutCreating, which probes only an
 * existing folder through this. A missing folder is created (recursively, as npm and the engine would); one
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

/** A path that does not exist: ENOENT, or ENOTDIR (a file is in its way, on POSIX). */
const absent = (err) => Boolean(err) && (err.code === 'ENOENT' || err.code === 'ENOTDIR');

/**
 * The read-only form of isFolderWritable, shared by the read-only callers (engine-prepare.js :: isEngineReady,
 * which every MCP amicus_start calls, and the plain doctor row, doctor-engine-prepare-check.js ::
 * evaluateEnginePrepared) so they cannot drift. A MISSING folder is never made: it counts as writable when its
 * nearest existing ancestor is a folder (the engine creates its own folder; prepareEngine makes it before npm
 * runs), and not writable when that ancestor is a file. Only an EXISTING folder is probed, by isFolderWritable
 * (whose mkdir is then a no-op). A file at the path, or a path whose state cannot be read, is not writable. Never throws.
 * @param {string} dir
 * @param {{fs?: object}} [opts]
 * @returns {boolean}
 */
function isFolderWritableWithoutCreating(dir, { fs = fsDefault } = {}) {
  try {
    return fs.statSync(dir).isDirectory() && isFolderWritable(dir, { fs });
  } catch (err) {
    if (!absent(err)) { return false; }
  }
  for (let p = dir; path.dirname(p) !== p;) {
    p = path.dirname(p);
    try { return fs.statSync(p).isDirectory(); } catch (err) { if (!absent(err)) { return false; } }
  }
  return false;
}

/**
 * Start npm and watch it until it exits, its time is up or `signal` aborts; `done` gets the result once.
 * The clock is read once a second (at most), so a clock past the time limit stops npm within a second.
 * npm is never detached: in a process group of its own (POSIX) a terminal's Ctrl+C would not reach it, and it
 * would go on installing after amicus died while the next run read the lock as stale. So a Ctrl+C that amicus
 * survives (a council run's SIGINT handler) ends npm: engine-prepare-npm.js :: interrupted gives `stopped`, as an abort does, and no
 * failure is recorded. The time limit's kill is ours and keeps its cause (settled before npm closes). Exit 0
 * counts only when the folder then passes isFolderPrepared AND holds the plugin's own package.json (pluginInstalled):
 * a dry run exits 0 having written nothing, and a lock-only run writes a lock that lists the plugin with no plugin files.
 * Only that verified exit removes the unfinished-preparation marker (engine-prepare-marker.js :: clearUnfinished; a
 * failed removal is a debug log only). A close after the result was given changes nothing: the caller may have
 * released the lock by then, and the marker may be the next preparation's.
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
  const prepared = () => (deps.isFolderPrepared || isFolderPrepared)(dir, { fs: deps.fs }) && pluginInstalled(dir, deps.fs || fsDefault);
  child.on('close', (code, sig) => {
    if (settled) { return; } // stopped, timed out or failed to start already
    if (interrupted(code, sig)) { finish({ ok: false, stopped: true, cause: `npm was interrupted (${sig || code})` }); return; }
    if (code !== 0) { finish({ ok: false, cause: exitCause(code, sig, tail) }); return; }
    if (!prepared()) { finish({ ok: false, cause: `npm finished but ${dir} is still not prepared (the plugin package is not in its lock file or its node_modules)` }); return; }
    if (!clearUnfinished(dir, { fs: deps.fs })) { require('./logger').logger.debug('engine-prepare: the unfinished-preparation marker could not be removed', { folder: dir }); }
    finish({ ok: true });
  });
  timer = setInterval(() => { if (now() - start >= timeoutMs) { stop(`npm did not finish within ${timeoutMs / 1000} s`, { timedOut: true }); } },
    Math.max(1, Math.min(1000, timeoutMs)));
  if (typeof timer.unref === 'function') { timer.unref(); }
  if (signal) { signal.addEventListener('abort', onAbort, { once: true }); }
}

/**
 * Install the plugin package into `dir` with npm; ok only when npm exits 0 AND `dir` is then prepared, the plugin's
 * own package.json included. Just before npm starts, `dir` is marked unfinished
 * (engine-prepare-marker.js :: markUnfinished; a folder that cannot be marked starts no npm). Never throws.
 * @param {string} dir the engine folder: npm's working folder, never an argument
 * @param {{version: string, timeoutMs?: number, env?: object, signal?: AbortSignal,
 *   deps?: {commandFor?: Function, spawn?: Function, now?: () => number, killTree?: Function, fs?: object,
 *   isFolderWritable?: Function, isFolderPrepared?: Function, platform?: string, spawnSync?: Function}}} opts
 *   (platform and spawnSync: killTree's) `env` is npm's environment, copied without the keys engine-prepare-npm.js ::
 *   npmEnv drops, never changed; an aborted `signal` stops npm.
 * @returns {Promise<{ok: true, ms: number}|{ok: false, ms: number, cause: string, stopped?: true, timedOut?: true, refused?: true}>}
 *   stopped: aborted or interrupted; timedOut: stopped at timeoutMs by superviseNpm (the "did not finish within" cause);
 *   refused: engine-prepare-manifest.js :: declarePlugin refused the folder's package.json (no npm, no marker)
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
  // npm.cmd runs under cmd.exe, which cannot use a network share (\\server\share) as its working folder: npm would run in %SystemRoot%, not in the folder. Nothing is started.
  if (cmd.shell && /^[\\/]{2}/.test(dir)) { return fail(`npm cannot run in the network-share folder ${dir} on Windows`); }
  if (signal && signal.aborted) { return fail(STOPPED, { stopped: true }); }
  const declared = declarePlugin(dir, version, { fs: deps.fs });
  if (!declared.ok) { return fail(declared.cause, { refused: true }); } // ruling R-E7b: the engine's installer fails on it too
  const marked = markUnfinished(dir, { fs: deps.fs }); // B-ENG-10 (a): removed only after a verified success
  if (!marked.ok) { return fail(marked.cause); }
  return new Promise((resolve) => superviseNpm({ dir, cmd, env: npmEnv(env), timeoutMs, signal, deps, now, start }, resolve));
}

// engineVersion lives in engine-prepare-manifest.js (re-exported here: its callers read it from this module)
module.exports = { engineFolders, isFolderPrepared, isFolderWritable, isFolderWritableWithoutCreating, NPM_ARGS, runNpmInstall, killTree, engineVersion, pluginInstalled };
