// tests/council/tree-outcome.test.js
'use strict';

/**
 * #307 step 3b, Task 1: what the CLI child records in run.json about the repository copy (a skip, a refusal) and
 * how a reader names a run's copy. Named mutants (src/council/tree-outcome.js :: recordTreeRefusal):
 * REFUSALANYRUN (drop the runId comparison): the "other run" row reddens.
 * REFUSALOVERLIVE (drop the pid condition): the "has a pid" row reddens.
 */
const fs = require('fs');
const path = require('path');
const { tempRoot } = require('../helpers/temp-root');
const runState = require('../../src/council/run-state');
const { skipRecord, recordTreeRefusal, treeStatusOf } = require('../../src/council/tree-outcome');

let tmp;
beforeEach(() => { tmp = tempRoot('tree-outcome-'); });

// Fixed fake paths, never the machine's temp folder (final wave F2: a temp path holding a space, such as
// C:UsersJohn Smith..., ends a path token at the space, so a test built on it would fail there). One spelled with
// '/', one with the backslash built from its code point; both hold a space before the copy folder.
const BS = String.fromCharCode(92);
const POSIX_COPY = '/home/John Smith/tmp/amicus-tree-abc123/src/a.js';
const WIN_COPY = ['C:', 'Users', 'John Smith', 'Temp', 'amicus-tree-abc123', 'src', 'a.js'].join(BS);
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

const seed = (name, rec) => {
  const dir = path.join(tmp, name);
  fs.mkdirSync(dir, { recursive: true });
  if (rec) { fs.writeFileSync(path.join(dir, 'run.json'), JSON.stringify(rec)); }
  return dir;
};
const err = { code: 'BAD_ARGS', message: 'no such ref' };

test('recordTreeRefusal writes the error into a live same-id pre-seed and nothing else', () => {
  const a = seed('a', { runId: 'r1', status: 'running' });
  expect(recordTreeRefusal(a, 'r1', err)).toBe(true);
  const r = runState.readRun(a);
  expect(r.status).toBe('error');
  expect(r.exitCode).toBe(1);
  expect(r.error.message).toBe('no such ref');
  expect(r.error.code).toBe('BAD_ARGS');
  expect(typeof r.completedAt).toBe('string');

  const bRec = { runId: 'other', status: 'running' };
  const b = seed('b', bRec);
  const bBefore = fs.readFileSync(path.join(b, 'run.json'), 'utf8');
  expect(recordTreeRefusal(b, 'r1', err)).toBe(false); // REFUSALANYRUN
  expect(fs.readFileSync(path.join(b, 'run.json'), 'utf8')).toBe(bBefore);

  const c = seed('c', { runId: 'r1', status: 'running', pid: 1 });
  const cBefore = fs.readFileSync(path.join(c, 'run.json'), 'utf8');
  expect(recordTreeRefusal(c, 'r1', err)).toBe(false); // REFUSALOVERLIVE
  expect(fs.readFileSync(path.join(c, 'run.json'), 'utf8')).toBe(cBefore);

  const d = path.join(tmp, 'd');
  expect(recordTreeRefusal(d, 'r1', err)).toBe(false);
  expect(fs.existsSync(path.join(d, 'run.json'))).toBe(false);
});

test('recordTreeRefusal writes one line with the copy folder replaced, the Error: lead kept', () => {
  const a = seed('e', { runId: 'r1', status: 'running' });
  for (const copy of [POSIX_COPY, WIN_COPY]) {
    fs.writeFileSync(path.join(a, 'run.json'), JSON.stringify({ runId: 'r1', status: 'running' }));
    expect(recordTreeRefusal(a, 'r1', { code: 'BAD_ARGS', message: `Error: write failed
at ${copy}` })).toBe(true);
    // The space ends the path token: the part before it may stay (tree-outcome.js :: withoutCopyFolder), the copy folder never.
    const said = runState.readRun(a).error.message;
    expect(said).not.toContain('amicus-tree-');
    expect(said).toBe(copy === POSIX_COPY ? "Error: write failed at /home/John the copy's folder" : `Error: write failed at C:${BS}Users${BS}John the copy's folder`);
  }
});

test('recordTreeRefusal never throws', () => {
  expect(recordTreeRefusal(undefined, 'r1', err)).toBe(false);
  expect(recordTreeRefusal(path.join(tmp, 'x'), 'r1', null)).toBe(false);
});

test('treeStatusOf order: skipped, copied, none, pending', () => {
  expect(treeStatusOf({ treeSkipped: { reason: 'x' }, seats: [] })).toEqual({ state: 'skipped', reason: 'x' });
  expect(treeStatusOf({ tree: { source: 'working-tree', files: 5, bytes: 909, scope: 'tracked' }, seats: [] }))
    .toEqual({ state: 'copied', source: 'working-tree', files: 5, bytes: 909, scope: 'tracked' });
  expect(treeStatusOf({ status: 'running', seats: [] })).toEqual({ state: 'none' });
  expect(treeStatusOf({ status: 'error' })).toEqual({ state: 'none' });
  expect(treeStatusOf({ status: 'running' })).toEqual({ state: 'pending' });
});

test('skipRecord drops the copy folder, either separator, and keeps a temp root or repository folder', () => {
  for (const copy of ['/tmp/amicus-tree-abc123/src/a.js', ['C:', 'Temp', 'amicus-tree-abc123', 'src', 'a.js'].join(BS)]) {
    const a = skipRecord(`write failed (${copy}) twice`).reason;
    expect(a).not.toContain('amicus-tree-'); // COPYPATHRECORDED
    expect(a).toBe("write failed (the copy's folder) twice");
  }
  expect(skipRecord(`write failed (${POSIX_COPY})`).reason).toBe("write failed (/home/John the copy's folder)");
  expect(skipRecord(`write failed (${WIN_COPY})`).reason).toBe(`write failed (C:${BS}Users${BS}John the copy's folder)`);
  expect(skipRecord(['cannot write C:', 'x', 'amicus-tree-abc123', 'src', 'a.js'].join(BS) + ' and /x/amicus-tree-abc123/src/b.js').reason)
    .toBe("cannot write the copy's folder and the copy's folder");
  const keep = `cannot create the snapshot folder under /home/John Smith/tmp (${['C:', 'Users', 'John Smith', 'Temp', 'repo'].join(BS)} holds .git)`;
  expect(skipRecord(keep).reason).toBe(keep);
});

test('skipRecord is one line of at most 400 characters without the Error: lead', () => {
  expect(skipRecord('Error: a\nb')).toEqual({ reason: 'a b' });
  const long = skipRecord(`Error: ${'x'.repeat(900)}`);
  expect(long.reason.length).toBeLessThanOrEqual(400);
  expect(long.reason).not.toMatch(/^Error/);
  expect(long.reason).not.toContain('\n');
});
