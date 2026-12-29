/** @module mcp-server — Amicus MCP Server (stdio transport) */
const fs = require('fs');
const path = require('path');
const { writeFileAtomic } = require('./utils/atomic-write');
const { spawn } = require('child_process');
const { getTools, getGuideText } = require('./mcp-tools');
const { logger } = require('./utils/logger');
const { safeSessionDir } = require('./utils/validators');
const { getSessionDir, sessionsRootIfSafe } = require('./session-manager');
const { isAlive, isProbeablePid } = require('./utils/abort-coordinator');
const { acquireLock, releaseLock, isHeldHere } = require('./utils/session-lock');
const { readProgress, isStalled } = require('./sidecar/progress');
const { deriveStage, sanitizePreview } = require('./sidecar/progress-fields');
const { SharedServerManager } = require('./utils/shared-server');
const { durationBetween } = require('./utils/result-schema');
const { canonicalProjectPath } = require('./utils/project-path');
const { isPathInside, passesPathTextRule } = require('./project-root-allowlist');
const { recordSession } = require('./utils/session-index');
const { RUNNING_VERSION, versionWarning } = require('./utils/version-info');
const { runWait, registerInProcessRun, settleInProcessRun } = require('./mcp-wait');
const { validateOnComplete, requestMcpNotify } = require('./mcp-notify');
const { detectClient } = require('./utils/client-detect');
const { fenceSidecarOutput } = require('./utils/untrusted-fence');
const { SAVED_TEXT_NOTE } = require('./utils/late-error');
const { sliceForRead } = require('./utils/read-slice');
const { buildChildArgv, judgeChildArgv } = require('./mcp-child-argv');
const { projectConfigNotice } = require('./mcp-notices');
const { lateErrorField, agentMetadataText, councilStatusText, readNotesBlock, shownId, refusedField, AGENT_FACING } = require('./mcp-agent-text');
const { agentLine, shownStatus, forCaller } = require('./mcp-agent-doc');
const { notFoundResult } = require('./mcp-not-found');
const { waveReason, legReasonField, waveDocLegs, FAILED_TERMINAL_STATUSES } = require('./mcp-wave-reason');
const { writeSessionFile, createSessionFile } = require('./utils/run-file-write'); // session-dir writes refuse a link at the file
const { readSessionFile, readSessionFileIfPresent } = require('./utils/run-file-read'); // and so do its reads
const { openDebugLog, logNoticeBlocks } = require('./mcp-debug-log');
const resumes = require('./mcp-resume-state');
const { verdictCoverageOpts } = require('./council/coverage');
const { startBackgroundPreparation, withEnginePreparation, enginePreparationNotice } = require('./mcp-engine-prepare'); // B-CL-32: never waited on
const { isEngineReady, abortPreparation } = require('./utils/engine-prepare');

/**
 * Elapsed run duration: time between createdAt and the run's end, bounding the
 * end by completedAt/abortedAt/crashedAt so a delayed poll of a finished run
 * reports the run duration, not time-since-start. Falls back to now() while
 * still running. Returns 0 if createdAt is missing/malformed.
 */
function elapsedMs(metadata) {
  const end = metadata.completedAt || metadata.abortedAt || metadata.crashedAt
    || new Date().toISOString();
  return durationBetween(metadata.createdAt, end) ?? 0;
}

// 15a.1: the statuses finalizeHeadlessResult's SUCCESS path can commit
// (resolveTerminalState's complete/aborted/timed-out outcomes — never 'error',
// which is finalizeHeadlessResult's OWN failure branch and must remain
// overwritable by a later genuine failure). Once one of these lands, a later
// throw in the same .then/.catch chain (e.g. removeSession) must not
// overwrite it with a fresh 'error' — see the shared-server .catch below.
const TERMINAL_STATUS_SET = new Set(['complete', 'aborted', 'timed-out']);

const sharedServer = new SharedServerManager({ logger });
/** In-server runs from their start until they settle, evicted ones included: new keys must not close the engine under them (issue 374). */
let engineRuns = 0;

/**
 * Resolve the project directory synchronously.
 *
 * Resolution order (the MCP-roots step is async and lives in resolveProjectDir,
 * which slots between the env override and the cwd fallback here):
 *   explicit project arg → AMICUS_PROJECT_DIR env → process.cwd() → $HOME.
 *
 * A stdio MCP server spawned by a desktop app inherits the APP INSTALL DIR as
 * cwd, so AMICUS_PROJECT_DIR lets the launcher pin the real project before the
 * cwd fallback ever fires. The resolved path is canonicalized so it matches
 * however a later lookup spells the same directory.
 */
function getProjectDir(explicitProject) {
  // Containment: an explicit project/cwd becomes the session-store parent and the
  // spawned sidecar --cwd, so an out-of-bounds path (e.g. C:/Windows, /etc) must
  // not be honored. Skip a disallowed explicit path and fall through to the
  // env/cwd/home chain rather than throwing — this sync helper's callers rely on
  // its string contract. resolveProjectDir() (the MCP dispatch path) rejects
  // loudly instead.
  // Text rule first, before any filesystem call (project-root-allowlist.js :: passesPathTextRule).
  if (explicitProject && !passesPathTextRule(explicitProject)) { return getProjectDir(undefined); }
  if (explicitProject) {
    // The door (mcp-path-door.js): the resolver's walk is the first filesystem contact (a link is followed
    // only when its target passes the text gate), then the physical path must lie under an allowed root.
    const d = require('./mcp-path-door').agentPath(explicitProject, { label: 'project', kind: 'dir' });
    if (d.ok) { return canonicalProjectPath(d.physical); } // the PHYSICAL path the walk reached: every later call uses it
    if (!d.missing) { logger.warn('explicit project refused, ignoring', { reason: d.message }); }
  }
  // AMICUS_PROJECT_DIR, the server's cwd, the home folder: the first that exists and is not a filesystem root.
  return require('./mcp-default-project').defaultProjectDir();
}

// The client's declared root (roots/list), its cache, deadline and notice: mcp-client-root.js.
const { getClientRoot, cachedClientRoot, takeClientRootNotice, withClientRootNotice, clientRootsOf } = require('./mcp-client-root');

/**
 * Resolve the project directory, consulting the MCP client's roots when no
 * explicit project / env override is given.
 *
 * Order: explicit project arg → AMICUS_PROJECT_DIR env → client first file://
 * root → process.cwd() → $HOME. All branches are canonicalized.
 *
 * Containment: an explicit project supplied over MCP is untrusted (it becomes the
 * session-store parent and the sidecar --cwd). Its physical path must lie at or
 * below a root the client declared, AMICUS_PROJECT_DIR, the folder the server was
 * started in, an AMICUS_PROJECT_ROOTS entry or the temp folder (mcp-path-door.js ::
 * mcpProjectRoots; the home folder as such is not one), or we reject it loudly. The env/cwd/home fallbacks are trusted-origin and skip the
 * check.
 * @param {string|undefined} explicitProject
 * @param {object} [mcpServer] - the McpServer wrapper (for the roots round-trip).
 * @returns {Promise<string>}
 */
async function resolveProjectDir(explicitProject, mcpServer) {
  if (explicitProject) {
    // The door (mcp-path-door.js :: judgeMcpProject, shared with the session index's door, mcp-index-door.js): the text
    // rule first, then the resolver's walk is the first filesystem contact (a link is followed only when its target
    // passes the text gate), then the PHYSICAL path must lie under an allowed root. Fast path: judged without the
    // client root — no roots round-trip needed. Slow path: the client's advertised root is fetched ONLY when the
    // first pass asked for it, then the project is judged again with it. A project that does not exist falls through.
    const door = require('./mcp-path-door');
    let asked = false;
    let d = door.judgeMcpProject(explicitProject, () => { asked = true; return null; });
    const clientRoot = asked && mcpServer ? await getClientRoot(mcpServer) : null;
    if (clientRoot) { d = door.judgeMcpProject(explicitProject, () => clientRoot); }
    if (d.ok) { return canonicalProjectPath(d.physical); } // the PHYSICAL path the walk reached: every later call uses it
    if (!d.missing) { throw new Error(d.message); }
  }
  // The default (mcp-default-project.js): AMICUS_PROJECT_DIR, the client's root (asked only when that is not used),
  // the server's cwd, the home folder; none of them when it is a filesystem root.
  const dp = require('./mcp-default-project');
  if (dp.envProject()) { return dp.defaultProjectDir(); }
  return dp.defaultProjectDir({ clientRoot: mcpServer ? await getClientRoot(mcpServer) : null });
}

/** Read session metadata from disk, or null if not found */
function readMetadata(taskId, project) {
  const sessionDir = safeSessionDir(project, taskId);
  const metaPath = path.join(sessionDir, 'metadata.json');
  const text = readSessionFileIfPresent(metaPath); // a link at the file reads as missing (utils/run-file-read.js)
  return text === null ? null : JSON.parse(text);
}

/**
 * The record of a run whose pid was just seen dead, marked crashed only if it still says running with that pid.
 * Read again first: everything the dead process wrote is on disk by now, and it may have finished since `seen` was read.
 * When that read fails nothing is written and `seen` is returned: the next call decides.
 */
function endedOrCrashed(sessionDir, seen, reason) {
  const file = path.join(sessionDir, 'metadata.json');
  let now = null; try { now = JSON.parse(readSessionFile(file)); } catch { /* gone or unreadable: undecided */ }
  if (!now || now.status !== 'running' || now.pid !== seen.pid) { return now || seen; }
  Object.assign(now, { status: 'crashed', crashedAt: new Date().toISOString(), reason });
  writeFileAtomic(file, JSON.stringify(now, null, 2), { mode: 0o600 });
  return now;
}

/** The refusal of a resume or continue of a session this server is running in-process, or null. */
function refuseIfRunningHere(sessionDir, taskId, verb) {
  return isHeldHere(sessionDir) ? textResult(`Session ${taskId} is still running or stopping in this Amicus server, so it was not ${verb}. `
    + 'Wait for it with amicus_wait, or stop it with amicus_abort. If it has already ended, try again shortly.', true) : null;
}

/**
 * The record a session has until the child just started for it writes its own, which this never replaces. The child
 * runs by now, so a failure here is logged: thrown, it would report a running session as one that failed to start.
 */
function writePlaceholder(sessionDir, record) {
  try { createSessionFile(path.join(sessionDir, 'metadata.json'), JSON.stringify(record, null, 2), { mode: 0o600 }); } catch (err) {
    logger.warn('No placeholder record was written for a started session', { taskId: record.taskId, error: err.message });
  }
}

/** Build an MCP text response */
function textResult(text, isError) {
  const result = { content: [{ type: 'text', text }] };
  if (isError) { result.isError = true; }
  return result;
}

/**
 * Append a stale-version warning content block (#33) when the on-disk
 * package.json has been upgraded under the running process. No-op when in
 * sync or unreadable (versionWarning() returns null). Mutates `content`.
 */
function appendVersionWarning(content) {
  const warn = versionWarning();
  if (warn) { content.push({ type: 'text', text: warn }); }
  return content;
}

/**
 * v4.0 §7: stamp the additive {schemaVersion, type} envelope keys onto an MCP
 * JSON success body. `type` reflects the doc's subject family — 'run' for
 * session status/acks, 'wave' for wave status + fanout acks, 'abort' for abort
 * acks. Published result-doc schemas (schemas/) describe the durable --json
 * docs; these snapshots/acks share the family type names (docs/schemas.md).
 */
function stampEnvelope(type, body) {
  const { SCHEMA_VERSION } = require('./utils/result-schema-version');
  return { schemaVersion: SCHEMA_VERSION, type, ...body };
}

/**
 * Compute next poll hint for headless sessions.
 * @returns {{ hint: string }}
 */
function computeNextPoll() {
  return {
    hint: 'Preferred: call amicus_wait with this task ID — one blocking call replaces the sleep+status loop; re-call it while it returns timedOut: true. Fallback (no amicus_wait tool available): run `sleep 25` in your shell before calling amicus_status again. This enforces the wait and prevents token-wasting rapid polls.',
    wait_command: 'sleep 25',
  };
}

const HEADLESS_START_REMINDER = '<system-reminder>Preferred: call amicus_wait with this task ID instead — one blocking call replaces the sleep+status loop; re-call it while it returns timedOut: true. Fallback (no amicus_wait tool available): before calling amicus_status, you MUST run `sleep 25` in your shell first. This enforces the polling interval and prevents token waste. Do other useful work while waiting, or run `sleep 25` to block until the next poll window.</system-reminder>';
const HEADLESS_STATUS_REMINDER = '<system-reminder>Preferred: call amicus_wait with this task ID instead — one blocking call replaces the sleep+status loop; re-call it while it returns timedOut: true. Fallback (no amicus_wait tool available): this session is still running. Before calling amicus_status again, you MUST run `sleep 25` in your shell first. Each premature poll wastes context tokens for zero benefit. Run `sleep 25` now, then check again.</system-reminder>';

/**
 * v4.5 Task 15 (B7/F5): map amicus_fanout / amicus_start's MCP input keys to
 * the CLI arg-key names applyPackToArgs's knob tables use (pack-resolve.js),
 * so applyPackToMcpInput can reuse those tables unchanged — see
 * src/mcp-council-pack-map.js's COUNCIL_PACK_PARAM_MAP for the sibling map and
 * its fuller docblock. `includeContext` is the one inverted-polarity knob: the
 * pack/CLI side is `no-context` (true = drop context), the MCP side is
 * `includeContext` (true = keep context, default true).
 */
const FANOUT_PACK_PARAM_MAP = {
  models: 'models', council: 'council', gateway: 'gateway', agent: 'agent', thinking: 'thinking',
  timeout: 'timeout', summaryLength: 'summary-length',
  includeContext: { argKey: 'no-context', invert: true },
};
const SOLO_PACK_PARAM_MAP = {
  model: 'model', gateway: 'gateway', agent: 'agent', noUi: 'no-ui', thinking: 'thinking',
  timeout: 'timeout', contextTurns: 'context-turns', contextMaxTokens: 'context-max-tokens',
  summaryLength: 'summary-length',
  includeContext: { argKey: 'no-context', invert: true },
};

/** Spawn an Amicus CLI process (fire-and-forget) */
function spawnSidecarProcess(args, sessionDir, where = 'sessions') {
  // The one argv rule (mcp-child-argv.js :: buildChildArgv): every value leaves as one --flag=value
  // token, or the whole command line is refused (thrown) before debug.log is opened or anything spawns.
  const childArgs = buildChildArgv(args);
  const sidecarBin = path.join(__dirname, '..', 'bin', 'amicus.js');
  const cwd = getProjectDir(); // may refuse (no default project folder): before debug.log is opened, so nothing leaks
  let stderrFd = 'ignore';
  let logNotice = null; // mcp-debug-log.js: a log not opened (a link refused) leaves the child without one, said once in the result
  if (sessionDir) { ({ fd: stderrFd, notice: logNotice } = openDebugLog(sessionDir, where)); }
  const child = spawn(process.execPath, [sidecarBin, ...childArgs], {
    cwd,
    stdio: ['ignore', 'ignore', stderrFd],
    env: { ...process.env, LOG_LEVEL: process.env.LOG_LEVEL || 'info' },
  });
  // The child inherited its own copy of the stderr fd during spawn; close the
  // parent's copy so we don't leak a descriptor. On Windows an open fd also
  // blocks deletion of debug.log (e.g. tests that mock spawn then rm the dir).
  if (typeof stderrFd === 'number') {
    try { fs.closeSync(stderrFd); } catch { /* best-effort */ }
  }
  child.unref();
  if (logNotice) { child.logNotice = logNotice; }
  return child;
}

/** v4.5 Wave-1 review fix (I1/I2): validates/dry-runs a pack-forwarded
 * maxCost/template (see src/pack/pack-forward.js) — a no-op when the pack
 * forwarded neither knob. Shared by amicus_fanout and amicus_start (both
 * build their OWN error response below; the two tools use different shapes). */
function checkPackForward(packForward, packRecord, prompt, project) {
  if (packForward.maxCost === undefined && packForward.template === undefined) {
    return { notices: [] };
  }
  const r = require('./pack/pack-forward').prepareForward({
    forward: packForward, packRef: packRecord.name, prompt, project,
  });
  return r.error ? { ...r, error: require('./mcp-pack-apply').mcpPackError(r.error, { packName: packRecord.name }) } : r; // value-free over MCP
}

/** Record an amicus CLI child this server started, by the pid spawn returned, as a launch record (mcp-launch-record.js). */
function recordChild(id, project, child) { require('./mcp-launch-record').recordLaunch(id, project, child); }

/** An abort's `notice` field from a list of fixed sentences (utils/abort-signal.js), or nothing. */
function noticesField(notices) {
  return notices && notices.length ? { notice: notices.join(' ') } : {};
}

/** Tool handler implementations */
const handlers = {
  async amicus_start(input, project, mcpServer) {
    // v4.5 Task 15 (B7/F5): resolve `pack` IN-PROCESS before any validation —
    // mirrors handleStart's own ordering (cli-handlers-run.js resolves --pack
    // before validateStartArgs), so a pack-filled value gets the SAME
    // validation pass a typed one does. Single-resolution rule: never spawn
    // --pack — this is the only place the pack is resolved.
    let packRecord = null;
    const packNotices = [];
    // v4.5 HOLD-gate decision 1: pack-filled maxCost/template have no MCP
    // schema param of their own (see SOLO_PACK_PARAM_MAP above) but must still
    // apply for CLI parity, on BOTH of this handler's paths (spawn-fallback
    // below; the in-process shared-server branch further down) — a pack must
    // not behave differently depending on which path fired.
    let packForward = {};
    const clientRoots = input.pack !== undefined ? await clientRootsOf(mcpServer) : []; // mcp-path-door.js :: mcpReadRoots
    const pk = require('./mcp-path-args').mcpPackRef(input.pack, project, clientRoots); // the text rule, then the door for a pack FILE
    if (pk.error) { return textResult(pk.error, true); }
    if (input.pack !== undefined) {
      // mcp-pack-apply.js: list items, the shared merge, then every merged value against this tool's schema; value-free refusals.
      const pr = require('./mcp-pack-apply').applyPackForMcp({
        toolName: 'amicus_start', packRef: pk.ref, expectedKind: 'solo', input, paramMap: SOLO_PACK_PARAM_MAP,
        readRoots: require('./mcp-path-door').mcpReadRoots({ project, clientRoots }),
      });
      if (pr.error) {
        const { buildErrorDoc } = require('./utils/error-doc');
        return { isError: true, content: [{ type: 'text', text: JSON.stringify(buildErrorDoc(pr.error)) }] };
      }
      packRecord = pr.packRecord;
      packNotices.push(...pr.notices);
      packForward = pr.forward;
    }

    // Validate non-model inputs (prompt/timeout/agent) before any session creation.
    const { validateStartInputs } = require('./utils/input-validators');
    const validation = validateStartInputs(input);
    if (!validation.valid) {
      // v4.0 §7: error-doc-shaped tool text (was the raw validation_error object).
      const { buildErrorDoc, ERROR_CODES } = require('./utils/error-doc');
      const verr = validation.error;
      return {
        isError: true,
        content: [{ type: 'text', text: JSON.stringify(buildErrorDoc({
          code: verr.field === 'prompt' ? ERROR_CODES.MISSING_PROMPT : ERROR_CODES.BAD_ARGS,
          message: `${verr.field}: ${verr.message}`,
          hint: Array.isArray(verr.suggestions) && verr.suggestions.length
            ? `Valid values: ${verr.suggestions.join(', ')}` : null,
        })) }],
      };
    }

    // #218 PR 4 whole-branch review (VCMD-1): the zod enum closes the TYPED door only — a pack
    // fills `thinking` onto `input` after zod ran (pack-resolve.js), and the in-process
    // shared-server branch below never runs validateStartArgs. The same vocabulary check the
    // CLI runs (cli.js), here for both paths. Named mutant "PACKTHINKINGUNCHECKED"
    // (tests/pack/mcp-pack-params.test.js): drop this block.
    {
      const { validateThinkingLevel } = require('./utils/thinking-validators');
      const thinkingCheck = validateThinkingLevel(input.thinking);
      if (!thinkingCheck.valid) {
        const { buildErrorDoc, ERROR_CODES } = require('./utils/error-doc');
        return { isError: true, content: [{ type: 'text', text: JSON.stringify(buildErrorDoc({ code: ERROR_CODES.BAD_ARGS, message: thinkingCheck.error, hint: null })) }] };
      }
    }

    // Model routing (#61 Task 6.2): route through the gateway router for MCP
    // parity with the CLI's resolveLaunchModel (start-helpers.js). Unlike the
    // CLI, this handler must never process.exit — the MCP server is long-lived
    // and serves many tool calls — so a routing failure returns a structured
    // model_route_error response instead.
    //
    // Default resolution mirrors resolveLaunchModel: an omitted input.model
    // falls back to the configured default before hitting the router, so
    // "no model, no default" produces a clean invalid_descriptor structured
    // error (via the router) rather than a crash. Shared with the CLI's
    // resolveLaunchModel (start-helpers.js) via model-input-default.js.
    const { resolveGatewayMode } = require('./utils/config');
    const { resolveRouteForLaunch } = require('./utils/route-launch');
    const { toErrorDocFields } = require('./utils/route-error');
    const { resolveModelInputOrDefault } = require('./utils/model-input-default');

    const modelInput = resolveModelInputOrDefault(input.model);
    // input.gateway is now exposed by the MCP tool schema (#61 Task 7.2);
    // resolveGatewayMode(undefined) falls back to config routing.prefer / 'auto'.
    const routeResult = await resolveRouteForLaunch({
      model: modelInput,
      gatewayMode: resolveGatewayMode(input.gateway),
      source: 'mcp',
      allowSelection: false,
      validateModel: true,
      deferMigrationPersist: true, // the one-time notice is persisted only once the call goes ahead (below)
    });
    if (routeResult.kind !== 'resolved') {
      const { buildErrorDoc } = require('./utils/error-doc');
      return {
        isError: true,
        content: [{ type: 'text', text: JSON.stringify(buildErrorDoc(toErrorDocFields(routeResult))) }],
      };
    }
    const resolvedModel = routeResult.executableId;

    const cwd = project || getProjectDir(input.project);

    // v4.5 Wave-1 review fix (I1/I2): validated ONCE, before EITHER downstream
    // path does anything spend-adjacent — parity holds BY CONSTRUCTION.
    const fwd = checkPackForward(packForward, packRecord, input.prompt, cwd);
    if (fwd.error) {
      const { buildErrorDoc } = require('./utils/error-doc');
      return { isError: true, content: [{ type: 'text', text: JSON.stringify(buildErrorDoc(fwd.error)) }] };
    }

    const { generateTaskId } = require('./sidecar/start');
    const taskId = generateTaskId();

    // New session → canonical amicus dir (writes).
    const sessionDir = getSessionDir(cwd, taskId);

    // BL-1: the prompt goes via file, not inline. A long prompt passed as a CLI
    // arg silently truncates/corrupts on Windows (~32KB command-line cap). Mirror
    // the amicus_fanout briefing-file pattern; the spawn command line must NOT
    // carry the prompt. --prompt-file is resolved by handleStart/resolvePromptSource.
    // The file itself is written just before the spawn fallback below (the
    // shared-server path passes the prompt in-process and never reads args).
    const briefingPath = path.join(sessionDir, 'briefing.md');
    // ⚠️ W1-M4 (v4.9 W12), the amicus_start half of the divergence Task 7 closed
    // for src/mcp-server.js :: amicus_fanout — same shape, same reason.
    // `briefing.md` and the initial `metadata.briefing` below both used to be
    // written from the RAW `input.prompt` while the shared-server branch's own
    // metadata write recorded the rendered text, and for a `start` row
    // `metadata.briefing` IS the `--search` corpus
    // (src/sidecar/list-search.js :: rowMatchesSearch falls through to
    // `row.briefing` for anything that is not a wave or a council run). A child that dies before
    // its own createSessionMetadata therefore left the session permanently
    // unfindable by the text the user actually sees. So: the RENDERED text goes
    // on disk, and the child is handed the RAW input through a sibling
    // `briefing-input.md`, keeping its own later render byte-identical and still
    // the provenance source for `promptMeta.template`.
    //
    // ⚠️ Both defaults are LOAD-BEARING: with no pack-forwarded template nothing
    // renders, so the rendered text IS the raw prompt and childPromptPath must
    // fall back to briefingPath — otherwise every ordinary start would spawn
    // with `--prompt-file undefined`.
    //
    // Hoisted here (it was local to the shared-server branch) so ONE expression
    // serves both paths: two copies of "rendered, else raw" is the drift that
    // produced this defect in the first place.
    const renderedPrompt = fwd.renderedPrompt !== undefined ? fwd.renderedPrompt : input.prompt;
    const childPromptPath = fwd.renderedPrompt !== undefined
      ? path.join(sessionDir, 'briefing-input.md')
      : briefingPath;
    const detectedClient = detectClient(mcpServer);
    const args = ['start', '--prompt-file', childPromptPath, '--task-id', taskId, '--client', detectedClient];
    // resolvedModel is always defined here — a routing failure already
    // returned above — and is the router's executableId, not the raw alias.
    args.push('--model', resolvedModel);
    // v4.5 Task 15 fix wave 2 (Finding 1): agent/noUi no longer carry a Zod
    // .default() (see mcp-tools.js) — an omitted key is now genuinely absent
    // here, so a pack can fill it. Preserve today's effective default ('Chat')
    // at this READ site instead: the resolved value is identical whether the
    // key was never set, or a caller/pack explicitly wrote 'Chat'.
    const agentInput = input.agent || 'Chat';
    const agent = (input.noUi && agentInput.toLowerCase() === 'chat')
      ? 'build' : agentInput;
    if (agent) { args.push('--agent', agent); }
    if (input.noUi) { args.push('--no-ui'); }
    if (input.thinking) { args.push('--thinking', input.thinking); }
    if (input.timeout) { args.push('--timeout', String(input.timeout)); }
    if (input.contextTurns)     { args.push('--context-turns', String(input.contextTurns)); }
    if (input.contextSince)     { args.push('--context-since', input.contextSince); }
    if (input.contextMaxTokens) { args.push('--context-max-tokens', String(input.contextMaxTokens)); }
    if (input.summaryLength)    { args.push('--summary-length', input.summaryLength); }
    if (input.includeContext === false) { args.push('--no-context'); }
    if (input.coworkProcess)    { args.push('--cowork-process', input.coworkProcess); }
    if (input.parentSession)    { args.push('--session-id', input.parentSession); }
    if (input.windowPosition)   { args.push('--position', input.windowPosition); }
    // v4.5 HOLD-gate decision 1: forward a pack-filled maxCost/template as
    // plain CLI flags on the spawn-fallback path — neither has an MCP schema
    // param of its own, but CLI parity requires them to apply anyway. Never
    // pushed when the pack didn't fill them. The in-process shared-server
    // branch below applies the SAME two knobs via its own mechanism (budget
    // gate / template pre-render) for parity between the two paths.
    if (packForward.maxCost !== undefined) { args.push('--max-cost', String(packForward.maxCost)); }
    if (packForward.template !== undefined) { args.push('--template', packForward.template); }
    // v4.7 F8 (D13, errata E-PR3-2): forwarded for the spawn-fallback path
    // below — DEAD on the shared-server branch (args is never read there);
    // that branch stamps input.tag directly into its own metadata write instead.
    if (input.tag) { args.push('--tag', input.tag); }
    args.push('--cwd', cwd);
    // The same argv rule judges every value here, before EITHER path below runs, so the in-process
    // shared-engine branch refuses exactly what the CLI child would (mcp-child-argv.js).
    try { buildChildArgv(args); } catch (err) { return textResult(`Failed to start Amicus: ${err.message}`, true); }
    if (routeResult.migrationVendor) { require('./utils/route-launch').persistMigrationNotice(routeResult); } // after the rule accepted the call

    // The budget gate runs BEFORE the branch choice, so every start refuses in-process, as the child would: the CLI child
    // (cli-handlers-run.js) gates every start, interactive or headless, and a refusal it writes goes only to debug.log
    // (amicus_status would then say "crashed"). Same estimate, same config, same pack ceiling; the child gets the rendered prompt too.
    // v4.7 PR6: the gate used to hang off `packForward.maxCost !== undefined`,
    // so a no-pack MCP start skipped it while the CLI (cli-handlers-run.js:90)
    // gated unconditionally with a cfg.maxCost fallback. Same guard, both doors.
    // fwd.maxCost is already validated (I2); the ceiling gate itself
    // stays here (needs resolvedModel/pricing, unavailable to pack-forward.js).
    const { lookupPricing } = require('./utils/pricing');
    const { checkBudget, formatBudgetError } = require('./sidecar/budget');
    const { loadConfig } = require('./utils/config');
    const cfg = loadConfig() || {};
    const soloLeg = { modelInput: input.model || resolvedModel, model: resolvedModel, pricing: lookupPricing(resolvedModel) };
    const budget = checkBudget([soloLeg], {
      maxCostPerMtok: cfg.maxCostPerMtok,
      maxCost: fwd.maxCost !== undefined ? fwd.maxCost : cfg.maxCost,
      promptChars: (renderedPrompt && renderedPrompt.length) || 0,
    });
    if (!budget.ok) {
      const { buildErrorDoc, ERROR_CODES } = require('./utils/error-doc');
      return {
        isError: true,
        content: [{ type: 'text', text: JSON.stringify(buildErrorDoc({
          code: ERROR_CODES.BUDGET_EXCEEDED, message: 'Error: budget gate refused the run',
          hint: formatBudgetError(budget, { kind: 'mcp' }),
        })) }],
      };
    }

    if (sharedServer.enabled && input.noUi && isEngineReady() // never waits on engine preparation: else the spawn branch
      && sharedServer.readyForCurrentKeys(engineRuns)) { // last: it closes an idle engine that has old keys
      // Shared server path: headless only, delegates to runHeadless()
      let sessionId;
      engineRuns += 1; // down again in the run's own finally, or in the catch below, which only runs before the launch
      try {
        // v4.5 decision 1 + Wave-1 fix (I1/I2): the template was already
        // rendered by the shared prepareForward call above — this path reuses
        // its text (`renderedPrompt`, hoisted above with the spawn fallback in
        // W12) instead of rendering again. Notices stay LOCAL (not
        // packNotices): a fall-through to the spawn-fallback catch must never
        // leak one.
        const inProcessNotices = [...fwd.notices];
        const { server, client } = await sharedServer.ensureServer();
        const { createSession } = require('./opencode-client');
        const { buildContext } = require('./sidecar/context-builder');
        const { buildPrompts } = require('./prompt-builder');
        const { runHeadless } = require('./headless');
        const { generateFoldNonce } = require('./utils/fold-marker');
        const { finalizeHeadlessResult } = require('./sidecar/session-finalize');
        // resolvedModel (the router's executableId) is already available from
        // the model-routing step above

        // #47: the shared OpenCode server is shared across projects, so the
        // session must be created scoped to the resolved project directory
        // (cwd, already canonicalized by getProjectDir/#39) — otherwise it is
        // found by id but NOT by a ?directory= query. runHeadless then scopes
        // every follow-up call to the SAME directory (passed via options.directory).
        sessionId = await createSession(client, cwd, taskId);

        // Write initial metadata (MCP handler owns this, runHeadless skips it)
        fs.mkdirSync(sessionDir, { recursive: true, mode: 0o700 });
        acquireLock(sessionDir, 'mcp'); // until the run settles: a resume or continue of it is refused meanwhile
        recordSession(taskId, cwd); // #40: global index for cross-project lookup
        const metaPath = path.join(sessionDir, 'metadata.json');
        const serverPort = server.url ? new URL(server.url).port : null;
        // Issue 364 step 1: the database file this session lives in (utils/engine-db.js :: engineDbRecord).
        const engineDb = require('./utils/engine-db').engineDbRecord(server.engineDb);
        writeFileAtomic(metaPath, JSON.stringify({
          taskId, status: 'running',
          pid: null, // Shared server path: don't store MCP server PID (abort would kill all sessions)
          opencodeSessionId: sessionId,
          engineDb,
          opencodePort: serverPort,
          goPid: server.goPid || null,
          createdAt: new Date().toISOString(),
          headless: true, model: resolvedModel,
          // F6: agent-visible provenance at creation. The CLI path writes these
          // via createSessionMetadata; the shared-server path has no CLI child,
          // so without them status/list/read show a briefing-less, mode-less run.
          mode: 'headless',
          agent: agent || 'build',
          ...(input.thinking ? { thinking: input.thinking } : {}), // #218 PR 4 whole-branch review (REC-1): emit-when-requested, as createSessionMetadata does (start-metadata.js)
          // v4.5 HOLD-gate decision 1: the RENDERED prompt (byte-identical to
          // input.prompt when no pack template applied) — parity with the CLI,
          // whose briefing.md on disk is always the rendered text (spec §4).
          briefing: renderedPrompt,
          // v4.5 Task 15: additive-only — absent (not null) without a pack.
          ...(packRecord ? { pack: packRecord } : {}),
          // v4.7 F8 (D13, errata E-PR3-2): THE critical site — this shared-server
          // branch never spawns a CLI child, so the --tag argv forward above
          // (dead here) can never reach it. Same additive-only idiom as pack.
          ...(input.tag ? { tag: input.tag } : {}),
        }, null, 2), { mode: 0o600 });

        // Build context from parent conversation (unless --no-context)
        let context = null;
        if (input.includeContext !== false) {
          try {
            context = buildContext(cwd, input.parentSession, {
              contextTurns: input.contextTurns,
              contextSince: input.contextSince,
              contextMaxTokens: input.contextMaxTokens,
              coworkProcess: input.coworkProcess,
              client: detectedClient,
            });
          } catch (ctxErr) {
            logger.warn('Failed to build context, proceeding without', { error: ctxErr.message });
          }
        }

        // 15b.3: one nonce per run, generated before prompt construction.
        const foldNonce = generateFoldNonce();

        // Build prompts (same as CLI path in start.js). renderedPrompt is the
        // pack-template-rendered text when packForward.template was set above
        // (byte-identical to input.prompt otherwise) — this is the ONE place
        // the built prompt reaches the model, so rendering has no effect
        // unless it is threaded in here.
        const { system: systemPrompt, userMessage } = buildPrompts(
          renderedPrompt, context, cwd, true, agent, input.summaryLength, undefined, foldNonce
        );

        // Register session with idle eviction
        sharedServer.addSession(sessionId, (_evictedId) => {
          try {
            const meta = JSON.parse(readSessionFile(metaPath));
            meta.status = 'idle-timeout';
            meta.completedAt = new Date().toISOString();
            writeFileAtomic(metaPath, JSON.stringify(meta, null, 2), { mode: 0o600 });
          } catch (err) {
            logger.warn('Failed to update evicted session metadata', { error: err.message });
          }
        });
        const watchdog = sharedServer.getSessionWatchdog(sessionId);

        const timeoutMs = (input.timeout || 15) * 60 * 1000;

        // amicus_wait fast path: this process owns the run promise; settle wakes
        // any pending wait the moment finalize lands (poll fallback covers the rest).
        registerInProcessRun(taskId);

        // The WHOLE reply is built BEFORE the launch, after which there is only the return: a throw after it would
        // reach the spawn fallback below with this run already going, so one task would run, and be billed, twice.
        const pcn = projectConfigNotice(cwd, { engineTrusted: server.projectConfigTrusted }); // the shared engine's own trust (mcp-notices.js)
        const body = JSON.stringify(stampEnvelope('run', {
          taskId, status: 'running', mode: 'headless', ...pcn.fields,
          message: 'Amicus started in headless mode. Use amicus_status to check progress.',
        }));

        // FIX 2 (#61 whole-branch review): surface the router's one-shot
        // migration notice here too — resolveRouteForLaunch already burned
        // the migration_notified flag for this vendor when it built
        // routeResult above, so this is the only chance to show it on the
        // shared-server path (no CLI stderr exists for an MCP caller).
        const sharedServerContent = [{ type: 'text', text: body }, ...pcn.blocks];
        if (routeResult.notice) { sharedServerContent.push({ type: 'text', text: routeResult.notice }); }
        // v4.5 Task 15: pack notices (e.g. a bench-override) are non-fatal —
        // surfaced as extra content blocks, same precedent as routeResult.notice above.
        for (const n of packNotices) { sharedServerContent.push({ type: 'text', text: n }); }
        // v4.5 HOLD-gate decision 1: template-render notices (e.g. an unused
        // --var-equivalent), in this path's reply only — see the try block's
        // opening comment for why they are not in the shared packNotices array.
        for (const n of inProcessNotices) { sharedServerContent.push({ type: 'text', text: n }); }
        sharedServerContent.push({ type: 'text', text: HEADLESS_START_REMINDER });

        // Fire-and-forget: runHeadless with shared server's client
        runHeadless(resolvedModel, systemPrompt, userMessage, taskId, cwd,
          timeoutMs, agent, {
            client, server, watchdog, sessionId,
            directory: cwd, // #47: scope every per-session follow-up call to the project
            mcp: undefined, // shared server already has MCP config
            // Amicus client tag (code-local/code-web/cowork), NOT the opencode
            // HTTP `client` above — distinct key to avoid the name collision.
            // Not yet consumed downstream; threaded here so it's available the
            // moment a consumer (e.g. metadata/fold-output) needs it (12a.1/B02).
            amicusClient: detectedClient,
            nonce: foldNonce,
            // #218 PR 4 whole-branch review (REC-1/VCMD-1/PRT-1): the level goes to the engine
            // on THIS path too — it was argv-only (:434), which this branch never reads, so
            // `thinking` was dropped silently while the tool text promised a refusal.
            // Named mutant "SHAREDPATHNOVARIANT" (tests/mcp-server-wait-wiring.test.js).
            variant: input.thinking || undefined,
          }
        ).then((result) => {
          // Session done — route through resolveTerminalState (same single source
          // of truth as the CLI start.js path) so an errored/timed-out/aborted run
          // can never silently default to 'complete' with a 0-byte summary (#36).
          try {
            const meta = JSON.parse(readSessionFile(metaPath));
            // metadata.usage + the run's one ledger row, whatever status it ended with. Before the
            // finalize, whose write then carries both: a poller never sees a finished run without its cost.
            if (result) {
              const { finalizeSpendForReopen } = require('./sidecar/reopen-spend');
              const { statusFromResult } = require('./utils/result-schema');
              finalizeSpendForReopen({ taskId, model: resolvedModel, mode: 'headless', op: 'start',
                result, status: statusFromResult(result), project: cwd, metadata: meta });
            }
            finalizeHeadlessResult(sessionDir, result, cwd, meta);
          } catch (finErr) {
            logger.warn('Failed to finalize session', { error: finErr.message });
          }
          // Guarded: a throw here (e.g. a stale/evicted sessionId) must not
          // escape into an unhandled rejection, and must not fall into .catch
          // below and have its error-overwrite clobber the terminal status
          // finalizeHeadlessResult just committed above.
          try {
            sharedServer.removeSession(sessionId);
          } catch (removeErr) {
            logger.warn('Failed to remove session from shared server', { taskId, error: removeErr.message });
          }
        }).catch((err) => {
          logger.error('Shared server session failed', { taskId, error: err.message });
          try {
            sharedServer.removeSession(sessionId);
          } catch (removeErr) {
            logger.warn('Failed to remove session from shared server', { taskId, error: removeErr.message });
          }
          try {
            const meta = JSON.parse(readSessionFile(metaPath));
            // A run that already committed a terminal status (complete/aborted/
            // timed-out) must never be clobbered by a LATER in-chain throw (e.g.
            // a bug after finalizeHeadlessResult) — only a genuine pre-terminal
            // failure (runHeadless itself rejecting) should land here as 'error'.
            if (TERMINAL_STATUS_SET.has(meta.status)) {
              logger.warn('Shared server chain error after terminal status already committed — not overwriting', {
                taskId, existingStatus: meta.status, error: err.message,
              });
              return;
            }
            meta.status = 'error';
            meta.reason = err.message;
            meta.completedAt = new Date().toISOString();
            writeFileAtomic(metaPath, JSON.stringify(meta, null, 2), { mode: 0o600 });
          } catch (writeErr) {
            logger.warn('Failed to write error metadata', { error: writeErr.message });
          }
        }).finally(() => {
          // Guaranteed settle: runs after the .then/.catch bodies above (which
          // write terminal metadata first), even if removeSession or another
          // in-chain step throws — otherwise a pending amicus_wait leaks its
          // waiter and the throw becomes an unhandled rejection. No-op if the
          // taskId was never registered or was already settled.
          engineRuns -= 1;
          releaseLock(sessionDir); // before the settle: a caller it wakes can resume at once
          settleInProcessRun(taskId);
        });

        return { content: sharedServerContent };
      } catch (err) {
        engineRuns -= 1;
        logger.warn('Shared server path failed, falling back to spawn', { error: err.message });
        // Clean up partial shared server state before falling through
        if (sessionId) {
          sharedServer.removeSession(sessionId);
        }
        releaseLock(sessionDir); // the child spawned below takes it itself
        settleInProcessRun(taskId); // clear a dangling waiter (no-op if never registered)
        // Fall through to spawn path below
      }
    }

    // Feature flag disabled (or shared server failed, or the engine not prepared: the child waits on its lock): fall back to per-process spawn.
    // BL-1: create the session dir and write the prompt files BEFORE the spawn so
    // --prompt-file (built above) resolves to a real file, keeping the full
    // prompt off the ~32KB-capped Windows command line. W1-M4: briefing.md is
    // the RENDERED text; the sibling briefing-input.md exists only when a pack
    // template actually rendered something (see childPromptPath above).
    let child;
    try {
      fs.mkdirSync(sessionDir, { recursive: true, mode: 0o700 });
      writeSessionFile(briefingPath, renderedPrompt, { mode: 0o600 });
      if (childPromptPath !== briefingPath) {
        writeSessionFile(childPromptPath, input.prompt, { mode: 0o600 });
      }
      child = spawnSidecarProcess(args, sessionDir);
    } catch (err) {
      return textResult(agentLine('Failed to start Amicus:', err.message), true);
    }

    if (child && child.pid) {
      recordChild(taskId, cwd, child); // the user-level process record, before metadata names the pid
      recordSession(taskId, cwd); // #40: global index for cross-project lookup
      writePlaceholder(sessionDir, {
        taskId, status: 'running', pid: child.pid, createdAt: new Date().toISOString(),
        headless: !!input.noUi,
        // Seed briefing/mode so list/status are informative even before the
        // CLI child's createSessionMetadata overwrite (or if it crashes first).
        // W1-M4 (see the briefing.md block above): the RENDERED text, twin of
        // the shared-server branch's own write — this field is a start row's
        // `--search` corpus.
        mode: input.noUi ? 'headless' : 'interactive',
        briefing: renderedPrompt,
        // v4.5 Task 15: additive-only — absent (not null) without a pack.
        ...(packRecord ? { pack: packRecord } : {}),
      });
    }

    const isHeadless = !!input.noUi;
    const mode = isHeadless ? 'headless' : 'interactive';
    const message = isHeadless
      ? 'Amicus started in headless mode. Use amicus_status to check progress.'
      : 'Amicus opened in interactive mode. Do NOT poll for status. ' +
        "Tell the user: 'Let me know when you're done with the session and have clicked Fold.' " +
        'Then wait for the user to tell you. Use amicus_read to get results once they confirm.';

    const pcn = projectConfigNotice(cwd); // once per result: a `notices` entry and one text line (mcp-notices.js)
    const body = JSON.stringify(stampEnvelope('run', { taskId, status: 'running', mode, ...pcn.fields, message }));
    // FIX 2 (#61 whole-branch review): the spawn path never touches stderr of
    // the CLI child that will do the routing print — this handler already
    // resolved the route in-process above, so surface its notice here.
    const spawnContent = [{ type: 'text', text: body }, ...pcn.blocks, ...logNoticeBlocks(child)];
    if (routeResult.notice) { spawnContent.push({ type: 'text', text: routeResult.notice }); }
    // W1-M6/M7: NOT dead code. This is the same idiom applyPackToMcpInput's
    // orphan-knob notices always use — amicus_fanout genuinely reaches it today
    // (FANOUT_PACK_PARAM_MAP has no contextTurns/contextMaxTokens destination;
    // the fanout handler's own push into waveContent below is covered by
    // mcp-pack-params.test.js's "notice wording (decision 1b)" test — named,
    // not line-numbered, because a line citation goes stale the moment anything
    // is inserted above it, including by its own commit). On THIS solo surface it is
    // unreachable only while KIND_OPTIONS.solo stays fully covered by
    // SOLO_PACK_PARAM_MAP destinations + pack-resolve.js's FORWARDABLE_ARG_KEYS
    // — the invariant tests/pack/mcp-pack-params.test.js guards (the
    // KIND_OPTIONS.solo round-trip test, mutation-proven against a synthetic
    // orphaned knob). If that invariant ever breaks, this loop is what turns a
    // silent drop into a visible notice — never delete it as unreachable.
    for (const n of packNotices) { spawnContent.push({ type: 'text', text: n }); }
    if (isHeadless) {
      spawnContent.push({ type: 'text', text: HEADLESS_START_REMINDER });
      return { content: spawnContent };
    }
    return { content: spawnContent };
  },

  async amicus_status(input, project, mcpServer, opts) {
    const agent = !!(opts && opts.agentFacing === true); // the MCP dispatch: one pass at the boundary (mcp-agent-doc.js)
    const cwd = project || getProjectDir(input.project);
    const sessionDir = safeSessionDir(cwd, input.taskId);
    const launched = resumes.launchedPids(cwd, input.taskId); // before the metadata read (mcp-resume-state.js)
    let metadata = readMetadata(input.taskId, cwd);
    if (!metadata) {
      // Council runs live behind sessions-dir pointer files, not session dirs
      // (v4.0 spec §8). Resolve them before failing.
      const council = councilStatusText(require('./mcp-council-run').buildCouncilStatusPayload(cwd, input.taskId));
      if (council) {
        const content = [{ type: 'text', text: JSON.stringify(forCaller(withEnginePreparation(council), opts)) }];
        appendVersionWarning(content);
        if (council.status === 'running') {
          content.push({ type: 'text', text: HEADLESS_STATUS_REMINDER });
        }
        return { content };
      }
      return notFoundResult(input.taskId, cwd, opts); // #281: names an outside council run's address (mcp-not-found.js)
    }

    if (metadata.type === 'wave') {
      const { enrichLegUsage, markLive, rollupWaveUsage } = require('./observe/live-doc');
      const budget = require('./utils/leg-budget').legBudget(); // at most 256 leg ids from the record (utils/leg-budget.js)
      // Crash-detection for hard-killed fanout processes: the wave branch
      // returns early, so the single-session pid probe below never runs here.
      // Before the leg rows are read, so they show what this leaves on disk.
      let cascade = false;
      if (metadata.status === 'running' && isProbeablePid(metadata.pid)) { // a file pid, probed: abort-coordinator.js
        try { process.kill(metadata.pid, 0); } catch (err) {
          // EPERM means the pid exists but we lack permission to signal it —
          // that's ALIVE, not dead (mirrors utils/abort-coordinator.js isAlive).
          if (err.code !== 'EPERM') {
            metadata = endedOrCrashed(sessionDir, metadata, 'Fan-out process exited unexpectedly');
            cascade = metadata.status === 'crashed';
          }
        }
      }
      const legIds = budget.legs(metadata.legs);
      const { owner } = require('./utils/session-path').sessionOwnerAndDir(cwd, input.taskId); // the wave's project, which may not be the caller's
      if (cascade) {
        // Cascade to legs whose pollers died with the parent; one a live process has resumed since is left alone.
        for (const legId of legIds) {
          // The wave's own project only: readMetadata would follow the index to any project.
          let file; let legMeta = null;
          try {
            file = path.join(getSessionDir(owner, legId), 'metadata.json');
            legMeta = JSON.parse(readSessionFile(file));
          } catch { /* a refused id, no record here, or an unreadable one: left alone */ }
          if (legMeta && legMeta.status === 'running' && !isAlive(legMeta.pid)) {
            Object.assign(legMeta, { status: 'crashed', crashedAt: metadata.crashedAt, reason: 'Parent fan-out process killed' });
            writeFileAtomic(file, JSON.stringify(legMeta, null, 2), { mode: 0o600 });
          }
        }
      }
      const unrecorded = metadata.status === 'running' ? () => null : waveDocLegs(sessionDir); // a leg with no session record
      const legs = legIds.map((legId) => {
        let m = null; // from the wave's own project only, like the progress below: readMetadata would follow the index
        try {
          const text = readSessionFileIfPresent(path.join(getSessionDir(owner, legId), 'metadata.json'));
          m = text === null ? unrecorded(legId) : JSON.parse(text);
        } catch { /* a leg id the session door refuses, or an unreadable record: base fields */ }
        const leg = { taskId: shownId(legId), model: (m && m.model) || null, status: (m && m.status) || 'unknown', ...legReasonField(m), ...(agent ? lateErrorField(m) : {}) };
        try {
          const p = readProgress(getSessionDir(owner, legId));
          leg.messages = p.messages;
          leg.latestActivity = p.latest;
          leg.stalled = leg.status === 'running' && isStalled(p.lastActivityMs);
          leg.stage = p.stage;                                  // raw lifecycle stage
          leg.phase = deriveStage(leg.status, p.stage);         // coarse: starting|generating|folding|terminal
          leg.latestPreview = p.latestPreview;
          leg.lastActivityAt = p.lastActivityAt;
          // N3: enrichLegUsage returns the bare leg (no `usage` key) when
          // progress carries no usage yet (e.g. solo interactive legs, Task 8)
          // — merge only when present so we never put an undefined key on doc.
          const enriched = enrichLegUsage(leg, p.usage);
          if (enriched.usage) { leg.usage = enriched.usage; }
        } catch { /* no progress yet — leave base fields only */ }
        return leg;
      });
      const { TERMINAL_STATUSES } = require('./utils/result-schema');
      const done = legs.filter(l => TERMINAL_STATUSES.includes(l.status)).length;

      const ms = elapsedMs(metadata);
      const response = stampEnvelope('wave', {
        taskId: metadata.taskId, status: metadata.status,
        legsComplete: done, legsTotal: legs.length, legs, ...(budget.cut ? { legsCut: true } : {}),
        elapsed: `${Math.floor(ms / 60000)}m ${Math.floor((ms % 60000) / 1000)}s`,
        version: RUNNING_VERSION,
      });
      if (metadata.status === 'crashed' || metadata.status === 'error') {
        response.reason = waveReason(metadata, legs);
      }
      // Surface C (spec 4.3): additive read-time usage rollup + live marker.
      // sumWaveUsage tolerates legs with no usage (A8: cost-by-seat from
      // progress.json only, never a ledger) — safe even when no leg priced.
      response.usage = rollupWaveUsage(legs);
      markLive(response);
      const content = [{ type: 'text', text: JSON.stringify(forCaller(withEnginePreparation(response), opts)) }];
      appendVersionWarning(content);
      if (metadata.status === 'running') {
        content.push({ type: 'text', text: HEADLESS_STATUS_REMINDER });
      }
      return { content };
    }

    // A resume whose child has not taken the session over yet: the file still holds the previous run's end.
    const { starting, resumeFailed } = resumes.resumeState(sessionDir, metadata, launched);
    if (starting) { metadata = resumes.startingView(metadata); }

    if (metadata.status === 'running' && isProbeablePid(metadata.pid)) { // a file pid, probed: abort-coordinator.js
      try { process.kill(metadata.pid, 0); } catch (err) {
        // EPERM means the pid exists but we lack permission to signal it —
        // that's ALIVE, not dead (mirrors utils/abort-coordinator.js isAlive).
        if (err.code !== 'EPERM') { metadata = endedOrCrashed(sessionDir, metadata, 'Process exited unexpectedly'); }
      }
    }

    const ms = elapsedMs(metadata);
    const response = stampEnvelope('run', {
      taskId: metadata.taskId, status: metadata.status,
      elapsed: `${Math.floor(ms / 60000)}m ${Math.floor((ms % 60000) / 1000)}s`,
      version: RUNNING_VERSION,
    });
    if (metadata.model) { response.model = metadata.model; }

    // F6: agent-visible mode (headless|interactive). metadata.mode is written at
    // creation (CLI createSessionMetadata; MCP paths since F6); fall back to the
    // headless boolean for records created before that.
    if (metadata.mode) { response.mode = metadata.mode; }
    else if (metadata.headless !== undefined) { response.mode = metadata.headless ? 'headless' : 'interactive'; }

    if (metadata.status === 'running') {
      const progress = starting ? {} : readProgress(sessionDir); // starting: what is on disk is the previous run's
      Object.assign(response, progress); // messages/latest/lastActivity/lastActivityMs/lastActivityAt/latestPreview/stage
      response.messageCount = progress.messages;                       // stable agent-facing alias
      response.phase = deriveStage(metadata.status, progress.stage);   // coarse lifecycle

      // Surface C (spec 4.3): read-time cost resolution over the RAW usage the
      // Object.assign above just copied from progress.json (Task 8). N3: most
      // interactive/GUI runs write no progress.usage at all — enrichLegUsage
      // returns no `usage` key in that case, so NEVER assign it unconditionally
      // (that would leave the doc holding the unresolved raw {tokens,costReported}
      // shape, or an undefined key when progress.usage was absent).
      const { enrichLegUsage } = require('./observe/live-doc');
      const enr = enrichLegUsage({ model: metadata.model }, progress.usage);
      if (enr.usage) { response.usage = enr.usage; }
      else { delete response.usage; }

      // Stall detection: flag when no activity for 2+ minutes
      const STALL_THRESHOLD_MS = 120000;
      if (metadata.headless && progress.lastActivityMs !== null && progress.lastActivityMs > STALL_THRESHOLD_MS) {
        response.stalled = true;
        response.stalledForSeconds = Math.floor(progress.lastActivityMs / 1000);
        response.recovery = `This session appears stalled (no activity for ${response.stalledForSeconds}s). ` +
          `To recover: 1) call amicus_abort with taskId "${input.taskId}" ` +
          `2) a few seconds later, call amicus_resume with taskId "${input.taskId}" and noUi: true to pick up where it left off.`;
      }

      if (metadata.headless) {
        response.next_poll = computeNextPoll();
      }
    } else {
      response.phase = deriveStage(metadata.status, undefined);        // 'terminal'
    }
    if (metadata.status === 'crashed' || metadata.status === 'error') {
      response.reason = metadata.reason || 'Unknown error';
    }
    if (resumeFailed) { response.resumeFailed = resumeFailed; }
    if (agent) { Object.assign(response, lateErrorField(metadata)); } // N-01's rider, for an agent (mcp-agent-text.js)
    require('./observe/live-doc').markLive(response);
    const content = [{ type: 'text', text: JSON.stringify(forCaller(withEnginePreparation(response), opts)) }];
    appendVersionWarning(content);
    if (metadata.status === 'running' && metadata.headless) {
      content.push({ type: 'text', text: HEADLESS_STATUS_REMINDER });
    }
    return { content };
  },

  async amicus_wait(input, project, mcpServer, opts) {
    // statusFn injection avoids a circular require and inherits amicus_status's
    // crash detection + wave leg rollup on every poll tick.
    return runWait(input, project, {
      statusFn: (i, p) => handlers.amicus_status(i, p, mcpServer, opts),
      // Task 15 (spec §5.3): best-effort mcp-notify delivery. mcpServer here
      // is the McpServer instance the dispatch loop passes as the 3rd arg
      // (server.js:register); mcpServer.server is the underlying low-level
      // SDK Server that exposes sendLoggingMessage. A throw or an unsupported
      // transport degrades silently — advisory only, never affects the wait.
      notify: (payload) => {
        try { if (mcpServer && mcpServer.server) { mcpServer.server.sendLoggingMessage(payload); } }
        catch { /* best-effort; a send failure is a debug log only */ }
      },
    });
  },

  async amicus_read(input, project) {
    const cwd = project || getProjectDir(input.project);
    const sessionDir = safeSessionDir(cwd, input.taskId);
    if (!fs.existsSync(sessionDir)) {
      return notFoundResult(input.taskId, cwd, AGENT_FACING); // #281: names an outside council run's address (mcp-not-found.js)
    }

    const readMeta = (() => {
      try { const m = JSON.parse(readSessionFile(path.join(sessionDir, 'metadata.json'))); return m && typeof m === 'object' ? m : {}; }
      catch { return {}; }
    })();
    if (readMeta.type === 'wave' && (input.mode || 'summary') === 'summary') {
      const wavePath = path.join(sessionDir, 'wave.json');
      const waveText = readSessionFileIfPresent(wavePath); // null: missing, or a link (utils/run-file-read.js)
      if (waveText !== null) {
        // Fence the whole wave.json text: it embeds each leg's folded-back
        // summary/error, which is untrusted model prose entering the parent
        // context (same blunt whole-text treatment as the single-session fence).
        // Sliced BEFORE fencing (15a.3/B17) so the fence markup itself is
        // never truncated.
        const { body } = sliceForRead(waveText, input);
        return textResult(fenceSidecarOutput(body));
      }
      const legCount = Array.isArray(readMeta.legs) ? readMeta.legs.length : 0;
      const cap = require('./utils/leg-budget').legCap(); // a count only, but never the file's own number past the cap
      const legsTotal = legCount > cap ? `more than ${cap}` : legCount;
      const stillRunning = !readMeta.status || readMeta.status === 'running';
      const msg = stillRunning
        ? `Wave ${input.taskId} is still running (${legsTotal} legs). Preferred: call amicus_wait ` +
          'with this waveId — one blocking call replaces polling. Fallback: poll amicus_status.'
        : `Wave ${input.taskId} ended with status '${shownStatus(readMeta.status)}' before writing wave.json ` +
          '(fan-out may have been killed). Read individual legs by taskId, or use mode \'metadata\'.';
      return textResult(msg);
    }

    const mode = input.mode || 'summary';
    if (mode === 'metadata') {
      // metadata is small structured JSON: exempt from offset/limit/tail (a
      // caller slicing JSON would just break parsing), but still cap-defended
      // defensively — apply the SAME notice convention. It is file text, so it
      // goes inside the untrusted-output fence like the summary (the caller
      // parses the JSON between the fence's notice and its closing tag).
      const metaText = readSessionFile(path.join(sessionDir, 'metadata.json'));
      const { body } = sliceForRead(agentMetadataText(metaText), {});
      return textResult(fenceSidecarOutput(body));
    }
    if (mode === 'conversation') {
      const convPath = path.join(sessionDir, 'conversation.jsonl');
      const convText = readSessionFileIfPresent(convPath);
      if (convText === null) { return textResult('No conversation recorded.'); }
      // Fence the whole conversation dump in ONE fence (not per-line): it is
      // untrusted model prose entering the parent context. Sliced BEFORE
      // fencing (15a.3/B17) so the fence markup itself is never truncated.
      const { body } = sliceForRead(convText, input);
      return textResult(fenceSidecarOutput(body));
    }
    // Default: summary
    const summaryPath = path.join(sessionDir, 'summary.md');
    const metaForRead = (() => {
      try { const m = JSON.parse(readSessionFile(path.join(sessionDir, 'metadata.json'))); return m && typeof m === 'object' ? m : {}; }
      catch { return {}; }
    })();
    const summaryText = readSessionFileIfPresent(summaryPath) || '';
    // The header and the notes are built from sanitized values (a planted model forges no line) and come
    // first on the first page only; offset/limit/tail page the summary text itself (docs/usage.md).
    const header = metaForRead.model ? `${agentLine('**Model:**', metaForRead.model)}\n\n` : '';
    // A run that ended in a failed terminal status may have no usable summary:
    // a crashed/timed-out run never writes summary.md, and a fast-failed
    // shared-server run writes an EXISTING 0-byte summary.md. In both cases
    // surface metadata.reason instead of a bare "No summary available" or an
    // empty body (#36). An errored or crashed run that has text says why below.
    if (FAILED_TERMINAL_STATUSES.includes(metaForRead.status) && !summaryText.trim()) {
      const status = shownStatus(metaForRead.status);
      const fenced = fenceSidecarOutput(`${header}${agentLine('**Reason:**', metaForRead.reason || 'Unknown error')}`); // file text: inside the fence
      return textResult(`**Status:** ${status}\n\n${fenced}\n\n(No summary — the session ended in status '${status}'.)`);
    }
    if (!summaryText.trim()) {
      return textResult('No summary available (session may still be running or was not folded).');
    }
    // Fence the folded-back summary: it is untrusted model prose entering the
    // parent context (inbound mirror of prompt-builder's outbound fence). Same
    // fence also wraps wave-summary and conversation-mode reads above (B03);
    // mode=metadata and every --json contract stay unfenced (structured data).
    // Sliced BEFORE fencing (15a.3/B17). The model header is prepended before
    // slicing, so it counts against offset/limit/the cap like the rest of the
    // body — an explicit offset can page past it, same as any other prose.
    const { body: slicedSummary } = sliceForRead(summaryText, input);
    const firstPage = !(typeof input.offset === 'number' && input.offset > 0);
    if (firstPage && ['error', 'crashed'].includes(metaForRead.status)) { // the text can be an earlier run's: say why this one failed first
      const why = `${agentLine('**Reason:**', metaForRead.reason || 'Unknown error')}\n\n${SAVED_TEXT_NOTE}\n\n`;
      return textResult(`**Status:** ${shownStatus(metaForRead.status)}\n\n${fenceSidecarOutput(header + why + readNotesBlock(metaForRead) + slicedSummary)}`);
    }
    return textResult(fenceSidecarOutput((firstPage ? header + readNotesBlock(metaForRead) : '') + slicedSummary));
  },

  async amicus_list(input, project, mcpServer, opts) {
    const cwd = project || getProjectDir(input.project);
    const root = sessionsRootIfSafe(cwd); // the resolver's path (src/utils/fence-resolver.js), or null
    if (!root || !fs.existsSync(root)) { return textResult('No amicus sessions found.'); }

    // v4.7 F8 (D14): one enumeration behind both the CLI and MCP list surfaces
    // — enumerateSessions is the shared core (src/sidecar/read.js).
    const { enumerateSessions, searchSessions } = require('./sidecar/read');
    const byId = new Map();
    for (const row of enumerateSessions(cwd, {})) { byId.set(row.id, row); }

    // v4.0 §8: council runs are pointer files in the same sessions root — merge
    // them as first-class rows (type 'council-run') before sorting/filtering.
    const councilRows = require('./mcp-council-run').listCouncilRuns(cwd);
    let sessions = Array.from(byId.values()).concat(councilRows)
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

    if (input.status && input.status !== 'all') {
      sessions = sessions.filter(s => s.status === input.status);
    }
    // v4.7 F8 (D15, errata E-PR3-5): search runs on RAW briefing material —
    // BEFORE the sanitize/enrich pass below truncates row.briefing to an
    // 80-char preview. Council rows' material is read straight off disk
    // inside searchSessions; the `briefing` merged onto them here is already
    // listCouncilRuns' own sanitized preview and is never used for matching.
    if (input.search) { sessions = searchSessions(sessions, input.search, { project: cwd }); }
    if (sessions.length === 0) { return textResult('No amicus sessions found.'); }

    // Rows are re-grafted here with the EXACT decorations this handler always
    // applied: sanitized (not raw) briefing, and running-only live-progress
    // enrichment. Council rows already carry a sanitized briefing from
    // listCouncilRuns, so they're left alone.
    for (const row of sessions) {
      if (row.type === 'council-run') { continue; }
      row.briefing = sanitizePreview(String(row.briefing || ''), 80);
      // Live-progress enrichment for RUNNING sessions only — readProgress
      // parses conversation.jsonl, so terminal rows stay cheap.
      if (row.status === 'running') {
        try {
          const p = readProgress(path.join(root, row.id));
          row.phase = deriveStage(row.status, p.stage);
          row.messageCount = p.messages;
          row.lastActivityAt = p.lastActivityAt;
          row.latestPreview = p.latestPreview;
        } catch { /* progress optional */ }
      }
    }

    return textResult(JSON.stringify(forCaller(sessions, opts), null, 2));
  },

  async amicus_resume(input, project, mcpServer) {
    const cwd = project || getProjectDir(input.project);
    // The project is judged ONCE (utils/session-path.js :: sessionOwnerAndDir; an index row only through the project door,
    // mcp-index-door.js): the debug-log folder, the child's --cwd and the launch record all use that one result.
    const { owner, dir: sessionDir } = require('./utils/session-path').sessionOwnerAndDir(cwd, input.taskId);
    const refused = refuseIfRunningHere(sessionDir, input.taskId, 'resumed');
    if (refused) { return refused; }
    const args = ['resume', input.taskId, '--client', detectClient(mcpServer), '--cwd', owner];
    if (input.noUi) { args.push('--no-ui', '--agent', 'build'); }
    if (input.timeout) { args.push('--timeout', String(input.timeout)); }
    let child;
    try { child = resumes.startResume(sessionDir, () => readMetadata(input.taskId, owner), () => spawnSidecarProcess(args, sessionDir)); } catch (err) {
      return textResult(agentLine('Failed to resume:', err.message), true);
    }
    recordChild(input.taskId, owner, child);
    const pcn = projectConfigNotice(owner); // once per result: a `notices` entry and one text line (mcp-notices.js)
    const res = textResult(JSON.stringify(stampEnvelope('run', {
      taskId: input.taskId, status: 'running', ...pcn.fields,
      message: 'Session resumed. Use amicus_status to check progress.',
    })));
    res.content.push(...pcn.blocks, ...logNoticeBlocks(child));
    return res;
  },

  async amicus_continue(input, project, mcpServer) {
    // Model routing parity with amicus_start (#61 whole-branch review FIX 3,
    // Task 6.2 follow-up): an explicit --model on continue used to be
    // pre-checked only with the legacy tryResolveModel (alias-existence-only),
    // so an unroutable model (e.g. a gateway-only vendor with no OpenRouter
    // key) spawned a child that then died opaquely trying to launch it.
    // Route it through the SAME gateway router amicus_start uses instead, and
    // return the same structured model_route_error on failure — never spawn.
    // The no-`--model` inherit-prior-session-model path is UNCHANGED: nothing
    // below runs, and handleContinue reuses the prior concrete model verbatim.
    let resolvedModel;
    let routedForNotice = null;
    if (input.model) {
      const { resolveGatewayMode } = require('./utils/config');
      const { resolveRouteForLaunch } = require('./utils/route-launch');
      const { toErrorDocFields } = require('./utils/route-error');
      const { resolveModelInputOrDefault } = require('./utils/model-input-default');

      const modelInput = resolveModelInputOrDefault(input.model);
      const routeResult = await resolveRouteForLaunch({
        model: modelInput,
        gatewayMode: resolveGatewayMode(input.gateway),
        source: 'mcp',
        allowSelection: false,
        validateModel: true,
        deferMigrationPersist: true, // persisted only once the call goes ahead (below)
      });
      if (routeResult.kind !== 'resolved') {
        const { buildErrorDoc } = require('./utils/error-doc');
        return {
          isError: true,
          content: [{ type: 'text', text: JSON.stringify(buildErrorDoc(toErrorDocFields(routeResult))) }],
        };
      }
      resolvedModel = routeResult.executableId;
      routedForNotice = routeResult;
    }

    const cwd = project || getProjectDir(input.project);
    const { generateTaskId } = require('./sidecar/start');
    const newTaskId = generateTaskId();
    // New continuation session → canonical amicus dir (writes).
    const sessionDir = getSessionDir(cwd, newTaskId);

    // BL-1: the follow-up prompt goes via file, not inline, so a long prompt is
    // never truncated by the ~32KB Windows command-line cap. handleContinue reads
    // --prompt-file. The briefing is written into the NEW session dir below.
    const briefingPath = path.join(sessionDir, 'briefing.md');
    const args = ['continue', input.taskId, '--prompt-file', briefingPath,
      '--task-id', newTaskId, '--client', detectClient(mcpServer), '--cwd', cwd];
    // resolvedModel is the router's executableId (never the raw alias) — a
    // routing failure already returned above, so this is only reached when
    // input.model was absent (resolvedModel stays undefined) or resolved.
    if (resolvedModel) { args.push('--model', resolvedModel); }
    // #61 Task 7.3: forward the caller's gateway preference to the spawned
    // CLI child too — handleContinue still does its OWN routing (it's the
    // one wiring --model/--gateway into a resolved session), this just keeps
    // the child's own resolution consistent with what was already decided.
    if (input.gateway) { args.push('--gateway', input.gateway); }
    if (input.noUi) { args.push('--no-ui', '--agent', 'build'); }
    if (input.timeout) { args.push('--timeout', String(input.timeout)); }
    if (input.contextTurns)     { args.push('--context-turns', String(input.contextTurns)); }
    if (input.contextMaxTokens) { args.push('--context-max-tokens', String(input.contextMaxTokens)); }
    try { buildChildArgv(args); } catch (err) { return textResult(`Failed to continue: ${err.message}`, true); } // D3: judged before the session dir is written
    // The PREVIOUS session, found as amicus_resume finds it.
    const refused = refuseIfRunningHere(require('./utils/session-path').sessionOwnerAndDir(cwd, input.taskId).dir, input.taskId, 'continued');
    if (refused) { return refused; }
    if (routedForNotice && routedForNotice.migrationVendor) { require('./utils/route-launch').persistMigrationNotice(routedForNotice); }
    let child;
    try {
      fs.mkdirSync(sessionDir, { recursive: true, mode: 0o700 });
      writeSessionFile(briefingPath, input.prompt, { mode: 0o600 });
      child = spawnSidecarProcess(args, sessionDir);
    } catch (err) {
      return textResult(agentLine('Failed to continue:', err.message), true);
    }
    recordChild(newTaskId, cwd, child);
    recordSession(newTaskId, cwd); // #40: global index for cross-project lookup
    // As amicus_start does: the session can be waited on at once, and a child that dies first ends as crashed.
    if (child && child.pid) {
      writePlaceholder(sessionDir, {
        taskId: newTaskId, status: 'running', pid: child.pid, createdAt: new Date().toISOString(),
        headless: !!input.noUi, mode: input.noUi ? 'headless' : 'interactive', briefing: input.prompt,
      });
    }
    const pcn = projectConfigNotice(cwd); // once per result: a `notices` entry and one text line (mcp-notices.js)
    const res = textResult(JSON.stringify(stampEnvelope('run', {
      taskId: newTaskId, status: 'running', ...pcn.fields,
      message: 'Continuation started. Use amicus_status to check progress.',
    })));
    res.content.push(...pcn.blocks, ...logNoticeBlocks(child));
    return res;
  },

  async amicus_abort(input, project, mcpServer, opts) {
    const cwd = project || getProjectDir(input.project);
    const metadata = readMetadata(input.taskId, cwd);
    if (!metadata) {
      // Council runs resolve via the sessions-dir pointer file (v4.0 §8):
      // mark run.json aborted + cascade to the active wave/leg records.
      const council = require('./mcp-council-run').abortCouncilRun(cwd, input.taskId);
      if (council) {
        if (council.refusedTooMany) { return textResult(council.refusedTooMany, true); } // over a ceiling: nothing changed
        if (council.alreadyTerminal) {
          return textResult(`Council run ${input.taskId} is not running (status: ${shownStatus(council.status)}).`);
        }
        return textResult(JSON.stringify(forCaller({
          taskId: input.taskId, status: 'aborted', legsAborted: council.cascaded, ...(council.processes ? { processes: council.processes } : {}), ...noticesField(council.notices), ...refusedField(council.refusedIds),
          ...(council.legsCut ? { legsCut: true, refusedCount: council.refusedCount } : {}), // the refused list, cut (utils/leg-budget.js)
          message: `Council run abort requested. ${council.cascaded} running leg(s) marked aborted; ` +
            require('./abort-process').stopSentence('council run', !!council.signalPlanned),
        }, opts)));
      }
      return notFoundResult(input.taskId, cwd, opts); // #281: names an outside council run's address (mcp-not-found.js)
    }
    if (metadata.status !== 'running') {
      return textResult(`Session ${input.taskId} is not running (status: ${shownStatus(metadata.status)}).`);
    }

    const sessionDir = safeSessionDir(cwd, input.taskId);
    const { markAborted } = require('./utils/session-abort');
    // Only a process amicus recorded itself is signalled; the file's pid and goPid are compared, never signalled (abort-process.js).
    const ap = require('./abort-process'); const plans = ap.plansFor({ project: cwd, taskId: input.taskId, meta: metadata });

    if (metadata.type === 'wave') {
      // Order is load-bearing: mark every running leg aborted BEFORE any kill
      // or wave-status write. A TerminateProcess'd orchestrator (Windows
      // process.kill) runs no signal handlers, and writing the wave status
      // first falsifies the crash-cascade gate in amicus_status — both used
      // to strand legs 'running' forever. Legs poll their own marker (~2s),
      // so a live orchestrator settles gracefully during the grace window.
      let legsAborted = 0;
      const refused = []; // a leg id the session door refuses: named and skipped, never written (the CLI's legDirOrSkip)
      const lb = require('./utils/leg-budget');
      const allLegs = lb.actionLegs(metadata.legs); // every leg, up to the ceiling; above it nothing is changed
      if (!allLegs) { return textResult(lb.ceilingSentence(), true); }
      for (const legId of allLegs) {
        let legDir;
        try { legDir = safeSessionDir(cwd, legId); } catch (err) { refused.push({ id: legId, why: err.message }); continue; }
        const rec = require('./utils/leg-record').readLegRecord(legDir); // a record that could not be read: named, as a door refusal is
        if (rec.why) { refused.push({ id: legId, why: rec.why }); continue; }
        if (rec.meta && rec.meta.status === 'running' && markAborted(legDir, 'wave abort (MCP)')) { legsAborted++; }
      }
      markAborted(sessionDir, 'manual abort (MCP)');
      // Fallback only: SIGTERM the orchestrator + its OWNED OpenCode server
      // if they outlive the grace window. Fire-and-forget — the tool result
      // must not block on the grace period.
      require('./utils/abort-signal').stopPlanned(plans).catch(() => { /* best-effort */ });
      return textResult(JSON.stringify(forCaller(stampEnvelope('abort', {
        taskId: input.taskId, status: 'aborted', legsAborted, ...ap.processesField(plans), ...ap.noticeField(plans), ...refusedField(lb.reportList(refused).list),
        ...(lb.reportList(refused).cut ? { legsCut: true, refusedCount: refused.length } : {}),
        message: `Wave abort requested. ${legsAborted} running leg(s) marked aborted; ` +
          ap.stopSentence('fan-out', require('./utils/abort-signal').mergePlans(plans).pids.length > 0),
      }), opts)));
    }

    // Single session: marker FIRST — the headless loop and the interactive
    // abort watch honor it within ~2s and tear down gracefully (mirror flush,
    // usage persist, server-side abortSession). SIGTERM only a process that
    // outlives the grace window. A session's goPid is never signalled (abort-process.js :: plansFor):
    // on the shared-server path it is the server every session shares (pid is null there and nothing is
    // recorded, so that path is marker-only by construction).
    markAborted(sessionDir, 'manual abort (MCP)');
    require('./utils/abort-signal').stopPlanned(plans).catch(() => { /* best-effort */ });

    return textResult(JSON.stringify(forCaller(stampEnvelope('abort', {
      taskId: input.taskId, status: 'aborted', ...ap.processesField(plans), ...ap.noticeField(plans),
      message: `Session abort requested. The session is marked aborted; ${ap.stopSentence('session', require('./utils/abort-signal').mergePlans(plans).pids.length > 0)}`,
    }), opts)));
  },

  async amicus_fanout(input, project, mcpServer) {
    const cwd = project || getProjectDir(input.project);
    // Task 15 (spec §5.3): validate onComplete FIRST, before any wave dir /
    // metadata is written — exec strings are rejected over MCP (the Zod enum
    // on the tool def already rejects them at the call boundary; this is
    // defense-in-depth for any caller that bypasses schema validation).
    const oc = validateOnComplete(input.onComplete);
    if (!oc.ok) { return textResult(oc.error, true); }
    const { generateTaskId } = require('./sidecar/start');
    const { deriveLegIds, DEFAULT_MAX_LEGS } = require('./sidecar/fanout');

    // v4.5 Task 15 (B7/F5): resolve `pack` IN-PROCESS before the models/council
    // validation below, same single-resolution rule as amicus_start/
    // amicus_council_run — never spawn --pack; this is the only place the
    // pack is resolved.
    let packRecord = null;
    const packNotices = [];
    // v4.5 HOLD-gate decision 1: pack-filled maxCost/template have no MCP
    // schema param of their own (see FANOUT_PACK_PARAM_MAP above) but must
    // still apply for CLI parity — applyPackToMcpInput hands them back here
    // instead of turning them into an ignore-notice; this handler forwards
    // them to the spawned CLI child's argv below.
    let packForward = {};
    const clientRoots = input.pack !== undefined ? await clientRootsOf(mcpServer) : []; // mcp-path-door.js :: mcpReadRoots
    const pk = require('./mcp-path-args').mcpPackRef(input.pack, cwd, clientRoots); // the text rule, then the door for a pack FILE
    if (pk.error) { return textResult(pk.error, true); }
    if (input.pack !== undefined) {
      // mcp-pack-apply.js: list items, the shared merge, then every merged value against this tool's schema; value-free refusals.
      const pr = require('./mcp-pack-apply').applyPackForMcp({
        toolName: 'amicus_fanout', packRef: pk.ref, expectedKind: 'fanout', input, paramMap: FANOUT_PACK_PARAM_MAP,
        readRoots: require('./mcp-path-door').mcpReadRoots({ project: cwd, clientRoots }),
      });
      // v4.5 final-review T15-m1: amicus_start's own pack-error branch above
      // keeps code+hint via buildErrorDoc's JSON envelope; amicus_fanout's
      // error surface is plain text, so the hint (e.g. PACK_NOT_FOUND's
      // 'amicus pack list') is appended to the message instead of being
      // converted into a JSON envelope, which would change this tool's
      // established response shape.
      if (pr.error) { return textResult(pr.error.message + (pr.error.hint ? `\n${pr.error.hint}` : ''), true); }
      packRecord = pr.packRecord;
      packNotices.push(...pr.notices);
      packForward = pr.forward;
    }
    // v4.5 Wave-1 review fix (I1/I2): validated HERE, before any wave dir /
    // metadata write — never blind. Same posture as the pack-error branch
    // above (plain text + appended hint; this handler is born-fenced, not JSON).
    const fwd = checkPackForward(packForward, packRecord, input.prompt, cwd);
    if (fwd.error) { return textResult(fwd.error.message + (fwd.error.hint ? `\n${fwd.error.hint}` : ''), true); }
    packNotices.push(...fwd.notices);

    // ⚠️ v4.7 PR7: the zod schema closes the TYPED door; a pack can push the same values through
    // the other one (validatePack checks option KEY names, never value types). Both entrances
    // reach the same spawn, so the check lives here, after pack merge, before any wave dir.
    if (typeof input.prompt !== 'string' || !input.prompt.trim()) {
      return textResult('Error: prompt must not be empty.', true);
    }
    if (input.timeout !== undefined
        && (typeof input.timeout !== 'number' || !Number.isFinite(input.timeout) || input.timeout <= 0)) {
      return textResult('Error: timeout must be a positive number of minutes.', true);
    }
    // #218 PR 4 whole-branch review (VCMD-2): a pack-filled `thinking` bypasses the zod enum here too.
    {
      const { validateThinkingLevel } = require('./utils/thinking-validators');
      const thinkingCheck = validateThinkingLevel(input.thinking);
      if (!thinkingCheck.valid) { return textResult(thinkingCheck.error, true); }
    }

    // Resolve a single effective models list (council OR models), validated
    // BEFORE any wave dir / metadata is written so a bad request never strands
    // a pid-less 'running' orphan wave.
    const inputModels = Array.isArray(input.models) ? input.models : [];
    const hasModels = inputModels.length > 0;
    const hasCouncil = typeof input.council === 'string' && input.council.trim();
    if (hasModels && hasCouncil) {
      return textResult("Pass exactly one of 'models' / 'council', not both.", true);
    }
    let effectiveModels;
    let droppedMembers = [];
    if (hasCouncil) {
      const { resolveCouncilMembers } = require('./utils/config');
      const { readCache } = require('./utils/model-catalog');
      const catalog = (readCache() || {}).models || [];
      const expanded = resolveCouncilMembers(input.council.trim(), catalog);
      if (expanded.error) { return textResult(expanded.error, true); }
      effectiveModels = expanded.models;
      droppedMembers = expanded.droppedMembers || [];
    } else if (hasModels) {
      effectiveModels = inputModels;
    } else {
      return textResult("Provide 'models' or 'council'.", true);
    }
    const envCap = Number(process.env.AMICUS_FANOUT_MAX_LEGS);
    const maxLegs = (Number.isInteger(envCap) && envCap > 0) ? envCap : DEFAULT_MAX_LEGS;
    if (effectiveModels.length > maxLegs) {
      return textResult(`Council/model list exceeds the fan-out cap of ${maxLegs} legs.`, true);
    }

    const waveId = generateTaskId();
    const legIds = deriveLegIds(waveId, effectiveModels.length);
    const waveDir = getSessionDir(cwd, waveId);

    // ⚠️ W1-M4 (v4.7 PR7): childPromptPath is LOAD-BEARING: briefing.md, or briefing-input.md when a pack
    // template rendered (the child must never get `--prompt-file undefined`). Both paths are known before
    // anything is written, so the child's complete command line is built and judged HERE (lane
    // mcp-followups D3, mcp-child-argv.js): a refused value writes nothing.
    const briefingPath = path.join(waveDir, 'briefing.md');
    const childPromptPath = fwd.renderedPrompt !== undefined ? path.join(waveDir, 'briefing-input.md') : briefingPath;
    const args = [
      'fanout', '--models', effectiveModels.join(','),
      '--prompt-file', childPromptPath, '--wave-id', waveId,
      '--json', '--client', detectClient(mcpServer), '--cwd', cwd,
    ];
    const agent = input.agent || 'Build';
    args.push('--agent', agent);
    // #61 Task 7.3: forward the caller's gateway preference to the spawned
    // CLI child, which routes each leg's model (piece 2) — unlike
    // amicus_start, this handler never resolves any leg's route itself.
    if (input.gateway) { args.push('--gateway', input.gateway); }
    if (input.thinking)      { args.push('--thinking', input.thinking); }
    if (input.timeout)       { args.push('--timeout', String(input.timeout)); }
    if (input.summaryLength) { args.push('--summary-length', input.summaryLength); }
    if (input.includeContext === false) { args.push('--no-context'); }
    // #10: forward cowork session pinning to the legs (parity with amicus_start),
    // so context-inheriting fanout launched from Cowork resolves the right parent.
    if (input.coworkProcess) { args.push('--cowork-process', input.coworkProcess); }
    if (input.parentSession) { args.push('--session-id', input.parentSession); }
    // v4.5 HOLD-gate decision 1: forward a pack-filled maxCost/template as
    // plain CLI flags — neither has an MCP schema param of its own, but CLI
    // parity requires them to apply anyway (a shared pack's spend cap and
    // briefing template must not silently vanish over MCP). Never pushed when
    // the pack didn't fill them; single-resolution rule unaffected (--pack
    // itself is never forwarded, only the two knobs it resolved to).
    if (packForward.maxCost !== undefined) { args.push('--max-cost', String(packForward.maxCost)); }
    if (packForward.template !== undefined) { args.push('--template', packForward.template); }
    // v4.7 F8 (D13, errata E-PR3-2): argv-only forward — unlike pack, this does
    // NOT pre-seed the wave metadata (no single-resolution rule forces it here);
    // the spawned CLI child's own cli-handlers-fanout.js stores the tag on wave
    // metadata itself (Task 3), so fanout.js's metaTag inherit arm has no MCP
    // producer and is defense-in-depth only.
    if (input.tag) { args.push('--tag', input.tag); }
    try { judgeChildArgv(args, { models: effectiveModels }); } catch (err) { return textResult(`Failed to start fan-out: ${err.message}`, true); } // list items judged before the join

    try {
      fs.mkdirSync(waveDir, { recursive: true, mode: 0o700 });
      // The prompt goes via file: the spawned command line must NOT carry it,
      // or it re-hits the ~32KB Windows argument cap (F4 spec §4.2).
      // ⚠️ W1-M4: briefing.md is the SEARCH CORPUS — src/sidecar/list-search.js reads it verbatim
      // — and a child that aborts before fanout.js:145 never re-renders it, leaving the wave
      // permanently unfindable by the text the user actually sees. Write the RENDERED text here
      // (parity with src/mcp-server.js :: amicus_start, whose own `renderedPrompt` was hoisted
      // above both of its branches in v4.9 W12 — see its W1-M4 block) and hand the child the raw input in a
      // sibling file, so its own later re-render still produces byte-identical output and
      // promptMeta.template provenance survives.
      const briefingText = fwd.renderedPrompt !== undefined ? fwd.renderedPrompt : input.prompt;
      writeSessionFile(briefingPath, briefingText, { mode: 0o600 });
      if (fwd.renderedPrompt !== undefined) {
        writeSessionFile(childPromptPath, input.prompt, { mode: 0o600 });
      }
      // ⚠️ W1-M4 rider (owner-approved fold): the `briefing` key below must stay — without it the
      // `list` BRIEFING column renders EMPTY for an aborted MCP wave, since only fanout.js:147
      // ever wrote a briefing key and an aborted child never reaches it.
      writeFileAtomic(path.join(waveDir, 'metadata.json'), JSON.stringify({
        taskId: waveId, type: 'wave', status: 'running', legs: legIds,
        models: effectiveModels, headless: true, createdAt: new Date().toISOString(),
        briefing: briefingText.slice(0, 200),
        // v4.5 Task 15: additive-only — absent (not null) without a pack.
        ...(packRecord ? { pack: packRecord } : {}),
      }, null, 2), { mode: 0o600 });
      // #40: index the wave AND each leg so status/read of any leg resolves the
      // project even when the default later defaults to a different one.
      recordSession(waveId, cwd);
      for (const legId of legIds) { recordSession(legId, cwd); }
    } catch (err) {
      return textResult(agentLine('Failed to prepare fan-out wave:', err.message), true);
    }

    let child;
    try { child = spawnSidecarProcess(args, waveDir); } catch (err) {
      // Best-effort: never leave a pid-less wave record claiming 'running'
      // forever (crash detection only probes records WITH a pid).
      try {
        const m = JSON.parse(readSessionFile(path.join(waveDir, 'metadata.json')));
        Object.assign(m, { status: 'error', reason: err.message, completedAt: new Date().toISOString() });
        writeFileAtomic(path.join(waveDir, 'metadata.json'), JSON.stringify(m, null, 2), { mode: 0o600 });
      } catch { /* best-effort */ }
      return textResult(agentLine('Failed to start fan-out:', err.message), true);
    }

    // v4.5 Wave-1 fix (I4): merge the child pid into the pre-seeded wave metadata
    // so crash detection can probe pid-bearing records (absent pid = unreapable phantom).
    if (child && child.pid) {
      recordChild(waveId, cwd, child); // the user-level process record, before metadata names the pid
      try {
        const m = JSON.parse(readSessionFile(path.join(waveDir, 'metadata.json')));
        Object.assign(m, { pid: child.pid });
        writeFileAtomic(path.join(waveDir, 'metadata.json'), JSON.stringify(m, null, 2), { mode: 0o600 });
      } catch { /* best-effort: metadata already has no pid */ }
    }
    // Task 15 (spec §5.3): the run is now known-launched under waveId — mark
    // it for a best-effort terminal notify. runWait's poll loop (mcp-wait.js)
    // is the only code that later sees this wave reach terminal state.
    if (oc.mode === 'mcp-notify') { requestMcpNotify(waveId); }

    const pcn = projectConfigNotice(cwd); // once per result: a `notices` entry and one text line (mcp-notices.js)
    const body = JSON.stringify(stampEnvelope('wave', {
      waveId, taskIds: legIds, status: 'running', mode: 'headless', ...pcn.fields,
      // A council seat that did not resolve: same {member, reason} shape amicus_council_run returns.
      ...(droppedMembers.length ? { droppedMembers } : {}),
      message: 'Fan-out started. Preferred: call amicus_wait with the waveId — one blocking call ' +
        'replaces polling; re-call it while it returns timedOut: true. Fallback: poll amicus_status ' +
        'with the waveId. Either way, amicus_read the waveId when complete.',
    }));
    const waveContent = [{ type: 'text', text: body }, ...pcn.blocks, ...logNoticeBlocks(child)];
    // v4.5 Task 15: pack notices (e.g. a bench-override) are non-fatal —
    // surfaced as extra content blocks, same precedent as amicus_start's
    // routeResult.notice handling above.
    for (const n of packNotices) { waveContent.push({ type: 'text', text: n }); }
    const { droppedMemberLine } = require('./utils/dropped-members');
    for (const dm of droppedMembers) { waveContent.push({ type: 'text', text: `Notice: ${droppedMemberLine(dm)}` }); }
    waveContent.push({ type: 'text', text: HEADLESS_START_REMINDER });
    return { content: waveContent };
  },

  async amicus_council_tally(input) {
    try {
      const { tally } = require('./council/tally');
      const record = tally(input);
      // Auto-append to the reliability ledger (parity with `amicus council
      // tally`). Best-effort: a ledger write failure must not fail the tally.
      // v4.9 W5.4 gate 3: task-run records never feed it — gated on the
      // RECORD's meta.intent (tally copies meta verbatim from the input).
      if (!(record.meta && record.meta.intent === 'task')) {
        try { require('./council/ledger').appendRun(record); } catch { /* best-effort */ }
      }
      // v4.0 §8 (H9): fence the JSON — council output summarizes untrusted
      // model prose entering the orchestrating agent's context. JSON intact
      // inside the fence; CLI --json stays unfenced (the programmatic channel).
      return textResult(fenceSidecarOutput(JSON.stringify(record)));
    } catch (err) { return textResult(agentLine('council tally failed:', err.message), true); }
  },

  async amicus_council_stats() {
    try {
      const { deriveReliability, buildStatsDoc } = require('./council/ledger');
      const { taskRuns, taskRunsError } = require('./council/task-record').readTaskStats();
      return textResult(fenceSidecarOutput(require('./council/run-text').terminalJson(buildStatsDoc(deriveReliability(), taskRuns, taskRunsError))));
    } catch (err) { return textResult(agentLine('council stats failed:', err.message), true); }
  },

  async amicus_verdict(input, project) {
    try {
      const { buildVerdict } = require('./council/verdict');
      // The chair's synthesis lives only in the engine's verdict.json /
      // chair-output.md, and this tool's output replaces verdict.json — so it
      // must be carried through or it is destroyed. Unlike the CLI there is no
      // run-folder path to anchor on (`record` arrives inline), so it is an
      // explicit input; omitted → null, never fabricated.
      // #87: seatLoss/degrades get the same additive-passthrough treatment —
      // present only when the caller supplies them, never fabricated here.
      // #307: coverage passes through like seatLoss, as the optional `coverage` argument (sanitized, never
      // thrown on: council/coverage.js :: sanitizeCoverage), and it wins. Without a usable one, when an outDir
      // names the run folder, its prior verdict.json (the same file this rebuild replaces) is where the record
      // is carried from, under the same runId guard; no outDir, or one outside the project, carries none.
      // The folder passes the same write door the render below uses BEFORE anything is read through it
      // (council/run-dir-guard.js :: guardRunDir: tests/mcp-project-arg-door.test.js pins that a network or
      // link path is never touched); a refusal here only means no prior coverage, the render still answers it.
      // 379: `sources` has no argument, so that file is its only carrier and the folder is needed even beside a usable
      // `coverage`. Named mutant "SOURCESLOSTWITHCOVERAGE": `if (!input.coverage && input.outDir)`; reddens tests/council/seat-sources.test.js
      // "amicus_verdict with an outDir, with and without a coverage argument; a folder outside the project is not read".
      let priorRunDir = null;
      if (input.outDir) {
        const priorCwd = project || getProjectDir(input.project);
        const priorDir = path.resolve(priorCwd, String(input.outDir));
        const pg = isPathInside(priorDir, priorCwd)
          ? require('./council/run-dir-guard').guardRunDir(priorCwd, priorDir, { inside: true, flag: 'an outDir' }) : { ok: false };
        if (pg.ok) { priorRunDir = pg.physical; }
      }
      const runId = input.record && input.record.meta && input.record.meta.runId;
      const priorOpts = { ...verdictCoverageOpts({ argument: input.coverage, runDir: priorRunDir, runId }),
        ...require('./council/seat-sources').priorSourcesOpts(priorRunDir, runId) };
      const verdict = buildVerdict(input.record, input.decisions || [],
        { overallVerdict: input.overallVerdict, ...priorOpts,
          ...(input.seatLoss ? { seatLoss: input.seatLoss } : {}),
          ...(Array.isArray(input.degrades) && input.degrades.length ? { degrades: input.degrades } : {}) });
      if (!input.render) {
        return textResult(fenceSidecarOutput(JSON.stringify(verdict)));
      }
      // v4.1 §4.5c: return the markdown rendering (so Cowork can assemble report.md
      // without Bash) and, when an outDir is given, refresh report.html on disk.
      const { buildReport } = require('./council/report');
      const md = buildReport({ verdict }, { format: 'md' });
      if (input.outDir) {
        // Containment parity with amicus_council_run (mcp-council-run.js): an
        // MCP-supplied outDir must not write outside the project directory.
        const cwd = project || getProjectDir(input.project);
        const outDir = path.resolve(cwd, String(input.outDir));
        if (!isPathInside(outDir, cwd)) {
          return textResult(`outDir must resolve to a path inside the project directory (${cwd}).`, true);
        }
        // The write door (council/run-dir-guard.js): resolved physically and inside the project, no link in it.
        const g = require('./council/run-dir-guard').guardRunDir(cwd, outDir, { inside: true, flag: 'an outDir' });
        if (!g.ok) { return textResult(g.message, true); }
        fs.mkdirSync(g.physical, { recursive: true, mode: 0o700 });
        require('./utils/run-file-write').writeRunFile(path.join(g.physical, 'report.html'), buildReport({ verdict }, { format: 'html' }), { mode: 0o600 });
      }
      return textResult(fenceSidecarOutput(md));
    } catch (err) { return textResult(agentLine('verdict build failed:', err.message), true); }
  },

  async amicus_council_run(input, project, mcpServer) {
    const cwd = project || getProjectDir(input.project);
    return require('./mcp-council-run').handleCouncilRunTool(input, cwd, {
      spawnFn: (a, d) => spawnSidecarProcess(a, d, 'run'), clientName: detectClient(mcpServer),
      clientRoots: await clientRootsOf(mcpServer), // mcp-path-door.js :: mcpReadRoots
    });
  },

  async amicus_setup() {
    const { checkElectronAvailable } = require('./sidecar/interactive-process');
    if (!checkElectronAvailable()) {
      return textResult(
        'The setup GUI cannot open because Electron is not installed, so no '
        + 'window appeared. Run `amicus setup` in your terminal instead — it '
        + 'falls back to a headless (readline) wizard for API key configuration.',
        true
      );
    }
    try { spawnSidecarProcess(['setup']); } catch (err) {
      return textResult(agentLine('Failed to launch setup:', err.message), true);
    }
    return textResult('Setup wizard launched. The Electron window should appear on your desktop.');
  },
  async amicus_guide() { return textResult(getGuideText()); },

  // Read-only; deliberately NOT fenced (spec 7.3 — spend docs are ids/numbers/
  // paths by construction, never model-generated prose). `project` here is the
  // dispatch-resolved cwd, used only to expand a literal '.' filterProject —
  // see src/mcp-spend.js's module docblock for why the row filter isn't named
  // `project` itself.
  amicus_spend: (input, project) => require('./mcp-spend').amicus_spend(input, project),
};
// One resolver memo per status poll and per list (utils/fence-memo.js): each directory is listed once, not once per leg or session.
for (const k of ['amicus_status', 'amicus_list']) { handlers[k] = ((f) => (...a) => require('./utils/fence-memo').withFenceMemo(() => f.apply(handlers, a)))(handlers[k]); }

/**
 * One tool call as the server runs it: the project door, then the handler. Every result, a refusal included, carries
 * the one-shot notices raised while it was made (mcp-pending-notices.js: a filesystem-root source, a session file that
 * was not read, the engine's preparation: mcp-engine-prepare.js), so the notice that explains a refusal is on it.
 * @param {string} name @param {object} input @param {object|null} server
 * @returns {Promise<object>}
 */
async function callTool(name, input, server) {
  const { withMcpNotices, queueMcpNotice } = require('./mcp-pending-notices');
  const { maybeAppendUpdateNotice } = require('./utils/update-notice');
  const finish = (result) => { queueMcpNotice(enginePreparationNotice()); return maybeAppendUpdateNotice(withMcpNotices(result)); };
  // Issue 374: a key replaced since the last call is used by this one, without a restart.
  try { require('./utils/env-loader').refreshCredentials(); } catch (err) { logger.warn('Keys were not refreshed', { code: err.code }); }
  try {
    const project = await resolveProjectDir(input.project, server);
    if (input && (input.taskId || input.waveId)) { await getClientRoot(server); } // cached for the index door (mcp-index-door.js)
    return finish(withClientRootNotice(await handlers[name](input, project, server, AGENT_FACING), server)); // agent-facing (mcp-agent-doc.js)
  } catch (err) {
    logger.error(`MCP tool error: ${name}`, { error: err.message });
    return finish(textResult(agentLine('Error:', err.message), true));
  }
}

/** Start the MCP server on stdio transport */
async function startMcpServer() {
  // The folder this process was started in, physical, captured once: a read root's anchor (mcp-path-door.js :: mcpReadRoots).
  try { require('./mcp-path-door').setServerStartDir(require('./utils/trusted-real').trustedRealpath(process.cwd())); } catch { /* none: it does not count */ }
  const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
  const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');
  const server = new McpServer(
    { name: 'amicus', version: require('../package.json').version },
    // Declare the `roots` capability so the client advertises its roots and we
    // can request them (roots/list) when no explicit project is supplied.
    { capabilities: { roots: {} } }
  );
  // Every session-index lookup in this process goes through the project door (mcp-index-door.js), with the client's
  // root as cached by getClientRoot (fetched below before a call that names an id).
  require('./mcp-index-door').installIndexDoor(() => cachedClientRoot(server));

  // MCP update notice (spec 2026-08-03): the MCP server replaces the CLI's
  // deliberately-skipped pre-command update check. Fire-and-forget — startup
  // is never delayed; when the async init resolves with an update known, one
  // stderr line lands in the client's MCP log. The per-result notice itself
  // is appended by maybeAppendUpdateNotice in callTool (above).
  const { initUpdateCheck, getUpdateInfo } = require('./utils/updater');
  initUpdateCheck().then(() => {
    const updateInfo = getUpdateInfo();
    if (updateInfo && updateInfo.hasUpdate) {
      process.stderr.write(
        `[amicus] update available: v${updateInfo.current} -> v${updateInfo.latest}\n`);
    }
  }).catch(() => { /* advisory only */ });

  for (const tool of getTools()) {
    const register = (name) => server.registerTool(
      name,
      { description: tool.description, inputSchema: tool.inputSchema, annotations: tool.annotations },
      (input) => callTool(tool.name, input, server)
    );
    register(tool.name);
  }
  process.on('SIGTERM', () => {
    abortPreparation(); // first: stops npm and releases its lock (utils/engine-prepare.js)
    sharedServer.shutdown();
    process.exit(0);
  });
  process.on('SIGINT', () => {
    abortPreparation();
    sharedServer.shutdown();
    process.exit(0);
  });
  // The engine's plugin package, fire-and-forget: Notice lines on stderr. After the handlers above, so its guard only
  // aborts on SIGTERM/SIGINT and never raises them again; it covers SIGHUP and exit (mcp-engine-prepare.js :: startBackgroundPreparation).
  startBackgroundPreparation();
  const transport = new StdioServerTransport();
  await server.connect(transport);
  process.stderr.write('[amicus] MCP server running on stdio\n');
}

module.exports = {
  handlers, startMcpServer, getProjectDir, resolveProjectDir, callTool, getClientRoot, takeClientRootNotice, withClientRootNotice,
  FANOUT_PACK_PARAM_MAP, SOLO_PACK_PARAM_MAP,
};
