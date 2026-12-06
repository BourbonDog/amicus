// tests/council/run-retry-length.test.js
'use strict';

/**
 * #309: which held OUTPUT_LENGTH seats can retry at double the budget
 * (src/council/run-retry-length.js). Reasons are minted with the real formatter.
 */
const { budgetInForce, planLengthRetry, ceilingLookup } = require('../../src/council/run-retry-length');
const { formatOutputLengthReason } = require('../../src/utils/output-length');

const reason = () => formatOutputLengthReason({
  tokens: { reasoning: 32000, output: 0 }, budget: null, reasoningOnly: true, ambientFlag: null,
});
const leg = (model) => ({ model, modelInput: model, status: 'error', error: reason() });

describe('#309: budgetInForce', () => {
  test('a configured outputBudget wins', () => {
    expect(budgetInForce({ outputBudget: 48000, ambientOutputTokenFlag: '50000' })).toBe(48000);
  });

  test('a plain ambient flag is used when no budget is set', () => {
    expect(budgetInForce({ outputBudget: null, ambientOutputTokenFlag: '50000' })).toBe(50000);
  });

  test('a non-plain ambient flag falls back to the engine default', () => {
    // Named mutant "AMBIENTRAW": use the ambient string without the plain-integer test.
    expect(budgetInForce({ outputBudget: null, ambientOutputTokenFlag: '64000abc' })).toBe(32000);
  });

  test('no budget and no flag is the engine default', () => {
    expect(budgetInForce({ outputBudget: null, ambientOutputTokenFlag: null })).toBe(32000);
  });

  test('no handle is unknown', () => {
    expect(budgetInForce(null)).toBeNull();
  });
});

describe('#309: planLengthRetry', () => {
  const ceilings = { none: null, eq: 32000, over: 32001, low: 16000 };
  const ceilingOf = (l) => ceilings[l.model];

  test('doubles the budget in force and splits eligible from held', () => {
    // Named mutant "CEILINGGTE": `>=` in place of `>` in the eligibility test.
    const legs = ['none', 'eq', 'over', 'low'].map(leg);
    const plan = planLengthRetry({ heldLegs: legs, inForce: 32000, ceilingOf });
    expect(plan.budget).toBe(64000);
    expect(plan.eligible.map((l) => l.model)).toEqual(['none', 'over']);
    expect(plan.held.get(legs[1])).toBe('at-ceiling');
    expect(plan.held.get(legs[3])).toBe('at-ceiling');
    expect(plan.held.size).toBe(2);
  });

  test('an unknown budget holds every leg as budget-unknown', () => {
    const legs = ['none', 'over'].map(leg);
    const plan = planLengthRetry({ heldLegs: legs, inForce: null, ceilingOf });
    expect(plan.budget).toBeNull();
    expect(plan.eligible).toEqual([]);
    expect(legs.map((l) => plan.held.get(l))).toEqual(['budget-unknown', 'budget-unknown']);
  });
});

describe('#309: ceilingLookup', () => {
  test('returns null for every leg when the catalog read throws', () => {
    jest.resetModules();
    jest.doMock('../../src/utils/model-catalog', () => ({ readCache: () => { throw new Error('disk'); } }));
    const { ceilingLookup: fresh } = require('../../src/council/run-retry-length');
    expect(fresh()(leg('anthropic/claude-x'))).toBeNull();
    jest.dontMock('../../src/utils/model-catalog');
    jest.resetModules();
  });

  test('reads a known model ceiling from the catalog', () => {
    jest.resetModules();
    jest.doMock('../../src/utils/model-catalog', () => ({
      readCache: () => ({ models: [{ id: 'p/m', contextLength: 100000, maxOutputTokens: 16000 }] }),
    }));
    const { ceilingLookup: fresh } = require('../../src/council/run-retry-length');
    const of = fresh();
    expect(of(leg('p/m'))).toBe(16000);
    expect(of(leg('p/unknown'))).toBeNull();
    jest.dontMock('../../src/utils/model-catalog');
    jest.resetModules();
  });

  test('is exported as a function', () => {
    expect(typeof ceilingLookup).toBe('function');
  });
});
