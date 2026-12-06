// tests/council/chair-packet-unchecked.test.js
'use strict';
// #307 B3: the chair is told what an Unchecked finding is, once, only when there is one.
// RED-at-HEAD: the review and task paragraphs. GREEN-at-HEAD (preservation):
// "a run with no Unchecked finding has the packet it had before", pinned by the named
// mutant CHAIRRULEALWAYS (src/council/unchecked.js :: chairUncheckedRule).
const { buildChairPacket, CHAIR_VERDICT_VALUES } = require('../../src/council/briefings-chair');
const { CHAIR_ANSWER_VALUES } = require('../../src/council/briefings-chair-task');
const { CHAIR_UNCHECKED_RULE, TASK_CHAIR_UNCHECKED_RULE } = require('../../src/council/unchecked');

const base = (tierCounts, intent) => buildChairPacket({
  reviews: [{ model: 'gemini', text: 'a review' }],
  rankings: [], adjudications: [{ findingId: 'A1', judge: 'gpt', verdict: 'unverifiable' }],
  tierCounts, date: '2026-12-06', findings: [], intent,
});
const WITH = { Confirmed: 0, Contested: 0, Singleton: 0, Disputed: 0, Unchecked: 1 };
const WITHOUT = { Confirmed: 1, Contested: 0, Singleton: 0, Disputed: 0 };

describe('review chair packet', () => {
  test('carries the exact rule once, after the adjudications and before the verdict scale', () => {
    const p = base(WITH);
    expect(CHAIR_UNCHECKED_RULE).toBe('Unchecked findings are claims no one on the council could check against the material. You may name one as "check before merge". Do not rest "Fix these first" or "Fundamental rethink" on Unchecked findings alone.');
    expect(p.split(CHAIR_UNCHECKED_RULE).length).toBe(2);
    expect(p.indexOf(CHAIR_UNCHECKED_RULE)).toBeGreaterThan(p.indexOf('--- PER-FINDING ADJUDICATIONS ---'));
    expect(p.indexOf(CHAIR_UNCHECKED_RULE)).toBeLessThan(p.indexOf('VERDICT: Ship it'));
  });
  test('a run with no Unchecked finding has the packet it had before', () => {
    expect(base(WITHOUT)).not.toContain('Unchecked');
    expect(base({ ...WITHOUT, Unchecked: 0 })).not.toContain('claims no one on the council could check');
    expect(base(WITHOUT)).toBe(base(WITHOUT, 'review'));
  });
});

describe('task chair packet', () => {
  test('carries the task twin, naming the task scale\'s two non-top answers', () => {
    const p = base(WITH, 'task');
    expect(TASK_CHAIR_UNCHECKED_RULE).toBe('Unchecked claims are claims no one on the council could check against the material. You may name one as "check before relying on it". Do not rest "Split" or "Insufficient" on Unchecked claims alone.');
    expect(p.split(TASK_CHAIR_UNCHECKED_RULE).length).toBe(2);
    expect(p).not.toContain(CHAIR_UNCHECKED_RULE);
    expect(p.indexOf(TASK_CHAIR_UNCHECKED_RULE)).toBeLessThan(p.indexOf('ANSWER: Converged'));
  });
  test('a task run with no Unchecked finding has no rule', () => {
    expect(base(WITHOUT, 'task')).not.toContain('claims no one on the council could check');
  });
});

describe('drift: the literals in unchecked.js name the scales\' two non-top words', () => {
  test('review rule names verdicts 2 and 3; task rule names answers 2 and 3', () => {
    expect(CHAIR_UNCHECKED_RULE).toContain(`Do not rest "${CHAIR_VERDICT_VALUES[1]}" or "${CHAIR_VERDICT_VALUES[2]}" on`);
    expect(TASK_CHAIR_UNCHECKED_RULE).toContain(`Do not rest "${CHAIR_ANSWER_VALUES[1]}" or "${CHAIR_ANSWER_VALUES[2]}" on`);
  });
});
