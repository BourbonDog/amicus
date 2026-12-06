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
    expect(CHAIR_UNCHECKED_RULE).toBe('Unchecked findings are claims no peer on the council could check against the material. You may name one as "check before merge". Do not rest "Fix these first" or "Fundamental rethink" on Unchecked findings alone.');
    expect(p.split(CHAIR_UNCHECKED_RULE).length).toBe(2);
    expect(p.indexOf(CHAIR_UNCHECKED_RULE)).toBeGreaterThan(p.indexOf('--- PER-FINDING ADJUDICATIONS ---'));
    expect(p.indexOf(CHAIR_UNCHECKED_RULE)).toBeLessThan(p.indexOf('VERDICT: Ship it'));
  });
  test('a run with no Unchecked finding has the packet it had before', () => {
    expect(base(WITHOUT)).not.toContain('Unchecked');
    expect(base({ ...WITHOUT, Unchecked: 0 })).not.toContain('claims no peer on the council could check');
    expect(base(WITHOUT)).toBe(base(WITHOUT, 'review'));
  });
});

describe('task chair packet', () => {
  test('carries the task twin, naming the task scale\'s two non-top answers', () => {
    const p = base(WITH, 'task');
    expect(TASK_CHAIR_UNCHECKED_RULE).toBe('Unchecked claims are claims no peer on the council could check against the material. You may name one as "check before relying on it". Do not call the answer "Converged" on Unchecked claims alone.');
    expect(p.split(TASK_CHAIR_UNCHECKED_RULE).length).toBe(2);
    expect(p).not.toContain(CHAIR_UNCHECKED_RULE);
    expect(p.indexOf(TASK_CHAIR_UNCHECKED_RULE)).toBeLessThan(p.indexOf('ANSWER: Converged'));
  });
  test('a task run with no Unchecked finding has no rule', () => {
    expect(base(WITHOUT, 'task')).not.toContain('claims no peer on the council could check');
  });
});

describe('drift: the literals in unchecked.js name the scales\' two non-top words', () => {
  test('review rule names verdicts 2 and 3; task rule names the top answer', () => {
    expect(CHAIR_UNCHECKED_RULE).toContain(`Do not rest "${CHAIR_VERDICT_VALUES[1]}" or "${CHAIR_VERDICT_VALUES[2]}" on`);
    expect(TASK_CHAIR_UNCHECKED_RULE).toContain(`Do not call the answer "${CHAIR_ANSWER_VALUES[0]}" on`);
  });
});

// Group A (I1): the chair is told WHICH findings are Unchecked.
// RED-at-HEAD: the listing. GREEN-at-HEAD: the no-Unchecked packets (pre-change string equality below).
describe('the chair names the Unchecked findings', () => {
  const pk = (tierCounts, findings, intent) => buildChairPacket({
    reviews: [{ model: 'gemini', text: 'a review' }], rankings: [],
    adjudications: [{ findingId: 'A1', judge: 'gpt', verdict: 'agree' }],
    tierCounts, date: '2026-12-06', findings, intent,
  });
  const TWO = { Confirmed: 1, Contested: 0, Singleton: 0, Disputed: 0, Unchecked: 2 };
  const FINDINGS = [
    { id: 'A1', tier: 'Unchecked', unchecked: ' needs\nthe config  loader ' },
    { id: 'B1', tier: 'Confirmed' },
    { id: 'C2', tier: 'Unchecked' },
  ];
  test('names the Unchecked findings and only those, with the raiser note when there is one', () => {
    const p = pk(TWO, FINDINGS);
    expect(p).toContain(`${CHAIR_UNCHECKED_RULE} Unchecked findings in this run: A1 (raiser could not check: needs the config loader), C2.`);
    expect(p).not.toContain('B1 (');
    expect(p.split('in this run:')[1].split(String.fromCharCode(10))[0]).not.toContain('B1');
  });
  test('the task twin says claims', () => {
    expect(pk(TWO, FINDINGS, 'task')).toContain(`${TASK_CHAIR_UNCHECKED_RULE} Unchecked claims in this run: A1 (raiser could not check: needs the config loader), C2.`);
  });
  test('a non-string note is dropped, not printed', () => {
    const p = pk(TWO, [{ id: 'A1', tier: 'Unchecked', unchecked: { a: 1 } }, { id: 'C2', tier: 'Unchecked' }]);
    expect(p).toContain('in this run: A1, C2.');
  });
  test('without tallied findings the paragraph is the rule alone', () => {
    expect(pk(TWO, [])).toContain(CHAIR_UNCHECKED_RULE + String.fromCharCode(10).repeat(2));
    expect(pk(TWO, [])).not.toContain('in this run:');
  });
  test('a run with no Unchecked finding gets the pre-change packet, whatever the findings say', () => {
    const p = pk(WITHOUT, [{ id: 'B1', tier: 'Confirmed' }]);
    expect(p).not.toContain('Unchecked');
    expect(p).not.toContain('in this run');
    expect(p).toBe(pk(WITHOUT, []));
    expect(p).toContain('--- Review by gemini ---');
  });
});
