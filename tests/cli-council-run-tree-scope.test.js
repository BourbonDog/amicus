// tests/cli-council-run-tree-scope.test.js
'use strict';

// Real git children and a temp-folder sweep in every test (see tests/cli-council-run-tree.test.js).
jest.setTimeout(30000);

/**
 * #307 step 3a, council round 1 (A2/B1/D1), OWNER RULING 2026-12-07: the automatic copy holds the files git tracks
 * only (their working-tree content, uncommitted edits included); a typed --tree keeps tracked + untracked files git
 * does not ignore. The tree object, its record and the notices say which (`scope: 'tracked' | 'all'`).
 *
 * Named mutant DEFAULTCOPIESUNTRACKED (tree-git.js :: listWorkingTree lists the untracked files for 'tracked' too):
 * "the default copy holds tracked files only" reddens.
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { tempRoot } = require('./helpers/temp-root');
const { checkCouncilRunTree } = require('../src/cli-council-run-tree');
const text = require('../src/council/tree-text');
const { treeRecord } = require('../src/council/seat-dir');

let tmp; let spare; let err;
const git = (...a) => {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...a], { cwd: tmp, encoding: 'utf8' });
  if (r.status !== 0) { throw new Error(`git ${a.join(' ')}: ${r.stderr}`); }
  return r.stdout;
};
const put = (rel, body) => { const f = path.join(tmp, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); };
const listFiles = (dir, rel = '') => fs.readdirSync(path.join(dir, rel), { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? listFiles(dir, `${rel}${e.name}/`) : [`${rel}${e.name}`])).sort();
const stderr = () => err.mock.calls.map((c) => c[0]).join('');

beforeEach(() => {
  tmp = tempRoot('cli-council-treescope-');
  spare = tempRoot('cli-council-treescope-spare-');
  err = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
  git('init', '-q');
  put('.gitignore', 'build/\n');
  put('src/a.js', 'committed\n');
  put('gone.txt', 'deleted after the commit\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'one');
  put('src/a.js', 'edited, not committed\n'); // a modified tracked file: its working-tree content is copied
  fs.rmSync(path.join(tmp, 'gone.txt')); // a tracked file deleted from disk: skipped and counted
  put('scratch-keys.json', '{"token":"not for the default copy"}'); // untracked, not ignored
  put('src/new.js', 'a new file not yet added\n'); // untracked, not ignored
  put('build/out.txt', 'ignored'); // ignored: in neither copy
});
afterEach(() => {
  err.mockRestore();
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.rmSync(spare, { recursive: true, force: true });
});

async function copyOf(args) {
  const d = await checkCouncilRunTree({ args, project: tmp, runId: 'x' }, { tmpRoot: spare });
  expect(d.error).toBeNull();
  let files; let edited;
  await d.around(async () => { d.tree.announce(); /* an accepting engine door (council round 2 A2/C3) */ files = listFiles(d.tree.dir); edited = fs.readFileSync(path.join(d.tree.dir, 'src', 'a.js'), 'utf8'); });
  return { tree: d.tree, files, edited };
}

test('the default copy holds tracked files only, with their working-tree content; a deleted tracked file is counted', async () => {
  const { tree, files, edited } = await copyOf({});
  expect(files).toEqual(['.gitignore', 'src/a.js']);
  expect(edited).toBe('edited, not committed\n');
  expect(tree.withheld['not-a-file']).toBe(1); // gone.txt
  expect(tree.scope).toBe('tracked');
  expect(tree.defaulted).toBe(true); // C4: the engine door falls back for a default; never recorded (treeRecord below)
  // notRegular: the deleted gone.txt, counted under not-a-file (council round 1 D4 on PR 326)
  expect(treeRecord(tree)).toEqual({ source: 'working-tree', files: 2, bytes: tree.bytes, scope: 'tracked', notRegular: 1 });
  const e = stderr();
  expect(e).toContain(text.TREE_DEFAULT_ON);
  expect(text.TREE_DEFAULT_ON).toContain('a read-only copy of the files git tracks there by default');
  expect(text.TREE_DEFAULT_ON).toContain('New files not yet added to git are not in the copy: pass --tree to include them');
  expect(e).toContain('Notice: seats can read a copy of the tracked files of the working tree (2 files,');
});

test('a typed --tree also holds the untracked files git does not ignore', async () => {
  const { tree, files, edited } = await copyOf({ tree: true });
  expect(files).toEqual(['.gitignore', 'scratch-keys.json', 'src/a.js', 'src/new.js']);
  expect(edited).toBe('edited, not committed\n');
  expect(tree.withheld['not-a-file']).toBe(1);
  expect(tree.scope).toBe('all');
  expect(tree).not.toHaveProperty('defaulted'); // C4: a typed tree is refused at the engine door, never dropped
  expect(treeRecord(tree).scope).toBe('all');
  expect(stderr()).not.toContain(text.TREE_DEFAULT_ON);
  expect(stderr()).toContain('Notice: seats can read a copy of the working tree (untracked files included) (4 files,');
});

test('the coverage line says which copy it was', () => {
  const { buildCoverage, coverageLine } = require('../src/council/coverage');
  const line = (scope) => coverageLine(buildCoverage({ briefing: 'abc', seatTools: ['glob', 'grep', 'read'], seatToolsLocal: true,
    tree: { dir: '/x', source: 'working-tree', scope, files: 2, bytes: 3, withheld: {}, release: () => {} } }, null));
  expect(line('tracked')).toContain('(working tree, tracked files only, 2 files, 3 bytes)');
  expect(line('all')).toContain('(working tree, untracked files included, 2 files, 3 bytes)');
  expect(line(undefined)).toContain('(working tree, 2 files, 3 bytes)');
});

test('the record shape: sanitizeTree keeps a scope only on a working tree, and both schemas accept it', () => {
  const { sanitizeTree } = require('../src/council/coverage-tree');
  expect(sanitizeTree({ source: 'working-tree', scope: 'tracked', files: 1, bytes: 1 })).toEqual({ source: 'working-tree', files: 1, bytes: 1, scope: 'tracked' });
  expect(sanitizeTree({ source: 'working-tree', scope: 'some', files: 1, bytes: 1 })).toBeNull();
  expect(sanitizeTree({ source: 'folder', scope: 'all', files: 1, bytes: 1 })).toBeNull();
  const Ajv2020 = require('ajv/dist/2020');
  for (const file of ['council-run.schema.json', 'council-verdict.schema.json']) {
    const doc = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'schemas', file), 'utf8'));
    let t = null;
    const walk = (o) => { if (!o || typeof o !== 'object' || t) { return; } if (o.tree && o.tree.properties && o.tree.properties.commit) { t = o.tree; return; } Object.values(o).forEach(walk); };
    walk(doc);
    const v = new Ajv2020({ strict: false }).compile(t);
    expect(v({ source: 'working-tree', scope: 'tracked', files: 1, bytes: 1 })).toBe(true);
    expect(v({ source: 'working-tree', scope: 'nope', files: 1, bytes: 1 })).toBe(false);
  }
});
