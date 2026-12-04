/**
 * `amicus abort <waveId>`: mark every still-running leg of a wave aborted, the leg ids taken from the wave's
 * metadata.json up to utils/leg-budget.js :: ACTION_CEILING (above it nothing is changed and the caller refuses). Shared by the human and --json paths of cli-handlers-abort.js
 * (split out of it for the size gate).
 */
'use strict';

const fs = require('fs');
const path = require('path');

/**
 * @param {string} project
 * @param {unknown} legs the wave record's `legs`
 * @param {(resolveDir: Function, project: string, legId: string) => (string|null)} legDirOrSkip names a refused leg on stderr
 * @returns {{aborted: string[]} | {refused: string}} `aborted`: every leg newly marked; `refused`: over the ceiling, nothing done
 */
function abortWaveLegs(project, legs, legDirOrSkip) {
  const { markAborted } = require('./utils/session-abort');
  const { resolveExistingSessionDir } = require('./session-manager');
  const lb = require('./utils/leg-budget');
  const all = lb.actionLegs(legs);
  if (!all) { return { refused: lb.ceilingSentence() }; }
  const aborted = [];
  const cap = lb.legCap(); let skipped = 0; // at most `cap` skipped legs are named on stderr, the rest counted
  const quiet = (resolveDir, p, id) => { try { return resolveDir(p, id); } catch { return null; } };
  for (const legId of all) {
    const legDir = (skipped < cap ? legDirOrSkip : quiet)(resolveExistingSessionDir, project, legId);
    if (!legDir) { skipped += 1; continue; }
    try {
      const legMeta = JSON.parse(fs.readFileSync(path.join(legDir, 'metadata.json'), 'utf-8'));
      // TOCTOU: a leg may complete between this read and markAborted — best-effort, same contract as abort --all.
      if (legMeta.status === 'running' && markAborted(legDir, 'wave abort')) { aborted.push(legId); }
    } catch { /* skip unreadable leg */ }
  }
  if (skipped > cap) { process.stderr.write(`... and ${skipped - cap} more legs skipped (refused by the session door).\n`); }
  return { aborted };
}

module.exports = { abortWaveLegs };
