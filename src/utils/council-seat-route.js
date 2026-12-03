/**
 * @module utils/council-seat-route
 * Which executable id would the ROUTER launch this council member with, given
 * the keys present and the cached catalog? `config.js :: classifyCouncilMembers`
 * asks this only for a member whose own resolved id is absent from the catalog:
 * a direct-looking alias (`gemini-pro` -> `google/…`) that a user with only an
 * OpenRouter key launches through `openrouter/google/…`. The answer is the
 * router's own (`route-launch.js :: resolveRouteSync`, the synchronous core
 * `resolveRouteForLaunch` shares), so the check and the launch cannot disagree
 * about the route; the caller still requires the answer to be a catalog row, so
 * an id listed in neither form stays dropped.
 */

'use strict';

/**
 * @param {string} member the council member as configured: an alias or a full id
 * @param {Array<{id:string}>} catalog the cached model catalog rows
 * @returns {string|null} the executable id the router resolves to, or null when
 *   it resolves nothing (no usable key, forced gateway conflict, id unknown)
 */
function routedSeatId(member, catalog) {
  try {
    const { buildLaunchKeys, resolveRouteSync } = require('./route-launch');
    const { resolveGatewayMode } = require('./config');
    const result = resolveRouteSync({
      model: member, gatewayMode: resolveGatewayMode(), keys: buildLaunchKeys(),
      catalogInfo: { models: catalog, lastRefreshError: null },
    });
    return result.kind === 'resolved' ? result.executableId : null;
  } catch { return null; }
}

module.exports = { routedSeatId };
