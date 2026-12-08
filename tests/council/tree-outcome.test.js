// tests/council/tree-outcome.test.js
'use strict';

/**
 * #307 step 3b, Task 1: what the CLI child records in run.json about the repository copy (a skip, a refusal) and
 * how a reader names a run's copy. Named mutants (src/council/tree-outcome.js :: recordTreeRefusal):
 * REFUSALANYRUN (drop the runId comparison): the "other run" row reddens.
 * REFUSALOVERLIVE (drop the pid condition): the "has a pid" row reddens.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { tempRoot } = require('../helpers/temp-root');
const runState = require('../../src/council/run-state');
const { skipRecord, recordTreeRefusal, treeStatusOf } = require('../../src/council/tree-outcome');

let tmp;
beforeEach(() => { tmp = tempRoot('tree-outcome-'); });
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
  const copy = path.join(os.tmpdir(), 'amicus-tree-abc123', 'src', 'a.js');
  expect(recordTreeRefusal(a, 'r1', { code: 'BAD_ARGS', message: `Error: write failed
at ${copy}` })).toBe(true);
  expect(runState.readRun(a).error.message).toBe("Error: write failed at the copy's folder");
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
  const copy = path.join(os.tmpdir(), 'amicus-tree-abc123', 'src', 'a.js');
  const a = skipRecord(`write failed (${copy}) twice`).reason;
  expect(a).not.toContain('amicus-tree-'); // COPYPATHRECORDED
  expect(a).toBe("write failed (the copy's folder) twice");
  expect(skipRecord(['cannot write C:', 'x', 'amicus-tree-abc123', 'src', 'a.js'].join(String.fromCharCode(92)) + ' and /x/amicus-tree-abc123/src/b.js').reason)
    .toBe("cannot write the copy's folder and the copy's folder");
  const keep = `cannot create the snapshot folder under ${os.tmpdir()} (${tmp} holds .git)`;
  expect(skipRecord(keep).reason).toBe(keep);
});

test('skipRecord is one line of at most 400 characters without the Error: lead', () => {
  expect(skipRecord('Error: a\nb')).toEqual({ reason: 'a b' });
  const long = skipRecord(`Error: ${'x'.repeat(900)}`);
  expect(long.reason.length).toBeLessThanOrEqual(400);
  expect(long.reason).not.toMatch(/^Error/);
  expect(long.reason).not.toContain('\n');
});
