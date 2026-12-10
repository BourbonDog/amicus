// src/sidecar/fallback-not-routed.js
'use strict';

/**
 * @module sidecar/fallback-not-routed
 * The record of the fallback substitutes a leg did not launch because they could not be routed under the run's gateway
 * setting (#307 council r2, owner decision 13; council r3 item 1: every skipped candidate, one record per leg). Split out
 * of fanout-leg-fallback.js to keep it under the 300-line cap. Pure.
 *
 * The record rides the leg doc as `fallbackNotRouted: {gateway, candidates: [{model, reason}], notice}`, which wave.json
 * keeps. Its `notice` reaches the user: a fan-out wave merges it into `wave.notices` (fanout.js), which the text output
 * prints as a `Notice:` line; a council raises its own note from it (council/fallback-not-routed-note.js), so the
 * fan-out prints nothing. `reason`: the router's own (a chains typo is `invalid_descriptor`), else null.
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
 * @param {{skipped: Array<{model: string, reason?: string|null, from: string, cls: string}>, legId: string,
 *   gateway: string, ran: string[]}} args `skipped` in chain order (`from`/`cls`: the model that had failed, and how,
 *   when the first was skipped); `ran`: the substitutes the leg did launch
 * @returns {{gateway: string, candidates: Array<{model: string, reason: string|null}>, notice: string}}
 */
function notRoutedRecord({ skipped, legId, gateway, ran }) {
  const candidates = skipped.map((s) => ({ model: s.model, reason: typeof s.reason === 'string' && s.reason ? s.reason : null }));
  const one = candidates.length === 1;
  const first = skipped[0];
  const tail = ran.length === 0 ? ', so no substitute ran for this leg'
    : `; the substitute${ran.length > 1 ? 's' : ''} that ran for this leg: ${ran.join(', ')}`;
  const notice = `the fallback substitute${one ? '' : 's'} ${candidates.map((c) => c.model).join(', ')} for leg ${legId} ` +
    `(${first.from}, failed on ${first.cls}) ${one ? 'was' : 'were'} not used: ${one ? 'it' : 'they'} could not be routed ` +
    `under the run's gateway setting (${gateway})${reasonsClause(candidates)}${tail}`;
  return { gateway, candidates, notice };
}

module.exports = { notRoutedRecord, reasonsClause };
