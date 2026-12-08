// tests/mcp-council-tree-cut.test.js
'use strict';

/**
 * #307 step 3b, wave 2: a recorded tree reason is cut (src/council/tree-outcome.js: a refusal to 600 characters, a skip
 * reason to 400) BEFORE the MCP server rewords it (src/mcp-council-awareness.js), so a long project path could leave a
 * cut-off `... Use --tree-from` tail that no whole-clause row of mcpTreeWording matches. amicus's own reasons, as the MCP
 * wording says them, must never advise `--tree-from`, for any path length (the made-up paths here hold no such text). Named mutant CUTREMEDYKEPT (src/mcp-council-tree.js :: cutRemedy returns its
 * input) reddens the two sweeps.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const runState = require('../src/council/run-state');
const { recordTreeRefusal, skipRecord } = require('../src/council/tree-outcome');
const { buildCouncilStatusPayload } = require('../src/mcp-council-awareness');
const { mcpTreeWording } = require('../src/mcp-council-tree');
const { collapseExcerpt } = require('../src/utils/text-sanitize');
const text = require('../src/council/tree-text');
const treeGit = require('../src/council/tree-git');

jest.setTimeout(120000);

let tmp;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-tree-cut-')); });
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

const gitFails = (stderr) => ({ spawnSync: () => ({ status: 128, stdout: Buffer.alloc(0), stderr: Buffer.from(stderr), signal: null }) });
/** A made-up absolute project path of exactly `n` characters (never created: git is faked). */
const projectOf = (n) => `/${'p'.repeat(n - 1)}`;

/** Every product string that names --tree-from and can carry a path or a typed value whose length varies. */
const VARYING = [
  ['gitTopLevel: not a repository', (n) => treeGit.gitTopLevel(projectOf(n), gitFails('fatal: not a git repository (or any of the parent directories)')).message],
  ['gitTopLevel: git could not read', (n) => treeGit.gitTopLevel(projectOf(n), gitFails('fatal: detected dubious ownership')).message],
  ['TREE_STRAY_WORD', (n) => `Error: ${text.TREE_STRAY_WORD('w'.repeat(n))}`],
];
/** Those that name --tree-from with no varying part (cut at every position below instead). */
const FIXED = [
  ['gitTopLevel: git not found', treeGit.gitTopLevel('/x', { commandFor: () => null }).message],
  ['resolveGit: git not found (a skip reason)', treeGit.gitTopLevel('/x', { commandFor: () => null }).reason],
  ['treeOldGitPartialClone', `Error: ${text.treeOldGitPartialClone()}`],
  ['TREE_ONE_SOURCE', `Error: ${text.TREE_ONE_SOURCE}`],
  ['TREE_WITH_AGENT', `Error: ${text.TREE_WITH_AGENT}`],
  ['TREE_NEEDS_REVIEW', `Error: ${text.TREE_NEEDS_REVIEW}`],
  ['TREE_BAD_VALUE', `Error: ${text.TREE_BAD_VALUE}`],
  ['TREE_SPACED_VALUE', `Error: ${text.TREE_SPACED_VALUE}`],
  ['TREE_NOT_A_REPO', text.TREE_NOT_A_REPO],
];

/** A fresh pre-seed the MCP handler would write (same runId, running, no pid). */
function preSeed(extra = {}) {
  const runDir = path.join(tmp, 'council-abc123');
  fs.rmSync(runDir, { recursive: true, force: true });
  runState.initRun(runDir, {
    schemaVersion: 2, type: 'council-run', runId: 'abc123', status: 'running', stages: [],
    bench: ['gemini', 'gpt'], chair: 'deepseek', critic: null, lenses: null, labelMap: null,
    options: { outDir: runDir }, usage: null, createdAt: new Date().toISOString(), ...extra,
  });
  runState.writePointer(tmp, 'abc123', runDir);
  return runDir;
}

test('the producers still name --tree-from (each case is a real one)', () => {
  for (const [, make] of VARYING) { expect(make(5)).toContain('--tree-from'); }
  for (const [, said] of FIXED) { expect(said).toContain('--tree-from'); }
});

test.each(VARYING)('%s: path lengths 1 to 700, refused (recordTreeRefusal) and skipped (skipRecord), never advise --tree-from over MCP', (_n, make) => {
  const bad = [];
  for (let n = 1; n <= 700; n += 1) {
    const message = make(n);
    expect(recordTreeRefusal(preSeed(), 'abc123', { code: 'BAD_ARGS', message })).toBe(true);
    const refused = buildCouncilStatusPayload(tmp, 'abc123');
    if (refused.status !== 'error' || refused.reason.includes('--tree-from')) { bad.push(`refusal ${n}: ${refused.reason}`); }
    preSeed({ status: 'complete', treeSkipped: skipRecord(message) });
    const skipped = buildCouncilStatusPayload(tmp, 'abc123');
    if (skipped.tree.state !== 'skipped' || skipped.tree.reason.includes('--tree-from')) { bad.push(`skip ${n}: ${skipped.tree.reason}`); }
  }
  expect(bad).toEqual([]);
});

test.each(FIXED)('%s: cut at every length, never advises --tree-from over MCP', (_n, said) => {
  const bad = [];
  for (let n = 2; n <= said.length + 1; n += 1) {
    const cut = mcpTreeWording(`BAD_ARGS: ${collapseExcerpt(said, n)}`);
    if (cut.includes('--tree-from')) { bad.push(`${n}: ${cut}`); }
  }
  expect(bad).toEqual([]);
});

test('a cut text whose tail is no remedy clause is left alone, and an uncut one is untouched by the cut rule', () => {
  expect(mcpTreeWording('git could not read /a/b/c…')).toBe('git could not read /a/b/c…');
  expect(mcpTreeWording('x (fatal). Use --tree-from <folder> to review a prepared folder instead.')).toBe('x (fatal).'); // uncut: the whole-clause row
  expect(mcpTreeWording('read /a/b. Use --tree-from <fol…')).toBe('read /a/b.…');
});
