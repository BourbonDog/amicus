/**
 * CLI Abort Handler (B21-rest extraction)
 *
 * Split out of src/cli-handlers.js — that file was already near the 300-line
 * size gate and had no headroom for the --json branch added here. Re-exported
 * from src/cli-handlers.js so existing callers/tests are unaffected.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { validateTaskId, safeSessionDir } = require('./utils/validators');
const { failJson, ERROR_CODES } = require('./utils/error-doc');
const { buildAbortResult } = require('./utils/result-schema');

/**
 * A wave's leg dir, or null after naming the leg on stderr when the session door refuses its id (a leg
 * id comes from the wave's metadata.json): one refused leg is skipped, never written, never a crash.
 */
function legDirOrSkip(resolveDir, project, legId) {
  try { return resolveDir(project, legId); } catch (err) {
    process.stderr.write(`Skipped leg ${require('./council/run-text').runText(String(legId))}: ${err.message}\n`);
    return null;
  }
}

/**
 * Council-run abort via the sessions-dir pointer (v4.0 §8). Returns the exit
 * code when the taskId was a council run, or null to fall through to the
 * ordinary session/wave paths.
 */
function tryCouncilAbort(project, taskId, useJson) {
  const { abortCouncilRun } = require('./mcp-council-run');
  const res = abortCouncilRun(project, taskId);
  if (!res) { return null; }
  if (res.alreadyTerminal) {
    if (useJson) {
      console.log(JSON.stringify(buildAbortResult({ scope: 'council-run', taskId, aborted: [] }), null, 2));
    } else {
      console.log(`Council run ${taskId} is not running (status: ${require('./council/run-text').runText(res.status)}).`); // run.json's, for the terminal
    }
    return 0;
  }
  if (useJson) {
    console.log(JSON.stringify(buildAbortResult({ scope: 'council-run', taskId, aborted: [taskId] }), null, 2));
  } else {
    console.log(`Council run ${taskId} marked as aborted (${res.cascaded} running leg(s) aborted).`);
  }
  if (res.pidRefused) { process.stderr.write(require('./utils/abort-coordinator').REFUSED_PID_MESSAGE); }
  if (res.refused) { process.stderr.write(`Skipped, not written: ${res.refused.join('; ')}\n`); }
  return 0;
}

/**
 * Handle 'amicus abort --all --json': mark every running session aborted.
 * @returns {number} exit code (always 0 — even a no-op --all is a success)
 */
function handleAbortAllJson(project) {
  const { enumerateSessions } = require('./sidecar/read');
  const { markAborted } = require('./utils/session-abort');
  const { resolveExistingSessionDir } = require('./session-manager');
  const running = enumerateSessions(project, { status: 'running' });
  const aborted = [];
  for (const s of running) {
    if (markAborted(resolveExistingSessionDir(project, s.id), 'abort --all')) { aborted.push(s.id); }
  }
  console.log(JSON.stringify(buildAbortResult({ scope: 'all', taskId: null, aborted }), null, 2));
  return 0;
}

/**
 * Handle 'amicus abort <taskId> --json' for a single session or a wave.
 * Mirrors the human-mode logic in handleAbort below but emits ONE doc on
 * stdout instead of the multi-line console.log prose; the same waitThenKill
 * fallback still runs, its narration routed to stderr instead of stdout.
 * @returns {Promise<number>} exit code (always 0 for a resolved abort doc/error
 *   doc — both are "the command ran"; ok:false is signaled inside the doc)
 */
async function handleAbortTaskJson(args, taskId) {
  const project = args.cwd || process.cwd();
  const sessionDir = safeSessionDir(project, taskId);
  const metaPath = path.join(sessionDir, 'metadata.json');

  if (!fs.existsSync(metaPath)) {
    const council = tryCouncilAbort(project, taskId, true);
    if (council !== null) { return council; }
    // #281: name an outside run's directory (council/outside-run-hint.js) instead of a bare not-found.
    const hint = require('./council/outside-run-hint').outsideRunHintForId(project, taskId);
    process.exit(failJson(true, { code: ERROR_CODES.BAD_SESSION, message: `Session ${taskId} not found`, hint }));
  }

  let meta;
  try {
    meta = JSON.parse(fs.readFileSync(metaPath, 'utf-8'));
  } catch (_err) {
    process.exit(failJson(true, { code: ERROR_CODES.BAD_SESSION, message: `Session ${taskId} has malformed metadata` }));
  }

  if (meta.status !== 'running') {
    // Not a hard error — the task exists — but nothing was aborted by this call.
    // Scope must reflect the task's own type (wave vs session), not assume
    // 'session' — a terminal wave still has meta.type === 'wave'.
    const scope = meta.type === 'wave' ? 'wave' : 'session';
    console.log(JSON.stringify(buildAbortResult({ scope, taskId, aborted: [] }), null, 2));
    return 0;
  }

  const { markAborted } = require('./utils/session-abort');

  if (meta.type === 'wave') {
    const { resolveExistingSessionDir } = require('./session-manager');
    const aborted = [];
    for (const legId of meta.legs || []) {
      const legDir = legDirOrSkip(resolveExistingSessionDir, project, legId);
      if (!legDir) { continue; }
      try {
        const legMeta = JSON.parse(fs.readFileSync(path.join(legDir, 'metadata.json'), 'utf-8'));
        if (legMeta.status === 'running') {
          if (markAborted(legDir, 'wave abort')) { aborted.push(legId); }
        }
      } catch { /* skip unreadable leg */ }
    }
    // Only report the wave itself as aborted if its own markAborted write
    // succeeded — mirrors the leg gating above and the --all/single-session
    // gating (aborted[] must list ids ACTUALLY marked aborted per
    // buildAbortResult's doc-comment).
    if (markAborted(sessionDir, 'manual abort')) { aborted.unshift(taskId); }
    console.log(JSON.stringify(buildAbortResult({ scope: 'wave', taskId, aborted }), null, 2));
    return 0;
  }

  const wasMarked = markAborted(sessionDir, 'manual abort');

  // Same fallback direct-kill as human mode (see the comment on the
  // equivalent block in handleAbort below) — json mode still needs the
  // process actually signalled, it just can't narrate it on stdout (stdout
  // must carry ONLY the doc). Route the same chatter to stderr instead.
  // A pid read from metadata.json is signalled only when it is a valid target (abort-coordinator.js :: isSignallablePid).
  if (meta.pid && !require('./utils/abort-coordinator').isSignallablePid(meta.pid)) {
    process.stderr.write(require('./utils/abort-coordinator').REFUSED_PID_MESSAGE);
  } else if (meta.pid) {
    const { waitThenKill, abortGraceMs } = require('./utils/abort-coordinator');
    const graceSec = Math.ceil(abortGraceMs() / 1000);
    process.stderr.write(`Waiting up to ${graceSec}s for the session process (pid ${meta.pid}) to exit gracefully...\n`);
    const { killed, exited } = await waitThenKill(meta.pid);
    if (killed.length > 0) {
      process.stderr.write(`Process ${meta.pid} did not exit in time — sent SIGTERM (a hard kill on Windows).\n`);
    } else if (exited.length > 0) {
      process.stderr.write('Process exited cleanly.\n');
    } else {
      process.stderr.write(`Process ${meta.pid} is still running — could not signal it (insufficient permission). It may require manual termination.\n`);
    }
  }

  // aborted[] must list ids ACTUALLY marked aborted (buildAbortResult's doc
  // comment) — gate on markAborted's own return, matching --all/wave-leg gating.
  console.log(JSON.stringify(buildAbortResult({ scope: 'session', taskId, aborted: wasMarked ? [taskId] : [] }), null, 2));
  return 0;
}

/**
 * Handle 'sidecar abort' command
 * Marks a running session as aborted
 * @returns {Promise<number|undefined>} exit code (json mode only; human mode
 *   uses process.exit internally on failure paths and implicitly returns 0)
 */
async function handleAbort(args) {
  const useJson = !!args.json;

  if (args.all) { return require('./utils/fence-memo').withFenceMemo(() => { // one resolver memo: the sessions dir is listed once, not once per session
    const project = args.cwd || process.cwd();
    if (useJson) { return handleAbortAllJson(project); }

    const { enumerateSessions } = require('./sidecar/read');
    const { markAborted } = require('./utils/session-abort');
    const { resolveExistingSessionDir } = require('./session-manager');
    // A session may complete between enumeration and the write (TOCTOU); the
    // window is tiny for a local CLI and markAborted is best-effort, so we count
    // only sessions actually marked aborted.
    const running = enumerateSessions(project, { status: 'running' });
    if (running.length === 0) {
      console.log('No running sessions to abort.');
      return 0;
    }
    let aborted = 0;
    for (const s of running) {
      if (markAborted(resolveExistingSessionDir(project, s.id), 'abort --all')) {
        aborted++;
        console.log(`Aborted ${require('./council/run-text').runText(s.id)}`);
      }
    }
    console.log(`Aborted ${aborted} running session(s).`);
    return 0;
  }); }

  const taskId = args._[1];

  if (!taskId) {
    if (useJson) { process.exit(failJson(true, { code: ERROR_CODES.BAD_SESSION, message: 'Error: task_id is required for abort' })); }
    console.error('Error: task_id is required for abort');
    console.error('Usage: amicus abort <task_id>');
    process.exit(1);
  }

  const taskIdCheck = validateTaskId(taskId);
  if (!taskIdCheck.valid) {
    if (useJson) { process.exit(failJson(true, { code: ERROR_CODES.BAD_SESSION, message: taskIdCheck.error })); }
    console.error(taskIdCheck.error);
    process.exit(1);
  }

  if (useJson) { return await handleAbortTaskJson(args, taskId); }

  const project = args.cwd || process.cwd();
  const sessionDir = safeSessionDir(project, taskId);
  const metaPath = path.join(sessionDir, 'metadata.json');

  if (!fs.existsSync(metaPath)) {
    const council = tryCouncilAbort(project, taskId, false);
    if (council !== null) { return council; }
    console.error(`Session ${taskId} not found`);
    const hint = require('./council/outside-run-hint').outsideRunHintForId(project, taskId);
    if (hint) { console.error(`  → ${hint}`); }
    process.exit(1);
  }

  let meta;
  try {
    meta = JSON.parse(fs.readFileSync(metaPath, 'utf-8'));
  } catch (_err) {
    console.error(`Session ${taskId} has malformed metadata`);
    process.exit(1);
  }
  // Guard against a completed/terminal session: without this, metadata.pid
  // still holds a value forever and `amicus abort <completed-task>` would
  // wait the grace window then TerminateProcess whatever unrelated process
  // now owns that (possibly recycled) pid. Mirrors MCP's amicus_abort guard
  // (src/mcp-server.js) — same wording, no re-mark, no kill.
  if (meta.status !== 'running') {
    console.log(`Session ${taskId} is not running (status: ${require('./council/run-text').runText(meta.status)}).`); // metadata.json's, for the terminal
    return 0;
  }

  const { markAborted } = require('./utils/session-abort');

  // F4: aborting a wave aborts every still-running leg too.
  if (meta.type === 'wave') {
    const { resolveExistingSessionDir } = require('./session-manager');
    let aborted = 0;
    for (const legId of meta.legs || []) {
      const legDir = legDirOrSkip(resolveExistingSessionDir, project, legId);
      if (!legDir) { continue; }
      try {
        const legMeta = JSON.parse(fs.readFileSync(path.join(legDir, 'metadata.json'), 'utf-8'));
        // TOCTOU: a leg may complete between this read and markAborted —
        // best-effort, same contract as abort --all above.
        if (legMeta.status === 'running') {
          if (markAborted(legDir, 'wave abort')) { aborted++; }
        }
      } catch { /* skip unreadable leg */ }
    }
    markAborted(sessionDir, 'manual abort');
    console.log(`Wave ${taskId} marked as aborted (${aborted} running leg(s) aborted).`);
    return 0;
  }

  markAborted(sessionDir, 'manual abort');
  console.log(`Session ${taskId} marked as aborted.`);

  // Phase 3: fallback direct-kill for a session that does not honor the
  // marker. Headless loops poll the marker every ~2s and the interactive
  // abort watch does too, so the normal outcome is a graceful exit during
  // the grace window; only a wedged/legacy process gets SIGTERM. The wait is
  // awaited on purpose — bin/amicus.js arms its force-exit watchdog only
  // after this handler returns.
  // A pid read from metadata.json is signalled only when it is a valid target (abort-coordinator.js :: isSignallablePid).
  if (meta.pid && !require('./utils/abort-coordinator').isSignallablePid(meta.pid)) {
    process.stderr.write(require('./utils/abort-coordinator').REFUSED_PID_MESSAGE);
  } else if (meta.pid) {
    const { waitThenKill, abortGraceMs } = require('./utils/abort-coordinator');
    const graceSec = Math.ceil(abortGraceMs() / 1000);
    console.log(`Waiting up to ${graceSec}s for the session process (pid ${meta.pid}) to exit gracefully...`);
    const { killed, exited } = await waitThenKill(meta.pid);
    if (killed.length > 0) {
      console.log(`Process ${meta.pid} did not exit in time — sent SIGTERM (a hard kill on Windows).`);
    } else if (exited.length > 0) {
      console.log('Process exited cleanly.');
    } else {
      // 3.1 contract: an EPERM-unkillable pid lands in NEITHER array —
      // it is still alive and we could not signal it. Say so honestly.
      console.log(`Process ${meta.pid} is still running — could not signal it (insufficient permission). It may require manual termination.`);
    }
  }
  return 0;
}

module.exports = { handleAbort };
