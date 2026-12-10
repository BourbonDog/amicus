// tests/council/tree-records-sources.test.js
'use strict';

// Real git children and (for CLI runs) a sweep of the machine's temp folder in every test: under full-suite load a
// single test measured well past jest's 5 s default on Windows (#307 final wave, follow-up). 30 s is the bound the
// repository's other subprocess-spawning unit tests use (tree-snapshot.test.js, findings-lost.test.js).
jest.setTimeout(30000);

/**
 * #307 step 3a, Task 5b fix round 3: record detection through the three real sources (src/council/tree-records*.js).
 *
 * Named mutants (each restored by editing):
 * - ROOTSIBLINGSCOPIED: in tree-records.js :: detectRecords make `rootRecord` stay false: the root-sibling rows redden.
 * - NOBLOBDEDUPE (the deterministic pin nearest to CANDIDATEBLOBSKEPT): in tree-records-git.js key `byKey` by `e.path`
 *   instead of blob and kind: "many paths, one blob: one read" reddens.
 * - CANDBYTESUNCHARGED: delete the cap check and the `bytes += size` charge after it: "candidate reads count against the byte cap" reddens.
 * - UNDECIDABLEOPEN: make diskReader return null instead of UNDECIDABLE: the link / oversize / unreadable rows redden.
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { tempRoot } = require('../helpers/temp-root');
const { buildTreeSnapshot } = require('../../src/council/tree-snapshot');
const { MAX_RECORD_BYTES, diskReader, UNDECIDABLE } = require('../../src/council/tree-records');

const RUN = JSON.stringify({ schemaVersion: 2, type: 'council-run', runId: 'abc', status: 'complete', stages: [] });
const VERDICT = JSON.stringify({ schemaVersion: 2, type: 'council-verdict', overallVerdict: 'accept' });
const OLD_VERDICT = JSON.stringify({ schemaVersion: 1, runId: 'old', findings: [], streetCred: [] });

let tmp; let spare;
const git = (...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...a], { cwd: tmp, encoding: 'utf8' });
const put = (rel, body = 'x') => { const f = path.join(tmp, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); return f; };
const listFiles = (dir, rel = '') => fs.readdirSync(path.join(dir, rel), { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? listFiles(dir, `${rel}${e.name}/`) : [`${rel}${e.name}`])).sort();
async function snap(source = 'working-tree', extra = {}, deps = {}) {
  const opts = source === 'folder' ? { source, fromDir: tmp, runId: 'x', ...extra } : { source, project: tmp, runId: 'x', ...extra };
  const r = await buildTreeSnapshot(opts, { tmpRoot: spare, ...deps });
  if (!r.ok) { return { ok: false, message: r.message }; }
  const files = listFiles(r.tree.dir);
  const { withheld } = r.tree;
  r.tree.release();
  return { ok: true, files, withheld };
}
const SOURCES = ['working-tree', 'ref', 'folder'];
/** Make the fixture visible to every source: committed for the ref, left in the folder for the others. */
async function snapAll(source, extra, deps) {
  if (source === 'ref') { git('add', '-A'); git('commit', '-q', '-m', 'one'); return snap('ref', { ref: 'HEAD', ...extra }, deps); }
  return snap(source, extra, deps);
}

beforeEach(() => { tmp = tempRoot('tree-rec-src-'); spare = tempRoot('tree-rec-spare-'); git('init', '-q'); });
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); fs.rmSync(spare, { recursive: true, force: true }); delete process.env.AMICUS_TREE_MAX_MB; });

describe.each(SOURCES)('root records, source %s', (source) => {
  test('a root verdict.json and the report.html `council verdict --render` wrote beside it are withheld; src/ is copied', async () => {
    put('verdict.json', VERDICT); put('report.html', '<html>'); put('src/a.js'); put('README.md');
    const r = await snapAll(source);
    expect(r.files).toEqual(['README.md', 'src/a.js']);
  });

  test('the root of an earlier `--out-dir .` run: every file the writers put there goes, the user\'s files stay', async () => {
    put('run.json', RUN); put('tally.json', '{}'); put('tally-input.json', '{}'); put('tally-provisional.json', '{}'); put('debate.json', '{}');
    put('chair-output.md'); put('chair-packet.md'); put('bundle-stage2.md'); put('briefing-stage1.md'); put('revote-bundle.md'); put('debug.log'); put('spawn.pid');
    put('review-claude.md'); put('review-gpt.md'); put('judge-gpt.md'); put('rebuttal-gpt.md'); put('revote-gpt.md'); put('report.html'); put('coverage.json', '{}');
    put('_scratch/leg/out.md');
    put('src/a.js'); put('README.md'); put('notes/review-plan.md'); put('docs/report.html');
    const r = await snapAll(source);
    expect(r.files).toEqual(['README.md', 'docs/report.html', 'notes/review-plan.md', 'src/a.js']);
  });

  test('events.jsonl, the crash leftovers and the skill run-folder files go with a confirmed root record', async () => {
    put('run.json', RUN); put('events.jsonl'); put('run.json.corrupt-1700000000000-4242-abc123'); put('.run.json.4242.0123456789ab.tmp');
    put('decisions.json', '[]'); put('report.md'); put('answer.md'); put('crossreview-matrix.md'); put('verdict.md'); put('_tmp-briefing-stage1.md');
    put('src/a.js'); put('notes.md'); put('events.json', '{}');
    const r = await snapAll(source);
    expect(r.files).toEqual(['events.json', 'notes.md', 'src/a.js']);
  });

  test('inside a record folder the leftovers are withheld with the rest of the folder', async () => {
    put('reviews/q3/run.json', RUN); put('reviews/q3/run.json.corrupt-1-2-abc'); put('reviews/q3/.run.json.1.0123456789ab.tmp'); put('src/a.js');
    const r = await snapAll(source);
    expect(r.files).toEqual(['src/a.js']);
  });

  test('a folder named run.json (or verdict.json) is not a candidate: its parent is copied', async () => {
    put('src/run.json/schema.js'); put('src/verdict.json/x.js'); put('src/index.js');
    const r = await snapAll(source);
    expect(r.files).toEqual(['src/index.js', 'src/run.json/schema.js', 'src/verdict.json/x.js']);
  });

  test('a user\'s root report.html with NO amicus record is copied', async () => {
    put('report.html', '<html>'); put('review-notes.md'); put('src/a.js'); put('data.json', '{"a":1}');
    const r = await snapAll(source);
    expect(r.files).toEqual(['data.json', 'report.html', 'review-notes.md', 'src/a.js']);
  });

  test('a v1.2-v3.x verdict.json (schemaVersion, runId, findings, streetCred; no overallVerdict) is recognised', async () => {
    put('old/verdict.json', OLD_VERDICT); put('src/a.js');
    const r = await snapAll(source);
    expect(r.files).toEqual(['src/a.js']);
  });
});

// Council round 4 C3: a record marker is matched by name case-insensitively wherever the source's own listing names it
// (all three sources). Each case variant is the ONLY marker in its folder, so the test reads the same on a
// case-insensitive filesystem (Windows, default macOS). Named mutant RECORDNAMECASE (tree-records.js :: detectRecords:
// drop the toLowerCase() on the file's own name): reddens.
describe.each(SOURCES)('record markers in another case, source %s', (source) => {
  test('Run.json and VERDICT.JSON mark their folders; a root Verdict.json takes the writers\' files beside it', async () => {
    put('reviews/q3/Run.json', RUN); put('reviews/q3/legs/a.md');
    put('out/VERDICT.JSON', VERDICT); put('out/review-glm.md');
    put('Verdict.json', VERDICT); put('report.html', '<html>');
    put('src/a.js'); put('notes.md');
    const r = await snapAll(source);
    expect(r.files).toEqual(['notes.md', 'src/a.js']);
    // A prepared folder counts a withheld folder once (2 folders + 2 root files); a git source counts each listed file (6).
    expect(r.withheld['amicus-records']).toBe(source === 'folder' ? 4 : 6);
  });
});

describe('candidates that cannot be judged are treated as records', () => {
  test('oversize run.json in a folder: the folder is withheld, in the working tree and in a prepared folder', async () => {
    put('big/run.json', Buffer.alloc(MAX_RECORD_BYTES + 1, 'a')); put('big/other.md'); put('src/a.js');
    for (const source of ['working-tree', 'folder']) {
      const r = await snap(source);
      expect(r.files).toEqual(['src/a.js']);
    }
  });

  test('unreadable run.json in a folder: the folder is withheld', async () => {
    put('odd/run.json', RUN); put('odd/other.md'); put('src/a.js');
    const readFile = (f) => { if (/run\.json$/.test(f)) { const e = new Error('EACCES'); e.code = 'EACCES'; throw e; } return fs.readFileSync(f); };
    for (const source of ['working-tree', 'folder']) {
      const r = await snap(source, {}, { readFile });
      expect(r.files).toEqual(['src/a.js']);
    }
  });

  test('a record candidate replaced between lstat and open is undecidable', () => {
    const f = put('rec/run.json', 'not a record');
    const other = path.join(spare, 'run.json'); fs.writeFileSync(other, RUN); // outside the source
    const io = { ...fs, openSync: (p, fl) => { if (p === f) { fs.renameSync(other, p); } return fs.openSync(p, fl); } };
    const read = diskReader((rel) => path.join(tmp, ...rel.split('/')), { io });
    expect(read('rec/run.json')).toBe(UNDECIDABLE);
  });

  const linkable = (() => {
    const t = tempRoot('tree-rec-probe-');
    try { fs.writeFileSync(path.join(t, 'a'), 'x'); fs.symlinkSync(path.join(t, 'a'), path.join(t, 'b')); return true; } catch { return false; } finally { fs.rmSync(t, { recursive: true, force: true }); }
  })();
  // Skipped (with this reason) where the platform or the user may not create a symlink.
  (linkable ? test : test.skip)('a run.json that is a link: its folder is withheld', async () => {
    put('real.json', RUN); put('lnk/other.md'); put('src/a.js');
    fs.symlinkSync(path.join(tmp, 'real.json'), path.join(tmp, 'lnk', 'run.json'));
    for (const source of ['working-tree', 'folder']) {
      const r = await snap(source);
      expect(r.files).not.toContain('lnk/other.md');
      expect(r.files).toContain('src/a.js');
    }
  });

  test('a lone undecidable candidate at the root withholds only itself, not its would-be siblings', async () => {
    put('verdict.json', Buffer.alloc(MAX_RECORD_BYTES + 1, 'a')); put('report.html', '<html>'); put('src/a.js');
    const r = await snap('working-tree');
    expect(r.files).toEqual(['report.html', 'src/a.js']);
  });
});

describe('working tree: a git-ignored record file', () => {
  test('*.json ignored, a custom-named folder with an amicus run.json and a tracked review file: the folder is withheld', async () => {
    put('.gitignore', '*.json\n');
    put('out/x/run.json', RUN); put('out/x/review-claude.md'); put('out/x/chair-output.md'); put('src/a.js');
    const r = await snap('working-tree');
    expect(r.files).toEqual(['.gitignore', 'src/a.js']);
  });

  test('an ignored root verdict.json confirms the root record: its siblings go', async () => {
    put('.gitignore', '*.json\n'); put('verdict.json', VERDICT); put('report.html', '<html>'); put('src/a.js');
    const r = await snap('working-tree');
    expect(r.files).toEqual(['.gitignore', 'src/a.js']);
  });

  // Council round 3 A2. Named mutant ANCESTORMARKERMISSED (tree-records-git.js: probe only each file's own folder): reddens.
  test('an ignored marker in an ANCESTOR folder withholds the files in its subfolders; a sibling tree without one is copied', async () => {
    put('.gitignore', 'run.json\nverdict.json\n');
    put('reviews/q3/run.json', RUN); put('reviews/q3/legs/a/out.md'); put('reviews/q3/legs/b/deep/x.md');
    put('reviews/q4/verdict.json', VERDICT); put('reviews/q4/legs/a/out.md');
    put('reviews/q5/legs/a/out.md'); put('reviews/q5/notes.md'); put('src/a.js');
    git('add', '-A'); git('commit', '-q', '-m', 'one');
    for (const scope of ['tracked', 'all']) {
      const r = await snap('working-tree', { scope });
      expect(r.files).toEqual(['.gitignore', 'reviews/q5/legs/a/out.md', 'reviews/q5/notes.md', 'src/a.js']);
      expect(r.withheld['amicus-records']).toBe(3);
    }
  });

  test('an ignored json that is not an amicus record in an ancestor folder withholds nothing', async () => {
    put('.gitignore', 'run.json\n'); put('tools/run.json', '{"name":"build"}'); put('tools/scripts/build.js'); put('src/a.js');
    const r = await snap('working-tree');
    expect(r.files).toEqual(['.gitignore', 'src/a.js', 'tools/scripts/build.js']);
  });

  // Council round 4 C4. Named mutant ROOTMARKERUNPROBED (tree-records-git.js: start the probe Set empty and add the root only
  // for a listed root file again): reddens. The ignore rule lives in .git/info/exclude, so NO file at the root is listed.
  test('an ignored record marker AT the root is probed when every listed file is nested: the writers\' _scratch/ goes with it', async () => {
    put('.git/info/exclude', 'run.json\n');
    put('run.json', RUN); put('_scratch/leg.md'); put('src/a.js');
    git('add', '-A'); git('commit', '-q', '-m', 'one');
    for (const scope of ['tracked', 'all']) {
      const r = await snap('working-tree', { scope });
      expect(r.files).toEqual(['src/a.js']);
      expect(r.withheld['amicus-records']).toBe(1);
    }
  });

  test('an ignored json at the root that is not an amicus record withholds nothing', async () => {
    put('.git/info/exclude', 'run.json\n');
    put('run.json', '{"name":"build"}'); put('_scratch/leg.md'); put('src/a.js');
    const r = await snap('working-tree');
    expect(r.files).toEqual(['_scratch/leg.md', 'src/a.js']);
  });
});

describe('the ref source reads each candidate once and charges the bytes', () => {
  const entriesOf = (n) => Array.from({ length: n }, (_, i) => ({ path: `d${i}/run.json`, blob: 'a'.repeat(40) }));

  test.each([
    ['a missing object (a partial clone)', { missing: true }, false],
    ['an oversize blob (not read)', {}, true],
  ])('%s is undecidable: its folder is withheld', async (_n, meta, oversize) => {
    const records = require('../../src/council/tree-records-git');
    const listed = [{ path: 'odd/run.json', blob: 'a'.repeat(40) }, { path: 'src/a.js', blob: 'b'.repeat(40) }];
    const fake = async (root, entries, onBlob, d) => {
      for (const e of entries) { if (oversize) { d.wantBlob(e, MAX_RECORD_BYTES + 1); } onBlob(e, null, meta); }
      return { ok: true, stopped: false };
    };
    const found = await records.findRecords({ root: tmp, listed, commit: 'c'.repeat(40), locate: () => null, deps: { readBlobs: fake } });
    expect([...found.recordDirs]).toEqual(['odd']);
  });

  test('many paths pointing at one blob: one read', async () => {
    const records = require('../../src/council/tree-records-git');
    const listed = entriesOf(500);
    const calls = [];
    const fake = async (root, entries, onBlob) => { calls.push(entries.length); entries.forEach((e) => { onBlob(e, Buffer.from(RUN), { size: RUN.length }); }); return { ok: true, stopped: false }; };
    const found = await records.findRecords({ root: tmp, rootPhys: tmp, listed, commit: 'c'.repeat(40), locate: () => null, deps: { readBlobs: fake } });
    expect(calls).toEqual([1]);
    expect(found.recordDirs.size).toBe(500); // every path got the one answer
  });

  test('candidate reads count against the byte cap: a reader that would exceed it gets the cap error, not unbounded growth', async () => {
    process.env.AMICUS_TREE_MAX_MB = '1';
    const records = require('../../src/council/tree-records-git');
    const listed = Array.from({ length: 5 }, (_, i) => ({ path: `d${i}/run.json`, blob: String(i).repeat(40).slice(0, 40) }));
    let asked = 0;
    const fake = async (root, entries, onBlob, d) => {
      for (const e of entries) { asked += 1; if (d.wantBlob(e, 600 * 1024) === 'stop') { return { ok: true, stopped: true }; } onBlob(e, Buffer.from(RUN), {}); }
      return { ok: true, stopped: false };
    };
    await expect(records.findRecords({ root: tmp, rootPhys: tmp, listed, commit: 'c'.repeat(40), locate: () => null, deps: { readBlobs: fake } }))
      .rejects.toMatchObject({ userMessage: expect.stringMatching(/more than 1 MB \(614400 bytes /) }); // B3: the bytes before the tripping blob
    expect(asked).toBe(2); // stopped at the second 600 KB blob, not after all five
  });

  test('more candidate blobs than the file cap is the cap error before any read', async () => {
    process.env.AMICUS_TREE_MAX_FILES = '3';
    const records = require('../../src/council/tree-records-git');
    const listed = Array.from({ length: 6 }, (_, i) => ({ path: `d${i}/run.json`, blob: String(i + 1).repeat(40).slice(0, 40) }));
    const fake = jest.fn();
    try {
      await expect(records.findRecords({ root: tmp, rootPhys: tmp, listed, commit: 'c'.repeat(40), locate: () => null, deps: { readBlobs: fake } }))
        .rejects.toMatchObject({ userMessage: expect.stringMatching(/more than 3 files \(6 listed\)/) }); // A6: the real count, not the cap plus one
    } finally { delete process.env.AMICUS_TREE_MAX_FILES; }
    expect(fake).not.toHaveBeenCalled();
  });
});
