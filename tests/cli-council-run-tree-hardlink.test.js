// tests/cli-council-run-tree-hardlink.test.js
'use strict';

// Real git children in every test (the 30 s bound tests/cli-council-run-tree-default.test.js uses).
jest.setTimeout(30000);

/**
 * #307 step 3b, wave 3 W1: with the internal --tree-roots (an MCP-started run), the working-tree copies (the default copy
 * and --tree) withhold a file with a second name on disk (lstat nlink > 1), counted under 'not-a-file', as
 * src/mcp-path-door.js refuses such a briefingFile. Without --tree-roots such a file is copied, as at 1772b1da.
 *
 * fs.linkSync needs no privilege on any of the three platforms when both names are on one volume: the outside file
 * and the repository are made under the same scratch root. Named mutant HARDLINKCOPIED (src/council/tree-snapshot-git.js)
 * turns both "with --tree-roots" tests red.
 */

const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const { tempRoot } = require('./helpers/temp-root');
const { checkCouncilRunTree } = require('../src/cli-council-run-tree');
const { treeRecord } = require('../src/council/seat-dir');
const { treeStatusOf } = require('../src/council/tree-outcome');

let scratch; let allowed; let snapTmp; let err;
beforeEach(() => {
  scratch = tempRoot('cli-tree-hardlink-');
  allowed = path.join(scratch, 'in');
  snapTmp = path.join(scratch, 'tmp');
  fs.mkdirSync(allowed);
  fs.mkdirSync(snapTmp);
  err = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
});
afterEach(() => {
  err.mockRestore();
  fs.rmSync(scratch, { recursive: true, force: true }); // hard links are plain files: no link to step through
});

const git = (cwd, ...a) => {
  const r = cp.spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false',
    '-c', 'init.defaultBranch=main', ...a], { cwd, encoding: 'utf8' });
  if (r.status !== 0) { throw new Error(`git ${a.join(' ')} failed: ${r.stderr}`); }
  return r.stdout;
};

/** A repository with a normal tracked file and a tracked file that is a hard link to a file outside the roots. */
function hardLinkedRepo() {
  const outside = path.join(scratch, 'outside.txt');
  fs.writeFileSync(outside, 'outside');
  const r = path.join(allowed, 'r');
  fs.mkdirSync(r);
  git(r, 'init', '-q');
  fs.writeFileSync(path.join(r, 'normal.txt'), 'normal');
  fs.linkSync(outside, path.join(r, 'linked.txt'));
  git(r, 'add', 'normal.txt', 'linked.txt');
  git(r, 'commit', '-q', '-m', 'x');
  expect(fs.lstatSync(path.join(r, 'linked.txt')).nlink).toBe(2);
  expect(fs.lstatSync(path.join(r, 'normal.txt')).nlink).toBe(1);
  return r;
}

const run = (project, withRoots, args) => checkCouncilRunTree({
  args: { ...args, ...(withRoots ? { 'tree-roots': JSON.stringify([allowed]) } : {}) },
  project, intent: 'review', toolIds: [], runId: 'x',
}, { tmpRoot: snapTmp, homedir: () => snapTmp });

/** The copy's files (posix relative paths), read before release. */
function copied(tree) {
  const out = [];
  const walk = (d, rel) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) { walk(path.join(d, e.name), r); } else { out.push(r); }
    }
  };
  walk(tree.dir, '');
  return out.sort();
}

describe.each([
  ['the default copy', {}],
  ['--tree', { tree: true }],
])('%s', (name, args) => {
  test('with --tree-roots: the hard-linked file is withheld as not-a-file; the normal file beside it is copied', async () => {
    const r = await run(hardLinkedRepo(), true, args);
    expect(r.error).toBeNull();
    try {
      expect(copied(r.tree)).toEqual(['normal.txt']);
      expect(r.tree.files).toBe(1);
      expect(r.tree.withheld['not-a-file']).toBe(1);
      // Council round 1 D4 on PR 326: the run.json record (run.js writes treeRecord) and the MCP status carry the count.
      expect(treeRecord(r.tree).notRegular).toBe(1);
      expect(treeStatusOf({ tree: treeRecord(r.tree) }).notRegular).toBe(1);
    } finally { r.tree.release(); }
  });

  test('without --tree-roots: the hard-linked file is copied, as at 1772b1da', async () => {
    const r = await run(hardLinkedRepo(), false, args);
    expect(r.error).toBeNull();
    try {
      expect(copied(r.tree)).toEqual(['linked.txt', 'normal.txt']);
      expect(fs.readFileSync(path.join(r.tree.dir, 'linked.txt'), 'utf8')).toBe('outside');
      expect(r.tree.withheld['not-a-file']).toBe(0);
      expect(treeRecord(r.tree)).not.toHaveProperty('notRegular');
      expect(treeStatusOf({ tree: treeRecord(r.tree) })).not.toHaveProperty('notRegular');
    } finally { r.tree.release(); }
  });
});
