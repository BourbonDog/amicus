// tests/cli-council-run-tree-own-paths.test.js
'use strict';

// Real git children and a temp-folder sweep (see tests/cli-council-run-tree.test.js).
jest.setTimeout(30000);

/**
 * #307 step 3a, council round 1 A3/D2: the copy leaves out this run's own records where the handler really puts them.
 * The handler resolves --out-dir against the project (cli-handlers-council-run.js:214-216) and --claude-review and
 * --coverage against the process's cwd (:263-264); cli-council-run-tree.js :: ownRecordPaths resolves each the same
 * way. Pinned with a cwd that is not the project: relative values land where the handler reads them, and the copy
 * holds none of them.
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { tempRoot } = require('./helpers/temp-root');

jest.mock('../src/council/run', () => ({ runCouncil: jest.fn() }));
const { runCouncil } = require('../src/council/run');
const { handleCouncilRun } = require('../src/cli-handlers-council-run');

let tmp; let out; let err; let cwd0;
const git = (...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...a], { cwd: tmp, encoding: 'utf8' });
const put = (rel, body = 'x') => { const f = path.join(tmp, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); return f; };
const listFiles = (dir, rel = '') => fs.readdirSync(path.join(dir, rel), { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? listFiles(dir, `${rel}${e.name}/`) : [`${rel}${e.name}`])).sort();

beforeEach(() => {
  cwd0 = process.cwd();
  tmp = tempRoot('cli-council-treeown-');
  out = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
  err = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
  runCouncil.mockReset();
  git('init', '-q');
});
afterEach(() => {
  process.chdir(cwd0);
  out.mockRestore(); err.mockRestore();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('with cwd != project, --claude-review, --coverage and --out-dir are left out where the handler resolves them', async () => {
  put('briefing.md', 'Review this.');
  put('keep.txt', 'k');
  put('sub/rev.md', 'Claude review'); // --claude-review rev.md, resolved against the cwd (sub/)
  put('sub/cov.json', '{}'); // --coverage cov.json, resolved against the cwd
  put('sub/outd/old.txt', 'NOT the out-dir: the out-dir resolves against the project');
  put('outd/earlier.txt', 'inside the run folder'); // --out-dir outd, resolved against the project
  git('add', '-A');
  process.chdir(path.join(tmp, 'sub'));
  let seen = null; let o = null;
  runCouncil.mockImplementation(async (opts) => {
    o = opts;
    seen = opts.tree ? listFiles(opts.tree.dir) : null;
    return { exitCode: 0, run: { runId: 'r', status: 'complete', exitCode: 0 } };
  });
  const code = await handleCouncilRun({ _: ['council', 'run'], json: true, cwd: tmp, 'prompt-file': path.join(tmp, 'briefing.md'),
    models: 'gemini,gpt,qwen', 'claude-review': 'rev.md', coverage: 'cov.json', 'out-dir': 'outd',
    __explicit: new Set(['claude-review', 'coverage', 'out-dir']) });
  expect(code).toBe(0);
  // Where the handler put them (the engine's inputs):
  const phys = (p) => fs.realpathSync.native(p);
  expect(phys(o.claudeReviewFile)).toBe(phys(path.join(tmp, 'sub', 'rev.md')));
  expect(phys(o.coverageFile)).toBe(phys(path.join(tmp, 'sub', 'cov.json')));
  expect(phys(path.dirname(o.runDir))).toBe(phys(tmp));
  expect(path.basename(o.runDir)).toBe('outd');
  // ... and the copy holds none of them, and keeps what is not a record.
  expect(seen).toEqual(['briefing.md', 'keep.txt', 'sub/outd/old.txt']);
});
