/**
 * The MCP server's side of engine preparation (BACKLOG B-CL-32 (a)): the server prepares the engine in the
 * background and shows the stage, and no tool call waits for it.
 *
 * - startBackgroundPreparation: mcp-server.js :: startMcpServer starts utils/engine-prepare.js :: prepareEngine
 *   once, fire-and-forget, after its SIGTERM/SIGINT handlers, through utils/engine-prepare-cli.js :: prepareGuarded
 *   (K2): npm is also stopped on SIGHUP and on `exit`, which those handlers do not cover, and since they are there
 *   first the guard never raises SIGTERM or SIGINT again. Its lines go to stderr as `Notice: <line>` (the client's
 *   MCP log), never to stdout: under MCP, stdout is the protocol.
 * - withEnginePreparation: amicus_status's payload (a session, a wave, a council run) with the stage. While
 *   preparing it says so, and drops the stall fields of a run that started since the preparation began
 *   (startedSince): such a run waits on the preparation lock, so its silence is the preparation, not a stall. A
 *   run that started earlier keeps a genuine stall. amicus_wait polls amicus_status, so it shows the same.
 * - enginePreparationNotice: the line mcp-server.js :: callTool adds to every tool result while preparing
 *   (through mcp-pending-notices.js :: queueMcpNotice), read when the call ends: a long amicus_wait shows the stage
 *   it ended in, and two calls at once each carry it. A failure is said once per process.
 * A failure shows (in status and as a notice) only while some engine folder is still unprepared by the one readiness
 * rule (failedLine): once every folder is prepared (the engine installed its plugin itself, or a later preparation
 * did), the failure is over.
 * The rest of the wiring is in mcp-server.js: amicus_start's in-process branch is taken only when
 * utils/engine-prepare.js :: isEngineReady says so (otherwise its spawn branch returns at once and the child waits
 * on the lock), and SIGTERM/SIGINT call utils/engine-prepare.js :: abortPreparation before the shared engine shuts
 * down (the background preparation's guard adds SIGHUP and `exit`). Everything reads the real environment: AMICUS_ENGINE_PREPARE=0 (set for unit runs by
 * tests/setup/global-setup.js) leaves the stage 'disabled', so all of it does nothing.
 */
'use strict';

const ep = require('./utils/engine-prepare');
const cli = require('./utils/engine-prepare-cli');
const ef = require('./utils/engine-prepare-folder');
const marker = require('./utils/engine-prepare-marker');
const lock = require('./utils/engine-prepare-lock');
const { agentLine } = require('./mcp-agent-doc');

const PREPARING_NOTICE = 'Notice: amicus is preparing its engine (one time); runs started now begin when it finishes.';
/** A run's stall fields; `recovery` goes with them when it is the stall's (a session's). */
const STALL_KEYS = ['stalled', 'stalledForSeconds'];

let failedNoticeShown = false; // this process has put the failed line on a tool result

/**
 * Start preparing the engine in the background, through the guarded entry (utils/engine-prepare-cli.js ::
 * prepareGuarded). Returns at once; never throws, and leaves no rejection.
 * @param {{stderr?: {write: (text: string) => unknown}, proc?: object, abort?: () => void}} [opts] `stderr`: where
 *   each line goes, as `Notice: <line>`; `proc` and `abort`: prepareGuarded's guard seams
 * @returns {void}
 */
function startBackgroundPreparation({ stderr = process.stderr, proc, abort } = {}) {
  const notify = (line) => {
    try { stderr.write(`Notice: ${line}\n`); } catch { /* a closed stderr never stops preparation */ }
  };
  try {
    Promise.resolve(cli.prepareGuarded({ notify, proc, abort })).catch(() => { /* prepareEngine never rejects; this is a guard */ });
  } catch { /* the server starts whatever preparation does */ }
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * The failed stage's line while some engine folder is still unprepared, else null. The stage stays 'failed' for the
 * process's life, but the engine may install its plugin itself after a failure, so once every folder of
 * engine-prepare-folder.js :: engineFolders is prepared the failure is over and says nothing. Prepared is the one
 * readiness rule (B-ENG-10 (a), (d)) that utils/engine-prepare.js :: prepareEngine uses:
 * utils/engine-prepare-marker.js :: isFolderComplete (the engine's own skip test, and no unfinished-preparation
 * marker), and no live process holds the folder's lock (utils/engine-prepare-lock.js :: isLockLive, read-only). So the
 * line stays while another amicus is still installing, and while a folder is marked. A folder the preparation skipped
 * because amicus cannot write it (the stage's `unwritable`, from utils/engine-prepare.js :: preparationState) stays
 * unprepared for good and is left out. Reads only: no writability probe and no isEngineReady, because status is polled
 * often. A check that throws leaves the line shown.
 * @param {{state: string, line?: string, unwritable?: string[]}} stage preparationState()
 * @returns {string|null}
 */
function failedLine(stage) {
  if (stage.state !== 'failed' || !stage.line) { return null; }
  const skipped = Array.isArray(stage.unwritable) ? stage.unwritable : [];
  const prepared = (dir) => marker.isFolderComplete(dir) && !lock.isLockLive(dir);
  let unprepared = true;
  try { unprepared = ef.engineFolders().some((dir) => !skipped.includes(dir) && !prepared(dir)); } catch { /* not known to be over */ }
  return unprepared ? stage.line : null;
}

/**
 * The run's age as every amicus_status payload carries it: `elapsed`, `<m>m <s>s`, whole seconds since the run's
 * createdAt (a session or a wave: mcp-server.js :: elapsedMs over metadata.createdAt; a council run:
 * mcp-council-awareness.js :: elapsedOf over run.createdAt). No payload carries its start as a time of day.
 */
const ELAPSED = /^(\d+)m (\d+)s$/;
/** The run may have started up to this much earlier than its `elapsed` says: whole seconds, read a moment before. */
const ELAPSED_SLACK_MS = 2000;

/**
 * Did the run start at or after `since` (preparationState().since)? Read from the earliest start its `elapsed`
 * allows, and only while it runs (a finished run's `elapsed` ends at its completion, not now). No `since`, no
 * readable `elapsed`, or a run that is not running: false, so its stall fields stay (never hidden without evidence).
 */
function startedSince(payload, since, now) {
  const m = payload.status === 'running' && typeof payload.elapsed === 'string' ? ELAPSED.exec(payload.elapsed) : null;
  if (!m || !Number.isFinite(since)) { return false; }
  return now - ((Number(m[1]) * 60 + Number(m[2])) * 1000 + ELAPSED_SLACK_MS) >= since;
}

/** A copy of `row` without its stall fields; any other value as it is. */
function withoutStall(row) {
  if (!isObject(row)) { return row; }
  const out = { ...row };
  if (out.stalled === true) { delete out.recovery; }
  for (const key of STALL_KEYS) { delete out[key]; }
  return out;
}

/**
 * amicus_status's payload with the preparation stage. While preparing: a copy with
 * `enginePreparation: PREPARING_TEXT`, and, for a run that started since the preparation began (startedSince), no
 * stall fields, on the run or on any of its `legs`. When failed and a folder is still unprepared (failedLine): a copy
 * with `enginePreparation: <the FAILED or SKIPPED line>`. Otherwise, and for a payload that is not an object, the
 * payload itself. The input is not changed.
 * @param {object} payload
 * @param {{now?: () => number}} [opts] the clock (tests)
 * @returns {object}
 */
function withEnginePreparation(payload, { now = Date.now } = {}) {
  if (!isObject(payload)) { return payload; }
  const stage = ep.preparationState();
  if (stage.state === 'preparing') {
    const quiet = startedSince(payload, stage.since, now());
    const out = quiet ? withoutStall(payload) : { ...payload };
    if (quiet && Array.isArray(out.legs)) { out.legs = out.legs.map(withoutStall); }
    out.enginePreparation = ep.PREPARING_TEXT;
    return out;
  }
  const line = failedLine(stage);
  return line ? { ...payload, enginePreparation: line } : payload;
}

/**
 * The notice for a tool result: PREPARING_NOTICE while preparing; when failed and a folder is still unprepared
 * (failedLine), `Notice: <the failed line>` (its cause is npm's text, so it goes through mcp-agent-doc.js ::
 * agentLine) once per process; otherwise null.
 * @returns {string|null}
 */
function enginePreparationNotice() {
  const stage = ep.preparationState();
  if (stage.state === 'preparing') { return PREPARING_NOTICE; }
  const line = failedNoticeShown ? null : failedLine(stage);
  if (!line) { return null; }
  failedNoticeShown = true;
  return agentLine('Notice:', line);
}

module.exports = { startBackgroundPreparation, withEnginePreparation, enginePreparationNotice };
