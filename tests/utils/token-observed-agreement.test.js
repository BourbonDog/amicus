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

// Final round (N4): the property above only proved "null or something positive"; it could not see a
// STRING in an output field. This one pins every output field to the exact numeric sum, computed
// here with plain arithmetic over the fixture. Named mutant "FOLDSTRINGS": remove the
// `typeof v === 'number'` guard in fanout-leg-fallback.js :: foldTokens.
describe('property: every output token field is a number equal to the fixture sum', () => {
  const KEYS = ['input', 'output', 'reasoning', 'cacheRead', 'cacheWrite'];
  // What each site READS from a record (message sites read nested cache.*; summed sites read flat keys).
  const readMessage = (r, k) => (k === 'cacheRead' ? r.cache && r.cache.read : k === 'cacheWrite' ? r.cache && r.cache.write : r[k]);
  const readFlat = (r, k) => r[k];
  const PAD = { tokens: null }; // an attempt with no token block (sumAttemptUsage needs 2+ to fold)
  const siteList = {
    message: { read: readMessage, run: (recs) => pricing.sumPerMessageUsage(new Map(recs.map((r, i) => [`m${i}`, { tokens: r, cost: 0 }]))).tokens },
    wave: { read: readFlat, run: (recs) => pricing.sumWaveUsage(recs.map((r) => ({ usage: { tokens: r, cost: COST } }))).tokens },
    fanoutFold: { read: readFlat, run: (recs) => sumAttemptUsage([...recs, PAD].map((r) => ({ model: 'm', status: 'complete', usage: { tokens: r.tokens === null ? null : r, cost: COST } }))).tokens },
    spendBucket: { read: readFlat, run: (recs) => { const b = { tokens: null }; for (const r of recs) { addTokens(b, r); } return b.tokens; } },
  };
  // Records with a positive count plus fields the site must NOT add (nested cache on a summed site,
  // flat cacheRead on a message site), and the reviewer's N4 record.
  const FLAT = [{ input: 3 }, { input: 7, cacheRead: 9, cache: { read: 4 } }, { output: 2, reasoning: 5, cacheWrite: 1 }, { cacheRead: 6, cache: { read: 1, write: 1 } }];
  const NESTED = [{ input: 3 }, { input: 7, cacheRead: 9, cache: { read: 4 } }, { output: 2, reasoning: 5, cache: { write: 1 } }, { cache: { read: 6, write: 2 } }];
  for (const [name, site] of Object.entries(siteList)) {
    test(`${name}: output fields are numbers equal to the plain sum`, () => {
      const list = name === 'message' ? NESTED : FLAT;
      for (const recs of [[list[0]], [list[1]], [list[1], list[2]], [list[0], list[1], list[2], list[3]]]) {
        const out = site.run(recs);
        expect(out).not.toBeNull();
        for (const [k, v] of Object.entries(out)) {
          expect({ k, type: typeof v, ok: Number.isInteger(v) && v >= 0 }).toEqual({ k, type: 'number', ok: true });
        }
        for (const k of KEYS) {
          const expected = recs.reduce((acc, r) => acc + (typeof site.read(r, k) === 'number' ? site.read(r, k) : 0), 0);
          expect({ k, v: out[k] || 0 }).toEqual({ k, v: expected });
        }
      }
    });
  }
  test('the fold returns plain numbers for the reviewer N4 record (nested cache is ignored, as no summed site sums it)', () => {
    const out = sumAttemptUsage([{ model: 'm', status: 'complete', usage: { tokens: { input: 7, cacheRead: 9, cache: { read: 4 } }, cost: COST } },
      { model: 'm', status: 'complete', usage: { tokens: { input: 1, cache: { read: 2 } }, cost: COST } }]).tokens;
    expect(out).toEqual({ input: 8, cacheRead: 9 });
  });
});
