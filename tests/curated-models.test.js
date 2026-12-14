// tests/curated-models.test.js
'use strict';

const {
  getFamilies, toDefaultAliases, listCuratedRoutes
} = require('../src/utils/curated-models');

describe('curated-models v2 (families)', () => {
  test('getFamilies returns the five wizard families with required fields', () => {
    const fams = getFamilies();
    // Order is load-bearing: it is the wizard's display order.
    expect(fams.map(f => f.alias)).toEqual(['gemini', 'gemini-pro', 'gpt', 'opus', 'deepseek']);
    for (const f of fams) {
      expect(typeof f.label).toBe('string');
      expect(typeof f.blurb).toBe('string');
      expect(typeof f.vendorPath).toBe('string');
      expect(f.idPattern instanceof RegExp).toBe(true);
      expect(Array.isArray(f.directProviders)).toBe(true);
      expect(typeof f.fallback.openrouter).toBe('string');
    }
  });

  test('getFamilies returns fresh copies (no shared mutable state)', () => {
    const a = getFamilies();
    a[0].fallback.openrouter = 'mutated';
    expect(getFamilies()[0].fallback.openrouter).not.toBe('mutated');
  });

  test('toDefaultAliases stays static and covers families + cardless', () => {
    const defaults = toDefaultAliases();
    // Direct-capable vendors (Task 8.1a) resolve to the BARE canonical id so
    // the gateway router can route direct-first; gateway-only vendors keep
    // their openrouter/ prefix since OpenRouter is their only route.
    expect(defaults.gemini).toBe('google/gemini-3.8-flash');
    expect(defaults.opus).toBe('anthropic/claude-opus-5-5');
    expect(defaults.deepseek).toBe('deepseek/deepseek-v4-pro');
    expect(defaults.qwen).toBe('openrouter/qwen/qwen3.8-max-0902');
    expect(defaults.kimi).toBe('openrouter/moonshotai/kimi-k3');
  });

  test('toDefaultAliases: direct-capable vendors resolve to their AUTHORED direct form, gateway-only vendors keep openrouter/', () => {
    const defaults = toDefaultAliases();
    // Direct-capable (openai/google/deepseek) — bare, policy-routed. These
    // vendors use identical ids on both gateways, so the bare form is derived.
    expect(defaults.gpt).toBe('openai/gpt-6.1-terra');
    // Owner ruling 2026-08-04: gpt-pro tracks the premium (sol) tier's pro
    // sibling — retargeted off gpt-5.5-pro ahead of the 5.5 line's sunset.
    // gatewayOnly (owner ruling 2026-08-05): the default is the authored
    // openrouter id, never a derived direct form (fixed 2026-12-03).
    expect(defaults['gpt-pro']).toBe('openrouter/openai/gpt-6.1-sol-pro');
    expect(defaults.codex).toBe('openai/gpt-5.3-codex');
    expect(defaults.gemini).toBe('google/gemini-3.8-flash');
    expect(defaults['gemini-pro']).toBe('google/gemini-3.1-pro-preview');
    expect(defaults.deepseek).toBe('deepseek/deepseek-v4-pro');
    // Anthropic is a DIVERGENT vendor: its direct-API ids differ from
    // OpenRouter's, so the pinned default is the authored `anthropic:` route
    // verbatim (dash form) — never the openrouter route with the prefix
    // stripped, which would emit ids the direct API rejects.
    expect(defaults.claude).toBe('anthropic/claude-sonnet-5-5');
    expect(defaults.sonnet).toBe('anthropic/claude-sonnet-5-5');
    expect(defaults.haiku).toBe('anthropic/claude-haiku-5-5');
    expect(defaults.opus).toBe('anthropic/claude-opus-5-5');
    // fable: direct route authored 2026-08-05 (ruling R2) — /v1/models lists
    // claude-fable-5 and a live direct leg served. Pinned direct-first.
    expect(defaults.fable).toBe('anthropic/claude-fable-5-2');
    // Gateway-only vendors (no direct integration) — unchanged openrouter/ route.
    expect(defaults.grok).toBe('openrouter/x-ai/grok-4.20');
    expect(defaults.qwen).toBe('openrouter/qwen/qwen3.8-max-0902');
    expect(defaults['qwen-coder']).toBe('openrouter/qwen/qwen3-coder-next');
    expect(defaults['qwen-flash']).toBe('openrouter/qwen/qwen3.8-flash');
    expect(defaults.glm).toBe('openrouter/z-ai/glm-5.3');
    expect(defaults.mistral).toBe('openrouter/mistralai/mistral-medium-3-5');
    // devstral: dropped 2026-08-04 (owner ruling) — OpenRouter delisted the
    // devstral family entirely, and the alias had no other route.
    expect(defaults.devstral).toBeUndefined();
    expect(defaults.minimax).toBe('openrouter/minimax/minimax-m3');
    expect(defaults.kimi).toBe('openrouter/moonshotai/kimi-k3');
    expect(defaults.seed).toBe('openrouter/bytedance-seed/seed-2.0-lite');
  });

  test('listCuratedRoutes flattens family fallbacks and cardless routes', () => {
    const routes = listCuratedRoutes();
    expect(routes).toContainEqual(
      { alias: 'deepseek', provider: 'deepseek', model: 'deepseek/deepseek-v4-pro' });
    expect(routes).toContainEqual(
      { alias: 'gemini', provider: 'openrouter', model: 'openrouter/google/gemini-3.8-flash' });
  });

  test('family openrouter fallbacks match their own idPattern (self-consistency)', () => {
    for (const f of getFamilies()) {
      const or = f.fallback.openrouter;
      const ns = `openrouter/${f.vendorPath}/`;
      expect(or.startsWith(ns)).toBe(true);
      // Direct fallbacks may be intentionally different from the openrouter pin;
      // only the openrouter pin must be a member of its own family.
      expect(f.idPattern.test(or.slice(ns.length))).toBe(true);
    }
  });

  test('config.getDefaultAliases() derives from this module (anti-drift)', () => {
    const { getDefaultAliases } = require('../src/utils/config');
    expect(getDefaultAliases()).toEqual(toDefaultAliases());
  });

  test('readline quick-picks derive from getFamilies (anti-drift)', () => {
    // resolveQuickPicks(catalog) drives the readline Step 2 picker;
    // family aliases must appear in the same order as getFamilies().
    const { resolveQuickPicks } = require('../src/utils/quick-picks');
    const picks = resolveQuickPicks([]);
    expect(picks.map(p => p.alias)).toEqual(getFamilies().map(f => f.alias));
    for (const p of picks) {
      expect(typeof p.label).toBe('string');
      expect(typeof p.blurb).toBe('string');
    }
  });
});

// Owner-reported: OpenAI renamed the 5.6 flagship into tier variants — sol
// (premium), terra (mid), luna (economy) — each with a -pro sibling, plus the
// unrelated gpt-5.3-codex family. Owner ruling: `gpt` tracks the TERRA tier.
describe('gpt family idPattern — terra tier (5.6 rename)', () => {
  const gptFamily = () => getFamilies().find(f => f.alias === 'gpt');

  test('matches the terra id and still matches bare numeric ids (within-family fallback)', () => {
    const { idPattern } = gptFamily();
    expect(idPattern.test('gpt-5.6-terra')).toBe(true);
    expect(idPattern.test('gpt-5.5')).toBe(true);
  });

  test('never matches -terra-pro, -sol, -luna, or the separate -codex family', () => {
    const { idPattern } = gptFamily();
    expect(idPattern.test('gpt-5.6-terra-pro')).toBe(false);
    expect(idPattern.test('gpt-5.6-sol')).toBe(false);
    expect(idPattern.test('gpt-5.6-luna')).toBe(false);
    expect(idPattern.test('gpt-5.3-codex')).toBe(false);
  });

  test('fallback pins the terra tier', () => {
    expect(gptFamily().fallback.openrouter).toBe('openrouter/openai/gpt-6.1-terra');
  });
});

describe('directFormProvenance (v4.6.3 PR1 — provenance for the auditors)', () => {
  const { directFormProvenance, toGatewayRoutes } = require('../src/utils/curated-models');
  const prov = directFormProvenance();

  test('authored: explicit direct routes (fable joined 2026-08-05)', () => {
    for (const a of ['fable', 'opus', 'haiku', 'claude', 'sonnet']) {
      expect(prov[a]).toEqual({ directForm: 'authored', gatewayOnly: false });
    }
  });

  test('derived: non-divergent vendors with no explicit direct route', () => {
    expect(prov.gpt).toEqual({ directForm: 'derived', gatewayOnly: false });
    expect(prov.codex).toEqual({ directForm: 'derived', gatewayOnly: false });
  });

  test('gpt-pro is gatewayOnly and so has NO direct form, authored or derived — the 2026-08-05 owner ruling in data', () => {
    expect(prov['gpt-pro']).toEqual({ directForm: 'none', gatewayOnly: true });
  });

  test('INVARIANT (the one test that reads the live pins file): every gatewayOnly pin has no direct route and its default alias is its authored gateway id', () => {
    const { loadCuratedPins } = require('../src/utils/curated-pins');
    const gatewayOnly = Object.entries(loadCuratedPins().pins).filter(([, pin]) => pin.gatewayOnly === true);
    expect(gatewayOnly.length).toBeGreaterThan(0);
    const routes = toGatewayRoutes();
    const defaults = toDefaultAliases();
    for (const [alias, pin] of gatewayOnly) {
      expect([alias, routes[alias]]).toEqual([alias, { openrouter: pin.routes.openrouter }]);
      expect([alias, defaults[alias]]).toEqual([alias, pin.routes.openrouter]);
      expect([alias, prov[alias]]).toEqual([alias, { directForm: 'none', gatewayOnly: true }]);
    }
  });

  test('none: gateway-only vendors derive nothing', () => {
    expect(prov.grok).toEqual({ directForm: 'none', gatewayOnly: false });
  });

  test('covers every toGatewayRoutes() alias — the two can never disagree on the key set', () => {
    expect(Object.keys(prov).sort()).toEqual(Object.keys(toGatewayRoutes()).sort());
  });
});
