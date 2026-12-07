// tests/council/tree-withheld.test.js
'use strict';

/** #307 step 3a: the rule for what a tree snapshot leaves out (src/council/tree-withheld.js). */
const { withheldReason, recordDirsOf } = require('../../src/council/tree-withheld');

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
    ['.claude/amicus_sessions/s.json', 'amicus-records'],
    ['a/.Claude/Amicus_Sessions/x', 'amicus-records'],
    ['council-0123abcd/run.json', 'amicus-records'],
    ['x/COUNCIL-0123ABCD/verdict.json', 'amicus-records'],
  ])('%s is withheld as %s (amicus own records)', (rel, why) => {
    expect(withheldReason(rel)).toBe(why);
  });

  test('a *-council folder is withheld only when it directly holds a run.json', () => {
    const dirs = recordDirsOf(['out/spec-council/run.json', 'out/spec-council/briefing.md', 'other-council/notes.md']);
    expect(withheldReason('out/spec-council/briefing.md', { recordDirs: dirs })).toBe('amicus-records');
    expect(withheldReason('other-council/notes.md', { recordDirs: dirs })).toBeNull();
    expect(withheldReason('out/spec-council/briefing.md')).toBeNull();
  });

  test.each(['council-notes/x.txt', 'council-0123abc/x', 'council-0123abcde/x', 'council-0123abcg/x', 'my-council/x', 'council-0123abcd'])('%s is kept (not the generated run-folder name)', (rel) => {
    expect(withheldReason(rel)).toBeNull();
  });

  test.each([
    'env.js', 'environment.md', '.envoy/x', 'opencode.json.md', 'AGENTS.md.bak',
    'src/agents.md.js', '.gitignore', '.github/workflows/ci.yml',
  ])('%s is kept', (rel) => {
    expect(withheldReason(rel)).toBeNull();
  });
});
