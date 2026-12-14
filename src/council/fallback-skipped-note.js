/**
 * @module council/fallback-skipped-note
 * #307 council r2, fix round 1 (B-I2): the council's note for the fallback substitutes the fan-out did not launch: one
 * that could not be routed (under the run's gateway setting, or with automatic routing), or one priced over the run's
 * per-$/Mtok cap (#339 follow-up). The fan-out records them on the leg doc
 * (`fallbackSkipped: {gateway, candidates: [{model, skip, reason}], cap?, notice}`, src/sidecar/fallback-skipped.js) and
 * knows nothing of councils; the council turns that field into one note per leg on its degrade channel
 * `fallback-skipped`, raised where every council wave is counted (run-budget.js :: addWave), so it reaches run.json and
 * every surface that shows degrade notes, on the CLI and over MCP alike. Council r3 item 1: an unroutable candidate under
 * a gateway setting no longer ends the chain, so the note lists every skipped candidate and says whether a later one ran.
 * Review I1: a leg that failed on a capacity signal but had no chain at all carries the record with no candidates and a
 * `noChain` block; its note says why, and its remedy names the fallbacks.chains keys that would give the leg a chain.
 *
 * kind 'info': the leg's own failure is reported by its own note (`dead-leg` for a seat, `stage2-judge` for a judge),
 * which carries the severity and moves the exit code when the leg stays lost. A seat the Stage-1 retry heals must not be
 * pushed to exit 2 by the explanation of its first death, so this note never flips `degraded`. Pure.
 */
'use strict';

const { skipsClause, chainKeysClause } = require('../sidecar/fallback-skipped');

const SKIPS = new Set(['not-routed', 'over-cap']);

/** What became of the leg: no substitute ran, or the last one that did completed or failed. */
function effectOf(leg) {
  if (!leg.fallback) { return 'no substitute ran for the leg, so it kept its own failure, which the run reports on its own line'; }
  if (leg.status === 'complete') { return `a later chain entry ran in its place, and the leg completed on ${leg.model}`; }
  return `no further substitute ran for the leg, so it kept the failure of ${leg.model}, which the run reports on its own line`;
}

/** A `noChain` block (src/sidecar/fallback-skipped.js :: noChainRecord) this module can state: model, why and keys. */
const isNoChain = (n) => Boolean(n) && typeof n.model === 'string' && typeof n.why === 'string' && n.why !== '' &&
  Array.isArray(n.keys) && n.keys.length > 0 && n.keys.every((k) => typeof k === 'string' && k);

/** Review I1: the note for a leg that had no chain at all, naming why and the fallbacks.chains keys that would work. */
function noChainNote(leg, wave) {
  const r = leg.fallbackSkipped;
  const n = r.noChain;
  const named = leg.modelInput && leg.modelInput !== n.model ? `${leg.modelInput} (${n.model})` : n.model;
  return { kind: 'info', channel: 'fallback-skipped', what: `fallback found no chain for ${named}`, why: n.why,
    effect: effectOf(leg), remedy: chainKeysClause(n.keys),
    data: { legId: leg.legId || leg.taskId || null, waveId: (wave && wave.waveId) || leg.waveId || null,
      gateway: r.gateway, candidates: [], noChain: { model: n.model, why: n.why, keys: n.keys.slice() } } };
}

/**
 * @param {object|null} wave a fan-out wave doc
 * @returns {object[]} one degrade input per leg that carries `fallbackSkipped`
 */
function fallbackSkippedNotes(wave) {
  const legs = (wave && Array.isArray(wave.legs)) ? wave.legs : [];
  const listed = (l) => l && l.fallbackSkipped && Array.isArray(l.fallbackSkipped.candidates) &&
    (l.fallbackSkipped.candidates.length > 0 || isNoChain(l.fallbackSkipped.noChain)) &&
    l.fallbackSkipped.candidates.every((c) => c && typeof c.model === 'string' && SKIPS.has(c.skip));
  return legs.filter(listed).map((leg) => {
    const r = leg.fallbackSkipped;
    if (r.candidates.length === 0) { return noChainNote(leg, wave); }
    const candidates = r.candidates.map((c) => ({ model: c.model, skip: c.skip,
      reason: typeof c.reason === 'string' && c.reason ? c.reason : null }));
    const one = candidates.length === 1;
    return { kind: 'info', channel: 'fallback-skipped',
      what: `${one ? 'a fallback substitute' : `${candidates.length} fallback substitutes`} for ${leg.modelInput || leg.model} ${one ? 'was' : 'were'} not used`,
      why: skipsClause({ candidates, gateway: r.gateway, cap: r.cap }),
      effect: effectOf(leg),
      data: { legId: leg.legId || leg.taskId || null, waveId: (wave && wave.waveId) || leg.waveId || null,
        gateway: r.gateway, candidates, ...(r.cap !== undefined ? { cap: r.cap } : {}) } };
  });
}

module.exports = { fallbackSkippedNotes };
