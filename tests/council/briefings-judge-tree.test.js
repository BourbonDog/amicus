// tests/council/briefings-judge-tree.test.js
'use strict';
// #307 step 4, Task 6: a judge that reads the copy is told so in the bundle's FIRST part, and
// nothing else in the bundle moves. A bundle built without `tree` is the bundle judges got before.
const s2 = require('../../src/council/briefings-stage2');
const { JUDGE_TREE_PREAMBLE } = require('../../src/council/briefings-judge-tree');
const { JUDGE_MATERIAL_CAP_CHARS } = require('../../src/council/briefing-fence');

const NL = String.fromCharCode(10);
const SEP = NL + NL;
const REVIEWS = [
  { label: 'Review A', text: 'A says x.' },
  { label: 'Review B', text: 'B says y.' },
];
const FINDINGS = [
  { id: 'A1', severity: 'major', claim: 'c1' },
  { id: 'B2', severity: 'minor', claim: 'c2', unchecked: 'the config' },
];
// Longer than the cap, so the cut notice inside the fence is part of what must not move.
const LONG = 'x'.repeat(JUDGE_MATERIAL_CAP_CHARS + 50);
const ARGS = { reviews: REVIEWS, findings: FINDINGS, date: '2026-12-09', briefing: LONG };

describe('JUDGE_TREE_PREAMBLE', () => {
  test('is the fixed sentence, word for word', () => {
    // #307 council r2 item 3: a claim the material already proves (a diff that shows deleted code) needs no file; only
    // a claim checkable from neither the material nor the copy is unverifiable.
    expect(JUDGE_TREE_PREAMBLE).toBe('Your working folder is a copy of the project under review. You may open files in it with read, glob and grep to check a claim, and you have no other tools. Before you agree with a finding rated major or blocker, open the code it depends on, unless the material the reviewers were given, when it is included at the end, settles the claim (a diff that shows the change, for example): a claim the material settles needs no file. If you can check a claim neither from that material nor in the copy, because the file is not in the copy or you could not open it, vote unverifiable; a file missing from the copy is not proof that it does not exist. When you have finished checking, write your answer, beginning with A1:');
  });
});

describe('buildJudgeBundle with tree', () => {
  test('tree: true starts with the reading preamble and never says "no tools"', () => {
    const b = s2.buildJudgeBundle({ ...ARGS, tree: true });
    expect(b.startsWith(JUDGE_TREE_PREAMBLE + SEP)).toBe(true);
    expect(b).not.toContain(s2.JUDGE_NO_TOOLS_PREAMBLE);
  });

  test('everything after the first part is byte-equal to the tree: false bundle (cut material and the Task B material sentence included)', () => {
    const reading = s2.buildJudgeBundle({ ...ARGS, tree: true });
    const blind = s2.buildJudgeBundle({ ...ARGS, tree: false });
    expect(blind.startsWith(s2.JUDGE_NO_TOOLS_PREAMBLE + SEP)).toBe(true);
    expect(blind).toContain(s2.JUDGE_TASK_B_MATERIAL);
    expect(blind).toContain('the rest was not shown to you');
    expect(reading.slice(JUDGE_TREE_PREAMBLE.length)).toBe(blind.slice(s2.JUDGE_NO_TOOLS_PREAMBLE.length));
  });

  test('tree absent is byte-equal to tree: false, and a truthy non-true tree reads nothing', () => {
    const today = s2.buildJudgeBundle(ARGS);
    expect(s2.buildJudgeBundle({ ...ARGS, tree: false })).toBe(today);
    expect(s2.buildJudgeBundle({ ...ARGS, tree: 'yes' })).toBe(today);
    expect(s2.judgeBundleFor(undefined, ARGS)).toBe(today);
    expect(today.startsWith(s2.JUDGE_NO_TOOLS_PREAMBLE + SEP)).toBe(true);
  });

  test('judgeBundleFor review passes tree through', () => {
    expect(s2.judgeBundleFor(undefined, { ...ARGS, tree: true })).toBe(s2.buildJudgeBundle({ ...ARGS, tree: true }));
  });

  test('the task-mode bundle ignores tree: byte-equal to tree absent', () => {
    const args = { reviews: REVIEWS, findings: FINDINGS, date: '2026-12-09', briefing: 'Write the plan.' };
    expect(s2.judgeBundleFor('task', { ...args, tree: true })).toBe(s2.judgeBundleFor('task', args));
  });
});
