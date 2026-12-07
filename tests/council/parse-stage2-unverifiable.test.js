// tests/council/parse-stage2-unverifiable.test.js
'use strict';
const {
  parseJudgeOutput, parseRevote, JUDGE_VERDICTS, REVOTE_VERDICTS,
} = require('../../src/council/parse-stage2');

const fence = (obj) => '```json\n' + JSON.stringify(obj) + '\n```';
const ctx = { labels: ['Review A', 'Review B'], findingIds: ['f1', 'f2'] };

describe('#307 the judge vote `unverifiable`', () => {
  test('the judge scale gains unverifiable and the re-vote scale is the same list', () => {
    expect(JUDGE_VERDICTS).toEqual(['agree', 'dispute', 'neutral', 'unverifiable']);
    expect(REVOTE_VERDICTS).toBe(JUDGE_VERDICTS);
  });

  test('a judge block voting unverifiable parses ok and keeps the entry', () => {
    const out = parseJudgeOutput(fence({
      ranking: ['Review A', 'Review B'],
      adjudications: [{ id: 'f1', verdict: 'unverifiable' }, { id: 'f2', verdict: 'agree' }],
    }), ctx);
    expect(out.ok).toBe(true);
    expect(out.errors).toEqual([]);
    expect(out.adjudications[0]).toEqual({ id: 'f1', verdict: 'unverifiable' });
  });

  test('a verdict outside the scale still yields BAD_VERDICT', () => {
    const out = parseJudgeOutput(fence({
      ranking: ['Review A'],
      adjudications: [{ id: 'f1', verdict: 'maybe' }],
    }), ctx);
    expect(out.ok).toBe(false);
    expect(out.errors.map((e) => e.code)).toEqual(['BAD_VERDICT']);
  });

  test('a re-vote of unverifiable is kept, a re-vote of maybe is dropped', () => {
    const out = parseRevote(fence({
      revotes: [{ id: 'f1', verdict: 'unverifiable', reason: 'not in the excerpt' }, { id: 'f2', verdict: 'maybe' }],
    }), ['f1', 'f2']);
    expect(out.ok).toBe(true);
    expect(out.byId).toEqual({ f1: { verdict: 'unverifiable', reason: 'not in the excerpt' } });
  });
});
