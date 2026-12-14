/**
 * Prepare the engine's config folders before an engine starts, visibly (BACKLOG B-CL-32 (a)).
 *
 * Across processes one npm runs per folder, and after a failure runs do not retry on every start.
 *
 * - One readiness rule (B-ENG-10 (a)), for prepareEngine, isEngineReady, the doctor row and the MCP failed line: a folder
 *   of engine-prepare-folder.js :: engineFolders is prepared when it passes the engine's own skip test and carries no
 *   unfinished-preparation marker (engine-prepare-marker.js :: isFolderComplete), and no live process holds its lock
 *   (K1: engine-prepare-lock.js :: isLockLive, read-only). A prepared folder costs a few file reads and prints nothing.
 *   Otherwise, under the folder's lock (engine-lock.js :: acquireRepairLock, retried every second while another process
 *   holds it: engine-prepare-lock.js :: takeLock), it runs npm (engine-prepare-folder.js :: runNpmInstall) with the lines
 *   of engine-prepare-lines.js :: LINES: START per folder installed into, WAIT once while blocked, DONE, or a failure
 *   line (fail: REFUSED for a package.json declarePlugin refused, UNFINISHED where the engine's skip test passes, else
 *   FAILED). A folder that is not prepared and that amicus cannot write (engine-prepare-folder.js :: isFolderWritable)
 *   is skipped, as the engine skips it: no line, no npm, no failure record (a debug log only); preparationState lists it.
 * - One deadline, PREPARE_TIMEOUT_MS after the start (context's `deadline`), bounds the whole preparation: every
 *   folder's lock wait and npm get only the time that remains (npm's in whole seconds, rounded down), read on a clock
 *   that never goes back (R13: context's `now`, which npm's supervision gets too); with under a second left for npm, it
 *   is not started (OUT_OF_TIME). Four FAILED results record nothing, as none shows npm cannot prepare the folder: a
 *   wait on another process's lock that reaches the deadline (ruling R2: the holder records its own outcome),
 *   OUT_OF_TIME (R3), an npm timeout after this preparation spent part of its time on a lock wait or another folder's
 *   npm (R10: context's `spent`, never npm's rounded budget), and a lock this process left behind that it cannot remove
 *   (R7.1: engine-prepare-lock.js :: takeFolderLock, ELEFTBEHIND).
 * - Every pending folder is tried (r1 D3): a folder that fails is remembered and the next one tried; the result is the
 *   first failure. A stop (abortPreparation, or npm stopped) ends the run at once.
 * - Failures are recorded in `getConfigDir()/engine-prepare-failure.json` (engine-prepare-record.js), an npm failure
 *   before the folder's lock is released; a stopped npm (aborted, or a stop signal: engine-prepare-npm.js ::
 *   interrupted) is not. For 24 h a run that is not forced (doctor --fix) skips the folders the record names, waiting
 *   first on one a live process holds, and prepares the others (engine-prepare-backoff.js); a later process then says
 *   SKIPPED once, one that said FAILED (or UNFINISHED) nothing more. A success removes the record, as does a run that
 *   finds every folder prepared (the engine installed its plugin itself).
 * - The lock's key is the folder's real path, lower-cased on win32 (engine-prepare-lock.js :: lockKey): a symbolic
 *   link or a junction to the folder, and on win32 the folder in another case, share the folder's one lock.
 * - Single-flight per process; never rejects, never throws. preparationState is the in-process stage the
 *   MCP server shows; abortPreparation stops npm and releases the lock (MCP shutdown).
 * - AMICUS_ENGINE_PREPARE=0 turns it all off (preparationDisabled): nothing read, written or printed, and
 *   isEngineReady is true. The unit-test global setup sets it (tests/setup/global-setup.js).
 */
'use strict';

const ef = require('./engine-prepare-folder');
const { FAILURE_FILE, clearFailureRecord, readFailureRecord } = require('./engine-prepare-record');
const { FAILURE_BACKOFF_MS, plan, backedOff, walk, lockFailure, recordFailure } = require('./engine-prepare-backoff');
const { collapseExcerpt } = require('./text-sanitize');
const { takeLock, isLockLive, _resetForTests: resetLocks } = require('./engine-prepare-lock');
const { anchoredClock } = require('./monotonic-clock');
const { isFolderComplete } = require('./engine-prepare-marker');
const { LINES, failureLine } = require('./engine-prepare-lines');

const PREPARE_TIMEOUT_MS = 300000;
const PREPARING_TEXT = 'preparing the engine (one time)';
const VERSION_UNREAD = 'the engine version could not be read';
const OUT_OF_TIME = `the preparation did not finish within ${PREPARE_TIMEOUT_MS / 1000} s`;

let running = null; // the single-flight promise
let active = null; // the running preparation's context: its abort controller and the lock it holds
let current = { state: 'idle' };
let failedShown = false; // this process has said FAILED (it then never says SKIPPED)
let skippedShown = false; // this process has said SKIPPED
let unwritable = []; // the folders the latest run skipped as unwritable (preparationState().unwritable)

/** True iff AMICUS_ENGINE_PREPARE is '0'. */
function preparationDisabled(env = process.env) { return env.AMICUS_ENGINE_PREPARE === '0'; }

/** `since`, a date (R13.2: the wall clock), is when the stage was entered: WAIT or START while preparing keeps it (J1). */
function setState(state, line, wall) {
  const since = state === 'preparing' && current.state === 'preparing' ? current.since : wall();
  current = line ? { state, line, since } : { state, since };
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
  if (!unwritable.includes(folder)) { unwritable.push(folder); }
  return false;
}

/**
 * One folder: { installed }, { skipped: record }, or { error, stopped }. Out of time, a folder another amicus
 * prepared meanwhile, with no live holder (preparedNow, K1), is { installed: false } (C3). With the lock held it is
 * checked again; without `force` a failure recorded in 24 h for this folder stands, npm not run (H5: a holder's, or one
 * met first; r1 D3: engine-prepare-backoff.js :: backedOff). A failure that is due is recorded here (recordFailure).
 * The lock wait (WAIT said once) and npm get the time left to ctx.deadline, npm's in whole seconds rounded down (R6);
 * under a second left, OUT_OF_TIME, which `noRecord` keeps out of the failure record (ruling R3): no npm ran on this
 * folder, so there is no evidence npm cannot prepare it. Nor is an npm timeout once ctx.spent (R10): a lock wait or
 * another folder's npm used part of the time first, whatever npm's rounded budget. Every other npm failure is recorded.
 */
async function prepareFolder(ctx, folder, version) {
  if (ctx.now() >= ctx.deadline) { return preparedNow(ctx, folder) ? { installed: false } : { error: OUT_OF_TIME, noRecord: true }; } // C3
  const wait = LINES.WAIT(folder);
  const lock = await takeLock(ctx, folder, () => { ctx.spent = true; ctx.say(wait); setState('preparing', wait, ctx.wall); });
  if (lock.error) { return lockFailure(ctx, lock, folder); } // recorded there when due
  if (lock.prepared) { return { installed: false }; }
  ctx.release = lock.release;
  try {
    if (ctx.isPrepared(folder, { fs: ctx.deps.fs })) { return { installed: false }; }
    const rec = backedOff(ctx, folder); // r1 D3: only a record that names this folder stands
    if (rec) { return { skipped: rec }; }
    // Whole seconds, rounded down, never above PREPARE_TIMEOUT_MS (R6: an injected clock may jump back; ours never does,
    // R13): engine-prepare-folder.js :: superviseNpm names its limit in seconds. npm's limit ends by the deadline, but
    // superviseNpm checks it once a second and stopping npm can take seconds more (win32: up to TASKKILL_TIMEOUT_MS).
    const timeoutMs = Math.floor(Math.min(ctx.deadline - ctx.now(), PREPARE_TIMEOUT_MS) / 1000) * 1000;
    if (timeoutMs < 1000) { return { error: OUT_OF_TIME, noRecord: true }; } // the lock came free at the deadline: as R2
    const spent = ctx.spent; // R10: read as this npm starts
    ctx.say(LINES.START(folder));
    setState('preparing', LINES.START(folder), ctx.wall);
    const r = await ctx.install(folder, { version, timeoutMs, env: ctx.env, signal: ctx.controller.signal, deps: { ...ctx.deps, now: ctx.now } });
    ctx.spent = true; // R10: a later folder's npm timeout is not recorded
    if (r.ok) { return { installed: true }; }
    // Stopped: aborted, or npm ended by a stop signal or a Ctrl+C amicus survived (engine-prepare-npm.js :: interrupted;
    // runNpmInstall says `stopped`). Nothing is recorded for it. A failure is recorded while the lock is still
    // held (`finally` releases it): a process that takes the lock next finds it and says SKIPPED, never a second npm.
    const stopped = ctx.controller.signal.aborted || r.stopped === true;
    const cutShort = r.timedOut === true && spent; // R10: no evidence npm cannot finish in its full time
    if (!stopped && !cutShort) { recordFailure(ctx, r.cause, folder); }
    return { error: r.cause, stopped, refused: r.refused === true, noRecord: true }; // fail writes none: written above, or none due
  } finally {
    ctx.release = null;
    lock.release();
  }
}

/** The engine's own skip test (engine-prepare-folder.js :: isFolderPrepared) passes: it will not install its plugin into `f`. */
const engineSkips = (ctx, f) => Boolean(f) && ef.isFolderPrepared(f, { fs: ctx.deps.fs });

/**
 * engine-prepare-lines.js :: failureLine. `noRecord`: no failure record (written, or none due: R2, R3, R7.1, R10); `stopped`:
 * say nothing; `folders`: the folders the record backs off (default: [folder]).
 */
function fail(ctx, cause, folder, { stopped = false, noRecord = false, refused = false, folders } = {}) {
  const line = failureLine(cause, folder, refused, () => engineSkips(ctx, folder));
  if (!stopped) {
    if (!noRecord) { recordFailure(ctx, cause, folder, folders); }
    ctx.say(line);
    failedShown = true;
  }
  setState('failed', line, ctx.wall);
  return { state: 'failed', ms: ctx.now() - ctx.started, cause, folders: ctx.folders };
}

/** SKIPPED, naming the first pending folder the engine skips (engineSkips) that is still not prepared, if there is one. */
function skip(ctx, rec, pending) {
  const line = LINES.SKIPPED(rec.when, rec.cause, pending.find((f) => engineSkips(ctx, f) && !preparedNow(ctx, f)));
  if (!failedShown && !skippedShown) {
    skippedShown = true;
    ctx.say(line);
  }
  if (current.state !== 'failed') { setState('failed', line, ctx.wall); }
  return { state: 'skipped', cause: rec.cause, folders: ctx.folders };
}

/** State ready. With no folder skipped as unwritable, every folder is prepared (none marked), so a failure record is stale (H6a). */
function ready(ctx) {
  setState('ready', null, ctx.wall);
  if (unwritable.length === 0 && readFailureRecord({ now: ctx.wall })) { clearFailureRecord(); }
  return { state: 'ready', folders: ctx.folders };
}

/**
 * The one readiness rule: ctx.isPrepared (the engine's skip test and no marker) and no live holder of the lock (K1: a folder
 * another amicus is installing into can look prepared before its npm finishes; the run waits on it, then checks again).
 */
const preparedNow = (ctx, f) => ctx.isPrepared(f, { fs: ctx.deps.fs }) && !ctx.isLockLive(f);

async function prepare(ctx) {
  ctx.folders = folderList(ctx.env, ctx.deps);
  unwritable = [];
  // Writability is probed only for a folder that is not prepared: a prepared one costs no write.
  const pending = ctx.folders.filter((f) => !preparedNow(ctx, f) && writableOrSkipped(ctx, f));
  if (pending.length === 0) { return ready(ctx); }
  // r1 D3, H5: inside the 24 h only the recorded folders are skipped, a live holder's waited for first (backoff :: plan)
  const { rec, order, untried } = plan(ctx, pending);
  if (order.length === 0) { return skip(ctx, rec, pending); }
  const version = ef.engineVersion(ctx.deps);
  if (!version) { return fail(ctx, VERSION_UNREAD, order[0], { folders: order }); } // it stops every folder
  const r = await walk(order, (folder) => prepareFolder(ctx, folder, version)); // a failure does not stop the others
  if (r.failed) { return fail(ctx, r.failed.error, r.failed.folder, r.failed); }
  if (r.skipped || untried) { return skip(ctx, r.skipped || rec, pending); }
  if (r.installed === 0) { return ready(ctx); }
  setState('ready', null, ctx.wall);
  const ms = ctx.now() - ctx.started;
  clearFailureRecord();
  ctx.say(LINES.DONE(Math.max(1, Math.round(ms / 1000))));
  return { state: 'prepared', ms, folders: ctx.folders };
}

function context(notify, env, deps, force) {
  const now = deps.now || anchoredClock();
  const started = now();
  return {
    env,
    deps,
    force,
    now, // budgets and durations (R13): by default monotonic-clock.js :: anchoredClock, which never goes back
    wall: deps.now || Date.now, // dates (R13.1, R13.2): the record's `at` and back-off, the stage's `since`
    started,
    deadline: started + PREPARE_TIMEOUT_MS, // the whole preparation's: every lock wait and npm share it
    spent: false, // R10: a lock wait (takeLock called onWait) or an npm run has used part of that time
    backoff: { first: null, failed: [], carried: [] }, // this run's failure record (engine-prepare-backoff.js)
    folders: [],
    release: null,
    controller: new AbortController(),
    sleep: deps.sleep || ((ms) => new Promise((r) => { setTimeout(r, ms); })),
    acquire: deps.acquireRepairLock || require('./engine-lock').acquireRepairLock,
    isPrepared: deps.isFolderPrepared || isFolderComplete, // B-ENG-10 (a): the marker too, so preparedNow and takeLock see it
    isLockLive: deps.isLockLive || ((f) => isLockLive(f, { fs: deps.fs, platform: deps.platform })),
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
  const ctx = context(notify, env, deps, force);
  active = ctx;
  const run = prepare(ctx)
    .catch((err) => fail(ctx, collapseExcerpt(`preparation failed: ${(err && err.message) || err}`), ''))
    .finally(() => {
      if (running === run) { running = null; }
      if (active === ctx) { active = null; }
    });
  running = run;
  return run;
}

/**
 * Synchronous: true when preparation is off, or when none is running and every engine folder is prepared by the one
 * readiness rule (engine-prepare-marker.js :: isFolderComplete, and no live process holding its lock: K1,
 * engine-prepare-lock.js :: isLockLive, read-only), or is one amicus cannot write (skipped, as the engine skips it).
 * Read-only: writability is engine-prepare-folder.js :: isFolderWritableWithoutCreating, so a missing folder is never
 * made (it counts as unprepared and writable) and only an existing unprepared one is probed.
 * @param {{env?: object, deps?: {engineFolders?: Function, isFolderPrepared?: Function, isFolderWritable?: Function,
 *   isLockLive?: Function, homedir?: Function, fs?: object, platform?: string}}} [opts]
 * @returns {boolean}
 */
function isEngineReady({ env = process.env, deps = {} } = {}) {
  if (preparationDisabled(env)) { return true; }
  if (running) { return false; }
  try {
    const ok = deps.isFolderPrepared || isFolderComplete;
    const writable = deps.isFolderWritable || ef.isFolderWritableWithoutCreating;
    const live = deps.isLockLive || ((f) => isLockLive(f, { fs: deps.fs, platform: deps.platform }));
    return folderList(env, deps).every((f) => (ok(f, { fs: deps.fs }) && !live(f)) || !writable(f, { fs: deps.fs }));
  } catch {
    return false;
  }
}

/**
 * The in-process stage: `line` is the START/WAIT line while preparing, the FAILED/UNFINISHED/SKIPPED line when failed;
 * `since` is when the stage was entered (while preparing: when the preparation began, however many lines it has said);
 * `unwritable` (a copy) the folders the latest run skipped because amicus cannot write them, so the MCP failed
 * line (mcp-engine-prepare.js :: failedLine) can leave them out without a write probe of its own.
 * @param {{env?: object}} [opts]
 * @returns {{state: 'idle'|'preparing'|'ready'|'failed'|'disabled', line?: string, since?: number, unwritable?: string[]}}
 */
function preparationState({ env = process.env } = {}) {
  return preparationDisabled(env) ? { state: 'disabled' } : { ...current, unwritable: [...unwritable] };
}

/**
 * Stop a running npm, its whole process tree first (engine-prepare-folder.js :: killTree, synchronous), then
 * release the lock: a caller may exit right after (MCP shutdown). Nothing is recorded or printed for it.
 */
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
  unwritable = [];
  resetLocks();
}

module.exports = {
  prepareEngine, isEngineReady, preparationState, abortPreparation, readFailureRecord, preparationDisabled,
  PREPARE_TIMEOUT_MS, FAILURE_BACKOFF_MS, FAILURE_FILE, PREPARING_TEXT, LINES, _resetForTests,
};
