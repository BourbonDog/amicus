// tests/council/tree-door-notices.test.js
'use strict';

/**
 * #307 step 3a, council round 2 A2/C3: the copy is announced only once the engine door has accepted it. The CLI's tree
 * module (cli-council-run-tree.js, a real build) wraps the REAL runCouncil (scripted launchers, the two lister seams;
 * no engine, no provider), and the whole stderr is read back:
 * - an accepted default: the default-on notice, then the copy notice, once each;
 * - a default the engine door drops: only the skipped notice;
 * - a typed tree the engine door refuses: no tree notice at all (the refusal is the run's error).
 * Notices are on stderr only (the --json document is the caller's stdout, not written here).
 *
 * Named mutant ANNOUNCEBEFOREDOOR (cli-council-run-tree.js: call `tree.announce()` right after it is set): the fallback
 * and refusal rows redden.
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { tempRoot } = require('../helpers/temp-root');
const { checkCouncilRunTree } = require('../../src/cli-council-run-tree');
const { runCouncil } = require('../../src/council/run');
const fakes = require('./helpers/fake-launchers');
const text = require('../../src/council/tree-text');

jest.setTimeout(30000);

let tmp; let project; let runDir; let err;
const git = (...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...a], { cwd: project, encoding: 'utf8' });
beforeEach(() => {
  tmp = tempRoot('tree-door-notices-');
  project = path.join(tmp, 'proj');
  runDir = path.join(tmp, 'runs', 'council-r1');
  fs.mkdirSync(project);
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(path.join(project, 'a.js'), 'module.exports = 1;\n');
  err = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
});
afterEach(() => { err.mockRestore(); fs.rmSync(tmp, { recursive: true, force: true }); });

/** The stderr lines that speak about the copy. */
const treeLines = () => err.mock.calls.map((c) => String(c[0])).join('').split('\n')
  .filter((l) => /copy|Copied/.test(l));

const TREE_TOOLS = ['glob', 'grep', 'read'];
const seatRules = (tools, widen) => [{ permission: '*', pattern: '*', action: 'deny' },
  ...tools.map((id) => ({ permission: id, pattern: '*', action: 'allow' })),
  ...(tools.includes('read') ? ['*.env', '*.env.*', '*.envrc'].map((p) => ({ permission: 'read', pattern: p, action: 'deny' })) : []),
  ...(widen ? [{ permission: 'external_directory', pattern: '/elsewhere/*', action: 'allow' }] : [])];
/** The engine renders the seat as registered (tree tools while the copy exists); `widenAt(dir)` adds a widening allow. */
const lister = (tree, widenAt) => jest.fn(async (_s, dir) => ([
  { name: 'council-seat', mode: 'primary', permission: seatRules(fs.existsSync(tree.dir) ? TREE_TOOLS : [], widenAt(dir)) },
  { name: 'council-support', mode: 'primary', permission: [{ permission: '*', pattern: '*', action: 'deny' }] },
]));

async function run(args, widenAt) {
  const r = await checkCouncilRunTree({ args, project, runId: 'r1' });
  expect(r.error).toBeNull();
  const tree = r.tree;
  const launchers = fakes.scriptedLaunchers(fakes.happyScript('r1'));
  const deps = { launchers, listEngineToolIdsFn: jest.fn(async () => ['glob', 'grep', 'read', 'webfetch']), listEngineAgentsFn: lister(tree, (dir) => widenAt(dir, tree)) };
  const result = await r.around(() => runCouncil({
    tree, briefing: 'Review this.', models: ['gemini', 'gpt', 'qwen'], chair: 'deepseek', project, runId: 'r1', runDir,
    timeout: 1, maxCost: null, gateway: 'auto', noValidateModel: true, date: '2026-12-07', json: true,
    treeJudges: false, // this file pins the seats' copy notices; the judge-reading notices are judge-tree-gate.test.js's
  }, deps));
  return result;
}

describe('the copy is announced only after the engine door accepts it', () => {
  test('an accepted default: default-on notice, then the copy notice, once each', async () => {
    git('init', '-q');
    git('add', 'a.js');
    const { exitCode } = await run({}, () => false);
    expect(exitCode).toBe(0);
    const lines = treeLines();
    expect(lines).toHaveLength(2);
    expect(lines[0].startsWith(text.TREE_DEFAULT_ON)).toBe(true);
    expect(lines[0]).toMatch(/ Copied: .+ \(1 files\)\.$/);
    expect(lines[1]).toMatch(/^Notice: seats can read a copy of the tracked files of the working tree \(1 files, /);
  });

  test('a default the engine door drops: only the skipped notice', async () => {
    git('init', '-q');
    git('add', 'a.js');
    const { exitCode } = await run({}, (dir, tree) => dir === tree.dir);
    expect(exitCode).toBe(0);
    const lines = treeLines();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^Notice: the working-tree copy a review run makes by default was skipped \(an opencode\.json the engine loaded gives amicus's council-seat agent an external_directory entry/);
    expect(lines.join('\n')).not.toContain(text.TREE_DEFAULT_ON);
    expect(lines.join('\n')).not.toContain('seats can read a copy');
  });

  test('a typed tree the engine door refuses: no tree notice, the refusal is the run error', async () => {
    const prepared = path.join(tmp, 'prepared');
    fs.mkdirSync(prepared);
    fs.writeFileSync(path.join(prepared, 'b.txt'), 'beta');
    const { exitCode, run: rec } = await run({ 'tree-from': prepared }, (dir, tree) => dir === tree.dir);
    expect(exitCode).toBe(1);
    expect(rec.error.message).toMatch(/^Error: an opencode\.json the engine loaded gives amicus's council-seat agent an external_directory entry/);
    expect(treeLines()).toEqual([]);
  });
});
