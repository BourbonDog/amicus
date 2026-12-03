// tests/utils/alias-audit-gateway-only.test.js
'use strict';

/**
 * A gatewayOnly pin's default alias is its authored openrouter route, so the
 * stale-alias audit judges that route like any other. Frozen b803a2a pins
 * (gpt-pro: gatewayOnly), a synthetic catalog.
 *
 * Named mutant PROVENANCE (curated-models.js :: directFormProvenance's entryProv
 * calls `directFormFor(vendorPath, obj)` again, so provenance reports `derived`):
 * the audit then SUPPRESSES a genuinely delisted default (findStaleAliases'
 * "derived + gatewayOnly" disjunct). RED "reports the pinned openrouter route
 * stale when it is delisted" below. Measured on the hybrid tree, probe-fr4.js 6b.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { useFrozenPins, frozenPinsDoc } = require('../helpers/frozen-pins');

let tmp;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'audit-gw-')); process.env.AMICUS_CONFIG_DIR = tmp; });
afterEach(() => { delete process.env.AMICUS_CONFIG_DIR; fs.rmSync(tmp, { recursive: true, force: true }); jest.dontMock(path.resolve(__dirname, '../../src/utils/curated-pins')); jest.resetModules(); });

function load() {
  jest.resetModules();
  useFrozenPins(jest);
  return require('../../src/utils/alias-audit');
}

const OR = frozenPinsDoc().pins['gpt-pro'].routes.openrouter;

describe('alias audit over a gatewayOnly pin (frozen pins)', () => {
  test('the audit sees gpt-pro exactly once, as the defaults row holding the openrouter route', () => {
    const { collectAliasSources } = load();
    expect(collectAliasSources().filter((s) => s.alias === 'gpt-pro'))
      .toEqual([{ alias: 'gpt-pro', model: OR, source: 'defaults' }]);
  });

  test('reports nothing while the openrouter route is live', () => {
    const { collectAliasSources, findStaleAliases } = load();
    const catalog = [{ id: 'openai/gpt-5.6-sol' }, { id: 'openrouter/openai/gpt-5.6-sol' }, { id: OR }];
    expect(findStaleAliases(collectAliasSources(), catalog).filter((r) => r.alias === 'gpt-pro')).toEqual([]);
  });

  test('reports the pinned openrouter route stale when it is delisted (the catalog has other openrouter rows)', () => {
    const { collectAliasSources, findStaleAliases } = load();
    const catalog = [{ id: 'openai/gpt-5.6-sol' }, { id: 'openrouter/openai/gpt-5.6-sol' }];
    expect(findStaleAliases(collectAliasSources(), catalog).filter((r) => r.alias === 'gpt-pro'))
      .toEqual([{ alias: 'gpt-pro', model: OR, source: 'defaults' }]);
  });
});
