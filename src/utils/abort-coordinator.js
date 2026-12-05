'use strict';

/**
 * Marker-first abort coordination (Phase 3 abort overhaul).
 *
 * Contract: the caller writes the metadata marker (status='aborted') FIRST,
 * gives the running process a grace window to honor it (the headless loop and
 * the interactive abort watch both poll metadata every ~2s and tear down
 * gracefully — mirror flush, usage persist, server-side abortSession), and
 * only SIGTERMs a process that is STILL alive after the grace window.
 *
 * Windows: process.kill() is TerminateProcess — no handlers run — but libuv
 * job objects kill non-detached children with the parent, so the fallback
 * kill still reaps the tree. The grace window is what keeps the common path
 * graceful.
 */

const { logger } = require('./logger');

/**
 * Grace window before the fallback SIGTERM. Env-overridable (tests).
 * AMICUS_ABORT_GRACE_MS='0' is treated as UNSET and falls back to the 5000ms
 * default — Number.isFinite(0) && 0 > 0 is false, so an explicit "no grace"
 * is not currently expressible via this env var (adjudicated deviation, 3.3).
 */
function abortGraceMs() {
  const n = Number(process.env.AMICUS_ABORT_GRACE_MS);
  return (Number.isFinite(n) && n > 0) ? n : 5000;
}

/**
 * May this pid, read from a FILE, be PROBED (signal 0, which delivers nothing)? Only a safe integer
 * above 1: 0 and negatives address a process GROUP (on POSIX, -1 is every process the user owns), 1
 * is init, and a non-integer is no pid at all. This process and its parent may be probed: a probe of
 * them is harmless and always answers "alive". Every liveness check of a recorded pid uses this;
 * every real signal uses isSignallablePid below. Two rules, two names, so no site picks the wrong one.
 * @param {unknown} pid
 * @returns {boolean}
 */
function isProbeablePid(pid) {
  return Number.isSafeInteger(pid) && pid > 1;
}

/**
 * May this pid be signalled? Only a pid shape that is not this process and not its parent. This removes
 * the -1, 0, group, init, self and junk cases. An abort reaches the helpers below only with a pid from
 * the user-level process record (utils/abort-signal.js), never with one read from a file in the project.
 * @param {unknown} pid
 * @returns {boolean}
 */
function isSignallablePid(pid) {
  return isProbeablePid(pid) && pid !== process.pid && pid !== process.ppid;
}

/**
 * @returns {boolean} true when a process with this pid exists. EPERM means
 * the pid exists but the caller lacks permission to signal it — that's
 * ALIVE, not dead; only ESRCH (and other non-EPERM errors) mean dead.
 */
function isAlive(pid, kill = process.kill.bind(process)) {
  if (!isProbeablePid(pid)) { return false; }
  try {
    kill(pid, 0);
    return true;
  } catch (err) {
    return err && err.code === 'EPERM' ? true : false;
  }
}

/** SIGTERM a pid, swallowing ESRCH. @returns {boolean} signal was sent */
function killPidBestEffort(pid, kill = process.kill.bind(process)) {
  if (!isSignallablePid(pid)) { return false; }
  try { kill(pid, 'SIGTERM'); return true; } catch (err) {
    if (err.code !== 'ESRCH') {
      logger.warn('Failed to kill process', { pid, error: err.message });
    }
    return false;
  }
}

/** SIGKILL a pid, swallowing ESRCH. @returns {boolean} signal was sent */
function killPidHard(pid, kill = process.kill.bind(process)) {
  if (!isSignallablePid(pid)) { return false; }
  try { kill(pid, 'SIGKILL'); return true; } catch (err) {
    if (err.code !== 'ESRCH') {
      logger.warn('Failed to force-kill process', { pid, error: err.message });
    }
    return false;
  }
}

/**
 * Wait up to graceMs for the pids to exit on their own (marker-honoring
 * teardown), then SIGTERM any survivor. Early-exits as soon as every target
 * is gone, so a process that honors the marker in ~2s never sees a signal.
 *
 * Opt-in escalation (B06): pass `escalate` to additionally wait up to
 * `escalate.killGraceMs` after the SIGTERM for the survivor(s) to exit, then
 * SIGKILL anyone still alive. Same REF'd poll cadence (`pollMs`) as the TERM
 * tier. A pid that was already dead at entry, or that exits during the TERM
 * grace window, is never escalated — escalation only applies to the set that
 * was actually SIGTERM'd and remained alive.
 *
 * NOTE: the poll timer is deliberately REF'D. The CLI awaits this call and
 * must stay alive through the grace window; callers that must not block
 * (MCP handler) fire-and-forget the returned promise instead.
 *
 * @param {number|null|Array<number|null>} pids
 * `verify` (abort-signal.js :: stopPlanned): called with each pid immediately before its SIGTERM and its
 * SIGKILL; a pid it does not confirm is not signalled and is listed in `refused`.
 *
 * @param {number|null|Array<number|null>} pids
 * @param {{graceMs?:number, pollMs?:number, escalate?:{killGraceMs?:number}, verify?:(pid:number)=>boolean, deps?:{kill?:Function, sleep?:Function}}} [opts]
 * @returns {Promise<{killed:number[], exited:number[], escalated?:number[], refused?:number[]}>}
 */
async function waitThenKill(pids, opts = {}) {
  const graceMs = opts.graceMs !== undefined ? opts.graceMs : abortGraceMs();
  const pollMs = opts.pollMs || 250;
  const deps = opts.deps || {};
  const kill = deps.kill || process.kill.bind(process);
  const sleep = deps.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));

  const targets = [...new Set((Array.isArray(pids) ? pids : [pids]).filter(isSignallablePid))];
  const deadline = Date.now() + graceMs;
  let remaining = targets.filter((pid) => isAlive(pid, kill));
  while (remaining.length > 0 && Date.now() < deadline) {
    await sleep(pollMs);
    remaining = remaining.filter((pid) => isAlive(pid, kill));
  }
  const verify = opts.verify || (() => true); const refused = [];
  const confirmed = (pid) => { if (verify(pid)) { return true; } refused.push(pid); return false; };
  const killed = remaining.filter((pid) => confirmed(pid) && killPidBestEffort(pid, kill));
  const exited = targets.filter((pid) => !remaining.includes(pid));

  let escalated = [];
  if (opts.escalate && killed.length > 0) {
    const killGraceMs = opts.escalate.killGraceMs !== undefined ? opts.escalate.killGraceMs : 2000;
    const killDeadline = Date.now() + killGraceMs;
    let stillAlive = killed.filter((pid) => isAlive(pid, kill));
    while (stillAlive.length > 0 && Date.now() < killDeadline) {
      await sleep(pollMs);
      stillAlive = stillAlive.filter((pid) => isAlive(pid, kill));
    }
    // Anyone SIGTERM'd that isn't in the final stillAlive set exited on its
    // own during the kill-grace window; anyone left gets SIGKILL'd here.
    escalated = stillAlive.filter((pid) => confirmed(pid) && killPidHard(pid, kill));
    for (const pid of killed) { exited.push(pid); }
  }

  return { killed, exited, ...(opts.escalate ? { escalated } : {}), ...(opts.verify ? { refused } : {}) };
}

/**
 * Check if a session's Node/Go process pair is alive. Thin wrapper over
 * isAlive — kept here (not sidecar/session-utils.js) so both liveness
 * checks share one EPERM-aware classification. session-utils.js re-exports
 * this for backward-compatible imports.
 * @param {Object} metadata - Session metadata with pid and goPid
 * @returns {'alive'|'server-dead'|'dead'}
 */
function checkSessionLiveness(metadata) {
  if (!metadata) { return 'dead'; }
  const nodeAlive = isAlive(metadata.pid);
  const goAlive = isAlive(metadata.goPid);

  if (nodeAlive && goAlive) { return 'alive'; }
  if (nodeAlive && !goAlive) { return 'server-dead'; }
  return 'dead';
}

module.exports = {
  abortGraceMs, isAlive, killPidBestEffort, killPidHard, waitThenKill, checkSessionLiveness,
  isProbeablePid, isSignallablePid,
};
