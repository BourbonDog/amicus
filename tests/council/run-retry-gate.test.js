// tests/council/run-retry-gate.test.js
'use strict';

/**
 * D-06: the once-only Stage-1 retry's death-class gate (src/council/run-retry-gate.js).
 * The predicate is judged against the REAL formatter's output, never a pasted literal: a copied
 * reason is how a classifier and the thing it classifies drift apart.
 */
const fs = require('fs');
const path = require('path');
const { isOutputLengthLoss, outputLengthSkipClause, lengthRetryClause, LENGTH_RETRY_SKIP }
  = require('../../src/council/run-retry-gate');
const { formatOutputLengthReason } = require('../../src/utils/output-length');
const { formatNoOutputBackstopReason } = require('../../src/headless');

const TOKENS = { reasoning: 32000, output: 0 };
// Every arm of the reason's budget clause, and both streamed arms
// (utils/output-length.js :: formatOutputLengthReason): budget unreadable, set, unset with no
// ambient flag, unset with a plain ambient flag, unset with a non-plain one.
const MINTED = [
  formatOutputLengthReason({ tokens: TOKENS, budget: undefined, reasoningOnly: true, ambientFlag: null }),
  formatOutputLengthReason({ tokens: TOKENS, budget: 64000, reasoningOnly: true, ambientFlag: null }),
  formatOutputLengthReason({ tokens: TOKENS, budget: null, reasoningOnly: false, ambientFlag: null }),
  formatOutputLengthReason({ tokens: TOKENS, budget: null, reasoningOnly: true, ambientFlag: '64000' }),
  formatOutputLengthReason({ tokens: TOKENS, budget: null, reasoningOnly: true, ambientFlag: '64000abc' }),
];

describe('D-06: run-retry-gate :: isOutputLengthLoss', () => {
  test.each(MINTED.map((r, i) => [i, r]))('holds a leg whose reason is a minted OUTPUT_LENGTH death (arm %i)', (_i, reason) => {
    expect(isOutputLengthLoss({ modelInput: 'glm', status: 'error', error: reason })).toBe(true);
  });

  test('a timed-out leg is still held when its reason is the named death', () => {
    // utils/result-schema.js :: statusFromResult ranks timeout above error, so the class is read off
    // the reason, never off the status.
    expect(isOutputLengthLoss({ modelInput: 'glm', status: 'timeout', error: MINTED[1] })).toBe(true);
  });

  test('every other loss passes through to the retry', () => {
    const backstop = formatNoOutputBackstopReason({ ms: 480000, fromEnv: true });
    for (const leg of [null, undefined, {}, { error: null }, { error: 'boom' },
      { status: 'complete', error: '' }, { status: 'error', error: backstop },
      // Named mutant "PREFIXANYWHERE": `includes` would hold this provider error that merely quotes the prefix.
      { status: 'error', error: 'upstream said: OUTPUT_LENGTH: stopped' },
      // Ruling R3 (this module's docblock): the class is keyed on the reason's PREFIX, never on
      // `finish`. A length stop whose ENGINE error won the reason (headless.js :: runHeadless; the
      // shape tests/headless-output-length.test.js pins) is a different death, and it is retried.
      // Named mutant "FINISHKEYED": `|| leg.finish === 'length'` in isOutputLengthLoss holds this
      // leg, and the `expect` below reds.
      { status: 'error', finish: 'length', error: 'MessageOutputLengthError' }]) {
      expect(isOutputLengthLoss(leg)).toBe(false);
    }
  });
});

describe('#309: run-retry-gate :: LENGTH_RETRY_SKIP', () => {
  test('the six clauses are the exact announced sentence tails', () => {
    // #309 owner ruling 2026-12-05: the two engine keys are run-retry-length-engine.js's refusals.
    expect(LENGTH_RETRY_SKIP).toEqual({
      'budget-unknown': '; its retry at a larger output budget was skipped: the budget its first attempt ran at is not known',
      'at-ceiling': '; its retry at a larger output budget was skipped: the budget in force is already at or above this model\'s output ceiling',
      'no-headroom': '; its retry at a larger output budget was skipped: this model\'s output ceiling is less than double the budget in force',
      'over-budget': '; its retry at a larger output budget was skipped: --max-cost has no room left for it',
      'engine-failed': '; its retry at a larger output budget was skipped: the retry\'s engine did not start',
      'engine-unverified': '; its retry at a larger output budget was skipped: the retry\'s engine could not be verified',
    });
  });
});

describe('#309: run-retry-gate :: outputLengthSkipClause', () => {
  const lost = { status: 'error', error: MINTED[0] };

  test('is the EMPTY string for every other leg, so their notes stay byte-identical', () => {
    // Named mutant "CLAUSEEVERYLEG": return a clause unconditionally.
    for (const leg of [null, {}, { status: 'error', error: 'boom' }, { status: 'complete', error: null }]) {
      expect(outputLengthSkipClause(leg, new Map([[leg, 'at-ceiling']]))).toBe('');
    }
  });

  test('a held OUTPUT_LENGTH leg gets the clause for its reason key', () => {
    // Named mutant "HELDIGNORED": always return the over-budget clause.
    expect(outputLengthSkipClause(lost, new Map([[lost, 'at-ceiling']]))).toBe(LENGTH_RETRY_SKIP['at-ceiling']);
    expect(outputLengthSkipClause(lost, new Map([[lost, 'no-headroom']]))).toBe(LENGTH_RETRY_SKIP['no-headroom']);
    expect(outputLengthSkipClause(lost, new Map([[lost, 'budget-unknown']]))).toBe(LENGTH_RETRY_SKIP['budget-unknown']);
    expect(outputLengthSkipClause(lost, new Map([[lost, 'engine-failed']]))).toBe(LENGTH_RETRY_SKIP['engine-failed']);
    expect(outputLengthSkipClause(lost, new Map([[lost, 'engine-unverified']]))).toBe(LENGTH_RETRY_SKIP['engine-unverified']);
  });

  test('a leg absent from held is the over-budget clause', () => {
    expect(outputLengthSkipClause(lost, new Map())).toBe(LENGTH_RETRY_SKIP['over-budget']);
  });

  test('a one-argument call (no held) does not throw and is the over-budget clause', () => {
    // Named mutant "HELDREQUIRED": drop the missing-held default, so `held.get` throws.
    expect(outputLengthSkipClause(lost)).toBe(LENGTH_RETRY_SKIP['over-budget']);
  });
});

describe('#309: run-retry-gate :: lengthRetryClause', () => {
  test('names the budget when the outcome retried at one', () => {
    expect(lengthRetryClause({ lengthRetry: { budget: 64000 } })).toBe(' at 64000 output tokens');
  });

  test('is empty otherwise', () => {
    for (const o of [{}, { lengthRetry: null }, null]) { expect(lengthRetryClause(o)).toBe(''); }
  });
});

describe('D-06: run-retry-gate keeps ONE spelling of the prefix', () => {
  test('the module requires utils/output-length and never re-spells the prefix', () => {
    // Named mutant "SECONDSPELLING": inline the prefix literal instead of importing it.
    const src = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'council', 'run-retry-gate.js'), 'utf8');
    expect(src).toContain("require('../utils/output-length')");
    expect(src).not.toMatch(/['"`]OUTPUT_LENGTH:/);
  });
});
