/**
 * `amicus abort <waveId>`: mark every still-running leg of a wave aborted, the leg ids taken from the wave's
 * metadata.json up to utils/leg-budget.js :: ACTION_CEILING (above it nothing is changed and the caller refuses). Shared by the human and --json paths of cli-handlers-abort.js
 * (split out of it for the size gate).
 */
'use strict';

/**
 * A leg the session door refuses, or whose own record could not be read (utils/leg-record.js), is skipped:
 * counted, and named on stderr while fewer than legCap() have been named.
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
    const named = skipped < cap;
    const legDir = (named ? legDirOrSkip : quiet)(resolveExistingSessionDir, project, legId);
    if (!legDir) { skipped += 1; continue; }
    // A record that could not be read is skipped like a door refusal: counted, and named (the reason class only).
    const rec = require('./utils/leg-record').readLegRecord(legDir);
    if (rec.why) {
      if (named) { process.stderr.write(`Skipped leg ${require('./council/run-text').runText(String(legId))}: ${rec.why}\n`); }
      skipped += 1; continue;
    }
    // TOCTOU: a leg may complete between this read and markAborted — best-effort, same contract as abort --all.
    if (rec.meta && rec.meta.status === 'running' && markAborted(legDir, 'wave abort')) { aborted.push(legId); }
  }
  if (skipped > cap) { process.stderr.write(`... and ${skipped - cap} more legs skipped.\n`); }
  return { aborted };
}

module.exports = { abortWaveLegs };
