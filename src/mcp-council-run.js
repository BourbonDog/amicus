// src/mcp-council-run.js
'use strict';

/**
 * @module mcp-council-run
 * MCP surface for headless council runs (spec §8): the amicus_council_run
 * handler (15th tool, born-fenced). Lives outside mcp-server.js
 * (grandfathered-oversized); the spawn helper is INJECTED by mcp-server at call
 * time to avoid a require cycle. The council-awareness helpers that
 * amicus_status / amicus_list / amicus_abort call now live in
 * mcp-council-awareness.js and are re-exported from here.
 */

const fs = require('fs');
const path = require('path');
const runState = require('./council/run-state');
const { fenceSidecarOutput } = require('./utils/untrusted-fence');
const { validateOnComplete, requestMcpNotify } = require('./mcp-notify');
const { agentLine } = require('./mcp-agent-doc'); // error lines that quote a message (mcp-agent-doc.js)
// v4.6 Plan 4 Task 4b: resolveBenchInput moved to its own leaf (size gate) —
// see mcp-council-bench.js's module docblock for why.
const { resolveBenchInput, auditBenchAliases } = require('./mcp-council-bench');

function textResult(text, isError) {
  const result = { content: [{ type: 'text', text }] };
  if (isError) { result.isError = true; }
  return result;
}

// COUNCIL_PACK_PARAM_MAP lives in its own leaf (P2-R16, the 300-line size
// gate: this file was at 298 with no room for Task 6's tools/agent block) —
// re-exported below unchanged so tests/pack/mcp-pack-params.test.js's
// existing `require('../../src/mcp-council-run')` import keeps working.
const { COUNCIL_PACK_PARAM_MAP } = require('./mcp-council-pack-map');

/**
 * amicus_council_run: validate → prep run dir → spawn CLI child → return
 * {runId, runDir} immediately (fenced).
 * @param {object} input tool input
 * @param {string} project resolved project dir
 * @param {{spawnFn: Function, clientName: string, autoOpen?: {decide: Function, launch: Function}}} helpers
 *   injected by mcp-server (`spawnFn` avoids a require cycle; a call without one is refused before any
 *   write); `autoOpen` is a v4.5 test seam (real modules used when absent). The argv rule is not injected.
 */
async function handleCouncilRunTool(input, project, helpers) {
  // Task 15 (spec §5.3): validate onComplete FIRST, before any run dir is
  // prepared — exec strings are rejected over MCP (the Zod enum on the tool
  // def already rejects them at the call boundary; this is defense-in-depth
  // for any caller that bypasses schema validation).
  const oc = validateOnComplete(input.onComplete);
  if (!oc.ok) { return textResult(oc.error, true); }
  const { CHAIR_DEFAULT } = require('./cli-council-run-bench'); // v4.9 W13 (PR #203 A6): one owner, not a second copy
  if (typeof input.briefingFile !== 'string' || !input.briefingFile.trim()) {
    return textResult("amicus_council_run requires 'briefingFile' (a path to the briefing).", true);
  }
  { const pathErr = require('./mcp-path-args').mcpPathArgsError(input, project); if (pathErr) { return textResult(pathErr, true); } } // text rule before any fs call on these
  const files = require('./mcp-path-args').mcpFileArgs(input, project, helpers.clientRoots); // then the door (mcp-path-door.js)
  if (files.error) { return textResult(files.error, true); }
  let briefing;
  try { briefing = fs.readFileSync(files.briefingFile, 'utf-8'); } // the physical path the door returned
  catch (e) { return textResult(`Cannot read briefingFile (${require('./council/run-text').runText(String(e.code || 'unreadable'))}).`, true); } // never the path
  if (briefing.charCodeAt(0) === 0xFEFF) { briefing = briefing.slice(1); }
  if (!briefing.trim()) { return textResult('briefingFile is empty.', true); } // never the agent's value

  // v4.5 Task 15 (B7/F5): resolve `pack` IN-PROCESS, before bench/chair/etc
  // resolution, so a pack-filled input.models/council/chair/critic/lenses/
  // timeoutMinutes/maxCost/gateway/debate flows through the SAME validation
  // below a typed value would (single-resolution rule: never spawn --pack —
  // this is the only place the pack is resolved).
  let packRecord = null;
  const notices = [];
  if (input.pack !== undefined) {
    // mcp-pack-apply.js: list items, the shared merge, then every merged value against this tool's schema; value-free refusals.
    const pr = require('./mcp-pack-apply').applyPackForMcp({
      toolName: 'amicus_council_run', packRef: files.pack, expectedKind: 'council', input, paramMap: COUNCIL_PACK_PARAM_MAP, readRoots: files.roots,
    });
    // v4.5 final-review T15-m1: amicus_start's own pack-error branch
    // (mcp-server.js) keeps code+hint via buildErrorDoc's JSON envelope; this
    // handler's error surface is plain text (born-fenced, not JSON), so the
    // hint (e.g. PACK_NOT_FOUND's 'amicus pack list') is appended to the
    // message instead of being converted into a JSON envelope, which would
    // change this tool's established response shape.
    if (pr.error) { return textResult(pr.error.message + (pr.error.hint ? `\n${pr.error.hint}` : ''), true); }
    packRecord = pr.packRecord;
    notices.push(...pr.notices);
  }
  // MCP has no template param of its own — a pack's briefing.template (merged
  // onto input.template above) is the only way one reaches this handler.
  // {{prompt}} = the briefingFile content; the RENDERED text is what lands in
  // briefing.md below (mirrors the CLI's single template-application point).
  let templateMeta = null;
  if (input.template !== undefined) {
    const { applyTemplate } = require('./template/apply');
    const t = applyTemplate({ templateRef: input.template, prompt: briefing, project });
    if (t.error) { return textResult(t.error.message, true); }
    briefing = t.prompt;
    templateMeta = t.promptMeta && t.promptMeta.template;
    notices.push(...t.notices);
  }

  const benchRes = resolveBenchInput(input);
  if (benchRes.error) { return textResult(benchRes.error, true); }
  const bench = benchRes.bench;
  const presetName = benchRes.presetName;
  const droppedMembers = benchRes.droppedMembers || [];
  if (bench.length < 2) { return textResult('A council needs at least 2 seats.', true); }
  const chair = (typeof input.chair === 'string' && input.chair.trim()) ? input.chair.trim() : CHAIR_DEFAULT;
  if (bench.includes(chair)) {
    return textResult(`The chair is a bench seat — pick a chair outside the bench (default: ${CHAIR_DEFAULT}).`, true); // never the value
  }
  const critic = (typeof input.critic === 'string' && input.critic.trim()) ? input.critic.trim() : null;
  if (critic && !bench.includes(critic)) {
    return textResult('The critic must be one of the bench seats.', true); // never the value
  }
  const lenses = Array.isArray(input.lenses) && input.lenses.length ? input.lenses : null;
  if (critic && lenses) { return textResult('critic and lenses are mutually exclusive in v4.0.', true); }
  if (lenses && lenses.length !== bench.length) {
    return textResult(`lenses needs exactly one lens per seat (${bench.length} seats, got ${lenses.length}).`, true);
  }
  if (input.timeoutMinutes !== undefined &&
      (typeof input.timeoutMinutes !== 'number' || !Number.isFinite(input.timeoutMinutes) || input.timeoutMinutes <= 0)) {
    return textResult('timeoutMinutes must be a positive number.', true);
  }
  if (input.maxCost !== undefined &&
      (typeof input.maxCost !== 'number' || !Number.isFinite(input.maxCost) || input.maxCost <= 0)) {
    return textResult('maxCost must be a positive number.', true);
  }
  // #307: the declared coverage is checked here, before anything is written or spawned; the child re-reads the file it is given (council/coverage.js).
  const badCoverage = input.coverage === undefined ? null : require('./council/coverage').checkDeclared(input.coverage);
  if (badCoverage) { return textResult(badCoverage, true); }
  // Spec 2026-09-11 §4 (P2-R28 supersedes P2-R25): --tools/--agent are refused together, before either is consulted, on every door. Tools that never touch the tree (webfetch, websearch, todowrite) ride through; local tools are refused naming the CLI.
  // #307 step 4 part 2: before the conflict check below. Named mutant "MCPAGENTREVIEWOFF": make this condition `false`; reddens tests/council/agent-review-refusal.test.js "a review run with agent is refused with the exact text, nothing spawned or written".
  if (require('./council/tree-text').agentOnReview(input)) {
    return textResult(require('./council/tree-text').MCP_AGENT_REVIEW_REFUSAL, true);
  }
  const toolsIn = (input.tools === undefined || input.tools === null) ? undefined : (Array.isArray(input.tools) ? input.tools : [String(input.tools)]);
  const mcpWording = (m) => m.replace(/^--tools:/, 'tools:').replace(/--agent Build/g, 'agent: "Build"').replace(/--intent task/g, 'intent: "task"').replace(/(?<!run )--tools/g, 'tools').replace(/--agent/g, 'agent'); // C6 (P2-R35): rewrites flag wording EXCEPT inside an actual `council run --tools ...` CLI suggestion (resolveRemoteOnlyTools's local-tool message), which stays literal.
  const conflict = require('./council/seat-tools').agentToolsConflict(input.agent, toolsIn);
  if (conflict) { return textResult(mcpWording(conflict), true); }
  const mt = (toolsIn !== undefined)
    ? require('./council/seat-tools').resolveRemoteOnlyTools(toolsIn, input.intent) : { ok: true, ids: [] };
  if (!mt.ok) { return textResult(mcpWording(mt.message), true); }
  const ws = require('./council/seat-web-search').mcpWebSearch({ agent: input.agent, intent: input.intent, tools: mt.ids, models: bench, critic, chair }); // #376: the child's own line goes to a log nobody reads
  if (ws.refusal) { return textResult(mcpWording(ws.refusal), true); }
  if (ws.line) { notices.push(ws.line); }
  const tr = require('./mcp-council-tree').resolveMcpTree(input, { project, clientRoots: helpers.clientRoots || [] }); // #307 step 3b: tree/treeRef, before anything is written
  if (tr.error) { return textResult(tr.error, true); }

  const { generateTaskId } = require('./sidecar/start');
  const runId = generateTaskId();
  // The v4.5 containment fence + D-04's in-use refusal, both before the first
  // write below: mcp-council-run-dir.js :: resolveMcpRunDir.
  const rd = require('./mcp-council-run-dir').resolveMcpRunDir(input, project, runId);
  if (rd.error) { return textResult(rd.error, true); }
  const runDir = rd.runDir;
  const briefingPath = path.join(runDir, 'briefing.md');
  const args = [
    'council', 'run', '--prompt-file', briefingPath, '--run-id', runId,
    '--out-dir', runDir, '--json', '--cwd', project,
    '--models', bench.join(','), '--chair', chair,
    '--client', helpers.clientName,
  ];
  if (critic) { args.push('--critic', critic); }
  if (lenses) { args.push('--lenses', lenses.join(',')); }
  if (input.timeoutMinutes) { args.push('--timeout', String(input.timeoutMinutes)); }
  if (typeof input.maxCost === 'number') { args.push('--max-cost', String(input.maxCost)); }
  if (input.gateway) { args.push('--gateway', input.gateway); }
  // v4.3 Task 3 (spec §7.1): the bench above is already expanded, so `--council`
  // itself is never spawned (it would collide with `--models`) — this internal,
  // undocumented flag carries the preset NAME through for attribution only.
  if (presetName) { args.push('--council-name', presetName); }
  // v4.6 Plan 4 Task 4b: same precedent as --council-name above — an internal,
  // undocumented passthrough. The child's own resolveBench has no literal
  // --council to re-resolve from, so without this it always resolves
  // droppedMembers: [] and the sink's dropped-members channel (Task 4) never
  // fires — a CLI `--council <preset>` run exits 2 on a dropped member while
  // an identical MCP run exits 0. Omitted when nothing dropped (and always
  // for bare `models` input) — argv stays byte-identical to today otherwise.
  if (droppedMembers.length) { args.push('--dropped-members', JSON.stringify(droppedMembers)); }
  // v4.1 §4.5b/§4.5d. claudeReviewFile is resolved against `project` for the same
  // reason outDir is — an MCP client may send a relative path, and the child's cwd
  // is the run dir. Validation of the file itself stays in the spawned engine's
  // pre-flight (run-assemble.preflightClaudeReview), so every entry point shares it.
  if (input.debate) { args.push('--debate'); }
  if (files.claudeReviewFile) { args.push('--claude-review', files.claudeReviewFile); } // the door's physical path
  if (input.noCostGate) { args.push('--no-cost-gate'); }
  args.push(...tr.args); // #307 step 3b (mcp-council-tree.js). Named mutant MCPNOTREEALWAYS: push '--no-tree' here unconditionally again.
  // v4.7 F8 (D13): the spawned CLI child's own cli-handlers-council-run.js
  // stores the tag on the run.json seed (Task 3) — this handler only forwards.
  if (input.tag) { args.push('--tag', input.tag); }
  // v4.9 W5.2: emit-when-'task' — 'review' (the zod-declared default spelled
  // out) never reaches the child's argv; review-run argv stays byte-identical.
  if (input.intent === 'task') { args.push('--intent', 'task'); }
  // Spec 2026-09-11 §4: remote tools + the Plan|Build override ride to the child as argv (the CLI door and runCouncil validate them again).
  // Named mutant TOOLSEMITALWAYS: `mt.ids` (an array) is always truthy even when empty — swapping `.length` for a bare `mt.ids` check pushes `--tools ''` on every run; reddens 'absent tools/agent leave the argv byte-identical' in tests/mcp-council-run.test.js.
  if (mt.ids.length) { args.push('--tools', mt.ids.join(',')); }
  if (input.agent) { args.push('--agent', input.agent); }
  // #307: the parent writes the declared numbers to <runDir>/coverage.json below and passes that path; no agent-supplied path is read.
  const coveragePath = path.join(runDir, 'coverage.json');
  if (input.coverage) { args.push('--coverage', coveragePath); }
  // Fail closed, before the first write: the rule is required here, never injected, and the starter must be present.
  if (typeof helpers.spawnFn !== 'function') { return textResult('Failed to start council run: no child process starter was supplied.', true); }
  try { require('./mcp-child-argv').judgeChildArgv(args, { models: bench, lenses, tools: mt.ids }); } catch (err) { return textResult(`Failed to start council run: ${err.message}`, true); }
  try {
    fs.mkdirSync(runDir, { recursive: true, mode: 0o700 });
    require('./utils/run-file-write').writeRunFile(briefingPath, briefing, { mode: 0o600 }); // refused when briefing.md is a link
    if (input.coverage) { require('./utils/run-file-write').writeRunFile(coveragePath, JSON.stringify(input.coverage), { mode: 0o600 }); }
    runState.initRun(runDir, {
      schemaVersion: 2, type: 'council-run', runId, status: 'running', stages: [],
      bench, chair, critic, lenses, labelMap: null,
      options: {
        timeout: input.timeoutMinutes || null,
        maxCost: (typeof input.maxCost === 'number') ? input.maxCost : null,
        gateway: input.gateway || 'auto', outDir: runDir,
      },
      // v4.5 Task 15: additive-only — absent (not null) without a pack. The
      // spawned child's own seed omits `pack` (never passed --pack); initRun's
      // plain shallow merge (run-state.js) preserves this pre-seeded value —
      // pinned behavior, Task 12.
      ...(packRecord ? { pack: packRecord } : {}),
      // v4.5 Wave 2: additive, same preserved-across-the-child's-own-initRun
      // precedent as `pack` above — absent (never []) when nothing dropped.
      ...(droppedMembers.length ? { droppedMembers } : {}),
      // T15-m2 (v4.7): additive-only — absent (not null) without a pack-forwarded
      // template. Same preserved-across-the-child's-own-initRun precedent as
      // `pack`/`droppedMembers` above (run-state.js:104-110).
      ...(templateMeta ? { template: templateMeta } : {}),
      // Never add `pid` or `completedAt` here, nor a status other than 'running': `council/run-state.js :: otherRunInDir` exempts only this live same-id pre-seed, and a refused child is silent (its stdout is discarded).
      usage: null, createdAt: new Date().toISOString(),
    });
    runState.writePointer(project, runId, runDir);
  } catch (err) {
    return textResult(agentLine('Failed to prepare council run:', err.message), true);
  }

  let child;
  try { child = helpers.spawnFn(args, runDir); } catch (err) {
    try {
      runState.checkpoint(runDir, { status: 'error', error: { code: 'INTERNAL', message: err.message }, completedAt: new Date().toISOString() });
    } catch { /* best-effort */ }
    return textResult(agentLine('Failed to start council run:', err.message), true);
  }
  // The user-level process record first (what an abort signals), before any project file names the pid;
  // a record that cannot be written is said on this result through the child's notice (below).
  require('./mcp-launch-record').recordLaunch(runId, project, child); // its own launch record (never another's)
  // Record the child's pid NOW: the engine writes its own pid at startup, but a
  // child that dies before that leaves a pid-less status:'running' run.json that
  // crash detection skips and abort cannot signal. Written to its own file, not
  // patched into run.json — the child owns run.json and a cross-process
  // read-merge-write has no lock (see run-state.writeSpawnPid).
  try { if (typeof child?.pid === 'number') { runState.writeSpawnPid(runDir, child.pid); } }
  catch { /* best-effort */ }
  // PR #207 round 2 (A1) + round 5 (A1): the alias-shadow notice's MCP surface,
  // sited past every return that discards `notices` — rationale on its own def.
  auditBenchAliases(bench, chair, critic, notices);
  if (child && typeof child.logNotice === 'string') { notices.push(child.logNotice); } // mcp-debug-log.js: the child started without its log
  // Task 15 (spec §5.3): the run is now known-launched under runId — mark it
  // for a best-effort terminal notify. runWait's poll loop (mcp-wait.js) is
  // the only code that later sees this council run reach terminal state.
  if (oc.mode === 'mcp-notify') { requestMcpNotify(runId); }

  // ★ v4.5 auto-open (spec §6): mcp-council-auto-open.js :: autoOpenWorkspace (moved there for the size gate).
  const { workspaceOpened, workspaceOpenReason } = require('./mcp-council-auto-open').autoOpenWorkspace(input, project, runId, helpers);

  const pcn = require('./mcp-notices').projectConfigNotice(project); // once per result (mcp-notices.js)
  const body = JSON.stringify({
    schemaVersion: 2, type: 'council-run', runId, runDir, status: 'running',
    message: 'Council run started. Preferred: call amicus_wait with the runId — one blocking ' +
      'call replaces polling; re-call it while it returns timedOut: true. Fallback: poll ' +
      'amicus_status with the runId. Artifacts land in runDir (verdict.json, report.html).' +
      (tr.requested === 'none' ? '' : ' What the seats could read (a copy of the repository, or the briefing only and why) is in the tree field of amicus_status and amicus_wait.'),
    tree: { requested: tr.requested, ...(tr.treeJudges === undefined ? {} : { treeJudges: tr.treeJudges }) }, // Named mutant TREESENTENCEALWAYS: add the sentence above when requested is 'none' too.
    workspaceOpened,
    ...(workspaceOpenReason ? { workspaceOpenReason } : {}),
    // v4.5 Wave 2: otherwise invisible here short of separately reading run.json.
    ...(droppedMembers.length ? { droppedMembers } : {}),
    ...pcn.fields,
  });
  // Born-fenced (spec §8): council MCP tool text is wrapped like amicus_read.
  const content = [{ type: 'text', text: fenceSidecarOutput(body) }, ...pcn.blocks];
  // v4.5 Task 15: pack/template notices (e.g. a bench-override) are non-fatal —
  // surfaced as extra unfenced content blocks, same precedent as
  // mcp-server.js's routeResult.notice (amicus_start). PR #207 round 2 (A1)
  // added a third producer: the alias-shadow lines from auditBenchAliases.
  for (const n of notices) { content.push({ type: 'text', text: n }); }
  return { content };
}

// The council-awareness helpers live in their own module; re-exported here so
// mcp-server and cli-handlers-abort keep requiring one council MCP entry point.
const awareness = require('./mcp-council-awareness');

module.exports = {
  handleCouncilRunTool,
  COUNCIL_PACK_PARAM_MAP,
  buildCouncilStatusPayload: awareness.buildCouncilStatusPayload,
  listCouncilRuns: awareness.listCouncilRuns,
  abortCouncilRun: awareness.abortCouncilRun,
};
