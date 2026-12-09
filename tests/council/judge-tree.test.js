// tests/council/judge-tree.test.js
'use strict';

/**
 * #307 step 4, Task 4: the decision whether a council run's judges read the copy the seats read.
 * `judgeTreeWanted` reads the typed setting (`o.treeJudges`) against a default; `settleJudgeTree` turns that into
 * `o.judgeTree` for the run in hand, or into the refusal a typed-on run with no copy gets.
 */
const jt = require('../../src/council/judge-tree');
const { TREE_JUDGES_NO_COPY, TREE_JUDGES_SKIPPED } = require('../../src/council/tree-text');

describe('judgeTreeWanted', () => {
  test('the shipped default is off', () => { expect(jt.TREE_JUDGES_DEFAULT).toBe(false); });
  test.each([
    [true, false, { wanted: true, typed: true }],
    [true, true, { wanted: true, typed: true }],
    [false, false, { wanted: false, typed: true }],
    [false, true, { wanted: false, typed: true }],
    [undefined, false, { wanted: false, typed: false }],
    [undefined, true, { wanted: true, typed: false }],
    [null, true, { wanted: true, typed: false }],
    ['true', false, { wanted: false, typed: false }],
  ])('treeJudges %p, default %p', (treeJudges, dflt, out) => {
    expect(jt.judgeTreeWanted({ treeJudges }, dflt)).toEqual(out);
  });
  test('the default argument is TREE_JUDGES_DEFAULT', () => {
    expect(jt.judgeTreeWanted({})).toEqual({ wanted: jt.TREE_JUDGES_DEFAULT, typed: false });
  });
});

describe('settleJudgeTree', () => {
  const tree = { dir: '/copy' };
  test.each([
    ['typed on, tree', { treeJudges: true, tree }, false, true],
    ['typed off, tree', { treeJudges: false, tree }, true, false],
    ['untyped, default on, tree', { tree }, true, true],
    ['untyped, default off, tree', { tree }, false, false],
    ['untyped, default on, no tree', {}, true, false],
    ['typed off, no tree', { treeJudges: false }, true, false],
  ])('%s', (_n, o, dflt, judgeTree) => {
    expect(jt.settleJudgeTree(o, dflt)).toBeNull();
    expect(o.judgeTree).toBe(judgeTree);
  });

  test('typed on with no copy: the refusal, naming the reason the run has no copy; judgeTree not set', () => {
    const o = { treeJudges: true, treeSkipped: { reason: 'this folder is not a git repository' } };
    const r = jt.settleJudgeTree(o, false);
    expect(r.sentence).toBe(TREE_JUDGES_NO_COPY('this folder is not a git repository'));
    expect(typeof r.reason).toBe('string');
    expect(r.reason.length).toBeGreaterThan(0);
    expect(o).not.toHaveProperty('judgeTree');
  });

  test('typed on with no copy and an explicit skip reason: that reason is the one named', () => {
    const r = jt.settleJudgeTree({ treeJudges: true }, false, 'the copy has no usable folder');
    expect(r.sentence).toBe(TREE_JUDGES_NO_COPY('the copy has no usable folder'));
  });

  test('a judge tree already dropped this run stays dropped', () => {
    const o = { tree, treeJudgesSkipped: { reason: 'x' } };
    expect(jt.settleJudgeTree(o, true)).toBeNull();
    expect(o.judgeTree).toBe(false);
  });
});

test('judgeToolIds: glob, grep and read, a fresh array each call', () => {
  const a = jt.judgeToolIds();
  expect(a).toEqual(['glob', 'grep', 'read']);
  expect(a).not.toBe(jt.judgeToolIds());
  expect(a).toEqual([...require('../../src/council/seat-dir').TREE_TOOL_IDS]);
});

test('dropJudgeTree: judges stop reading and the reason is kept', () => {
  const o = { judgeTree: true };
  jt.dropJudgeTree(o, 'the engine did not register council-judge');
  expect(o.judgeTree).toBe(false);
  expect(o.treeJudgesSkipped).toEqual({ reason: 'the engine did not register council-judge' });
});

test('the two sentences, word for word', () => {
  expect(TREE_JUDGES_NO_COPY('R')).toBe('--tree-judges lets judges read the copy the seats read, but this run has no copy (R); nothing was launched');
  expect(TREE_JUDGES_SKIPPED('R')).toBe('Notice: judges could not be given read access to the copy (R), so this run they see the reviews and the briefing material only; the seats still read the copy. Pass --tree-judges to make judge read access a hard requirement, or --no-tree-judges to silence this notice.');
});
