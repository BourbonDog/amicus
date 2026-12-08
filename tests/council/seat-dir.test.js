// tests/council/seat-dir.test.js
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const sd = require('../../src/council/seat-dir');
const { TREE_WITH_AGENT, TREE_WITH_LOCAL_TOOL, TREE_NEEDS_REVIEW } = require('../../src/council/tree-text');

describe('seat-dir: the one place a seat folder is read (#307 Task 5)', () => {
  test('TREE_TOOL_IDS is exactly glob, grep, read', () => {
    expect(sd.TREE_TOOL_IDS).toEqual(['glob', 'grep', 'read']);
    expect(Object.isFrozen(sd.TREE_TOOL_IDS)).toBe(true);
  });

  test('seatDirectory: the copy on a tree run, the project on a local --tools run, else undefined', () => {
    expect(sd.seatDirectory({ tree: { dir: '/snap' }, seatToolsLocal: true, project: '/proj' })).toBe('/snap');
    expect(sd.seatDirectory({ seatToolsLocal: true, project: '/proj' })).toBe('/proj');
    expect(sd.seatDirectory({ project: '/proj' })).toBeUndefined();
  });

  test('seatDirectoryOpt / seatDirectoryList carry no key and no member when there is no folder', () => {
    expect(sd.seatDirectoryOpt({ project: '/proj' })).toEqual({});
    expect('directory' in sd.seatDirectoryOpt({ project: '/proj' })).toBe(false);
    expect(sd.seatDirectoryOpt({ tree: { dir: '/snap' }, project: '/proj' })).toEqual({ directory: '/snap' });
    expect(sd.seatDirectoryList({ project: '/proj' })).toEqual([]);
    expect(sd.seatDirectoryList({ seatToolsLocal: true, project: '/proj' })).toEqual(['/proj']);
    expect(sd.seatDirectoryList({ tree: { dir: '/snap' }, seatToolsLocal: true, project: '/proj' })).toEqual(['/snap']);
  });

  test('seatsReadLive: only a local --tools run without a tree', () => {
    expect(sd.seatsReadLive({ seatToolsLocal: true })).toBe(true);
    expect(sd.seatsReadLive({ seatToolsLocal: true, tree: { dir: '/snap' } })).toBe(false);
    expect(sd.seatsReadLive({})).toBe(false);
  });

  test('seatOptIn: unchanged without a tree; the sorted union with the tree tools on one', () => {
    const ids = ['webfetch'];
    expect(sd.seatOptIn({}, ids)).toBe(ids);
    expect(sd.seatOptIn({}, 'read')).toBe('read');
    expect(sd.seatOptIn({ tree: { dir: '/s' } }, ['webfetch', 'read'])).toEqual(['glob', 'grep', 'read', 'webfetch']);
    expect(sd.seatOptIn({ tree: { dir: '/s' } }, [])).toEqual(['glob', 'grep', 'read']);
  });

  test('treeRecord keeps source/ref/commit/files/bytes only — never dir, withheld or release', () => {
    const tree = { dir: '/tmp/snap', source: 'ref', ref: 'HEAD~1', commit: 'abc123', files: 3, bytes: 42,
      withheld: { secret: 1 }, release: () => {} };
    expect(sd.treeRecord(tree)).toEqual({ source: 'ref', ref: 'HEAD~1', commit: 'abc123', files: 3, bytes: 42 });
    const wt = sd.treeRecord({ dir: '/tmp/snap', source: 'working-tree', files: 1, bytes: 2, withheld: {} });
    expect(wt).toEqual({ source: 'working-tree', files: 1, bytes: 2 });
    expect(Object.keys(wt)).toEqual(['source', 'files', 'bytes']);
  });

  describe('treeRefusal', () => {
    let tmp; let project; let snap; let runDir;
    beforeEach(() => {
      tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'seat-dir-'));
      project = path.join(tmp, 'proj'); snap = path.join(tmp, 'snap'); runDir = path.join(project, 'runs', 'r1');
      fs.mkdirSync(runDir, { recursive: true }); fs.mkdirSync(snap);
    });
    afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });
    const o = (extra = {}) => ({ tree: { dir: snap, source: 'ref' }, project, runDir, ...extra });

    test('no tree: null', () => { expect(sd.treeRefusal({ project, runDir, agent: 'Plan' })).toBeNull(); });
    test('a plain tree run with the run folder inside the project is allowed', () => {
      expect(sd.treeRefusal(o())).toBeNull();
      expect(sd.treeRefusal(o({ tools: ['webfetch', 'WebSearch'] }))).toBeNull();
    });
    test('agent, task intent and a typed local tool use the tree-text sentences', () => {
      expect(sd.treeRefusal(o({ agent: 'Plan' }))).toBe(TREE_WITH_AGENT);
      expect(sd.treeRefusal(o({ intent: 'task' }))).toBe(TREE_NEEDS_REVIEW);
      expect(sd.treeRefusal(o({ tools: ['webfetch', 'read', 'grep'] }))).toBe(TREE_WITH_LOCAL_TOOL(['read', 'grep']));
    });
    test('the run folder inside the copy is refused', () => {
      expect(sd.treeRefusal(o({ runDir: path.join(snap, 'run') }))).toContain('sits inside the tree copy');
    });
    // Fix round 1, I1 (named mutant TREEDIRSHAPE): a tree with no usable folder would scope the seats
    // to the run folder (run-launch.js's directory fallback), so it is refused.
    test.each([
      ['an empty object', () => ({})],
      ['an empty dir', () => ({ dir: '' })],
      ['true', () => true],
      ['a relative dir', () => ({ dir: path.join('relative', 'snap') })],
      ['an absolute dir that does not exist', () => ({ dir: path.join(tmp, 'missing') })],
      ['a file, not a folder', () => { const f = path.join(tmp, 'a-file'); fs.writeFileSync(f, 'x'); return { dir: f }; }],
    ])('a tree whose folder is unusable is refused: %s', (_label, make) => {
      expect(sd.treeRefusal(o({ tree: make() }))).toContain('needs tree.dir to name an existing folder by an absolute path');
    });
    // Council round 4 A3 (named mutant TREEDIRLINKFOLLOWED: use fs.statSync in usableTreeDir again): a tree.dir that is a
    // link is refused, whatever it points at (the copy is always a real folder amicus made). No link is made here: the
    // filesystem's answers for that one path are stood in (lstat: a link; stat, which follows it: a folder), so the test
    // reads the same on every platform.
    test('a tree.dir that is a link (to a folder) is refused as unusable', () => {
      const linked = path.join(tmp, 'linked-snap');
      const realLstat = fs.lstatSync; const realStat = fs.statSync;
      const asLink = { isSymbolicLink: () => true, isDirectory: () => false, isFile: () => false };
      const asDir = { isSymbolicLink: () => false, isDirectory: () => true, isFile: () => false };
      const lstat = jest.spyOn(fs, 'lstatSync').mockImplementation((p, ...rest) => (p === linked ? asLink : realLstat(p, ...rest)));
      const stat = jest.spyOn(fs, 'statSync').mockImplementation((p, ...rest) => (p === linked ? asDir : realStat(p, ...rest)));
      try {
        expect(sd.treeRefusal(o({ tree: { dir: linked, source: 'ref' } }))).toContain('needs tree.dir to name an existing folder by an absolute path');
      } finally { lstat.mockRestore(); stat.mockRestore(); }
      expect(sd.treeRefusal(o())).toBeNull(); // the real folder beside it is still usable
    });
    // Fix round 1, I2 (named mutant PROJECTINSIDETREE): a copy that holds the live project.
    test('a copy that holds the live project (its parent) is refused, with the run folder outside it', () => {
      const runOut = fs.mkdtempSync(path.join(os.tmpdir(), 'seat-dir-run-'));
      try {
        expect(sd.treeRefusal(o({ runDir: runOut, tree: { dir: tmp, source: 'ref' } }))).toContain(`the project ${project} sits inside the tree copy`);
        expect(sd.treeRefusal(o({ runDir: runOut, tree: { dir: project, source: 'ref' } }))).toContain('sits inside the tree copy');
      } finally { fs.rmSync(runOut, { recursive: true, force: true }); }
    });
    test('treeToolsUnlisted is a BAD_ARGS refusal worded for a tree run', () => {
      const r = sd.treeToolsUnlisted();
      expect(r.error.code).toBe('BAD_ARGS');
      expect(r.error.message.startsWith('Error: a tree run gives its seats read, glob and grep')).toBe(true);
    });
    test('the copy inside the project, or inside the run folder, is refused', () => {
      const inProj = path.join(project, 'snap'); fs.mkdirSync(inProj);
      expect(sd.treeRefusal(o({ tree: { dir: inProj, source: 'ref' } }))).toContain('sits inside the project or the run folder');
      // A run folder OUTSIDE the project, so only the run-folder conjunct can catch this one.
      const runOut = path.join(tmp, 'run-out'); const inRun = path.join(runOut, 'snap'); fs.mkdirSync(inRun, { recursive: true });
      expect(sd.treeRefusal(o({ runDir: runOut, tree: { dir: inRun, source: 'ref' } }))).toContain('sits inside the project or the run folder');
    });
  });
});
