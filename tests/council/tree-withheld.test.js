// tests/council/tree-withheld.test.js
'use strict';

/** #307 step 3a: the rule for what a tree snapshot leaves out (src/council/tree-withheld.js). */
const { withheldReason } = require('../../src/council/tree-withheld');

describe('withheldReason', () => {
  test.each([
    ['.env', 'secret'],
    ['.ENV', 'secret'],
    ['prod.env', 'secret'],
    ['a/b/.env.local', 'secret'],
    ['.envrc', 'secret'],
    ['x.envrc', 'secret'],
    ['opencode.json', 'engine-config'],
    ['pkg/opencode.jsonc', 'engine-config'],
    ['.opencode/agent/a.md', 'engine-config'],
    ['sub/.OpenCode/x', 'engine-config'],
    ['AGENTS.md', 'instructions'],
    ['docs/Agents.MD', 'instructions'],
    ['CLAUDE.md', 'instructions'],
    ['x/CONTEXT.md', 'instructions'],
    ['.git/config', 'git'],
    ['sub/.git/HEAD', 'git'],
  ])('%s is withheld as %s', (rel, why) => {
    expect(withheldReason(rel)).toBe(why);
  });

  test.each([
    'env.js', 'environment.md', '.envoy/x', 'opencode.json.md', 'AGENTS.md.bak',
    'src/agents.md.js', '.gitignore', '.github/workflows/ci.yml',
  ])('%s is kept', (rel) => {
    expect(withheldReason(rel)).toBeNull();
  });
});
