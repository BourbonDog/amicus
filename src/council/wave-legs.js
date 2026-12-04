/**
 * Read-time leg counts and usage of a council stage's sub-waves, below the stage's physical root.
 *
 * Used by amicus status, amicus_status and the Workspace live view. The root is the fenced run dir or
 * its `_scratch` (mcp-council-awareness.js :: stageRoot), as the resolver reached it. Every session dir here is resolved by
 * session-manager.js :: getRunSessionDir, which follows no link below a run dir. Moved from
 * src/mcp-council-awareness.js (fix round 3), which re-exports countWaveLegs.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { enrichLegUsage } = require('../observe/live-doc');

/** @returns {{total: number, complete: number}|null} null when not on disk yet */
function countWaveLegs(project, waveId) {
  const { getRunSessionDir } = require('../session-manager');
  const { TERMINAL_STATUSES } = require('../utils/result-schema');
  let legs;
  try {
    legs = JSON.parse(fs.readFileSync(
      path.join(getRunSessionDir(project, waveId), 'metadata.json'), 'utf-8')).legs;
  } catch { return null; }
  // A hand-edited or half-written metadata.json can carry a non-array `legs`;
  // treat anything that is not an array as no legs rather than throwing out of
  // a status read.
  if (!Array.isArray(legs)) { return { total: 0, complete: 0 }; }
  const complete = legs.filter((id) => {
    try {
      const m = JSON.parse(fs.readFileSync(
        path.join(getRunSessionDir(project, id), 'metadata.json'), 'utf-8'));
      return TERMINAL_STATUSES.includes(m.status);
    } catch { return false; }
  }).length;
  return { total: legs.length, complete };
}

/**
 * Leg ids recorded on a sub-wave's metadata.json, or [] when the wave record
 * is absent/malformed. A small sibling to countWaveLegs — kept separate so
 * that helper's {total, complete} contract (other callers depend on it) isn't
 * overloaded into returning ids too.
 * @returns {string[]}
 */
function waveLegIds(project, waveId) {
  const { getRunSessionDir } = require('../session-manager');
  let legs;
  try {
    legs = JSON.parse(fs.readFileSync(
      path.join(getRunSessionDir(project, waveId), 'metadata.json'), 'utf-8')).legs;
  } catch { return []; }
  return Array.isArray(legs) ? legs : [];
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
    model = JSON.parse(fs.readFileSync(
      path.join(getRunSessionDir(project, legId), 'metadata.json'), 'utf-8')).model || null;
  } catch { /* leg metadata not written yet */ }
  let progressUsage;
  try { progressUsage = readProgress(getRunSessionDir(project, legId)).usage; }
  catch { /* no progress.json yet */ }
  return enrichLegUsage({ model }, progressUsage);
}

module.exports = { countWaveLegs, waveLegIds, legUsage };
