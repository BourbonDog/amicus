'use strict';
const pricing = require('../../src/utils/pricing');

describe('sumPerMessageUsage', () => {
  it('sums tokens + cost across messages without double-counting (map is keyed by id)', () => {
    const map = new Map();
    map.set('m1', { tokens: { input: 100, output: 200, reasoning: 10, cache: { read: 5, write: 1 } }, cost: 0.0021 });
    map.set('m2', { tokens: { input: 50, output: 60, reasoning: 0, cache: { read: 0, write: 0 } }, cost: 0.0009 });
    const t = pricing.sumPerMessageUsage(map);
    expect(t.tokens).toEqual({ input: 150, output: 260, reasoning: 10, cacheRead: 5, cacheWrite: 1 });
    expect(t.costReported).toBeCloseTo(0.003, 6);
  });

  // Lane sp5 (B-SP-5): "no count was reported" is not "zero tokens were used".
  it('an empty map (no message carried usage) sums to tokens: null, costReported 0', () => {
    expect(pricing.sumPerMessageUsage(new Map())).toEqual({ tokens: null, costReported: 0 });
  });

  it('messages with missing tokens sum to tokens: null, keeping any cost', () => {
    const map = new Map();
    map.set('m1', { tokens: undefined, cost: 0.04 });
    expect(pricing.sumPerMessageUsage(map)).toEqual({ tokens: null, costReported: 0.04 });
    const none = new Map();
    none.set('m1', { tokens: undefined, cost: undefined });
    expect(pricing.sumPerMessageUsage(none)).toEqual({ tokens: null, costReported: 0 });
  });

  // Fix round 1 (owner 2026-12-03): "observed" means SOME message shows a POSITIVE count in some
  // token field. A completed model call cannot have used zero input and zero output, so the
  // engine's all-zero placeholder (SDK AssistantMessage.tokens, every field 0) is not a measurement.
  // Named mutant "ZEROISREPORTED" (pricing.js :: sumPerMessageUsage, edit
  // `if (v && hasPositiveMessageCount(v.tokens)) { observed = true; }` ->
  // `if (v && v.tokens && typeof v.tokens === 'object') { observed = true; }`). MEASURED red set,
  // 7 tests in 3 files (all other files in the lane stay green):
  //  - tests/utils/pricing.test.js: 'the engine all-zero placeholder block sums to tokens: null
  //    (nothing was observed)'; 'non-finite, negative and non-number counts never make a leg observed'.
  //  - tests/sidecar/child-sessions.test.js: 'a billed child that carries only the engine all-zero
  //    placeholder block: tokens null, cost counts'.
  //  - tests/utils/token-observed-agreement.test.js: 'message site ignores the flat
  //    cacheRead/cacheWrite shape'; 'child-session walk (via the message site): a flat-only message
  //    leaves tokens null'; 'message site: a fractional count is not observed'; property 'message'.
  const ZERO_BLOCK = () => ({ input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } });
  it('the engine all-zero placeholder block sums to tokens: null (nothing was observed)', () => {
    const map = new Map();
    map.set('m1', { tokens: ZERO_BLOCK(), cost: 0 });
    map.set('m2', { tokens: ZERO_BLOCK(), cost: 0 });
    expect(pricing.sumPerMessageUsage(map)).toEqual({ tokens: null, costReported: 0 });
  });

  // Named mutant "CACHEIGNORED": make only input/output/reasoning count as observation.
  it.each([
    ['input', { input: 3 }], ['output', { output: 2 }], ['reasoning', { reasoning: 9 }],
    ['cache read', { cache: { read: 50, write: 0 } }], ['cache write', { cache: { read: 0, write: 7 } }],
  ])('a positive %s count alone makes the leg observed and keeps its numbers', (_n, part) => {
    const map = new Map();
    map.set('m1', { tokens: { ...ZERO_BLOCK(), ...part }, cost: 0 });
    const t = pricing.sumPerMessageUsage(map).tokens;
    expect(t).not.toBeNull();
    expect(t.input + t.output + t.reasoning + t.cacheRead + t.cacheWrite).toBeGreaterThan(0);
  });

  it('one placeholder message plus one real message keeps the real numbers', () => {
    const map = new Map();
    map.set('m1', { tokens: ZERO_BLOCK(), cost: 0 });
    map.set('m2', { tokens: { input: 5, output: 1, reasoning: 0, cache: { read: 0, write: 0 } }, cost: 0 });
    expect(pricing.sumPerMessageUsage(map).tokens).toEqual({ input: 5, output: 1, reasoning: 0, cacheRead: 0, cacheWrite: 0 });
  });

  it('non-finite, negative and non-number counts never make a leg observed', () => {
    for (const bad of [NaN, Infinity, -Infinity, -4, '7', null, undefined, {}, true]) {
      const map = new Map();
      map.set('m1', { tokens: { input: bad, output: bad, reasoning: bad, cache: { read: bad, write: bad } }, cost: 0 });
      expect(pricing.sumPerMessageUsage(map).tokens).toBeNull();
    }
  });

  // Named mutant "OBSERVEDNEVERSET": delete the line that sets `observed = true`.

  it('one message with a token report among others without makes the total an object', () => {
    const map = new Map();
    map.set('m1', { tokens: undefined, cost: 0.01 });
    map.set('m2', { tokens: { input: 5, output: 1 }, cost: 0 });
    expect(pricing.sumPerMessageUsage(map).tokens).toEqual({ input: 5, output: 1, reasoning: 0, cacheRead: 0, cacheWrite: 0 });
  });
});

describe('resolveLegCost', () => {
  const tokens = { input: 1_000_000, output: 1_000_000 };
  it('uses reported cost when > 0 → source reported', () => {
    expect(pricing.resolveLegCost({ reportedCost: 0.42, tokens, pricing: { prompt: 0.000003, completion: 0.00001 } }))
      .toEqual({ amount: 0.42, currency: 'USD', source: 'reported' });
  });
  it('estimates from pricing when reported is 0/absent → source estimated', () => {
    const r = pricing.resolveLegCost({ reportedCost: 0, tokens, pricing: { prompt: 0.000003, completion: 0.00001 } });
    expect(r.source).toBe('estimated');
    expect(r.amount).toBeCloseTo(0.000003 * 1e6 + 0.00001 * 1e6, 6); // 3 + 10 = 13
  });
  it('unknown when no reported and no pricing', () => {
    expect(pricing.resolveLegCost({ reportedCost: 0, tokens, pricing: null }))
      .toEqual({ amount: null, currency: 'USD', source: 'unknown' });
  });
});

/**
 * v4.4 B2 — "no usage observed" must never be priced as an authoritative $0.
 * A leg whose captured token totals are ALL zero is an absence of observation,
 * not a $0 bill: pricing it `0 × catalog = estimated $0.0000` asserts "this seat
 * was free", a claim that (per the v4.4 diagnosis, four real paid runs) was false
 * on every occurrence and silently under-counted the --max-cost ceiling.
 * The v4.2 §4.5 free-local-tier carve-out survives because a local seat still
 * REPORTS tokens — the predicate keys on observed tokens, never on the price.
 */
describe('resolveLegCost: zero-token totals are unknown, not $0 (B2)', () => {
  const glm = { prompt: 7.168e-7, completion: 2.2528e-6 }; // real catalog row

  it('all-zero tokens + a real catalog price → unknown, NOT estimated $0', () => {
    expect(pricing.resolveLegCost({ reportedCost: 0, tokens: { input: 0, output: 0 }, pricing: glm }))
      .toEqual({ amount: null, currency: 'USD', source: 'unknown' });
  });

  it('the full zero token block (normalized shape) + price → unknown', () => {
    const tokens = { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 };
    expect(pricing.resolveLegCost({ reportedCost: 0, tokens, pricing: glm }))
      .toEqual({ amount: null, currency: 'USD', source: 'unknown' });
  });

  it('undefined/null tokens + price → unknown', () => {
    expect(pricing.resolveLegCost({ reportedCost: 0, tokens: undefined, pricing: glm }).source).toBe('unknown');
    expect(pricing.resolveLegCost({ reportedCost: 0, tokens: null, pricing: glm }).source).toBe('unknown');
  });

  it('observed OUTPUT tokens alone still estimate', () => {
    const r = pricing.resolveLegCost({ reportedCost: 0, tokens: { input: 0, output: 1000 }, pricing: glm });
    expect(r.source).toBe('estimated');
    expect(r.amount).toBeCloseTo(1000 * 2.2528e-6, 12);
  });

  /**
   * v4.4.1 CA-7. These two used to assert the OPPOSITE — that a reasoning-only
   * or cache-only observation was enough to estimate — and the estimate they
   * reached was always `$0`, because resolveLegCost prices input/output and
   * nothing else. That is the exact false-zero the v4.4 B2 fix exists to kill,
   * surviving in the one corner B2's predicate did not cover. The contract is
   * now the honest one: observed, but not in a currency we can price, is
   * `unknown`.
   */
  it('a reasoning-only leg is unknown, never a fabricated $0', () => {
    const r = pricing.resolveLegCost({ reportedCost: 0, tokens: { input: 0, output: 0, reasoning: 500 }, pricing: glm });
    expect(r.source).toBe('unknown');
    expect(r.amount).toBeNull();
  });

  it('a cache-only leg is unknown, never a fabricated $0 (normalized AND raw shapes)', () => {
    const normalized = pricing.resolveLegCost({
      reportedCost: null,
      tokens: { input: 0, output: 0, cacheRead: 40000, cacheWrite: 0 },
      pricing: { prompt: 0.000001, completion: 0.000003 },
    });
    expect(normalized.source).toBe('unknown');
    expect(normalized.amount).toBeNull();
    const raw = pricing.resolveLegCost({ reportedCost: 0, tokens: { input: 0, output: 0, cache: { read: 900, write: 0 } }, pricing: glm });
    expect(raw.source).toBe('unknown');
    expect(raw.amount).toBeNull();
  });

  it('a real local leg still resolves to estimated ~$0 (the v4.2 promise CA-7 must not break)', () => {
    const r = pricing.resolveLegCost({
      reportedCost: null,
      tokens: { input: 1200, output: 300 },
      pricing: { prompt: 0, completion: 0 },
    });
    expect(r.source).toBe('estimated');
    expect(r.amount).toBe(0);
  });

  it('v4.2 §4.5 REGRESSION GUARD: a free local seat with real tokens stays estimated $0', () => {
    expect(pricing.resolveLegCost({ reportedCost: 0, tokens: { input: 1200, output: 340 }, pricing: { prompt: 0, completion: 0 } }))
      .toEqual({ amount: 0, currency: 'USD', source: 'estimated' });
  });

  it('a local seat that produced NO tokens is unknown too (it genuinely did nothing)', () => {
    expect(pricing.resolveLegCost({ reportedCost: 0, tokens: { input: 0, output: 0 }, pricing: { prompt: 0, completion: 0 } }))
      .toEqual({ amount: null, currency: 'USD', source: 'unknown' });
  });

  it('a reported cost > 0 still wins even with no token observation', () => {
    expect(pricing.resolveLegCost({ reportedCost: 0.0075, tokens: { input: 0, output: 0 }, pricing: glm }))
      .toEqual({ amount: 0.0075, currency: 'USD', source: 'reported' });
  });

  it('hasObservedTokens is exported so other layers ask the same question one way', () => {
    expect(typeof pricing.hasObservedTokens).toBe('function');
    expect(pricing.hasObservedTokens({ input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 })).toBe(false);
    expect(pricing.hasObservedTokens({ input: 1 })).toBe(true);
    expect(pricing.hasObservedTokens({ output: 1 })).toBe(true);
    expect(pricing.hasObservedTokens(null)).toBe(false);
    // CA-7: the predicate answers "can the estimate price what we saw", so the
    // token classes the estimate never prices do not satisfy it on their own.
    expect(pricing.hasObservedTokens({ input: 0, output: 0, reasoning: 500 })).toBe(false);
    expect(pricing.hasObservedTokens({ input: 0, output: 0, cacheRead: 40000 })).toBe(false);
    expect(pricing.hasObservedTokens({ input: 0, output: 0, cache: { read: 900, write: 12 } })).toBe(false);
  });
});

describe('sumWaveUsage', () => {
  const leg = (source, amount, input = 10) => ({ usage: { tokens: { input, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 }, cost: { amount, currency: 'USD', source } } });
  it('sums tokens, sums non-null amounts, classifies mixed + counts buckets', () => {
    const w = pricing.sumWaveUsage([leg('reported', 0.10), leg('estimated', 0.02), leg('unknown', null)]);
    expect(w.tokens.input).toBe(30);
    expect(w.cost.amount).toBeCloseTo(0.12, 6);
    expect(w.cost.source).toBe('mixed');
    expect(w.cost).toMatchObject({ reportedLegs: 1, estimatedLegs: 1, unpricedLegs: 1 });
  });
  it('all reported → source reported', () => {
    expect(pricing.sumWaveUsage([leg('reported', 0.1), leg('reported', 0.2)]).cost.source).toBe('reported');
  });
  it('no usage on a leg counts as unpriced', () => {
    const w = pricing.sumWaveUsage([{}, leg('reported', 0.1)]);
    expect(w.cost.unpricedLegs).toBe(1);
    expect(w.cost.source).toBe('mixed');
  });
});

describe('tokens: null through resolveUsage and sumWaveUsage (lane sp5)', () => {
  const NULL_LEG = { usage: { tokens: null, cost: { amount: null, currency: 'USD', source: 'unknown' } } };
  const REAL_LEG = { usage: { tokens: { input: 10, output: 3, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
    cost: { amount: 0.002, currency: 'USD', source: 'reported' } } };

  // GREEN at base: cost resolution already treats a null token record as unobserved (the
  // owner's "cost is unaffected"). Named mutant "RESOLVEZEROFILL": in resolveUsage change
  // `const usage = { tokens: totals.tokens, cost };` to
  // `const usage = { tokens: totals.tokens || emptyUsageTotals().tokens, cost };` — this reds.
  it('resolveUsage keeps tokens null and resolves the cost to unknown (cost is unchanged)', () => {
    expect(pricing.resolveUsage({ model: 'nope/none', usageTotals: { tokens: null, costReported: 0 } }))
      .toEqual({ tokens: null, cost: { amount: null, currency: 'USD', source: 'unknown' } });
  });

  it('a subtree whose billed children reported no tokens keeps tokens null', () => {
    const u = pricing.resolveUsage({ model: 'nope/none', usageTotals: { tokens: null, costReported: 0 },
      subtree: { sessions: 1, tokens: null, costReported: 0.04 } });
    expect(u.subtree.tokens).toBeNull();
    expect(u.subtree.cost).toEqual({ amount: 0.04, currency: 'USD', source: 'reported' });
  });

  // Preservation pin (GREEN at base). Named mutant "SUBTREEUNDEFPASSED": replace
  // `subtree.tokens === undefined ? emptyUsageTotals().tokens : subtree.tokens` with `subtree.tokens`.
  it('a subtree record with no tokens key at all still gets the zero shape', () => {
    const u = pricing.resolveUsage({ model: 'nope/none', usageTotals: { tokens: null, costReported: 0 },
      subtree: { sessions: 1, costReported: 0.04 } });
    expect(u.subtree.tokens).toEqual({ input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 });
  });

  it('a wave whose legs observed no tokens (null, or an all-zero object from an older row) sums to null', () => {
    const ZERO_LEG = { usage: { tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
      cost: { amount: null, currency: 'USD', source: 'unknown' } } };
    expect(pricing.sumWaveUsage([ZERO_LEG, NULL_LEG]).tokens).toBeNull();
    expect(pricing.sumWaveUsage([NULL_LEG, NULL_LEG]).tokens).toBeNull();
    expect(pricing.sumWaveUsage([]).tokens).toBeNull();
    expect(pricing.sumWaveUsage([{}]).tokens).toBeNull();
  });

  // Preservation pin (GREEN at base). Named mutant "WAVEALWAYSNULL": replace
  // `tokens: anyTokens ? tokens : null` with `tokens: null`.
  it('one leg that reported tokens makes the wave total an object; null legs add nothing', () => {
    const w = pricing.sumWaveUsage([NULL_LEG, REAL_LEG]);
    expect(w.tokens).toEqual({ input: 10, output: 3, reasoning: 0, cacheRead: 0, cacheWrite: 0 });
    expect(w.cost.unpricedLegs).toBe(1);
  });
});

describe('formatCost', () => {
  const { formatCost } = require('../../src/utils/pricing');
  test('reported renders a plain dollar figure', () => {
    expect(formatCost({ amount: 0.0123, currency: 'USD', source: 'reported' })).toBe('$0.0123');
    expect(formatCost({ amount: 25, currency: 'USD', source: 'reported' })).toBe('$25.00');
  });
  test('estimated and mixed get a ~ prefix', () => {
    expect(formatCost({ amount: 0.02, source: 'estimated' })).toBe('~$0.0200');
    expect(formatCost({ amount: 0.5, source: 'mixed' })).toBe('~$0.5000');
  });
  test('unknown source with null amount renders ?', () => {
    expect(formatCost({ amount: null, source: 'unknown' })).toBe('?');
  });
  test('missing cost renders an em dash', () => {
    expect(formatCost(null)).toBe('—');
    expect(formatCost(undefined)).toBe('—');
    expect(formatCost({ amount: null, source: 'reported' })).toBe('—');
  });
});

describe('lookupPricing', () => {
  afterEach(() => jest.restoreAllMocks());
  it('returns numeric per-token pricing for a catalog row', () => {
    jest.spyOn(require('../../src/utils/model-catalog'), 'readCache')
      .mockReturnValue({ models: [{ id: 'openrouter/x/y', pricing: { prompt: '0.000003', completion: '0.00001' } }] });
    expect(pricing.lookupPricing('openrouter/x/y')).toEqual({ prompt: 0.000003, completion: 0.00001 });
  });
  it('returns null for pricing:null (direct providers) and for missing rows', () => {
    jest.spyOn(require('../../src/utils/model-catalog'), 'readCache')
      .mockReturnValue({ models: [{ id: 'google/gemini-3.5-flash', pricing: null }] });
    expect(pricing.lookupPricing('google/gemini-3.5-flash')).toBeNull();
    expect(pricing.lookupPricing('nope/missing')).toBeNull();
  });
});
