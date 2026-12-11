// tests/scripts/council-review-tree.test.js
// #307 step 5: the council workflow reads a copy of the PR's files.
'use strict';
const fs = require('fs');
const path = require('path');
const WF = path.join(__dirname, '..', '..', '.github', 'workflows', 'council-review.yml');

describe('#307 step 5: inputs', () => {
  const yml = () => fs.readFileSync(WF, 'utf-8');

  test('the tree input is a boolean defaulting true, and false gives the diff-only review', () => {
    const m = /^ {6}tree:\n((?: {8}.*\n)+)/m.exec(yml());
    expect(m).not.toBeNull();
    const block = m[1];
    expect(block).toMatch(/^ {8}type: boolean$/m);
    expect(block).toMatch(/^ {8}default: true$/m);
    const desc = /^ {8}description: (.*)$/m.exec(block);
    expect(desc).not.toBeNull();
    expect(desc[1]).toMatch(/false/);
    expect(desc[1]).toMatch(/diff-only/i);
  });

  test('the job env formats the tree input as a string', () => {
    expect(yml()).toContain("TREE: ${{ format('{0}', inputs.tree) }}");
    expect(yml().split("TREE: ${{").length - 1).toBe(1);
  });

  test('the cost ceiling default is 3.00 in both spellings, never 2.00', () => {
    const y = yml();
    expect(y).toMatch(/^ {6}max_cost:\n(?: {8}.*\n)*? {8}default: '3\.00'$/m);
    expect(y).toContain("MAX_COST: ${{ inputs.max_cost || '3.00' }}");
    expect(y).not.toContain("default: '2.00'");
    expect(y).not.toContain("inputs.max_cost || '2.00'");
  });
});
