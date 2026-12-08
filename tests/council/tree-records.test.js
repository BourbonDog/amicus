// tests/council/tree-records.test.js
'use strict';

/**
 * #307 step 3a, fix round 2: which folders are amicus's own records, by what they hold (src/council/tree-records.js),
 * and the exclusion of this run's own paths (src/council/tree-exclude.js): Windows case folding and links.
 */
const fs = require('fs');
const path = require('path');
const { tempRoot } = require('../helpers/temp-root');
const { detectRecords, isRecordContent, decideContent, UNDECIDABLE } = require('../../src/council/tree-records');
const { makeExcluder } = require('../../src/council/tree-exclude');

const RUN = JSON.stringify({ schemaVersion: 2, type: 'council-run', runId: 'abc', status: 'running', stages: [] });
const VERDICT = JSON.stringify({ overallVerdict: null });
const detect = (files) => detectRecords(Object.keys(files), (p) => {
  const v = files[p];
  return decideContent(p.slice(p.lastIndexOf('/') + 1).toLowerCase(), v === undefined || v === null ? null : (v === 'UNDECIDABLE' ? UNDECIDABLE : Buffer.from(v)));
});

describe('isRecordContent', () => {
  test.each([
    ['run.json', RUN, true],
    ['run.json', JSON.stringify({ type: 'council-run' }), false], // no runId
    ['run.json', JSON.stringify({ type: 'other', runId: 'a' }), false],
    ['run.json', JSON.stringify({ type: 'council-run', runId: 7 }), false],
    ['run.json', '[1,2]', false],
    ['run.json', 'not json', false],
    ['run.json', 'null', false],
    ['verdict.json', VERDICT, true],
    ['verdict.json', JSON.stringify({ overallVerdict: 'accept' }), true],
    ['verdict.json', JSON.stringify({ verdict: 'accept' }), false],
    ['verdict.json', '', false],
  ])('%s %s -> %s', (name, content, ok) => {
    expect(isRecordContent(name, content)).toBe(ok);
  });
  test('a missing file is not a record', () => { expect(isRecordContent('run.json', null)).toBe(false); });
});

describe('detectRecords', () => {
  test('a folder directly holding an amicus run.json or verdict.json is a record folder, whatever its name', () => {
    const r = detect({ 'a/b/run.json': RUN, 'c/verdict.json': VERDICT, 'd/run.json': '{"x":1}', 'src/x.js': 'x' });
    expect([...r.dirs].sort()).toEqual(['a/b', 'c']);
    expect(r.files.size).toBe(0);
  });
  test('the source root: only the record file is withheld, not the whole source', () => {
    const r = detect({ 'verdict.json': VERDICT, 'src/x.js': 'x' });
    expect([...r.dirs]).toEqual([]);
    expect([...r.files]).toEqual(['verdict.json']);
  });
  test('a *-council or *-council-N folder with a review-*.md is a record folder; without one, or under another name, it is not', () => {
    const r = detect({ 'notes-council/review-gpt.md': '', 'x/notes-council-12/review-a.md': '', 'plain-council/z.txt': '', 'my-reviews/review-a.md': '', 'council/review-a.md': '' });
    expect([...r.dirs].sort()).toEqual(['notes-council', 'x/notes-council-12']);
  });
  test('an undecidable candidate (a link, unreadable, too big) counts as a record: its folder is withheld', () => {
    expect([...detect({ 'a/run.json': 'UNDECIDABLE', 'a/x.md': 'x' }).dirs]).toEqual(['a']);
    expect([...detect({ 'b/verdict.json': 'UNDECIDABLE' }).dirs]).toEqual(['b']);
  });
  test('at the root a lone undecidable candidate withholds itself only; a confirmed one brings the sibling files of the council writers', () => {
    const lone = detect({ 'verdict.json': 'UNDECIDABLE', 'report.html': '<html>', 'src/a.js': 'x' });
    expect([...lone.files]).toEqual(['verdict.json']);
    const both = detect({ 'verdict.json': VERDICT, 'run.json': 'UNDECIDABLE', 'report.html': '<html>', 'review-gpt.md': '', 'readme.md': '', '_scratch/a': '', 'src/a.js': 'x' });
    expect([...both.files].sort()).toEqual(['report.html', 'review-gpt.md', 'run.json', 'verdict.json']);
    expect([...both.dirs]).toEqual(['_scratch']);
  });
  test('names are compared case-insensitively', () => {
    const r = detect({ 'A/Run.JSON': RUN });
    expect([...r.dirs]).toEqual(['a']);
  });
});

describe('makeExcluder', () => {
  let tmp;
  beforeEach(() => { tmp = tempRoot('tree-exclude-'); });
  afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

  test('Windows folds case; another platform does not (host independent: the platform is passed)', () => {
    const own = path.join(tmp, 'Run-One');
    const probe = path.join(tmp, 'run-one', 'x.md');
    expect(makeExcluder([own], { platform: 'win32' })(probe)).toBe(true);
    expect(makeExcluder([own], { platform: 'linux' })(probe)).toBe(false);
  });

  test('a separator boundary: run covers run/x, not run-two', () => {
    const ex = makeExcluder([path.join(tmp, 'run')]);
    expect(ex(path.join(tmp, 'run'))).toBe(true);
    expect(ex(path.join(tmp, 'run', 'x'))).toBe(true);
    expect(ex(path.join(tmp, 'run-two', 'x'))).toBe(false);
  });

  const linkable = (() => {
    const t = tempRoot('tree-exclude-probe-');
    try { fs.mkdirSync(path.join(t, 'real')); fs.symlinkSync(path.join(t, 'real'), path.join(t, 'link'), 'junction'); return true; } catch { return false; } finally { fs.rmSync(t, { recursive: true, force: true }); }
  })();
  // Skipped (with this reason) where the platform or the user may not create a link or junction.
  (linkable ? test : test.skip)('an exclude reached through a link or junction covers the physical folder, and the other way round', () => {
    fs.mkdirSync(path.join(tmp, 'real', 'sub'), { recursive: true });
    fs.symlinkSync(path.join(tmp, 'real'), path.join(tmp, 'link'), 'junction');
    expect(makeExcluder([path.join(tmp, 'link', 'sub')])(path.join(tmp, 'real', 'sub', 'f.md'))).toBe(true);
    expect(makeExcluder([path.join(tmp, 'real', 'sub')])(path.join(tmp, 'link', 'sub', 'f.md'))).toBe(false); // the caller hands a physical path
  });
});
