// src/sidecar/fallback-skipped.js
'use strict';

/**
 * @module sidecar/fallback-skipped
 * The record of the fallback substitutes a leg did not launch: one that could not be routed (under the run's gateway
 * setting, or with automatic routing, where it ends the leg's substitutions), and one priced over the run's per-$/Mtok
 * cap (#307 council r2, owner decision 13; council r3 item 1: every skipped candidate, one record per leg; #339
 * follow-up: over-cap and automatic-run skips too). Split out of fanout-leg-fallback.js to keep it under the 300-line
 * cap. Pure.
 *
 * The record rides the leg doc as `fallbackSkipped: {gateway, candidates: [{model, skip, reason}], cap?, notice}`, which
 * wave.json keeps. `gateway`: the typed setting, or `auto`; `skip`: `not-routed` or `over-cap`; `reason`: the router's
 * own (a chains typo is `invalid_descriptor`), else null; `cap`: present when a candidate was over it. Its `notice`
 * reaches the user: a fan-out wave merges it into `wave.notices` (fanout.js), which the text output prints as a
 * `Notice:` line; a council raises its own note from it (council/fallback-skipped-note.js), so the fan-out prints nothing.
 *
 * Review I1: a leg that failed on a capacity signal with fallback on, but had no chain at all, gets the same record
 * through the same channels, with no candidates and a `noChain: {model, why, keys}` block (noChainRecord): `why` and
 * `keys` come from fallback-chains.js :: whyNoChain, and its notice names the fallbacks.chains keys that would work.
 */

/**
 * The router's reasons, as a clause: one candidate gives ` (the router's reason: r)`, several give
 * ` (the router's reasons: m1: r1; m2: r2)` naming only those that had one; '' when none had one.
 * @param {Array<{model: string, reason: string|null}>} candidates
 * @returns {string}
 */
function reasonsClause(candidates) {
  const list = Array.isArray(candidates) ? candidates : [];
  const withReason = list.filter((c) => c && typeof c.reason === 'string' && c.reason);
  if (withReason.length === 0) { return ''; }
  if (list.length === 1) { return ` (the router's reason: ${withReason[0].reason})`; }
  return ` (the router's reasons: ${withReason.map((c) => `${c.model}: ${c.reason}`).join('; ')})`;
}

/**
 * Why the candidates were skipped: the not-routed group, then the over-cap group, joined by '; '.
 * @param {{candidates: Array<{model: string, skip: string, reason: string|null}>, gateway: string, cap?: number}} r
 * @returns {string}
 */
function skipsClause({ candidates, gateway, cap }) {
  const list = Array.isArray(candidates) ? candidates : [];
  const names = (group) => group.map((c) => c.model).join(', ');
  const notRouted = list.filter((c) => c.skip === 'not-routed');
  const overCap = list.filter((c) => c.skip === 'over-cap');
  const parts = [];
  if (notRouted.length) {
    parts.push(gateway === 'auto'
      ? `${names(notRouted)} could not be routed with automatic routing${reasonsClause(notRouted)}, which ends the leg's substitutions`
      : `${names(notRouted)} could not be routed under the run's gateway setting (${gateway})${reasonsClause(notRouted)}`);
  }
  if (overCap.length) {
    parts.push(`${names(overCap)} ${overCap.length === 1 ? 'is' : 'are'} priced over the cap of $${cap} per million tokens (maxCostPerMtok)`);
  }
  return parts.join('; ');
}

/**
 * @param {{skipped: Array<{model: string, skip: string, reason?: string|null, from: string, cls: string}>, legId: string,
 *   gateway: string, cap: number|null, ran: string[], status: string}} args `skipped` in chain order (`from`/`cls`: the
 *   model that had failed, and how, when that one was skipped); `gateway`: the typed setting or `auto`; `cap`: the run's
 *   cap ($/Mtok), kept only when a candidate was over it; `ran`: the substitutes the leg did launch; `status`: the leg's
 *   final status
 * @returns {{gateway: string, candidates: Array<{model: string, skip: string, reason: string|null}>, cap?: number,
 *   notice: string}}
 */
function skippedRecord({ skipped, legId, gateway, cap, ran, status }) {
  const candidates = skipped.map((s) => ({ model: s.model, skip: s.skip,
    reason: typeof s.reason === 'string' && s.reason ? s.reason : null }));
  const capOf = candidates.some((c) => c.skip === 'over-cap') ? { cap } : {};
  const one = candidates.length === 1;
  const first = skipped[0];
  // Fix round 1 (M3): the failure is named only when every skip followed the same one (skips can span two walks of the chain).
  const after = skipped.every((s) => s.from === first.from && s.cls === first.cls) ? ` (${first.from}, failed on ${first.cls})` : '';
  const done = status === 'complete' ? 'completed' : `did not complete either (${status})`;
  const tail = ran.length === 0 ? ', so no substitute ran for this leg'
    : `; the substitute${ran.length > 1 ? 's' : ''} that ran for this leg: ${ran.join(', ')}, ${ran.length > 1 ? 'the last of ' : ''}which ${done}`;
  const notice = `the fallback substitute${one ? '' : 's'} ${candidates.map((c) => c.model).join(', ')} for leg ${legId}` +
    `${after} ${one ? 'was' : 'were'} not used: ${skipsClause({ candidates, gateway, cap })}${tail}`;
  return { gateway, candidates, ...capOf, notice };
}

/**
 * Where to set a chain: under the full id, or under the vendor, which every model of that vendor without its own key reads.
 * @param {string[]} keys fallback-chains.js :: whyNoChain's `keys` (the id, then the vendor when it has one)
 * @returns {string}
 */
function chainKeysClause(keys) {
  const [id, vendor] = keys;
  return `set one in fallbacks.chains under "${id}"${vendor ? `, or under "${vendor}" for every ${vendor} model without its own key` : ''}`;
}

/**
 * The record for a leg that failed on a capacity signal with fallback on but had no chain (review I1).
 * @param {{model: string, why: string, keys: string[], legId: string, gateway: string, cls: string}} args `model`, `why`,
 *   `keys`: fallback-chains.js :: whyNoChain; `gateway`: the typed setting or `auto`; `cls`: how the leg failed
 * @returns {{gateway: string, candidates: [], noChain: {model: string, why: string, keys: string[]}, notice: string}}
 */
function noChainRecord({ model, why, keys, legId, gateway, cls }) {
  const notice = `no fallback chain for leg ${legId} (${model}, failed on ${cls}): ${why}; ${chainKeysClause(keys)}`;
  return { gateway, candidates: [], noChain: { model, why, keys: keys.slice() }, notice };
}

module.exports = { skippedRecord, noChainRecord, chainKeysClause, reasonsClause, skipsClause };
