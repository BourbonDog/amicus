'use strict';

const { resolveFallbackConfig, deriveChain, vendorOf } = require('../../src/sidecar/fallback-chains');
const { toDefaultAliases } = require('../../src/utils/curated-models');
const googleCatalog = require('../fixtures/google-catalog-2026-12.json');

describe('resolveFallbackConfig (default OFF; flag wins)', () => {
  test('default OFF when nothing set', () => {
    expect(resolveFallbackConfig({ config: {} }).enabled).toBe(false);
  });
  test('config enables it; --no-fallback overrides back off', () => {
    expect(resolveFallbackConfig({ config: { fallbacks: { enabled: true } } }).enabled).toBe(true);
    expect(resolveFallbackConfig({ flagFallback: false, config: { fallbacks: { enabled: true } } }).enabled).toBe(false);
  });
  test('--fallback enables even when config is silent', () => {
    expect(resolveFallbackConfig({ flagFallback: true, config: {} }).enabled).toBe(true);
  });
  test('maxSubstitutions defaults to 2', () => {
    expect(resolveFallbackConfig({ config: {} }).maxSubstitutions).toBe(2);
  });
});

describe('deriveChain', () => {
  const catalog = [
    { id: 'anthropic/claude-opus-5' },
    { id: 'anthropic/claude-sonnet-5' },
    { id: 'anthropic/claude-haiku-5' },
  ];

  test('explicit config chain wins verbatim', () => {
    const chain = deriveChain('opus', { config: { chains: { opus: ['sonnet', 'openrouter/x/y'] } }, catalog });
    expect(chain).toEqual(['sonnet', 'openrouter/x/y']);
  });

  test('tier-walk default: opus -> sonnet -> haiku, dropping the failed model', () => {
    const chain = deriveChain('anthropic/claude-opus-5', { config: {}, catalog });
    expect(chain).toEqual(['anthropic/claude-sonnet-5', 'anthropic/claude-haiku-5']);
  });

  test('tier-walk default: a failed sonnet only offers CHEAPER substitutes (regression guard)', () => {
    const chain = deriveChain('anthropic/claude-sonnet-5', { config: {}, catalog });
    expect(chain).toEqual(['anthropic/claude-haiku-5']);
    expect(chain).not.toContain('anthropic/claude-opus-5');
  });

  test('a failed model that is not a tier pick but names a tier falls back only to cheaper tiers, for every vendor', () => {
    expect(deriveChain('anthropic/claude-sonnet-4', { config: {}, catalog })).toEqual(['anthropic/claude-haiku-5']);
  });

  // R-F2b: resolveTier falls back across tiers when a tier has no catalog match, so a "cheaper tier"
  // could come back holding a same-tier or dearer model. Only a pick that is in its own cheaper tier counts.
  test.each([
    ['a stale opus, the catalog holding only opus 5', 'anthropic/claude-opus-4-1', [{ id: 'anthropic/claude-opus-5' }]],
    ['a stale sonnet, the catalog holding opus 5 and sonnet 5', 'anthropic/claude-sonnet-4-5',
      [{ id: 'anthropic/claude-opus-5' }, { id: 'anthropic/claude-sonnet-5' }]],
  ])('%s: no cheaper tier has a pick of its own, so the chain is empty', (_label, failed, cat) => {
    expect(deriveChain(failed, { config: {}, catalog: cat })).toEqual([]);
  });

  test('a stale opus with no sonnet in the catalog falls back to haiku only', () => {
    const cat = [{ id: 'anthropic/claude-opus-5' }, { id: 'anthropic/claude-haiku-5' }];
    expect(deriveChain('anthropic/claude-opus-4-1', { config: {}, catalog: cat })).toEqual(['anthropic/claude-haiku-5']);
  });

  test('a stale deepseek frontier id still falls back to deepseek-v4, whose pattern economy and balanced share', () => {
    const cat = [{ id: 'deepseek/deepseek-v4' }, { id: 'deepseek/deepseek-v4-pro' }];
    expect(deriveChain('deepseek/deepseek-v3-pro', { config: {}, catalog: cat })).toEqual(['deepseek/deepseek-v4']);
  });

  test('unknown vendor -> empty chain (leg fails as today)', () => {
    expect(deriveChain('mystery/model-1', { config: {}, catalog: [] })).toEqual([]);
  });

  describe('an id that names no single tier gets no derived chain', () => {
    test('a gateway-only vendor pin (minimax-m3) is not sent to the flagship', () => {
      expect(deriveChain('openrouter/minimax/minimax-m3', { config: {}, catalog: [] })).toEqual([]);
    });
    test('the budget council qwen-coder seat is not sent to the flagship', () => {
      expect(deriveChain(toDefaultAliases()['qwen-coder'], { config: {}, catalog: [] })).toEqual([]);
    });
    test('a stale bare deepseek id (names two tiers) is not sent to frontier', () => {
      const cat = [{ id: 'deepseek/deepseek-v4' }, { id: 'deepseek/deepseek-v4-pro' }];
      expect(deriveChain('deepseek/deepseek-v3', { config: {}, catalog: cat })).toEqual([]);
    });
    test('the current deepseek pick on a live-shaped catalog still gets none', () => {
      const cat = [{ id: 'deepseek/deepseek-v4-pro' }, { id: 'openrouter/deepseek/deepseek-v3.2' }];
      expect(deriveChain('openrouter/deepseek/deepseek-v3.2', { config: {}, catalog: cat })).toEqual([]);
    });
    test('a chain the user set for such an id is returned as set', () => {
      const config = { chains: { 'openrouter/minimax/minimax-m3': ['openrouter/x/y'] } };
      expect(deriveChain('openrouter/minimax/minimax-m3', { config, catalog: [] })).toEqual(['openrouter/x/y']);
    });
  });
});

describe('deriveChain — google (B-RC-8)', () => {
  const catalog = googleCatalog.direct.map((id) => ({ id }));
  const chainOf = (model) => deriveChain(model, { config: {}, catalog });

  test.each([
    ['google/gemini-4-hydrogen', ['google/gemini-3.5-flash-lite']],
    ['google/gemini-4-neon', ['google/gemini-4-hydrogen', 'google/gemini-3.5-flash-lite']],
    ['google/gemini-3.8-flash', ['google/gemini-3.5-flash-lite']],
    ['google/gemini-3.1-pro-preview', ['google/gemini-4-hydrogen', 'google/gemini-3.5-flash-lite']],
    // names no single tier: no derived chain (a variant id is never offered the vendor's whole ladder)
    ['google/gemini-3.1-pro-preview-customtools', []],
    ['openrouter/google/gemini-4-hydrogen:batch', []],
    ['google/gemini-3.8-flash-tts', []],
  ])('failed %s -> %j', (failed, expected) => {
    expect(chainOf(failed)).toEqual(expected);
  });
});

describe('deriveChain — a current tier pick in a sparse catalog never falls back to a dearer borrowed model', () => {
  test('google: a failed flash-lite (economy) has nothing cheaper, though hydrogen is the next entry in the ladder', () => {
    const cat = [{ id: 'google/gemini-3.5-flash-lite' }, { id: 'google/gemini-4-hydrogen' }];
    expect(deriveChain('google/gemini-3.5-flash-lite', { config: {}, catalog: cat })).toEqual([]);
  });
  test('anthropic: a failed haiku (economy) has nothing cheaper, though sonnet is the next entry in the ladder', () => {
    const cat = [{ id: 'anthropic/claude-haiku-5' }, { id: 'anthropic/claude-sonnet-5' }];
    expect(deriveChain('anthropic/claude-haiku-5', { config: {}, catalog: cat })).toEqual([]);
  });
});

describe('vendorOf', () => {
  test('strips openrouter/ and takes the vendor segment', () => {
    expect(vendorOf('openrouter/anthropic/claude-opus-5')).toBe('anthropic');
    expect(vendorOf('anthropic/claude-opus-5')).toBe('anthropic');
    expect(vendorOf('opus')).toBe('opus'); // bare alias -> itself (config lookup key)
  });
});
