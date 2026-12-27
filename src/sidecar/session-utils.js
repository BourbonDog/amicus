/**
 * Sidecar Session Utilities - Shared functionality for session management
 * Consolidates duplicated code from start.js, resume.js, continue.js
 */

const path = require('path');

const { detectConflicts, formatConflictWarning } = require('../conflict');
const { logger } = require('../utils/logger');
const { fenceSidecarOutput } = require('../utils/untrusted-fence');
const { writeFileAtomic } = require('../utils/atomic-write');
const { writeSessionFile } = require('../utils/run-file-write'); // refuses a link at the file
const { isBackstopRecord } = require('../utils/no-output-backstop'); // #251 item 1
const { isLateError, lateErrorNote, lateErrorText } = require('../utils/late-error'); // N-01: the rider's predicate, its one note and its sanitizer
const { promotedFacts, reasoningOnlyAnswerNote } = require('../council/promoted'); // #257 R1: the one note, from its one home (a leaf)
// isProcessAlive/checkSessionLiveness live in utils/abort-coordinator.js
// (shared EPERM-aware liveness classification with isAlive); re-exported
// below for backward-compatible imports.
const { isAlive: isProcessAlive, checkSessionLiveness } = require('../utils/abort-coordinator');
const {
  getSessionDir,
  resolveExistingSessionDir
} = require('../session-manager');

// HEARTBEAT_INTERVAL + createHeartbeat live in ./heartbeat (size-gate split:
// this file was already at the 300-line ceiling — spec 2026-09-11 §4 PR 2).
// Re-exported below so no caller changes.
const { HEARTBEAT_INTERVAL, createHeartbeat } = require('./heartbeat');

/** Session path utilities - eliminates magic strings across modules */
const SessionPaths = {
  /** The sessions dir, through its door (session-manager.js :: resolveSessionsPath); throws when refused. No production caller. */
  rootDir(project) {
    const r = require('../session-manager').resolveSessionsPath(project);
    if (!r.ok) { throw new Error(r.message); }
    return r.physical;
  },

  /** Get canonical session directory for a specific task — used for WRITES. */
  sessionDir(project, taskId) {
    return getSessionDir(project, taskId);
  },

  /**
   * Resolve an EXISTING session directory for READS. Use this when
   * resuming/continuing an existing session.
   */
  resolveSessionDir(project, taskId) {
    return resolveExistingSessionDir(project, taskId);
  },

  /** Get metadata.json path */
  metadataFile(sessionDir) {
    return path.join(sessionDir, 'metadata.json');
  },

  /** Get conversation.jsonl path */
  conversationFile(sessionDir) {
    return path.join(sessionDir, 'conversation.jsonl');
  },

  /** Get summary.md path */
  summaryFile(sessionDir) {
    return path.join(sessionDir, 'summary.md');
  },

  /** Get initial_context.md path */
  contextFile(sessionDir) {
    return path.join(sessionDir, 'initial_context.md');
  }
};

/** Save system prompt and user message to initial_context.md */
function saveInitialContext(sessionDir, systemPrompt, userMessage) {
  const content = `# System Prompt\n\n${systemPrompt}\n\n# User Message (Task)\n\n${userMessage}`;
  writeSessionFile(SessionPaths.contextFile(sessionDir), content, { mode: 0o600 });
}

/** Finalize session - detect conflicts, save summary, update metadata. opts.finish (#218 PR 3) stamps metadata.finish when set and REMOVES a prior one otherwise; opts.variant / opts.variantUnverified (#218 PR 4), opts.backstop (#251 item 1, validated by isBackstopRecord) and opts.promoted (#257 — the literal `true` stamps metadata.promoted, anything else deletes a prior one) follow the same rule — a resumed run reuses the same metadata and must not inherit the last attempt's finish (council #232 r1 B1). */
function finalizeSession(sessionDir, summary, project, metadata, opts = {}) {
  const metaPath = SessionPaths.metadataFile(sessionDir);

  // Detect file conflicts
  const conflicts = detectConflicts(
    { written: metadata.filesWritten },
    project,
    new Date(metadata.createdAt)
  );

  if (conflicts.length > 0) {
    const conflictWarning = formatConflictWarning(conflicts);
    if (opts.quietStdout) {
      // JSON mode: stdout must stay pure JSON (F4) — warn on stderr instead.
      process.stderr.write(`\n${conflictWarning}\n`);
    } else {
      console.log(`\n${conflictWarning}\n`);
    }
    metadata.conflicts = conflicts;
  }

  // Save summary
  writeSessionFile(SessionPaths.summaryFile(sessionDir), summary, { mode: 0o600 });

  // Update metadata to the resolved terminal status. Callers that know the
  // terminal state (CLI start.js, shared-server finalizeHeadlessResult) pass it
  // explicitly via opts.status — that always wins, so they are never
  // re-classified. Defense-in-depth (#36): when NO status is supplied, an empty
  // summary must never silently default to 'complete' — that hid errored/empty
  // shared-server runs behind a 0-byte summary and a false success.
  const hasSummary = typeof summary === 'string' && summary.trim().length > 0;
  if (typeof opts.finish === 'string') { metadata.finish = opts.finish; } else { delete metadata.finish; }
  // #218 PR 4: the effort level SENT and whether the engine's catalogue knew the model — the same emit-when-set / delete-when-absent rule as finish. Named mutants "SOLOVARIANTDROPPED" / "STALEVARIANT" (tests/sidecar/session-utils.test.js).
  if (typeof opts.variant === 'string') { metadata.variant = opts.variant; } else { delete metadata.variant; }
  if (opts.variantUnverified === true) { metadata.variantUnverified = true; } else { delete metadata.variantUnverified; }
  if (isBackstopRecord(opts.backstop)) { metadata.backstop = opts.backstop; } else { delete metadata.backstop; } // #251 item 1: same rule as finish; this is the path a leg the extension SAVED takes (named mutants "SOLOBACKSTOPDROPPED" / "STALEBACKSTOP", tests/sidecar/session-utils.test.js)
  if (isLateError(opts.lateError)) { metadata.lateError = opts.lateError; } else { delete metadata.lateError; } // N-01: emit-when-set / delete-when-absent, like finish (named mutants "SOLOLATEDROPPED" / "STALELATE", tests/late-error-solo.test.js)
  if (opts.promoted === true) { metadata.promoted = true; } else { delete metadata.promoted; } // #257: emit-when-true / delete-when-absent, like finish (named mutants "SOLOPROMOTEDDROPPED" / "STALEPROMOTED", tests/sidecar/session-utils.test.js)
  metadata.status = opts.status || (hasSummary ? 'complete' : 'error');
  metadata.completedAt = new Date().toISOString();
  writeFileAtomic(metaPath, JSON.stringify(metadata, null, 2), { mode: 0o600 });

  logger.info('Session finalized', { taskId: metadata.taskId, status: metadata.status });
}

/**
 * The stderr notes that follow a solo run's printed answer, one string per note, in print
 * order (#257 R1, owner decision 2026-12-03). The first is the reasoning-only note
 * (council/promoted.js :: reasoningOnlyAnswerNote), printed exactly when metadata.json
 * records `promoted: true` — a promoted result whose terminal status is not 'error'
 * (session-finalize.js :: resolveTerminalState; no error branch stamps the fact). The second
 * (N-01, owner decision 2026-12-03) is the late-error note (utils/late-error.js :: lateErrorNote),
 * printed when the result carries `lateError` and its status is not 'error'; it follows the first
 * when both apply. A run that ended 'error' gets one note instead, why it failed (#372), its reason
 * redacted and collapsed like a late error. outputSummary prints whatever this returns.
 * @param {object|null|undefined} result the run's runHeadless / runInteractive result
 * @returns {string[]}
 */
function soloNotes(result) {
  const { resolveTerminalState } = require('./session-finalize'); // lazy, as start.js does: session-finalize lazily requires this file
  if (resolveTerminalState(result).status === 'error') {
    return result && result.error ? [`Note: the run failed: ${lateErrorText(result.error)}`] : [];
  }
  // N-01 (owner decision 2026-12-03): the late-error note prints AFTER the reasoning-only note
  // when both apply (named mutant "NOTEORDERSWAPPED", tests/late-error-solo.test.js).
  return [reasoningOnlyAnswerNote(promotedFacts(result)), lateErrorNote(result.lateError)].filter(Boolean);
}

/**
 * Output the foreground summary echo to stdout, fenced as untrusted model
 * prose (B03), then each of soloNotes(result) on STDERR, so stdout stays the
 * model's text. Shared seam for start.js/continue.js/resume.js's non-JSON
 * foreground path — fencing and notes here cover all three callers at once.
 * A `--json` run never calls this: its document carries `promoted: true` and `lateError` as data.
 * The text goes through the terminal pass `amicus read` uses (council/run-text.js :: runTextBlock).
 */
function outputSummary(summary, result) {
  console.log(fenceSidecarOutput(require('../council/run-text').runTextBlock(summary)));
  for (const note of soloNotes(result)) { process.stderr.write(`${note}\n`); }
}

/**
 * Start OpenCode server, wait for health, return client+server.
 * Shared by headless and interactive modes.
 *
 * @param {object} [mcpConfig] - Optional MCP server configuration
 * @param {object} [options] - Additional server options
 * @param {string} [options.client] - Client type (e.g. 'cowork', 'code-local')
 * @param {string} [options.systemPrompt] - System prompt to set on agent config (hidden from UI)
 * @param {string} [options.agentName] - Agent to set systemPrompt on (default: 'chat')
 * @param {Object<string, object>} [options.agents] - Extra agents to register (council seat agents)
 * @param {Object<string, string>} [options.webSearchVars] - The search variables a council run settled for them (#376)
 * @param {string[]} [options.models] - Resolved executable id(s) actually launched on this
 *   server (#61 Task 4.6/7.3 sole-input invariant) — a multi-model shared server (fanout)
 *   has no single default `config.model`, so this registers ALL of them in provider.models
 *   instead. Additive alongside the single-model `options.model` path used by owned-server
 *   callers (start/continue); see opencode-client.js's buildServerOptions.
 * @param {number} [options.retryDelayMs] - Test seam: collapse the lock-race backoff.
 * @returns {Promise<{client: object, server: object}>}
 * @throws {Error} If server fails to start or health check fails
 */
async function startOpenCodeServer(mcpConfig, options = {}) {
  const { checkHealth, startServer } = require('../opencode-client');
  const { ensureNodeModulesBinInPath } = require('../utils/path-setup');
  const { ensurePortAvailable, retryOnLockRace } = require('../utils/server-setup');
  const { waitForServer } = require('../headless');

  ensureNodeModulesBinInPath();

  // Use specified port, or 0 to let the OS auto-assign (enables parallel sessions)
  const port = options.port || 0;
  if (port > 0) {
    ensurePortAvailable(port);
  }

  const serverOptions = { port };
  if (mcpConfig) { serverOptions.mcp = mcpConfig; }
  if (options.client) { serverOptions.client = options.client; }
  if (options.models) { serverOptions.models = options.models; }
  if (options.systemPrompt) { serverOptions.systemPrompt = options.systemPrompt; }
  if (options.agentName) { serverOptions.agentName = options.agentName; }
  // Spec 2026-09-11 §4: the council's two agents ride into buildServerOptions.
  if (options.agents) { serverOptions.agents = options.agents; }
  if (options.webSearchVars) { serverOptions.webSearchVars = options.webSearchVars; } // an empty set counts: startServer then reads no setting
  // #309: the length retry starts its engine at a larger explicit output budget.
  // Named mutant "BUDGETALWAYS": drop the undefined guard - the key is then always present (tests/sidecar/session-utils.test.js).
  if (options.outputBudget !== undefined) { serverOptions.outputBudget = options.outputBudget; }
  // Issue 364 step 1: null starts the engine on the shared database file (an interactive resume of a session
  // made before isolation; utils/engine-db.js). Omitted, startServer uses amicus's own file.
  if (options.engineDb !== undefined) { serverOptions.engineDb = options.engineDb; }
  // Explicit per-call override only. Unset is the normal case and is correct:
  // buildServerOptions resolves AMICUS_SERVER_START_TIMEOUT_MS / the platform
  // default downstream, so forwarding `undefined` here would change nothing.
  if (options.timeout !== undefined) { serverOptions.timeout = options.timeout; }

  // v4.4.1 Task 0.5: a LOCK-CLASS start failure is retried (5 attempts,
  // 250/500/1000/2000ms — widened from 3/750ms by Step 10.5, see server-setup).
  // The per-run shared server removes the races a single amicus process creates;
  // this covers the ones it cannot — two amicus processes, or a CLI run beside a
  // live MCP server, sharing one OpenCode SQLite database. Nothing else retries:
  // see isLockClassStartFailure in ../utils/server-setup.
  return retryOnLockRace(async () => {
    const { client, server } = await startServer(serverOptions);
    logger.debug('OpenCode server started', { url: server.url });

    const ready = await waitForServer(client, checkHealth);
    if (!ready) {
      // Fire-and-forget: today close() is sync (Promise.resolve wraps a
      // non-promise harmlessly); once close() becomes async (bounded
      // kill-escalation poll) this guard prevents an unhandled rejection
      // from racing the throw below.
      Promise.resolve(server.close()).catch(() => {});
      throw new Error('OpenCode server failed to become ready');
    }

    return { client, server };
  }, { retryDelayMs: options.retryDelayMs });
}

module.exports = {
  HEARTBEAT_INTERVAL,
  SessionPaths,
  saveInitialContext,
  finalizeSession,
  outputSummary,
  soloNotes,
  createHeartbeat,
  startOpenCodeServer,
  isProcessAlive,
  checkSessionLiveness
};
