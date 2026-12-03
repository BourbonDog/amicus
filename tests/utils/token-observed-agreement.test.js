// tests/utils/token-observed-agreement.test.js
'use strict';

/**
 * Lane sp5 polish round (N1): at every site that decides "was a token count observed?" the
 * predicate must consult exactly the fields THAT site's summer reads, so a leg is never judged
 * observed and then summed to all zeros. Message sites read the engine's nested `cache.{read,
 * write}`; summed sites (wave, fanout fold, spend buckets, ledger rows) read the flat
 * `cacheRead`/`cacheWrite`. A "count" is a positive integer (what R-X44's reportedTokens uses).
 * Named mutant "PREDICATEWIDER": a predicate consults a field its summer ignores.
 */

const pricing = require('../../src/utils/pricing');
const { sumAttemptUsage } = require('../../src/sidecar/fanout-leg-fallback');
const { addTokens } = require('../../src/spend-query');

const COST = { amount: 0.01, currency: 'USD', source: 'reported' };
const positiveField = (t) => t && typeof t === 'object' && Object.values(t).some((v) => Number.isInteger(v) && v > 0);

// Each site: records in -> `tokens` out.
const sites = {
  message: (rec) => pricing.sumPerMessageUsage(new Map([['m', { tokens: rec, cost: 0 }]])).tokens,
  wave: (rec) => pricing.sumWaveUsage([{ usage: { tokens: rec, cost: COST } }]).tokens,
  fanoutFold: (rec) => sumAttemptUsage([{ model: 'm', status: 'complete', usage: { tokens: rec, cost: COST } },
    { model: 'm', status: 'complete', usage: { tokens: null, cost: COST } }]).tokens,
  spendBucket: (rec) => { const b = { tokens: null }; addTokens(b, rec); return b.tokens; },
};

describe('a token block in the shape a site does NOT sum is not observed there', () => {
  test('message site ignores the flat cacheRead/cacheWrite shape', () => {
    expect(sites.message({ cacheRead: 5 })).toBeNull();
    expect(sites.message({ cacheWrite: 5 })).toBeNull();
  });
  test.each(['wave', 'fanoutFold', 'spendBucket'])('%s site ignores the nested cache.{read,write} shape', (s) => {
    expect(sites[s]({ cache: { read: 5, write: 5 } })).toBeNull();
  });
  test('the wave and spend sites still keep a flat cache-only block', () => {
    expect(sites.wave({ cacheRead: 5 }).cacheRead).toBe(5);
    expect(sites.spendBucket({ cacheWrite: 7 }).cacheWrite).toBe(7);
  });
  test('child-session walk (via the message site): a flat-only message leaves tokens null', async () => {
    const { collectSubtreeUsage } = require('../../src/sidecar/child-sessions');
    const client = {
      session: {
        children: async () => ({ data: [{ id: 'kid' }] }),
        messages: async ({ path }) => ({ data: path.id === 'kid'
          ? [{ info: { id: 'k', role: 'assistant', cost: 0.04, tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 5 } }, parts: [] }] : [] }),
      },
    };
    const r = await collectSubtreeUsage(client, 'root', {});
    expect(r.costReported).toBeCloseTo(0.04, 10);
    expect(r.tokens).toBeNull();
  });
});

describe('a count is a positive integer (agrees with reportedTokens)', () => {
  test.each(['message', 'wave', 'fanoutFold', 'spendBucket'])('%s site: a fractional count is not observed', (s) => {
    const rec = s === 'message' ? { input: 0.5, output: 0.25, cache: { read: 0.1 } } : { input: 0.5, output: 0.25, cacheRead: 0.1 };
    expect(sites[s](rec)).toBeNull();
  });
});

describe('property: at every site tokens is null OR some summed field is a positive integer', () => {
  const RECORDS = [
    null, undefined, {}, { input: 0 }, { input: 1 }, { output: 2 }, { reasoning: 3 }, { cacheRead: 4 }, { cacheWrite: 5 },
    { cache: { read: 6 } }, { cache: { write: 7 } }, { cache: { read: 1, write: 1 }, cacheRead: 2 }, { input: 0.5 }, { cacheRead: 0.5 },
    { input: NaN }, { input: Infinity }, { input: -3, cacheRead: -1 }, { input: '9' }, { cache: 'x' }, { cache: null },
    { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }, { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
    { input: 7, cacheRead: 9, cache: { read: 4 } },
  ];
  for (const [name, fn] of Object.entries(sites)) {
    test(`${name}`, () => {
      for (const rec of RECORDS) {
        const out = fn(rec);
        if (out !== null) { expect({ rec, ok: positiveField(out) }).toEqual({ rec, ok: true }); }
      }
    });
  }
});
