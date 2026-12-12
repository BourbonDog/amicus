/**
 * Prepare the engine's config folders before an engine starts, visibly (BACKLOG B-CL-32 (a)).
 *
 * Across processes one npm runs per folder, and after a failure runs do not retry on every start.
 *
 * - prepareEngine checks each folder of engine-prepare-folder.js :: engineFolders the way the engine does
 *   (engine-prepare-folder.js :: isFolderPrepared). A prepared folder costs a few file reads and prints
 *   nothing. Otherwise, under the folder's lock (engine-lock.js :: acquireRepairLock, retried every second
 *   while another process holds it), it runs npm (engine-prepare-folder.js :: runNpmInstall) with the
 *   lines in LINES: START per folder installed into, WAIT once while blocked, DONE or FAILED. A folder that
 *   is not prepared and that amicus cannot write (engine-prepare-folder.js :: isFolderWritable) is skipped,
 *   as the engine skips it: no line, no npm, no failure record (a debug log only).
 * - A failure is recorded in `getConfigDir()/engine-prepare-failure.json` ({ at, cause, folder }). For
 *   24 h after it, runs do not retry unless `force` (doctor --fix): a later process says SKIPPED once; the
 *   process that already said FAILED says nothing more. A success removes the record.
 * - Single-flight per process; never rejects, never throws. preparationState is the in-process stage the
 *   MCP server shows; abortPreparation stops npm and releases the lock (MCP shutdown).
 * - AMICUS_ENGINE_PREPARE=0 turns it all off (preparationDisabled): nothing read, written or printed, and
 *   isEngineReady is true. The unit-test global setup sets it (tests/setup/global-setup.js).
 * Lines carry no `Notice: ` prefix: callers add it.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const ef = require('./engine-prepare-folder');
const { collapseExcerpt } = require('./text-sanitize');

const PREPARE_TIMEOUT_MS = 300000;
const FAILURE_BACKOFF_MS = 86400000;
const FAILURE_FILE = 'engine-prepare-failure.json';
const PREPARING_TEXT = 'preparing the engine (one time)';
const LOCK_RETRY_MS = 1000;
const VERSION_UNREAD = 'the engine version could not be read';
const STOPPED = 'the preparation was stopped';

const LINES = Object.freeze({
  START: (folder) => `Preparing the engine (one time): installing its plugin package into ${folder}.`,
  WAIT: (folder) => `Waiting for another amicus to finish preparing the engine (${folder}).`,
  DONE: (seconds) => `Engine prepared in ${seconds} s.`,
  FAILED: (cause) => `Could not prepare the engine (${cause}). The engine will install its plugin itself, so its first request may wait about a minute.`,
  SKIPPED: (when, cause) => `The engine is not prepared (last attempt failed ${when}: ${cause}); run amicus doctor --fix to try again.`,
});

let running = null; // the single-flight promise
let active = null; // the running preparation's context: its abort controller and the lock it holds
let current = { state: 'idle' };
let failedShown = false; // this process has said FAILED (it then never says SKIPPED)
let skippedShown = false; // this process has said SKIPPED

/** True iff AMICUS_ENGINE_PREPARE is '0'. */
function preparationDisabled(env = process.env) { return env.AMICUS_ENGINE_PREPARE === '0'; }

function setState(state, line, now) { current = line ? { state, line, since: now() } : { state, since: now() }; }

function failurePath() { return path.join(require('./config').getConfigDir(), FAILURE_FILE); }

function writeFailureRecord(record) {
  try {
    const file = failurePath();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    require('./atomic-write').writeFileAtomic(file, JSON.stringify(record));
  } catch { /* unrecorded: the next run tries again */ }
}

function clearFailureRecord() {
  try { fs.rmSync(failurePath(), { force: true }); } catch { /* the next success tries again */ }
}

/**
 * The failure record, if any. A record dated after `now`, unreadable or invalid, is null; never a throw.
 * @param {{now?: (() => number)|number}} [opts]
 * @returns {{at: number, cause: string, folder: string, when: string}|null} `when` as `YYYY-MM-DD HH:MM UTC`
 */
function readFailureRecord({ now = Date.now } = {}) {
  try {
    const rec = JSON.parse(fs.readFileSync(failurePath(), 'utf8'));
    const t = typeof now === 'function' ? now() : now;
    if (!rec || !Number.isFinite(rec.at) || rec.at > t || typeof rec.cause !== 'string' || typeof rec.folder !== 'string') { return null; }
    const when = `${new Date(rec.at).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
    return { at: rec.at, cause: collapseExcerpt(rec.cause, 240), folder: collapseExcerpt(rec.folder, 1000), when };
  } catch {
    return null;
  }
}

/** The installed engine's version (engine-skew.js :: installedEngineVersion), else the declared one, else null. */
function engineVersion(deps) {
  const valid = (v) => { try { ef.NPM_ARGS(v); return true; } catch { return false; } };
  let installed;
  try { installed = (deps.installedEngineVersion || require('./engine-skew').installedEngineVersion)(); } catch { installed = undefined; }
  if (valid(installed)) { return installed; }
  const declared = 'declaredVersion' in deps ? deps.declaredVersion : require('../../package.json').dependencies['opencode-ai'];
  return valid(declared) ? declared : null;
}

function folderList(env, deps) {
  return (deps.engineFolders || ef.engineFolders)({ env, homedir: deps.homedir, fs: deps.fs });
}

/**
 * A folder amicus cannot write (engine-prepare-folder.js :: isFolderWritable) is skipped, as the engine skips
 * it: no notice, no npm, no failure record; a debug log only.
 */
function writableOrSkipped(ctx, folder) {
  if (ctx.isWritable(folder, { fs: ctx.deps.fs })) { return true; }
  require('./logger').logger.debug('engine-prepare: skipped a folder amicus cannot write', { folder });
  return false;
}

function onceRelease(lock) {
  let done = false;
  return () => {
    if (done) { return; }
    done = true;
    try { lock.release(); } catch { /* the lock goes stale on its own */ }
  };
}

/**
 * The folder's lock, retried every second while a live process holds it (WAIT said once). Returns
 * { release }, { prepared: true } when the holder prepared it, or { error } (with `stopped` on abort).
 */
async function takeLock(ctx, folder) {
  const begun = ctx.now();
  let waited = false;
  for (;;) {
    if (ctx.controller.signal.aborted) { return { error: STOPPED, stopped: true }; }
    try { return { release: onceRelease(ctx.acquire({ pkgDir: folder })) }; } catch (err) {
      if (!err || err.code !== 'EEXIST') { return { error: `the lock for ${folder} could not be taken (${(err && err.code) || 'unknown error'})` }; }
    }
    if (!waited) {
      waited = true;
      ctx.say(LINES.WAIT(folder));
      setState('preparing', LINES.WAIT(folder), ctx.now);
    }
    if (ctx.now() - begun >= PREPARE_TIMEOUT_MS) {
      if (ctx.isPrepared(folder, { fs: ctx.deps.fs })) { return { prepared: true }; }
      return { error: `another amicus was still preparing ${folder} after ${PREPARE_TIMEOUT_MS / 1000} s` };
    }
    await ctx.sleep(LOCK_RETRY_MS);
  }
}

/** One folder: { installed }, or { error, stopped }. The folder is checked again once the lock is held. */
async function prepareFolder(ctx, folder, version) {
  const lock = await takeLock(ctx, folder);
  if (lock.error) { return lock; }
  if (lock.prepared) { return { installed: false }; }
  ctx.release = lock.release;
  try {
    if (ctx.isPrepared(folder, { fs: ctx.deps.fs })) { return { installed: false }; }
    ctx.say(LINES.START(folder));
    setState('preparing', LINES.START(folder), ctx.now);
    const opts = { version, timeoutMs: PREPARE_TIMEOUT_MS, env: ctx.env, signal: ctx.controller.signal, deps: ctx.deps };
    const r = await ctx.install(folder, opts);
    return r.ok ? { installed: true } : { error: r.cause, stopped: ctx.controller.signal.aborted };
  } finally {
    ctx.release = null;
    lock.release();
  }
}

function fail(ctx, cause, folder, { stopped = false } = {}) {
  const line = LINES.FAILED(cause);
  if (!stopped) {
    writeFailureRecord({ at: ctx.now(), cause, folder });
    ctx.say(line);
    failedShown = true;
  }
  setState('failed', line, ctx.now);
  return { state: 'failed', ms: ctx.now() - ctx.started, cause, folders: ctx.folders };
}

function skip(ctx, rec) {
  const line = LINES.SKIPPED(rec.when, rec.cause);
  if (!failedShown && !skippedShown) {
    skippedShown = true;
    ctx.say(line);
  }
  if (current.state !== 'failed') { setState('failed', line, ctx.now); }
  return { state: 'skipped', cause: rec.cause, folders: ctx.folders };
}

async function prepare(ctx, force) {
  ctx.folders = folderList(ctx.env, ctx.deps);
  // Writability is probed only for a folder that is not prepared: a prepared one costs no write.
  const pending = ctx.folders.filter((f) => !ctx.isPrepared(f, { fs: ctx.deps.fs }) && writableOrSkipped(ctx, f));
  if (pending.length === 0) {
    setState('ready', null, ctx.now);
    return { state: 'ready', folders: ctx.folders };
  }
  const rec = force ? null : readFailureRecord({ now: ctx.now });
  if (rec && ctx.now() - rec.at < FAILURE_BACKOFF_MS) { return skip(ctx, rec); }
  const version = engineVersion(ctx.deps);
  if (!version) { return fail(ctx, VERSION_UNREAD, pending[0]); }
  let installed = 0;
  for (const folder of pending) {
    const r = await prepareFolder(ctx, folder, version);
    if (r.error) { return fail(ctx, r.error, folder, { stopped: r.stopped }); }
    if (r.installed) { installed += 1; }
  }
  setState('ready', null, ctx.now);
  if (installed === 0) { return { state: 'ready', folders: ctx.folders }; }
  const ms = ctx.now() - ctx.started;
  clearFailureRecord();
  ctx.say(LINES.DONE(Math.max(1, Math.round(ms / 1000))));
  return { state: 'prepared', ms, folders: ctx.folders };
}

function context(notify, env, deps) {
  const now = deps.now || Date.now;
  return {
    env,
    deps,
    now,
    started: now(),
    folders: [],
    release: null,
    controller: new AbortController(),
    sleep: deps.sleep || ((ms) => new Promise((r) => { setTimeout(r, ms); })),
    acquire: deps.acquireRepairLock || require('./engine-lock').acquireRepairLock,
    isPrepared: deps.isFolderPrepared || ef.isFolderPrepared,
    isWritable: deps.isFolderWritable || ef.isFolderWritable,
    install: deps.runNpmInstall || ef.runNpmInstall,
    say: (line) => { try { notify(line); } catch { /* a notice sink never stops preparation */ } },
  };
}

/**
 * Prepare every engine folder that is not prepared. A call while one runs returns the same promise.
 * @param {{notify?: (line: string) => void, force?: boolean, env?: object, deps?: object}} [opts]
 * @returns {Promise<{state: 'ready'|'prepared'|'failed'|'skipped'|'disabled', ms?: number, cause?: string, folders: string[]}>}
 */
function prepareEngine({ notify = () => {}, force = false, env = process.env, deps = {} } = {}) {
  if (preparationDisabled(env)) { return Promise.resolve({ state: 'disabled', folders: [] }); }
  if (running) { return running; }
  const ctx = context(notify, env, deps);
  active = ctx;
  const run = prepare(ctx, force)
    .catch((err) => fail(ctx, collapseExcerpt(`preparation failed: ${(err && err.message) || err}`), ''))
    .finally(() => {
      if (running === run) { running = null; }
      if (active === ctx) { active = null; }
    });
  running = run;
  return run;
}

/**
 * Synchronous: true when preparation is off, or when none is running and every engine folder is prepared
 * or is one amicus cannot write (skipped, as the engine skips it; probed only when not prepared).
 * @param {{env?: object, deps?: {engineFolders?: Function, isFolderPrepared?: Function, isFolderWritable?: Function,
 *   homedir?: Function, fs?: object}}} [opts]
 * @returns {boolean}
 */
function isEngineReady({ env = process.env, deps = {} } = {}) {
  if (preparationDisabled(env)) { return true; }
  if (running) { return false; }
  try {
    const ok = deps.isFolderPrepared || ef.isFolderPrepared;
    const writable = deps.isFolderWritable || ef.isFolderWritable;
    return folderList(env, deps).every((f) => ok(f, { fs: deps.fs }) || !writable(f, { fs: deps.fs }));
  } catch {
    return false;
  }
}

/**
 * The in-process stage: `line` is the START/WAIT line while preparing, the FAILED/SKIPPED line when failed.
 * @param {{env?: object}} [opts]
 * @returns {{state: 'idle'|'preparing'|'ready'|'failed'|'disabled', line?: string, since?: number}}
 */
function preparationState({ env = process.env } = {}) {
  return preparationDisabled(env) ? { state: 'disabled' } : { ...current };
}

/** Stop a running npm and release the lock (MCP shutdown). Nothing is recorded or printed for it. */
function abortPreparation() {
  if (!active) { return; }
  active.controller.abort();
  if (active.release) { active.release(); }
}

/** Test seam: forget this process's run, stage and notices. */
function _resetForTests() {
  running = null;
  active = null;
  current = { state: 'idle' };
  failedShown = false;
  skippedShown = false;
}

module.exports = {
  prepareEngine, isEngineReady, preparationState, abortPreparation, readFailureRecord, preparationDisabled,
  PREPARE_TIMEOUT_MS, FAILURE_BACKOFF_MS, FAILURE_FILE, PREPARING_TEXT, LINES, _resetForTests,
};
