/**
 * @module council/fallback-not-routed-note
 * #307 council r2, fix round 1 (B-I2): the council's note for a fallback substitute the fan-out did not launch because
 * it could not be routed under the run's gateway setting. The fan-out records it on the leg doc
 * (`fallbackNotRouted: {model, gateway, reason, notice}`, src/sidecar/fanout-leg-fallback.js) and knows nothing of
 * councils; the council turns that field into a note on its degrade channel `fallback-not-routed`, raised where every
 * council wave is counted (run-budget.js :: addWave), so it reaches run.json and every surface that shows degrade
 * notes, on the CLI and over MCP alike.
 *
 * kind 'info': the leg's own failure is reported by its own note (`dead-leg` for a seat, `stage2-judge` for a judge),
 * which carries the severity and moves the exit code when the leg stays lost. A seat the Stage-1 retry heals must not be
 * pushed to exit 2 by the explanation of its first death, so this note never flips `degraded`. Pure.
 */
'use strict';

/**
 * @param {object|null} wave a fan-out wave doc
 * @returns {object[]} one degrade input per leg that carries `fallbackNotRouted`
 */
function fallbackNotRoutedNotes(wave) {
  const legs = (wave && Array.isArray(wave.legs)) ? wave.legs : [];
  return legs.filter((l) => l && l.fallbackNotRouted && typeof l.fallbackNotRouted.model === 'string').map((leg) => {
    const r = leg.fallbackNotRouted;
    const reason = typeof r.reason === 'string' && r.reason ? r.reason : null;
    return { kind: 'info', channel: 'fallback-not-routed',
      what: `a fallback substitute for ${leg.modelInput || leg.model} was not used`,
      why: `${r.model} could not be routed under the run's gateway setting (${r.gateway})`
        + (reason ? ` (the router's reason: ${reason})` : ''),
      effect: `no ${leg.fallback ? 'further ' : ''}substitute ran for the leg, so it kept its own failure, which the run reports on its own line`,
      data: { legId: leg.legId || leg.taskId || null, waveId: (wave && wave.waveId) || leg.waveId || null,
        model: r.model, gateway: r.gateway, reason } };
  });
}

module.exports = { fallbackNotRoutedNotes };
