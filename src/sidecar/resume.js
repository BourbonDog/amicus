/**
 * Sidecar Resume Operations - Handles resuming previous sidecar sessions
 * Spec Reference: §4.3, §8.3
 */

const fs = require('fs');

const { writeFileAtomic } = require('../utils/atomic-write');
const { runInteractive, buildMcpConfig } = require('./start');
const {
  SessionPaths,
  finalizeSession,
  outputSummary,
  createHeartbeat,
  checkSessionLiveness
} = require('./session-utils');
const { acquireLock, releaseLock } = require('../utils/session-lock');
const { noticeDroppedLevel } = require('./reopen-notices');
const { RESUME_HEADING, formatForResume, capConversation } = require('./session-conversation');
const { runHeadless } = require('../headless');
const { extractNonceFromText, generateFoldNonce, stripFoldMarkers } = require('../utils/fold-marker');
const { logger } = require('../utils/logger');

/** Load session metadata from session directory */
function loadSessionMetadata(sessionDir) {
  const metaPath = SessionPaths.metadataFile(sessionDir);
  const text = require('../utils/run-file-read').readSessionFileIfPresent(metaPath); // null: missing, or a link
  if (text === null) {
    throw new Error(`Session metadata not found: ${metaPath}`);
  }
  return JSON.parse(text);
}

/** Load initial context (system prompt) from session */
function loadInitialContext(sessionDir) {
  const contextPath = SessionPaths.contextFile(sessionDir);
  return require('../utils/run-file-read').readSessionFileIfPresent(contextPath) || ''; // a link reads as missing
}

/** Check for file drift - files that were read may have changed */
function checkFileDrift(metadata, project) {
  const filesRead = metadata.filesRead || [];
  // council #235 r5 (J2/A4): the previous attempt's terminal timestamps are all deleted on every running write (updateSessionStatus below), so this — their one legitimate reader — falls back through them. `abortedAt` is a terminal stamp of that attempt and later than its start, so it is read first (wave 6 repair); `resumedAt` is when a crashed attempt STARTED, strictly more accurate than the previous attempt's completion. Named mutants "DRIFTNORESUMEDAT" / "DRIFTNOABORTEDAT": drop either middle term.
  const lastActivity = metadata.completedAt || metadata.abortedAt || metadata.resumedAt || metadata.createdAt;
  const lastActivityTime = new Date(lastActivity).getTime();
  const changedFiles = [];

  for (const file of filesRead) {
    // A recorded entry: looked at only where the resolver reaches it inside the project (path-fence.js :: resolveInProject).
    const r = require('../utils/path-fence').resolveInProject(project, file);
    if (r.ok && r.exists) {
      const stat = fs.statSync(r.physical);
      if (stat.mtimeMs > lastActivityTime) {
        changedFiles.push(file);
      }
    }
  }

  return { hasChanges: changedFiles.length > 0, changedFiles, lastActivityTime };
}

// buildDriftWarning lives in ./resume-drift (size gate); re-exported below.
const { buildDriftWarning } = require('./resume-drift');

/** Build user message for headless resume, including conversation history */
function buildResumeUserMessage(briefing, conversation) {
  const parts = [];

  if (conversation) {
    parts.push(RESUME_HEADING);
    // v4.0 §9: the replay used to carry the previous turn's valid nonced
    // [SIDECAR_FOLD:<nonce>] marker verbatim (BACKLOG "Resume nonce-echo
    // hazard"). A resume reuses the original nonce (resumeSidecar below), so a
    // stale marker the model repeats would fold the new run at once — strip
    // every marker line before embedding, and before the cap, which could
    // otherwise cut a marker in half and hide it.
    parts.push(capConversation(stripFoldMarkers(conversation)));
    parts.push('\n---\n');
    parts.push('## RESUME\n');
    parts.push('You are resuming a previous session. Continue from where you left off.');
  }

  if (briefing) {
    if (parts.length === 0) {
      parts.push(briefing);
    } else {
      parts.push(`\nOriginal task: ${briefing}`);
    }
  }

  return parts.join('\n');
}

/** Update session metadata status */
function updateSessionStatus(sessionDir, status) {
  const metaPath = SessionPaths.metadataFile(sessionDir);
  const meta = JSON.parse(require('../utils/run-file-read').readSessionFile(metaPath));
  meta.status = status;
  if (status === 'running') {
    meta.resumedAt = new Date().toISOString();
    meta.pid = process.pid; // this process is the session's now (it records itself: utils/process-record.js)
    // #218 PR 4 whole-branch review (REC-3): the per-attempt fields are this attempt's to stamp
    // — an abort or crash of the resumed run must not ship the previous attempt's as its own
    // (the terminal writers preserve every key they do not set). Named mutant
    // "RESUMESTALEVARIANT" (tests/sidecar/resume.test.js): drop the first three of the FIVE deletes below; "RESUMESTALEBACKSTOP" (#251 item 1, same file): drop the fourth; "RESUMESTALEPROMOTED" (#257, same file): drop the fifth.
    // council #235 r5 (J2/A4): `reason` and the terminal timestamps are stamped ONLY by a terminal writer, so an attempt that never reaches one must not inherit the previous attempt's — a resume that crashes mid-attempt used to leave `status: 'running'` beside the last failure's reason and completion time, and both are read (src/utils/result-schema.js reports `metadata.reason` for every non-complete status and `completedAt || abortedAt` as the end; the MCP server prints the reason and adds `crashedAt` to that chain). ALL THREE timestamps go (wave 6 repair): `abortedAt` is the one an `amicus abort` writes and `completedAt` is never written on that path, so clearing only `completedAt` left the defect live on the commonest precursor to a resume — and, for an attempt that stamped both, made the reported end fall through to the OLDER one. Named mutants "RESUMESTALEREASON" (drop `reason`/`completedAt`) and "RESUMESTALEABORTEDAT" (drop `abortedAt`/`crashedAt`).
    delete meta.finish; delete meta.variant; delete meta.variantUnverified; delete meta.backstop; delete meta.promoted; delete meta.lateError; delete meta.sources;
    delete meta.reason; delete meta.completedAt; delete meta.abortedAt; delete meta.crashedAt;
  }
  writeFileAtomic(metaPath, JSON.stringify(meta, null, 2));
  return meta;
}

/**
 * Resume a previous sidecar session - Spec Reference: §4.3, §8.3
 * @returns {Promise<number>} process exit code
 */
async function resumeSidecar(options) {
  const {
    taskId, project = process.cwd(), headless = false, timeout = 15,
    mcp, mcpConfig, client, noMcp, excludeMcp, json = false
  } = options;

  // Resume operates on an EXISTING session — resolve dual-dir (amicus, then legacy).
  const sessionDir = SessionPaths.resolveSessionDir(project, taskId);
  if (!fs.existsSync(sessionDir)) {
    throw new Error(`Session ${taskId} not found`);
  }

  // Load previous session data
  const metadata = loadSessionMetadata(sessionDir);
  noticeDroppedLevel(metadata, { taskId, kind: 'resume' }); // council #235 r5 (J1/A3): this leg sends no variant and `resume` rejects --thinking, so a session started with a level silently degrades to the provider's default — the very degrade this release cites against 4.9.3. Inheritance stays filed, not built; the silence does not. Named mutant "RESUMELEVELSILENT" (tests/sidecar/reopen-thinking-notice.test.js).
  const systemPrompt = loadInitialContext(sessionDir);

  // Dead-process detection: log if the previous process is no longer alive
  const liveness = checkSessionLiveness(metadata);
  if (liveness !== 'alive') {
    logger.info('Session process is dead, restoring from disk', {
      taskId, liveness, pid: metadata.pid,
    });
  }

  // Acquire lock to prevent concurrent resume operations
  acquireLock(sessionDir, headless ? 'headless' : 'interactive');

  let heartbeat;
  try {
    const mcpServers = buildMcpConfig({ mcp, mcpConfig, clientType: client, noMcp, excludeMcp });
    logger.info('Resuming session', { taskId, model: metadata.model, briefing: metadata.briefing });
    // Inherited model: advisory only (F5) — never block reopening a session.
    const { warnIfNotInCatalog } = require('../utils/model-validator');
    await warnIfNotInCatalog(metadata.model);

    // Check for file drift
    const drift = checkFileDrift(metadata, project);
    let resumePrompt = systemPrompt;

    if (drift.hasChanges) {
      const driftWarning = buildDriftWarning(drift.changedFiles, drift.lastActivityTime);
      resumePrompt = systemPrompt + '\n' + driftWarning;
      logger.warn('Files changed since last activity', { taskId, changedFileCount: drift.changedFiles.length });
    }

    // 15b.3: resume re-sends the ORIGINAL prompt text verbatim (unlike
    // continue, which builds a fresh one) — that prompt already instructed
    // the model with the nonce baked in at the initial start/continue time.
    // Recover it from the saved text so the detector agrees with what the
    // model was actually told. A session saved before 15b.3 shipped (or any
    // prompt that somehow lost its marker instruction) has no nonce to
    // recover — generate a fresh one so resume still gets nonce protection,
    // even though the OLD prompt text won't mention it (that just means this
    // resumed run can only complete via a non-fold-marker path, same as any
    // other run whose prompt and detector nonce happen to mismatch).
    const foldNonce = extractNonceFromText(systemPrompt) || generateFoldNonce();

    // Update metadata (get updated metadata with resumedAt)
    const updatedMetadata = updateSessionStatus(sessionDir, 'running');
    // This process is the session's now: it records itself (utils/process-record.js; as `resume` while the original is still alive), so
    // an abort signals it, never the pid an earlier attempt left in metadata.json.
    require('../utils/process-record').recordResume(taskId, require('../utils/session-path').sessionOwnerProject(project, taskId));

    // Start heartbeat
    heartbeat = createHeartbeat();

    let summary;
    let result;
    const effectiveAgent = metadata.agent || 'Build';

    // Load conversation for both paths (interactive already did this, headless didn't)
    const conversationPath = SessionPaths.conversationFile(sessionDir);
    const existingConversation = require('../utils/run-file-read').readSessionFileIfPresent(conversationPath) || ''; // a link reads as missing

    if (headless) {
      const userMessage = buildResumeUserMessage(metadata.briefing || '', formatForResume(existingConversation));
      try {
        result = await runHeadless(
          metadata.model, resumePrompt, userMessage,
          taskId, project, timeout * 60 * 1000, effectiveAgent, {
            mcp: mcpServers, nonce: foldNonce,
            userLogEntry: 'Session resumed: the model was asked to continue from where it left off.',
          }
        );
      } catch (err) {
        if (!json) { throw err; }
        // --json contract: stdout must always carry a parseable run doc,
        // even when the engine throws rather than returning {error}.
        result = { summary: '', completed: false, timedOut: false, aborted: false, error: err.message, taskId };
      }
      summary = result.summary || '## Sidecar Results: No Output\n\nResumed session completed without summary.';

      if (result.timedOut) { logger.warn('Resume task timed out', { taskId }); }
      if (result.error) { logger.error('Resume task error', { taskId, error: result.error }); }
    } else {
      logger.info('Launching interactive resume', { taskId, model: metadata.model });
      // Issue 364 step 1: the engine opens the database file this session was made in; one made before isolation
      // (an engine session, no `engineDb` recorded) reconnects on the shared file.
      const engineDbLib = require('../utils/engine-db');
      const engineDb = engineDbLib.engineDbForResume(metadata);

      result = await runInteractive(
        metadata.model, resumePrompt, metadata.briefing || '',
        taskId, project,
        {
          agent: effectiveAgent,
          isResume: true,
          conversation: existingConversation,
          opencodeSessionId: metadata.opencodeSessionId,
          engineDb,
          earlierSpend: require('./reopen-spend').earlierSpend(metadata), // `metadata`: as it was before this resume wrote `running`
          mcp: mcpServers,
          foldNonce
        }
      );
      // A pre-isolation session whose shared file the engine cannot open: say so, and what still works (council PR 365 C2).
      result = engineDbLib.explainSharedFileResumeFailure(engineDb, result, taskId);
      summary = result.summary || '';
      if (result.error) { logger.error('Interactive resume error', { taskId, error: result.error }); }
    }

    // Output summary (human mode only — json mode keeps stdout to the doc below)
    if (!json) { outputSummary(summary, result); }

    // Map the run result to the canonical terminal status + exit code —
    // mirrors start.js. Explicit status preserves the interactive
    // empty-summary carve-out (the #36 guard never re-classifies it).
    const { resolveTerminalState, stampBackstop } = require('./session-finalize');
    const terminal = resolveTerminalState(result);
    const metaPath = SessionPaths.metadataFile(sessionDir);
    // An in-server start that ended meanwhile wrote its usage: not to be overwritten below. A failed read keeps the usage loaded at the start, never costs this run's answer.
    try { const { usage: recorded } = loadSessionMetadata(sessionDir); if (recorded) { updatedMetadata.usage = recorded; } }
    catch (err) { logger.error('Session metadata not re-read: a cost recorded meanwhile may be missing from it', { taskId, error: err.message }); }
    if (terminal.status === 'error') {
      updatedMetadata.status = 'error';
      updatedMetadata.reason = (result && result.error) ? String(result.error) : 'Incomplete';
      if (result && typeof result.finish === 'string') { updatedMetadata.finish = result.finish; } else { delete updatedMetadata.finish; } // #218 PR 3: emit-when-set; a stale one is removed (council #232 r1 B1)
      if (result && typeof result.variant === 'string') { updatedMetadata.variant = result.variant; } else { delete updatedMetadata.variant; } // #218 PR 4: same rule as finish (named mutant "RESUMEERRORNOVARIANT", tests/continue-resume-spend.test.js)
      if (result && result.variantUnverified === true) { updatedMetadata.variantUnverified = true; } else { delete updatedMetadata.variantUnverified; }
      stampBackstop(updatedMetadata, result); // #251 item 1 (named mutant "RESUMEERRORNOBACKSTOP", tests/continue-resume-spend.test.js)
      updatedMetadata.completedAt = new Date().toISOString();
      writeFileAtomic(metaPath, JSON.stringify(updatedMetadata, null, 2), { mode: 0o600 });
      logger.error('Resume completed with error', { taskId, error: updatedMetadata.reason });
    } else {
      finalizeSession(sessionDir, summary, project, updatedMetadata, { quietStdout: json, status: terminal.status, finish: result && result.finish, variant: result && result.variant, variantUnverified: result && result.variantUnverified, backstop: result && result.backstop, promoted: result && result.promoted, lateError: result && result.lateError }); // named mutants "RESUMEVARIANTDROPPED" (tests/continue-resume-spend.test.js) and "RESUMEPROMOTEDDROPPED" (#257, same file)
    }
    // v4.3: attribute resume spend (C9/E4). Reload metadata, write usage + append
    // a ledger row (status: statusFromResult, matching start.js — not terminal.status).
    {
      const { finalizeSpendForReopen } = require('./reopen-spend');
      const { statusFromResult } = require('../utils/result-schema');
      const reloaded = JSON.parse(require('../utils/run-file-read').readSessionFile(metaPath));
      const { usage } = finalizeSpendForReopen({
        taskId, model: metadata.model, mode: headless ? 'headless' : 'interactive',
        op: 'resume', result, status: statusFromResult(result), project, metadata: reloaded,
      });
      if (usage) { writeFileAtomic(metaPath, JSON.stringify(reloaded, null, 2), { mode: 0o600 }); }
    }

    if (json) {
      const { buildRunResult } = require('../utils/result-schema');
      const finalMeta = JSON.parse(require('../utils/run-file-read').readSessionFile(metaPath));
      const doc = buildRunResult({ taskId, metadata: finalMeta, result, summary, sessionDir });
      console.log(JSON.stringify(require('../utils/process-notices').withProcessNotices(doc), null, 2));
    }

    return terminal.exitCode; // finally below still releases the lock first
  } finally {
    if (heartbeat) { heartbeat.stop(); }
    releaseLock(sessionDir);
  }
}

module.exports = {
  loadSessionMetadata,
  loadInitialContext,
  checkFileDrift,
  buildDriftWarning,
  buildResumeUserMessage,
  updateSessionStatus,
  resumeSidecar
};
