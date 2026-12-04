// src/mcp-council-awareness.js
'use strict';

/**
 * @module mcp-council-awareness
 * The council-awareness helpers behind amicus_status / amicus_list /
 * amicus_abort: they resolve a council runId through the sessions-dir pointer
 * file and read the run directory directly, so the generic session handlers do
 * not need to know anything about council run layout.
 *
 * Split out of mcp-council-run.js, which owns the amicus_council_run handler;
 * that file re-exports these so existing require paths keep working.
 */

const fs = require('fs');
const path = require('path');
const runState = require('./council/run-state');
// The pointer-containment fence. Lives in a dependency-free leaf module
// (src/utils/path-fence.js) precisely so any surface can require it —
// requiring it here adds no cycle and keeps ONE implementation of the check
// shared with the v4.4 workspace reads.
const { fencedRunDir, isRunOwnRoot } = require('./utils/path-fence');
const { RUNNING_VERSION } = require('./utils/version-info');
const { markLive, rollupWaveUsage } = require('./observe/live-doc');
const { buildLegRows } = require('./observe/council-legs');
const { sanitizeRunText } = require('./council/run-text');
const { countWaveLegs, waveLegs, countComplete, legUsage } = require('./council/wave-legs');
const { withFenceMemo } = require('./utils/fence-memo');

/**
 * Every wave a stage launched: the primary `waveId` plus the recorded
 * `waveIds` sub-waves (chair ch1..ch4, lens solos, critic solo, repairs).
 */
function subWaveIds(stage) {
  return [...new Set(
    [stage.waveId, ...(Array.isArray(stage.waveIds) ? stage.waveIds : [])].filter(Boolean))];
}

/**
 * The pid to probe for liveness. run.json's own pid is authoritative once the
 * engine has checkpointed it; before that, the spawning process's record is all
 * there is (see run-state.writeSpawnPid).
 */
function enginePid(run, runDir, use = 'signal') {
  // File values: an unusable one reads as NO pid, so the record falls back exactly as a pid-less one does.
  const c = require('./utils/abort-coordinator'); const ok = use === 'probe' ? c.isProbeablePid : c.isSignallablePid;
  const spawnPid = ok(run.pid) ? null : runState.readSpawnPid(runDir);
  return ok(run.pid) ? run.pid : (ok(spawnPid) ? spawnPid : null);
}

/**
 * readPointer PLUS the containment check the pointer file itself cannot
 * provide. runState.readPointer validates `council-<id>.json`'s {runId, runDir}
 * JSON only for truthiness (run-state.js :: readPointer), so a tampered or stale
 * pointer can point runDir anywhere on disk — and the two callers below do not
 * merely READ from it, they runState.checkpoint() INTO it (crash detection and
 * abort), which makes an unfenced pointer a write primitive at an
 * attacker-chosen path. A runDir is NOT always inside the project: the MCP door keeps
 * it there (mcp-council-run-dir.js :: resolveMcpRunDir), but a CLI run whose seats
 * carry a local tool must put it OUTSIDE (run-seat-tools.js :: preflightSeatTools).
 * That run is refused here on purpose (#281); it also keeps a pointer in its own run
 * dir (run-state.js :: initCouncilRun), so `--cwd <runDir>` reaches it through this
 * same fence.
 *
 * Fails to null — the SAME "not a council run" signal an absent/corrupt pointer
 * already produces, so amicus_status / amicus_abort keep their existing
 * "Session <id> not found in project <cwd>" error contract (mcp-server.js:586,
 * :1005) and `amicus abort` keeps falling through to its own not-found path.
 * No new error shape, and — because the fence runs before readRun — no read or
 * write ever reaches the escaping directory.
 * @returns {{runId: string, runDir: string, physical: string}|null} `physical`: the run dir the resolver
 *   reached (utils/fence-resolver.js), the ONLY path a reader or writer operates on below it; `runDir`
 *   stays the recorded text, for display and for isRunOwnRoot.
 */
function readFencedPointer(project, taskId) {
  const ptr = runState.readPointer(project, taskId);
  const physical = ptr && fencedRunDir(project, ptr.runDir);
  return physical ? { ...ptr, physical } : null;
}

/**
 * The PHYSICAL root a stage's recorded `project` stands for: the fenced run dir or its `_scratch`
 * (utils/path-fence.js :: isRunOwnRoot) as the resolver reached it, or null for any other value (never
 * followed).
 */
function stageRoot(stageProject, ptr) {
  if (!isRunOwnRoot(stageProject, ptr.runDir)) { return null; }
  return path.relative(path.resolve(ptr.runDir), path.resolve(stageProject)) === '' ? ptr.physical : path.join(ptr.physical, '_scratch');
}

function elapsedOf(run) {
  const end = run.completedAt || new Date().toISOString();
  const ms = Math.max(0, new Date(end).getTime() - new Date(run.createdAt || end).getTime());
  return `${Math.floor(ms / 60000)}m ${Math.floor((ms % 60000) / 1000)}s`;
}

/** Status payload for a council runId, or null when the id is not a council run. One resolver memo per call. */
function buildCouncilStatusPayload(project, taskId) {
  return withFenceMemo(() => statusPayload(project, taskId));
}

function statusPayload(project, taskId) {
  const ptr = readFencedPointer(project, taskId);
  if (!ptr) { return null; }
  const run = runState.readRun(ptr.physical);
  if (!run) { return null; }

  // Crash detection: a running run.json whose engine pid is gone is 'error'.
  const pid = run.status === 'running' ? enginePid(run, ptr.physical, 'probe') : null; // a probe: signal 0
  if (pid) {
    try { process.kill(pid, 0); } catch (err) {
      if (err.code !== 'EPERM') {
        runState.checkpoint(ptr.physical, {
          status: 'error', completedAt: new Date().toISOString(),
          error: { code: 'INTERNAL', message: 'Council engine process exited unexpectedly' },
        });
        run.status = 'error';
        run.error = { code: 'INTERNAL', message: 'Council engine process exited unexpectedly' };
      }
    }
  }

  const stages = (run.stages || []).map(s => ({
    name: s.name, status: s.status, waveId: s.waveId || null,
  }));
  const active = (run.stages || []).find(s => s.status === 'running') || null;
  let legsTotal = null; let legsComplete = null;
  const budget = require('./utils/leg-budget').legBudget(); // at most 64 wave records and 256 leg ids per call (utils/leg-budget.js)
  // Sum across every sub-wave the active stage launched: a lens stage1 has no
  // seat wave at all, and a critic solo runs beside one. Stays null until at
  // least one sub-wave record exists on disk.
  // Cost-by-seat rides the same loop, read-time from progress.json only (A8) —
  // usageLegs stays empty (no `usage` on the payload) until a leg has actually
  // flushed usage; a leg with none yet contributes nothing (N3). allLegIds
  // collects every leg id seen regardless of usage — the row builder below
  // needs just-started legs too (DE-ROT F01: the naive `payload.legs =
  // usageLegs` would silently drop them).
  const usageLegs = [];
  const allLegIds = [];
  // run.json is a file in the tree, so a stage's `project` is believed only when it is one of the two
  // roots the engine records for this fenced run dir, and then read at its PHYSICAL path (stageRoot above).
  const legRoot = active ? stageRoot(active.project, ptr) : null;
  for (const waveId of legRoot ? subWaveIds(active) : []) {
    if (!budget.wave()) { break; }
    const rec = waveLegs(legRoot, waveId);
    if (!rec) { continue; }
    if (rec.cut) { budget.cut = true; } // the record itself listed more than one call reads
    const legIds = budget.legs(rec.legs);
    legsTotal = (legsTotal || 0) + legIds.length;
    legsComplete = (legsComplete || 0) + countComplete(legRoot, legIds);
    for (const legId of legIds) {
      allLegIds.push(legId);
      const enriched = legUsage(legRoot, legId);
      if (enriched.usage) { usageLegs.push(enriched); }
    }
  }
  const payload = {
    taskId: run.runId, type: 'council-run', runId: run.runId, runDir: ptr.runDir,
    status: run.status, currentStage: active ? active.name : null, stages,
    legsTotal, legsComplete, elapsed: elapsedOf(run),
    exitCode: run.exitCode !== undefined ? run.exitCode : null,
    version: RUNNING_VERSION,
    degrades: run.degrades || [],
    ...(budget.cut ? { legsCut: true } : {}),
  };
  if (usageLegs.length) { payload.usage = rollupWaveUsage(usageLegs); }
  if (allLegIds.length) {
    // F34/F36: bench/critic/lenses are the alias-valued fields legRole needs
    // (roleFor's rule); stageName lets it treat the chair stage as its own
    // case rather than matching on alias (see council-legs.js's legRole doc).
    const runCtx = { bench: run.bench, critic: run.critic, lenses: run.lenses, stageName: active.name };
    const built = buildLegRows(legRoot, allLegIds, runCtx);
    payload.legs = built.rows;
    if (built.stalled) { payload.stalled = true; payload.stalledForSeconds = built.stalledForSeconds; }
  }
  if (run.error) { payload.reason = `${run.error.code}: ${run.error.message}`; }
  return markLive(sanitizeRunText(payload));
}

/**
 * amicus_list entries for every council pointer in the project. `onEscaped(ptr)`, when given,
 * hears each pointer the fence below skips (#281: `amicus list` names where those runs live).
 */
function listCouncilRuns(project, onEscaped) {
  return withFenceMemo(() => listRuns(project, onEscaped)); // one resolver memo for the whole listing
}

function listRuns(project, onEscaped) {
  const { sanitizePreview } = require('./sidecar/progress-fields');
  const out = [];
  for (const ptr of runState.listPointers(project)) {
    // Same fence as readFencedPointer, applied per enumerated pointer
    // (listPointers parses the files itself and is no stricter about runDir).
    // Skipping is the right failure mode here: an escaping pointer degrades
    // exactly like the unreadable-run.json case below, so one tampered pointer
    // can never blank the rest of the list.
    const runDir = fencedRunDir(project, ptr.runDir); // the physical run dir, or null (refused)
    if (!runDir) { if (typeof onEscaped === 'function') { onEscaped(ptr); } continue; }
    const run = runState.readRun(runDir);
    if (!run) { continue; }
    let briefing = '';
    try { briefing = fs.readFileSync(path.join(runDir, 'briefing.md'), 'utf-8'); }
    catch { /* optional */ }
    const active = (run.stages || []).find(s => s.status === 'running');
    out.push(sanitizeRunText({
      id: run.runId, type: 'council-run', status: run.status, mode: 'headless',
      model: null, agent: 'Plan', createdAt: run.createdAt,
      briefing: sanitizePreview(briefing, 80),
      stage: active ? active.name : null,
      ...(run.tag ? { tag: run.tag } : {}),
    }));
  }
  return out;
}

/**
 * Mark one sub-wave and its legs aborted. A wave or leg id the session door refuses (they come from
 * run.json and the wave's metadata.json) is skipped, never written, and its refusal is added to `refused`
 * (and, when given, to `refusedIds` as `{ id, why }`, unformatted, for amicus_abort: mcp-agent-text.js :: refusedField).
 * @returns {number} legs newly marked
 */
function cascadeWave(project, waveId, refused = [], refusedIds = null, budget = null) {
  const { markAborted } = require('./utils/session-abort');
  const { getRunSessionDir } = require('./session-manager');
  const { runText } = require('./council/run-text');
  const dirOf = (id) => {
    try { return getRunSessionDir(project, id); } catch (err) {
      refused.push(`${runText(String(id))}: ${err.message}`);
      if (refusedIds) { refusedIds.push({ id, why: err.message }); }
      return null;
    }
  };
  const waveDir = dirOf(waveId);
  if (!waveDir) { return 0; }
  let meta = {};
  try { meta = JSON.parse(fs.readFileSync(path.join(waveDir, 'metadata.json'), 'utf-8')); }
  catch { /* wave record may not exist yet */ }
  let n = 0;
  // Non-array `legs` (hand-edited or half-written) would throw out of the
  // for..of and lose the wave-level mark below.
  for (const legId of budget ? budget.legs(meta.legs) : (Array.isArray(meta.legs) ? meta.legs : [])) { // the call's leg budget (utils/leg-budget.js)
    const legDir = dirOf(legId);
    try { if (legDir && markAborted(legDir, 'council abort')) { n++; } }
    catch { /* skip leg */ }
  }
  // Guarded so a failure here cannot discard the legs already marked: the
  // caller only learns the count through the return value.
  try { markAborted(waveDir, 'council abort'); } catch { /* best-effort */ }
  return n;
}

/**
 * Abort a council run via its pointer: checkpoint run.json aborted (abort-wins)
 * and cascade to every in-flight sub-wave + its legs so they settle.
 * @returns {null|{notFound?: true}|{alreadyTerminal: true, status}|{aborted: true, cascaded: number, refused?: string[], refusedIds?: object[]}}
 *   `refused`: why each refused wave or leg id was skipped (cascadeWave), named through runText;
 *   `refusedIds`: the same refusals as `{ id, why }` (amicus_abort names them by its own rule).
 */
function abortCouncilRun(project, taskId) {
  const ptr = readFencedPointer(project, taskId);
  if (!ptr) { return null; }
  const run = runState.readRun(ptr.physical);
  if (!run) { return null; }
  if (run.status !== 'running') { return { alreadyTerminal: true, status: run.status }; }

  let cascaded = 0; const refused = []; const refusedIds = [];
  const budget = require('./utils/leg-budget').legBudget(); // at most 64 wave records and 256 leg ids per call
  for (const s of run.stages || []) {
    // A stage's `project` is followed only when it is this run dir's own root, at its physical path (stageRoot).
    const sRoot = s.status === 'running' ? stageRoot(s.project, ptr) : null;
    if (!sRoot) { continue; }
    for (const waveId of subWaveIds(s)) {
      if (!budget.wave()) { break; }
      try { cascaded += cascadeWave(sRoot, waveId, refused, refusedIds, budget); } catch { /* skip sub-wave */ }
    }
  }
  runState.checkpoint(ptr.physical, { status: 'aborted', completedAt: new Date().toISOString() });
  const pid = enginePid(run, ptr.physical);
  const pidRefused = !pid && !!(run.pid || runState.readSpawnPid(ptr.physical)); // recorded but not signallable
  if (pid) {
    try { require('./utils/abort-coordinator').waitThenKill(pid).catch(() => {}); }
    catch { /* best-effort */ }
  }
  return { aborted: true, cascaded, ...(budget.cut ? { legsCut: true } : {}), ...(pidRefused ? { pidRefused } : {}), ...(refused.length ? { refused, refusedIds } : {}) };
}

module.exports = {
  subWaveIds, countWaveLegs, elapsedOf, enginePid,
  buildCouncilStatusPayload, listCouncilRuns, cascadeWave, abortCouncilRun,
};
