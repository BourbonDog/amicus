/**
 * Council Workspace — run detail: defensive parse of run.json / tally.json /
 * verdict.json + the derived view models the renderer paints (v4.4 §4.5
 * workspace:get-run, §5.2, §9). Malformed JSON yields {parseError, rawPath}
 * per document — one bad file never blanks the whole run (spec §9 row 1).
 * Read-only (§6.2).
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { formatCost } = require('../utils/pricing');
const { isLateError, lateErrorText } = require('../utils/late-error'); // N-01
const { readPointer } = require('./run-scan');
const { buildNamePairs } = require('./blind-mode');
const { buildMatrixModel } = require('./matrix-model');
const { artifactAllowlist, isSeatTable } = require('./artifact-guard');
const { fenceRunDir } = require('../utils/path-fence');
const { runText } = require('../council/run-text');

/**
 * Shared terminal-status list (also mirrored renderer-side in live-model.js).
 * ⚠️ DE-ROT (F26): deliberate HAND-COPY of src/observe/live-doc.js:18 `TERMINAL`,
 * names and order byte-identical. Do NOT require() it — Task 3 is Phase 1
 * ("zero v4.3") and live-doc.js is v4.3. Not to be confused with the shipped
 * src/utils/result-schema.js:15 TERMINAL_STATUSES, which is the LEG set (no 'partial').
 */
// ⚠️ v4.4.1 A1: 'timed-out' added alongside 'timeout' — see the long note at
// src/observe/live-doc.js:18 for why both spellings are real and which producer writes each.
// Council run.json only ever carries aborted|complete|error|partial (run-finalize.js:38
// statusForExit), so the new name is inert for THIS module's own reads; it is carried anyway
// because the drift pin demands byte-identity with the source list, and that pin is the only
// thing keeping the three copies honest.
const TERMINAL_STATUSES = ['complete', 'partial', 'error', 'crashed', 'aborted', 'timeout', 'timed-out', 'idle-timeout'];

/** Friendly labels for known v4.0 stage names; unknown names pass through raw
 *  — the graceful-when-present rule (spec §5.2). */
// ⚠️ PRE-FLIGHT (P1): this table was a DIFFERENT 7-key table whose keys and values both
// disagreed with Task 12's renderer mirror — while Task 12 Step 1 pins them with
// `expect(STAGE_LABELS).toEqual(rd.STAGE_LABELS)` (deep equality, guaranteed red). It also
// carried `repairs` and `debate`, two names DE-ROT F10 proved the engine NEVER writes.
// Task 12's table is now the single source and is reproduced here byte-for-byte. If you edit
// one, edit both — the drift pin is the only thing keeping them honest.
const STAGE_LABELS = {
  stage1: 'Stage 1 — independent review',
  stage2: 'Stage 2 — peer cross-review',
  'debate-defense': 'Debate — defense',
  'debate-revote': 'Debate — re-vote',
  'tally-provisional': 'Tally (provisional)',
  tally: 'Tally',
  'tally-final': 'Tally (final)',
  chair: 'Chair synthesis',
  verdict: 'Verdict',
};

/** `name` read below `runDir` (the physical run dir); `shownDir` is the run dir as the pointer recorded it. */
function readDoc(runDir, name, shownDir = runDir) {
  const file = path.join(runDir, name);
  try {
    return JSON.parse(require('../utils/run-file-read').readRunFile(file));
  } catch (err) {
    if (err && err.code === 'ENOENT' && !err.linkRefused) { return null; } // missing
    // A refused file (a link, a hard link, not a regular file) is shown as such in the Workspace, not as a silent gap.
    const why = err && err.linkRefused ? 'not read: it is a link, a hard link or not a regular file' : runText(err.message);
    return { parseError: why, rawPath: path.join(shownDir, name) };
  }
}

function stageRail(run) {
  const stages = Array.isArray(run.stages) ? run.stages : [];
  return stages.filter((s) => s && typeof s === 'object').map((s) => ({
    name: s.name,
    label: STAGE_LABELS[s.name] || String(s.name),
    status: s.status || 'pending',
    startedAt: s.startedAt || null,
    completedAt: s.completedAt || null,
  }));
}

function costPanel(run, tally) {
  const stats = tally && Array.isArray(tally.runStats) ? tally.runStats : [];
  const rows = stats.map((r) => ({
    model: r.model,
    // v4.8 PR5a T3: carry the seat. The engine computes it, writes it to tally.json and
    // verdict.json, and this five-key projection was throwing it away one function before
    // the renderer. ⚠️ Its consumer (renderCost) lands in PR5b, so this is honestly a
    // payload-shape change here, not a visible one — shipping it now keeps PR5b from
    // needing a src/ change of its own. Emit-when-set: a unique bench has no seat on any
    // row, so the payload is byte-identical there.
    ...(r.seat ? { seat: r.seat } : {}),
    role: r.role || (r.wasChair ? 'chair' : 'seat'),
    status: r.status || 'unknown',
    durationMs: r.durationMs === undefined ? null : r.durationMs,
    costDisplay: formatCost(r.usage && r.usage.cost),
    ...(isLateError(r.lateError) ? { lateError: lateErrorText(r.lateError) } : {}), // N-01: emit-when-set
  }));
  const cost = run.usage && run.usage.cost ? run.usage.cost : null;
  // v4.4 §8: the run total must not read as exact when any seat is unpriced.
  // `run.usage.unknownLegs` is the v4.4 field src/council/run.js stamps; a run
  // written before that (or by any other producer) still carries the count inside
  // sumWaveUsage's `cost.unpricedLegs`, so read that as the fallback rather than
  // silently claiming exactness for every historical run on disk.
  const unknownLegs = run.usage && typeof run.usage.unknownLegs === 'number'
    ? run.usage.unknownLegs
    : ((cost && cost.unpricedLegs) || 0);
  // v4.4 Task 2: a leg whose own cost is `reported` can STILL leave the run total
  // short — a subagent's child session is billed separately and never enumerated
  // (`council-wsgate01`: 7/7 legs reported, $0.0215 short, 100% one child session).
  const subtreeUnknownLegs = run.usage && typeof run.usage.subtreeUnknownLegs === 'number'
    ? run.usage.subtreeUnknownLegs
    : ((cost && cost.subtreeUnknownLegs) || 0);
  const total = formatCost(cost);
  const suffixes = [];
  if (unknownLegs > 0) { suffixes.push(`${unknownLegs} unknown`); }
  if (subtreeUnknownLegs > 0) { suffixes.push(`${subtreeUnknownLegs} subagent subtree`); }
  return {
    rows,
    totalDisplay: suffixes.length > 0 ? `${total} + ${suffixes.join(' + ')}` : total,
    costAmount: cost && typeof cost.amount === 'number' ? cost.amount : null,
    // The gauge's guard (workspace-render.js renderGauge): false means "the
    // percentage below is a LOWER BOUND", so it must render indeterminate.
    // PREFER the producer's own flag when run.json carries it — recomputing it
    // from `unknownLegs` alone would silently re-assert exactness for a run whose
    // writer already determined the total is incomplete for a different reason.
    costExact: run.usage && typeof run.usage.costExact === 'boolean'
      ? run.usage.costExact
      : (unknownLegs === 0 && subtreeUnknownLegs === 0),
    unknownLegs,
    subtreeUnknownLegs,
    maxCost: run.options && typeof run.options.maxCost === 'number' ? run.options.maxCost : null,
  };
}

// ⚠️ PRE-FLIGHT (P3): F04's correction is implemented here rather than left as prose.
// VERIFIED on shipped main (Task 0): `finalize(exitCode, error)` writes `error: error || null`
// (run-finalize.js :: writeRunTerminal), and `return finalize(degraded.value ? 2 : 0)` (run.js:293) is the ONLY
// exit-2 path — it passes NO error. Every error-bearing call is `finalize(1, …)`. So on a
// `status:'partial'` run — precisely the run this panel exists to explain — `run.error` is
// GUARANTEED null, and the old one-line formula rendered "undefined: undefined".
// Name the stage instead. Stage status is a closed set (DE-ROT F19): running / complete /
// skipped / error, and `run-chair.js :: chairStatus` writes 'error' for a chair that failed after retry +
// fallback promotion, 'skipped' (run-chair.js :: skippedForCost) for one the cost ceiling skipped.
function degradedReason(run) {
  // exit-1 path: the engine wrote a structured {code, message}.
  if (run.error && run.error.code) { return `${run.error.code}: ${run.error.message}`; }
  const stages = Array.isArray(run.stages) ? run.stages : [];
  const failed = stages.find((s) => s && s.status === 'error');
  if (failed) { return `${STAGE_LABELS[failed.name] || failed.name} stage failed`; }
  const skipped = stages.find((s) => s && s.status === 'skipped');
  if (skipped) { return `${STAGE_LABELS[skipped.name] || skipped.name} stage was skipped (cost ceiling)`; }
  return null;
}

// v4.9 W8 T-B: `intent` rides this payload so the renderer can label a task run's
// chip `ANSWER:` (electron/workspace-ui/workspace-matrix.js :: renderVerdict is a
// plain browser script and cannot require() src/, so a fork key it cannot read is
// a fork it cannot make). Unlike verdict.json — emit-when-'task' per the W5 ruling,
// because that artifact has a byte-identity contract — this is an in-memory IPC
// model whose literal is CLOSED and always materializes every key with a default,
// so `intent` is materialized both ways and defaults to 'review'. The renderer
// still treats an ABSENT key as review: pre-v4.9 payloads carry none.
// ⚠️ v4.9 fix round 2 (council B2): sourced from `run` as well as `verdict`.
// Reading `verdict.intent` ALONE meant the two panels that exist to explain a
// broken run could not label it: on the narrow leg where a task run exits before
// the verdict write — or leaves a truncated one — there is no verdict.intent to
// read, and the panel defaulted to review, so the Workspace chip said "no chair
// verdict" about a run that was never on that scale. `run.json` checkpoints
// `intent: 'task'` at start (run.js :: runCouncil) and `run` is already this
// function's first parameter, so the honest source costs nothing to reach.
function verdictPanel(run, verdict) {
  const reason = degradedReason(run);
  // PR #200 round-5 B3: parens on the whole disjunction — behaviour-identical.
  const intent = ((verdict && verdict.intent === 'task') || (run && run.intent === 'task')) ? 'task' : 'review';
  if (!verdict || verdict.parseError) {
    return { present: false, overallVerdict: null, tierCounts: null, streetCred: [], decisions: [], reason, intent };
  }
  return {
    present: true,
    intent,
    overallVerdict: verdict.overallVerdict === undefined ? null : verdict.overallVerdict,
    tierCounts: verdict.tierCounts || null,
    streetCred: Array.isArray(verdict.streetCred) ? verdict.streetCred : [],
    decisions: (Array.isArray(verdict.findings) ? verdict.findings : [])
      .filter((f) => f && f.decision)
      .map((f) => ({ id: f.id, decision: f.decision, applied: f.applied === true })),
    reason,
  };
}

/**
 * @param {string} project
 * @param {string} runId (with or without the council- prefix)
 * @returns {object} RunDetail (see plan Shared contracts)
 */
function getRunDetail(project, runId) {
  const ptr = readPointer(project, runId);
  if (ptr.error) { return { runId: ptr.runId, error: ptr.error }; }
  const runDir = ptr.runDir;

  // Outer containment fence (third council-review pass): readPointer's shipped
  // implementation (src/council/run-state.js :: readPointer) validates the pointer file's
  // {runId, runDir} JSON only for truthiness, so a tampered or stale pointer can point
  // runDir anywhere on disk. Mirrors src/workspace/artifact-guard.js's readRunArtifact
  // outer fence and electron/ipc-workspace.js's workspace:open-report fence — same
  // isRealpathContained helper (src/utils/path-fence.js), same check. Own
  // distinguishable error string: getRunDetail's other error shapes ('run.json missing',
  // the readPointer-sourced messages) are asserted by name in several suites and must
  // not collide with this one. Checked BEFORE any read reaches the filesystem, unlike
  // readRunArtifact (which reads run.json first) — getRunDetail has no allowlist-shaped
  // reason to read anything from an escaping runDir at all.
  // One door from the pointer's runDir to the filesystem (path-fence.js :: fenceRunDir): its TEXT is
  // judged first, then both sides are resolved. No refusal carries the raw runDir or OS error text.
  const fence = fenceRunDir(project, runDir);
  if (fence.reason === 'dir-unreadable') { return { runId: ptr.runId, runDir: null, error: `project unreadable (${fence.code})` }; }
  if (fence.reason === 'unreadable') { return { runId: ptr.runId, runDir: null, error: require('../utils/fence-messages').runDirUnreadableText(fence) }; }
  if (fence.link) { return { runId: ptr.runId, runDir: null, error: require('../utils/path-fence').runDirLinkText(fence.link) }; }
  if (!fence.ok) {
    // #281: an outside run's address (council/outside-run-hint.js :: outsideRunHintField), or no key.
    return { runId: ptr.runId, runDir: null, error: 'run directory escapes project', ...require('../council/outside-run-hint').outsideRunHintField(project, ptr.runId, ptr) };
  }
  const physical = fence.realTarget; // every read below is spelled from the physical run dir (utils/fence-resolver.js)
  const run = readDoc(physical, 'run.json', runDir);
  if (!run) { return { runId: ptr.runId, runDir, error: 'run.json missing' }; }
  const tally = readDoc(physical, 'tally.json', runDir);
  const verdict = readDoc(physical, 'verdict.json', runDir);

  let derived = null;
  // Computed once, outside the `!run.parseError` guard's block so both the derived model
  // (artifactCollisions) and the artifacts presence map below reuse the same call.
  const artifactNames = run.parseError ? [] : artifactAllowlist(run);
  if (!run.parseError) {
    const labelMap = run.labelMap && typeof run.labelMap === 'object' ? run.labelMap : {};
    const tallyOk = tally && !tally.parseError ? tally : null;
    derived = {
      schemaSupported: run.schemaVersion === 2,
      names: buildNamePairs(labelMap),
      stageRail: stageRail(run),
      // ⚠️ DE-ROT (F07): 3-arg signature — tierOverride + post-override tier live in verdict.json.
      matrix: tallyOk ? buildMatrixModel(tallyOk, labelMap, verdict && !verdict.parseError ? verdict : null) : null,
      cost: costPanel(run, tallyOk),
      verdictPanel: verdictPanel(run, verdict),
      // ⚠️ R4 COUNCIL REVIEW (fourth live paid council, major, unanimous): two distinct bench
      // entries that sanitize to the same artifact name (artifact-guard.js's
      // artifactAllowlist) is a run-integrity defect — this run directory cannot hold both
      // models' review/judge files under distinct names, so drillIntoJudge's artifact lookup
      // would otherwise silently misattribute prose. Surfaced here (rather than only inside
      // the low-level allowlist helper) so the renderer can warn the user directly.
      artifactCollisions: artifactNames.collisions || [],
      // ⚠️ Task 18 (RN-1): the de-collision map itself (raw model -> {review, judge} filename),
      // built once in artifactAllowlist alongside `collisions` above. `|| null` (absent, not an
      // empty object) so workspace-panels.js can tell "no map at all" (older detail payloads —
      // pre-v4.5 runs, live-doc consumers not yet updated) apart from a real map, and fall back
      // to its legacy sanitizeName(model) computation only in the former case.
      artifactsByModel: artifactNames.artifactsByModel || null,
      // ⚠️ v4.8 PR5a fix-wave (council A1/B1): WHICH SPACE the payload above is in, decided
      // by the one predicate artifactAllowlist itself gates on (isSeatTable, re-exported
      // through artifact-guard). The renderer is a plain browser script and cannot
      // require() it, and the alternative — re-spelling the predicate in workspace-lazy.js
      // the way sanitizeName/TERMINAL_STATUSES are hand-copied — is exactly the drift that
      // caused the finding: roster() gated on `!seats || !seats.length`, which is strictly
      // weaker, so a malformed seats[] sent this map to ALIAS space while the roster stayed
      // in SEAT space and every artifactsByModel lookup missed. Shipping the ANSWER instead
      // of a copy of the question makes that divergence unrepresentable.
      seatSpace: isSeatTable(run.seats),
      // ⚠️ Fix-wave 3 (council-3 C2): seats[] is PRESENT but unusable, so the run silently
      // lost per-seat ARTIFACT NAMING — two seats on one model become indistinguishable in
      // the reviews/judges/re-vote panels, whose roster this flag sends back to `bench`
      // (workspace-lazy.js :: roster). isSeatTable fails WHOLE (one malformed entry drops the
      // entire table), which is the fail-safe direction but is exactly the correct-but-silent
      // degrade the product principle rejects. Emitted here, beside the predicate that decides
      // it, rather than re-derived renderer-side; workspace-banners.js is its only consumer.
      // ⚠️ "in every panel" — what this comment said until v4.9 W9 — was already FALSE when
      // written, and W9's PR5b-1 measured it: `costPanel` above maps `tally.runStats`, whose
      // `seat` is stamped from the in-memory seat at assembly (run-stats-entry.js ::
      // buildRunStatsEntry), so the seats panel keeps one row per seat no matter what
      // run.seats looks like. Ruling V15 discloses that split in the banner rather than
      // forcing the seats panel down to `seatSpace` for uniformity.
      // NOT the same as `!seatSpace`: a run with no seats[] at all is a legacy run, not a
      // broken one, and must not be bannered.
      seatTableRejected: Array.isArray(run.seats) && run.seats.length > 0 && !isSeatTable(run.seats),
    };
  }

  const artifacts = {};
  const names = artifactNames;
  for (const name of [...names, 'report.html', 'run.json', 'tally.json', 'verdict.json']) {
    try {
      // The fence refused any run dir holding a link, so a name here is a plain entry of the physical run dir.
      const st = fs.statSync(path.join(physical, name));
      artifacts[name] = { present: true, bytes: st.size };
    } catch {
      artifacts[name] = { present: false, bytes: 0 };
    }
  }

  return { runId: ptr.runId, runDir, run, tally, verdict, artifacts, derived };
}

module.exports = { getRunDetail, costPanel, TERMINAL_STATUSES, STAGE_LABELS };
