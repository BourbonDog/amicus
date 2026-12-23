'use strict';

/**
 * A provider that failed to refresh keeps its earlier rows, tagged `authoritative: false`
 * (model-catalog.js :: keepFailedProviderRows). They say what it served before, not what it serves
 * now, so `models --check` and `doctor` must not call a stored alias stale or drifted on their word.
 * Driven through the real refreshCatalog: one good refresh, then one with a provider down.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const fetcher = require('../src/utils/model-fetcher');
const { refreshCatalog, getCatalogInfo } = require('../src/utils/model-catalog');
const { findStaleAliases, findDriftedStoredAliases } = require('../src/utils/alias-audit');

const row = (id) => ({ id, name: id, contextLength: null, pricing: null });
const OPENROUTER = ['openrouter/google/gemini-4-hydrogen', 'openrouter/google/gemini-4.5-hydrogen', 'openrouter/anthropic/claude-opus-5.5'].map(row);
const GOOGLE = ['google/gemini-4-hydrogen', 'google/gemini-4.5-hydrogen'].map(row);
const FLOOR = fetcher.ANTHROPIC_MODELS.map((r) => ({ ...r, authoritative: false }));
const stored = (alias, model) => [{ alias, model, source: 'user-config' }];

let dir; let prev; let fetchAll;
beforeEach(() => {
  prev = process.env.AMICUS_CONFIG_DIR;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'amicus-carried-'));
  process.env.AMICUS_CONFIG_DIR = dir;
  fs.writeFileSync(path.join(dir, 'config.json'), '{"modelsDevCeilings":false}'); // no network
  fetchAll = jest.spyOn(fetcher, 'fetchAllModelsDetailed');
});
afterEach(() => {
  fetchAll.mockRestore();
  if (prev === undefined) { delete process.env.AMICUS_CONFIG_DIR; } else { process.env.AMICUS_CONFIG_DIR = prev; }
  fs.rmSync(dir, { recursive: true, force: true });
});

/** The catalog after each of these fetches in turn. */
async function catalogAfter(...fetches) {
  for (const [rows, down] of fetches) {
    fetchAll.mockResolvedValueOnce({ rows, failures: down ? [{ provider: down, reason: 'timeout' }] : [] });
    await refreshCatalog();
  }
  return getCatalogInfo({ maxAgeMs: Number.POSITIVE_INFINITY });
}
const GOOD = [[...OPENROUTER, ...GOOGLE]];
const DOWN = { openrouter: [GOOGLE, 'openrouter'], google: [OPENROUTER, 'google'] };

describe.each([
  ['openrouter', 'openrouter/google/gemini-4.5-hydrogen', 'openrouter/google/gemini-4-hydrogen', 'openrouter/google/gemini-5-hydrogen'],
  ['google', 'google/gemini-4.5-hydrogen', 'google/gemini-4-hydrogen', 'google/gemini-5-hydrogen'],
])('%s could not be refreshed', (provider, newest, older, unlisted) => {
  test('the newest model is not called drifted, as a row or by a caller that passes the rows alone', async () => {
    const info = await catalogAfter(GOOD, DOWN[provider]);
    expect(info.models.find((m) => m.id === newest).authoritative).toBe(false); // it was carried over
    expect(findDriftedStoredAliases(stored('gemini', newest), info)).toEqual([]);
    expect(findDriftedStoredAliases(stored('gemini', newest), info.models)).toEqual([]);
  });

  test('a model released since the last good fetch is not called stale', async () => {
    const info = await catalogAfter(GOOD, DOWN[provider]);
    expect(findStaleAliases(stored('gemini', unlisted), info.models)).toEqual([]);
  });

  test('once it is refreshed again, both are reported', async () => {
    const info = await catalogAfter(GOOD, DOWN[provider], GOOD);
    expect(findDriftedStoredAliases(stored('gemini', older), info)).toHaveLength(1);
    expect(findStaleAliases(stored('gemini', unlisted), info.models)).toHaveLength(1);
  });
});

describe('the hardcoded Anthropic list (no key, or a failed fetch)', () => {
  test('an older Opus it lists is still called drifted', async () => {
    const info = await catalogAfter([[...OPENROUTER, ...FLOOR]]);
    expect(findDriftedStoredAliases(stored('opus', 'anthropic/claude-opus-4-8'), info))
      .toEqual([{ alias: 'opus', stored: 'anthropic/claude-opus-4-8', current: 'anthropic/claude-opus-5-5' }]);
  });

  test('a newer Opus from the last good fetch is neither drifted nor stale, nor is one it never listed', async () => {
    const info = await catalogAfter([[...OPENROUTER, row('anthropic/claude-opus-6-1')]], [[...OPENROUTER, ...FLOOR], 'anthropic']);
    expect(findDriftedStoredAliases(stored('opus', 'anthropic/claude-opus-6-1'), info)).toEqual([]);
    for (const id of ['anthropic/claude-opus-6-1', 'anthropic/claude-opus-6-2']) {
      expect(findStaleAliases(stored('opus', id), info.models)).toEqual([]);
    }
  });
});
