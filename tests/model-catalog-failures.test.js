'use strict';
/**
 * Namespace-level fetch-failure reporting (issue #209).
 *
 * A provider whose fetch was REJECTED must be distinguishable from one that
 * was never attempted -- `classifyModel` needs that distinction to stop
 * licensing optimistic direct-form synthesis for a namespace that is empty
 * only because its fetch 401'd (issue #208).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

describe('model-catalog: provider failure reporting', () => {
  let dir;
  beforeEach(() => {
    jest.resetModules();
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'amicus-catfail-'));
    jest.doMock('../src/utils/config', () => ({
      getConfigDir: () => dir,
      // #218 P3 opt-out: refreshCatalog reads `modelsDevCeilings` off the real
      // config file, so the mock has to serve the sandbox one rather than a stub.
      loadConfig: () => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf-8')); } catch { return null; } },
    }));
    jest.doMock('../src/utils/api-key-store', () => ({ readApiKeyValues: () => ({ openrouter: 'k', deepseek: 'sk-bad' }) }));
    // #218 P3: refreshCatalog enriches ceilings from models.dev; keep the unit suite offline.
    jest.doMock('../src/utils/model-ceilings-modelsdev', () => ({
      enrichCeilings: jest.fn(async () => ({ source: 'models.dev', failure: null, skipped: null, filled: 0, alreadyKnown: 0, unknown: 0, stillMissing: 0, skippedRouters: 0, skippedLocal: 0 })),
    }));
  });
  afterEach(() => { jest.dontMock('../src/utils/config'); fs.rmSync(dir, { recursive: true, force: true }); });

  function mockFetcher(rows, failures) {
    jest.doMock('../src/utils/model-fetcher', () => ({
      fetchAllModelsDetailed: jest.fn().mockResolvedValue({ rows, failures }),
    }));
  }

  test('getCatalogInfo exposes a provider whose fetch was rejected', async () => {
    mockFetcher(
      [{ id: 'openrouter/deepseek/deepseek-v4-pro', name: 'DS' }],
      [{ provider: 'deepseek', reason: 'http-status', status: 401 }]
    );
    const { getCatalogInfo } = require('../src/utils/model-catalog');
    const info = await getCatalogInfo();
    const ds = (info.providerFailures || []).find(f => f.provider === 'deepseek');
    expect(ds).toBeDefined();
    expect(ds.status).toBe(401);
  });

  test('a failure survives being served from cache (it describes the cached data)', async () => {
    mockFetcher(
      [{ id: 'openrouter/deepseek/deepseek-v4-pro', name: 'DS' }],
      [{ provider: 'deepseek', reason: 'http-status', status: 401 }]
    );
    const { getCatalogInfo } = require('../src/utils/model-catalog');
    await getCatalogInfo();               // cold fetch -> writes cache
    const info = await getCatalogInfo();  // served from fresh cache
    expect((info.providerFailures || []).some(f => f.provider === 'deepseek')).toBe(true);
  });

  // Audit 2026-12-21 finding 11: one failed provider must not lose its models.
  test('a failed provider keeps its previously cached rows, without duplicates', async () => {
    const prev = [
      { id: 'openrouter/deepseek/old', name: 'old gateway row' },
      { id: 'deepseek/live', name: 'live' },
      { id: 'anthropic/a', name: 'live anthropic' },
      { id: 'openai/gone', name: 'key removed' },
    ];
    fs.writeFileSync(path.join(dir, 'model-catalog.json'), JSON.stringify({ schemaVersion: 2, fetchedAt: 1, models: prev }));
    mockFetcher(
      [
        { id: 'openrouter/deepseek/new', name: 'new gateway row' },
        { id: 'anthropic/a', name: 'floor', authoritative: false },
        { id: 'anthropic/b', name: 'floor', authoritative: false },
      ],
      [{ provider: 'deepseek', reason: 'http-status', status: 500 }, { provider: 'anthropic', reason: 'timeout' }]
    );
    const { refreshCatalog, readCache } = require('../src/utils/model-catalog');
    const rows = await refreshCatalog();
    expect(rows.map(m => m.id).sort()).toEqual(
      ['anthropic/a', 'anthropic/b', 'deepseek/live', 'openrouter/deepseek/new']);
    expect(rows.find(m => m.id === 'anthropic/a').name).toBe('live anthropic');
    expect(readCache().models).toEqual(rows);
    expect(readCache().providerFailures.map(f => f.provider)).toEqual(['deepseek', 'anthropic']);
  });

  test('a provider that fails twice in a row still keeps its carried rows', async () => {
    fs.writeFileSync(path.join(dir, 'model-catalog.json'), JSON.stringify({ schemaVersion: 2, fetchedAt: 1, models: [{ id: 'deepseek/live' }] }));
    mockFetcher([{ id: 'openrouter/x/y' }], [{ provider: 'deepseek', reason: 'timeout' }]);
    const { refreshCatalog, readCache } = require('../src/utils/model-catalog');
    await refreshCatalog();
    await refreshCatalog();
    expect(readCache().models).toEqual([{ id: 'openrouter/x/y' }, { id: 'deepseek/live', authoritative: false }]);
  });

  test('a failed openrouter fetch keeps the cached gateway rows', async () => {
    fs.writeFileSync(path.join(dir, 'model-catalog.json'), JSON.stringify({ schemaVersion: 2, fetchedAt: 1, models: [{ id: 'openrouter/x/y' }] }));
    mockFetcher([{ id: 'openai/gpt' }], [{ provider: 'openrouter', reason: 'timeout' }]);
    const { refreshCatalog } = require('../src/utils/model-catalog');
    expect((await refreshCatalog()).map(m => m.id).sort()).toEqual(['openai/gpt', 'openrouter/x/y']);
  });

  // A carried row lists a model; it must not prove a newer one is absent.
  test('carried rows never block a model released since the last good fetch', async () => {
    const prev = [{ id: 'deepseek/old' }, { id: 'openrouter/deepseek/old' }];
    fs.writeFileSync(path.join(dir, 'model-catalog.json'), JSON.stringify({ schemaVersion: 2, fetchedAt: 1, models: prev }));
    mockFetcher([{ id: 'openai/gpt' }], [{ provider: 'deepseek', reason: 'timeout' }, { provider: 'openrouter', reason: 'timeout' }]);
    const { refreshCatalog, getCatalogInfo } = require('../src/utils/model-catalog');
    const { classifyModel } = require('../src/utils/model-classification');
    await refreshCatalog();
    const info = await getCatalogInfo({ maxAgeMs: Number.POSITIVE_INFINITY });
    expect(classifyModel('deepseek/old', 'direct', info)).toBe('valid');
    expect(classifyModel('deepseek/new-model', 'direct', info)).toBe('unknown');
    expect(classifyModel('openrouter/deepseek/old', 'openrouter', info)).toBe('valid');
    expect(classifyModel('openrouter/deepseek/new-model', 'openrouter', info)).toBe('unknown');
    const { validateAgainstCatalog } = require('../src/utils/model-validator');
    await expect(validateAgainstCatalog('openrouter/deepseek/new-model')).resolves.toBe('openrouter/deepseek/new-model');
  });

  test('a refresh in which every provider failed does not block a new model either', async () => {
    const prev = [{ id: 'google/not-attempted' }, { id: 'deepseek/old' }, { id: 'openrouter/deepseek/old' }];
    fs.writeFileSync(path.join(dir, 'model-catalog.json'), JSON.stringify({ schemaVersion: 2, fetchedAt: 1, models: prev }));
    mockFetcher([], [{ provider: 'deepseek', reason: 'timeout' }, { provider: 'openrouter', reason: 'timeout' }]);
    const { refreshCatalog, readCache } = require('../src/utils/model-catalog');
    const { classifyModel } = require('../src/utils/model-classification');
    expect(await refreshCatalog()).toEqual([]);
    const cache = readCache();
    expect([cache.fetchedAt, cache.models.map(m => m.id).sort()]).toEqual([1, prev.map(m => m.id).sort()]);
    expect(classifyModel('deepseek/old', 'direct', cache)).toBe('valid');
    expect(classifyModel('deepseek/new-model', 'direct', cache)).toBe('unknown');
    expect(classifyModel('openrouter/deepseek/new-model', 'openrouter', cache)).toBe('unknown');
    expect(classifyModel('google/new-model', 'direct', cache)).toBe('invalid'); // nothing says this list is out of date
  });

  test('reports no failures when every provider served', async () => {
    mockFetcher([{ id: 'openrouter/openai/gpt-5.6-terra', name: 'GPT' }], []);
    const { getCatalogInfo } = require('../src/utils/model-catalog');
    const info = await getCatalogInfo();
    expect(info.providerFailures).toEqual([]);
  });

  // Council C1 (PR 215): the TOTAL-outage path computed providerFailures and
  // then threw them away -- the one case where a per-provider breakdown matters
  // most had none, which is the exact blind spot issue 209 exists to close.
  test('a total network failure still records WHY each provider failed', async () => {
    mockFetcher([], [
      { provider: 'openrouter', reason: 'network-error', detail: 'ECONNREFUSED' },
      { provider: 'deepseek', reason: 'http-status', status: 401 },
    ]);
    const { getCatalogInfo } = require('../src/utils/model-catalog');
    const info = await getCatalogInfo();
    const names = (info.providerFailures || []).map(f => f.provider).sort();
    expect(names).toEqual(['deepseek', 'openrouter']);
  });
});
