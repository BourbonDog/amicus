/**
 * Abort a council run through its pointer (moved out of mcp-council-awareness.js for the size gate, which
 * re-exports both functions). An abort acts on EVERY leg of every running sub-wave, up to the ceilings in
 * utils/leg-budget.js (MAX_WAVES sub-waves, ACTION_CEILING legs in total); above either it refuses before
 * changing anything. The refusal lists it returns are cut at legCap() with the true count given.
 */
'use strict';

const path = require('path');

/**
 * Mark one sub-wave and its legs aborted. A wave or leg id the session door refuses (they come from
 * run.json and the wave's metadata.json) is skipped, never written, and its refusal is added to `refused`
 * (and, when given, to `refusedIds` as `{ id, why }`, unformatted, for amicus_abort: mcp-agent-text.js :: refusedField).
 * @returns {number} legs newly marked
 */
function cascadeWave(project, waveId, refused = [], refusedIds = null, counted = undefined) {
  const { markAborted } = require('../utils/session-abort');
  const { runText } = require('./run-text');
  const dirOf = (id) => {
    try { return require('../session-manager').getRunSessionDir(project, id); } catch (err) {
      refused.push(`${runText(String(id))}: ${err.message}`);
      if (refusedIds) { refusedIds.push({ id, why: err.message }); }
      return null;
    }
  };
  const waveDir = dirOf(waveId);
  if (!waveDir) { return 0; }
  // `counted`: the legs abortCouncilRun counted against the ceiling; the record is not read again (no count-then-act gap).
  const legs = counted !== undefined ? counted : readWave(waveDir).legs;
  let n = 0;
  // Non-array `legs` (hand-edited or half-written) would throw out of the
  // for..of and lose the wave-level mark below.
  for (const legId of Array.isArray(legs) ? legs : []) {
    const legDir = dirOf(legId);
    try { if (legDir && markAborted(legDir, 'council abort')) { n++; } }
    catch { /* skip leg */ }
  }
  // Guarded so a failure here cannot discard the legs already marked: the
  // caller only learns the count through the return value.
  try { markAborted(waveDir, 'council abort'); } catch { /* best-effort */ }
  return n;
}

/** A wave dir's metadata.json, or {} when it is not there yet or unreadable. */
function readWave(waveDir) {
  try { return JSON.parse(require('../utils/run-file-read').readSessionFile(path.join(waveDir, 'metadata.json'))) || {}; } catch { return {}; }
}

/**
 * Name a sub-wave whose legs could not be counted (the session door refused it, or its record could not be read or
 * lists no legs: utils/leg-record.js :: readWaveLegs): it is not acted on (neither the wave nor any leg is marked),
 * and it is said in the abort's refusals. The id is shown only when it meets the task-id pattern
 * (mcp-agent-text.js :: shownId); `why` goes through runText for the CLI line and unformatted into `refusedIds`.
 */
function uncounted(waveId, problem, refused, refusedIds) {
  const why = `${problem}, so the wave and its legs were not aborted.`;
  refused.push(`${require('../mcp-agent-text').shownId(waveId)}: ${require('./run-text').runText(why)}`);
  refusedIds.push({ id: waveId, why });
}

/**
 * Abort a council run via its pointer: checkpoint run.json aborted (abort-wins)
 * and cascade to every in-flight sub-wave + its legs so they settle.
 * @returns {null|{alreadyTerminal: true, status}|{refusedTooMany: string}|{aborted: true, cascaded: number, signalPlanned?: true, notices?: string[], refused?: string[], refusedIds?: object[], legsCut?: true, refusedCount?: number}}
 *   `signalPlanned`: the recorded process is signalled if it outlives the grace period; `notices`: what
 *   was not signalled and why, fixed sentences (utils/abort-signal.js);
 *   `refusedTooMany`: over a ceiling, nothing changed; `refused`: why each refused wave or leg id was skipped
 *   (cascadeWave), named through runText, at most legCap() of them; `refusedIds`: the same as `{ id, why }`.
 */
function abortCouncilRun(project, taskId) {
  const aw = require('../mcp-council-awareness');
  const runState = require('./run-state');
  const lb = require('../utils/leg-budget');
  const ptr = aw.readFencedPointer(project, taskId);
  if (!ptr) { return null; }
  const run = runState.readRun(ptr.physical);
  if (!run) { return null; }
  if (run.status !== 'running') { return { alreadyTerminal: true, status: run.status }; }

  // Count first, change nothing until every ceiling is known to hold.
  const waves = [];
  for (const s of run.stages || []) {
    // A stage's `project` is followed only when it is this run dir's own root, at its physical path (stageRoot).
    const sRoot = s.status === 'running' ? aw.stageRoot(s.project, ptr) : null;
    if (!sRoot) { continue; }
    for (const waveId of aw.subWaveIds(s)) {
      if (waves.length >= lb.MAX_WAVES) { return { refusedTooMany: lb.wavesSentence() }; }
      waves.push([sRoot, waveId]);
    }
  }
  let legs = 0;
  for (const w of waves) {
    let dir = null;
    // A wave not counted now is never acted on (null: uncounted, with the problem), so nothing beyond the count is touched.
    try { dir = require('../session-manager').getRunSessionDir(w[0], w[1]); } catch (err) {
      w.push(null, `the session door refused it (${String(err && err.message)})`); continue;
    }
    const r = require('../utils/leg-record').readWaveLegs(dir);
    if (r.problem) { w.push(null, r.problem); continue; }
    w.push(r.legs); // what was counted is what is acted on
    legs += w[2].length;
    if (legs > lb.ACTION_CEILING) { return { refusedTooMany: lb.ceilingSentence() }; }
  }

  let cascaded = 0; const refused = []; const refusedIds = [];
  for (const [sRoot, waveId, counted, problem] of waves) {
    if (counted === null) { uncounted(waveId, problem, refused, refusedIds); continue; }
    try { cascaded += cascadeWave(sRoot, waveId, refused, refusedIds, counted); } catch { /* skip sub-wave */ }
  }
  runState.checkpoint(ptr.physical, { status: 'aborted', completedAt: new Date().toISOString() });
  // The run's processes are the ones amicus recorded for this run (its own, and a launch record of the MCP
  // server's); run.json's pid and spawn.pid are only compared with them, never signalled.
  const sig = require('../utils/abort-signal'); const ap = require('../abort-process');
  const filePid = run.pid !== undefined && run.pid !== null ? run.pid : runState.readSpawnPid(ptr.physical);
  const plans = ap.plansFor({ project, taskId, meta: { pid: filePid }, ownerKnown: true });
  const { pids, notices } = sig.mergePlans(plans);
  if (pids.length) {
    try { sig.stopPlanned(plans).catch(() => {}); } catch { /* best-effort */ }
  }
  const shown = lb.reportList(refused); const shownIds = lb.reportList(refusedIds).list;
  return { aborted: true, cascaded, ...(pids.length ? { signalPlanned: true, ...ap.processesField(plans) } : {}), ...(notices.length ? { notices } : {}),
    ...(refused.length ? { refused: shown.list, refusedIds: shownIds } : {}),
    ...(shown.cut ? { legsCut: true, refusedCount: shown.count } : {}) };
}

module.exports = { cascadeWave, abortCouncilRun };
