// tests/utils/council-seat-route.test.js
'use strict';

/**
 * council-seat-route.js :: routedSeatId asks the router (route-launch.js ::
 * resolveRouteSync) which executable id a council member launches with, under
 * the launch keys and the default gateway mode. It never throws and returns null
 * unless the router resolved. The matrix test drives it end to end; this file
 * pins its own contract with the router stubbed.
 *
 * Named mutant NOKEYS (the leaf passes every key as present instead of
 * `buildLaunchKeys()`): RED "passes the launch keys and the default gateway mode".
 */
const path = require('path');

const U = (m) => path.resolve(__dirname, '../../src/utils', m);

afterEach(() => { jest.dontMock(U('route-launch')); jest.dontMock(U('config')); jest.resetModules(); });

function load({ sync, keys = { openrouter: true } }) {
  jest.resetModules();
  jest.doMock(U('route-launch'), () => ({ buildLaunchKeys: () => keys, resolveRouteSync: sync }));
  jest.doMock(U('config'), () => ({ resolveGatewayMode: () => 'openrouter' }));
  return require('../../src/utils/council-seat-route');
}

describe('routedSeatId', () => {
  test('returns the executable id the router resolved', () => {
    const { routedSeatId } = load({ sync: () => ({ kind: 'resolved', gateway: 'openrouter', executableId: 'openrouter/google/x' }) });
    expect(routedSeatId('gemini-pro', [{ id: 'openrouter/google/x' }])).toBe('openrouter/google/x');
  });

  test('passes the launch keys and the default gateway mode to the router', () => {
    const sync = jest.fn(() => ({ kind: 'resolved', gateway: 'openrouter', executableId: 'a' }));
    const { routedSeatId } = load({ sync, keys: { openrouter: true, google: false } });
    const catalog = [{ id: 'a' }];
    routedSeatId('gemini-pro', catalog);
    expect(sync).toHaveBeenCalledWith({
      model: 'gemini-pro', gatewayMode: 'openrouter', keys: { openrouter: true, google: false },
      catalogInfo: { models: catalog, lastRefreshError: null },
    });
  });

  test('null when the router resolves nothing', () => {
    const { routedSeatId } = load({ sync: () => ({ kind: 'error', reason: 'no_openrouter_key' }) });
    expect(routedSeatId('gemini-pro', [])).toBeNull();
  });

  test('null, never a throw, when the router throws', () => {
    const { routedSeatId } = load({ sync: () => { throw new Error('boom'); } });
    expect(routedSeatId('gemini-pro', [])).toBeNull();
  });
});
