/**
 * `amicus abort <waveId>`: mark a wave's still-running legs aborted, the leg ids taken from the wave's
 * metadata.json through the call's leg budget (utils/leg-budget.js: at most 256 ids, or the fan-out cap when
 * AMICUS_FANOUT_MAX_LEGS sets it higher). Shared by the human and --json paths of cli-handlers-abort.js
 * (split out of it for the size gate).
 */
'use strict';

const fs = require('fs');
const path = require('path');

/**
 * @param {string} project
 * @param {unknown} legs the wave record's `legs`
 * @param {(resolveDir: Function, project: string, legId: string) => (string|null)} legDirOrSkip names a refused leg on stderr
 * @returns {{aborted: string[], cut: boolean, cap: number}} `aborted`: the legs newly marked; `cut`: the record listed more
 */
function abortWaveLegs(project, legs, legDirOrSkip) {
  const { markAborted } = require('./utils/session-abort');
  const { resolveExistingSessionDir } = require('./session-manager');
  const budget = require('./utils/leg-budget').legBudget();
  const aborted = [];
  for (const legId of budget.legs(legs)) {
    const legDir = legDirOrSkip(resolveExistingSessionDir, project, legId);
    if (!legDir) { continue; }
    try {
      const legMeta = JSON.parse(fs.readFileSync(path.join(legDir, 'metadata.json'), 'utf-8'));
      // TOCTOU: a leg may complete between this read and markAborted — best-effort, same contract as abort --all.
      if (legMeta.status === 'running' && markAborted(legDir, 'wave abort')) { aborted.push(legId); }
    } catch { /* skip unreadable leg */ }
  }
  return { aborted, cut: budget.cut, cap: budget.cap };
}

module.exports = { abortWaveLegs };
