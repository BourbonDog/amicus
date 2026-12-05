/**
 * Read-time leg counts and usage of a council stage's sub-waves, below the stage's physical root.
 *
 * Used by amicus status, amicus_status and the Workspace live view. The root is the fenced run dir or
 * its `_scratch` (mcp-council-awareness.js :: stageRoot), as the resolver reached it. Every session dir here is resolved by
 * session-manager.js :: getRunSessionDir, which follows no link below a run dir. Moved from
 * src/mcp-council-awareness.js (fix round 3), which re-exports countWaveLegs.
 */
'use strict';

const path = require('path');
const { enrichLegUsage } = require('../observe/live-doc');

/**
 * At most this many leg ids are taken from one wave record. The fan-out cap (sidecar/fanout-validate.js ::
 * maxFanoutLegs, DEFAULT_MAX_LEGS or AMICUS_FANOUT_MAX_LEGS) bounds the waves amicus launches, not what a
 * file on disk lists (it can be raised, and a wave read later may be read under another setting), so it
 * cannot be the cap itself: 256, or the fan-out cap when that is higher.
 * @returns {number}
 */
function waveLegsCap() { return require('../utils/leg-budget').legCap(); } // the one cap (utils/leg-budget.js)

/** A wave record's leg ids, at most waveLegsCap() of them (`cut`: the record lists more); null when not on disk yet. */
function recordedLegs(project, waveId) {
  const { getRunSessionDir } = require('../session-manager');
  let legs;
  try {
    legs = JSON.parse(require('../utils/run-file-read').readSessionFile(
      path.join(getRunSessionDir(project, waveId), 'metadata.json'))).legs;
  } catch { return null; }
  // A hand-edited or half-written metadata.json can carry a non-array `legs`;
  // treat anything that is not an array as no legs rather than throwing out of
  // a status read.
  if (!Array.isArray(legs)) { return { legs: [], cut: false }; }
  const cap = waveLegsCap();
  return legs.length > cap ? { legs: legs.slice(0, cap), cut: true } : { legs, cut: false };
}

/** @returns {{total: number, complete: number, cut?: true}|null} null when not on disk yet; `cut`: only the capped part counted */
function countWaveLegs(project, waveId) {
  const { getRunSessionDir } = require('../session-manager');
  const { TERMINAL_STATUSES } = require('../utils/result-schema');
  const r = recordedLegs(project, waveId);
  if (!r) { return null; }
  const complete = r.legs.filter((id) => {
    try {
      const m = JSON.parse(require('../utils/run-file-read').readSessionFile(
        path.join(getRunSessionDir(project, id), 'metadata.json')));
      return TERMINAL_STATUSES.includes(m.status);
    } catch { return false; }
  }).length;
  return r.cut ? { total: r.legs.length, complete, cut: true } : { total: r.legs.length, complete };
}

/**
 * Leg ids recorded on a sub-wave's metadata.json, or [] when the wave record
 * is absent/malformed. A small sibling to countWaveLegs — kept separate so
 * that helper's {total, complete} contract (other callers depend on it) isn't
 * overloaded into returning ids too.
 * At most waveLegsCap() of them (countWaveLegs says when the record lists more).
 * @returns {string[]}
 */
function waveLegIds(project, waveId) {
  const r = recordedLegs(project, waveId);
  return r ? r.legs : [];
}

/**
 * Read-time cost-by-seat for one leg (A8: progress.json only, never a ledger).
 * Tolerates a leg with no progress.usage yet — contributes nothing (N3).
 */
function legUsage(project, legId) {
  const { getRunSessionDir } = require('../session-manager');
  const { readProgress } = require('../sidecar/progress');
  let model = null;
  try {
    model = JSON.parse(require('../utils/run-file-read').readSessionFile(
      path.join(getRunSessionDir(project, legId), 'metadata.json'))).model || null;
  } catch { /* leg metadata not written yet */ }
  let progressUsage;
  try { progressUsage = readProgress(getRunSessionDir(project, legId)).usage; }
  catch { /* no progress.json yet */ }
  return enrichLegUsage({ model }, progressUsage);
}

/** How many of `ids` (leg ids of a wave below `project`) have a terminal status. */
function countComplete(project, ids) {
  const { getRunSessionDir } = require('../session-manager');
  const { TERMINAL_STATUSES } = require('../utils/result-schema');
  return ids.filter((id) => {
    try { return TERMINAL_STATUSES.includes(JSON.parse(require('../utils/run-file-read').readSessionFile(path.join(getRunSessionDir(project, id), 'metadata.json'))).status); }
    catch { return false; }
  }).length;
}

module.exports = { countWaveLegs, waveLegIds, waveLegs: recordedLegs, countComplete, legUsage, waveLegsCap };
