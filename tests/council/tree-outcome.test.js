// tests/council/tree-outcome.test.js
'use strict';

/**
 * #307 step 3b, Task 1: what the CLI child records in run.json about the repository copy (a skip, a refusal) and
 * how a reader names a run's copy. Named mutants (src/council/launch-refusal.js :: recordRefusal,
 * which recordTreeRefusal calls):
 * RECORDOVEROTHERRUN (drop the runId comparison): the "other run" row reddens.
 * RECORDOVERLIVE (drop the pid condition): the "has a pid" row reddens.
 */
const fs = require('fs');
const path = require('path');
const { tempRoot } = require('../helpers/temp-root');
const runState = require('../../src/council/run-state');
const { skipRecord, recordTreeRefusal, treeStatusOf, checkFailedReason } = require('../../src/council/tree-outcome');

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
  expect(r.error.tree).toBe(true); // council round 1 D3 on PR 326: the tree step's own error, the one the MCP status rewords
  expect(typeof r.completedAt).toBe('string');

  const bRec = { runId: 'other', status: 'running' };
  const b = seed('b', bRec);
  const bBefore = fs.readFileSync(path.join(b, 'run.json'), 'utf8');
  expect(recordTreeRefusal(b, 'r1', err)).toBe(false); // RECORDOVEROTHERRUN
  expect(fs.readFileSync(path.join(b, 'run.json'), 'utf8')).toBe(bBefore);

  const c = seed('c', { runId: 'r1', status: 'running', pid: 1 });
  const cBefore = fs.readFileSync(path.join(c, 'run.json'), 'utf8');
  expect(recordTreeRefusal(c, 'r1', err)).toBe(false); // RECORDOVERLIVE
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

// Named mutant HINTCOPYPATHRECORDED: pass error.hint on as it is.
test('recordTreeRefusal records the hint too, the copy folder replaced, and no key without one', () => {
  const a = seed('h', { runId: 'r1', status: 'running' });
  expect(recordTreeRefusal(a, 'r1', { ...err, hint: 'remove /tmp/amicus-tree-abc123/src' })).toBe(true);
  expect(runState.readRun(a).error).toEqual({ ...err, hint: "remove the copy's folder", tree: true });
  const b = seed('i', { runId: 'r1', status: 'running' });
  expect(recordTreeRefusal(b, 'r1', err)).toBe(true);
  expect(Object.keys(runState.readRun(b).error)).toEqual(['code', 'message', 'tree']);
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

// Council round 1 D6 on PR 326. Named mutant COPIEDWITHOUTSOURCE: drop the `typeof t.source` test in treeStatusOf.
test('treeStatusOf: an object at tree with no source string is not a copy', () => {
  expect(treeStatusOf({ tree: { requested: 'default' }, status: 'running' })).toEqual({ state: 'pending' });
  expect(treeStatusOf({ tree: { requested: 'default' }, status: 'complete' })).toEqual({ state: 'none' });
});

// Council round 1 D4 on PR 326. Named mutant NOTREGULARUNSAID: drop the notRegular line in treeStatusOf.
test('treeStatusOf: notRegular is said when non-zero, and only then', () => {
  const t = { source: 'working-tree', files: 1, bytes: 6, scope: 'all' };
  expect(treeStatusOf({ tree: { ...t, notRegular: 1 } })).toEqual({ state: 'copied', ...t, notRegular: 1 });
  expect(treeStatusOf({ tree: t })).toEqual({ state: 'copied', ...t });
  expect('notRegular' in treeStatusOf({ tree: { ...t, notRegular: 0 } })).toBe(false);
});

// Council round 1 D1 on PR 326.
test("checkFailedReason names the error's type and code, never its message", () => {
  const eacces = Object.assign(new Error("EACCES: permission denied, scandir '/repo/secret'"), { code: 'EACCES' });
  expect(checkFailedReason(eacces)).toBe('the check before the copy failed (Error, code EACCES)');
  expect(checkFailedReason(eacces)).not.toContain('/repo');
  expect(checkFailedReason(new Error('first\nsecond'))).toBe('the check before the copy failed (Error)');
  expect(checkFailedReason(Object.assign(new Error('odd'), { code: 'not a code' }))).toBe('the check before the copy failed (Error)');
  expect(checkFailedReason(undefined)).toBe('the check before the copy failed (unknown error)');
  expect(checkFailedReason(Object.assign(new TypeError('x'), { code: 'ERR_INVALID_ARG_TYPE' }))).toBe('the check before the copy failed (TypeError, code ERR_INVALID_ARG_TYPE)');
  expect(checkFailedReason('boom')).toBe('the check before the copy failed (a thrown string)');
  expect(checkFailedReason({ code: 'EPERM' })).toBe('the check before the copy failed (unnamed error, code EPERM)');
  expect(checkFailedReason(Object.assign(new Error('x'), { name: 'bad name /p' }))).toBe('the check before the copy failed (unnamed error)');
});

// #307 follow-ups Task 7, fix round 1 (M5): the namer is called inside catches that must not throw (TREESTEPTHROWS).
// Named mutant "NAMERTHROWS": drop the try around the reads in errorTypeAndCode; reddens this test.
test('errorTypeAndCode never throws: a throwing getter or a revoked Proxy is an unknown error', () => {
  const { errorTypeAndCode } = require('../../src/council/tree-outcome');
  const boom = () => { throw new Error('/repo/secret'); };
  const { proxy, revoke } = Proxy.revocable({}, {});
  revoke();
  for (const odd of [Object.defineProperty(new Error('x'), 'name', { get: boom }), Object.defineProperty(new Error('x'), 'code', { get: boom }), proxy]) {
    expect(() => errorTypeAndCode(odd)).not.toThrow();
    expect(errorTypeAndCode(odd)).toBe('unknown error');
  }
});

test('skipRecord drops the copy folder, either separator, and keeps a temp root or repository folder', () => {
  for (const copy of ['/tmp/amicus-tree-abc123/src/a.js', ['C:', 'Temp', 'amicus-tree-abc123', 'src', 'a.js'].join(BS)]) {
    const a = skipRecord(`write failed (${copy}) twice`).reason;
    expect(a).not.toContain('amicus-tree-'); // COPYPATHRECORDED
    expect(a).toBe("write failed (the copy's folder) twice");
  }
  expect(skipRecord(`write failed (${POSIX_COPY})`).reason).toBe("write failed (/home/John the copy's folder)");
  expect(skipRecord(`write failed (${WIN_COPY})`).reason).toBe(`write failed (C:${BS}Users${BS}John the copy's folder)`);
  // Council round 1 A4 on PR 326: a space does not end a path, so a second path after ` and ` goes with the first.
  expect(skipRecord(['cannot write C:', 'x', 'amicus-tree-abc123', 'src', 'a.js'].join(BS) + ' and /x/amicus-tree-abc123/src/b.js').reason)
    .toBe("cannot write the copy's folder");
  const keep = `cannot create the snapshot folder under /home/John Smith/tmp (${['C:', 'Users', 'John Smith', 'Temp', 'repo'].join(BS)} holds .git)`;
  expect(skipRecord(keep).reason).toBe(keep);
});

// Council round 1 A4 on PR 326 (tree-outcome.js :: withoutCopyFolder). Named mutant PATHENDSATSPACE: end the path at
// whitespace again; the "space after" rows redden.
describe('the copy folder is replaced through the end of its path', () => {
  test.each([
    ['a space before the copy folder: the temp-root prefix stays', `write failed at ${POSIX_COPY}`, "write failed at /home/John the copy's folder"],
    ['a space after it, in a file name: no fragment survives', 'write failed at /tmp/amicus-tree-abc123/src/my notes.md', "write failed at the copy's folder"],
    ['the same, Windows separators, a fragment after a space and a quote bound',
      `open '${['C:', 'Temp', 'amicus-tree-abc123', 'my file.js'].join(BS)}' failed`, "open 'the copy's folder' failed"],
    ['two paths split by "; "', 'cannot write /tmp/amicus-tree-a1/x y.js; cannot write /tmp/amicus-tree-a1/z w.js', "cannot write the copy's folder; cannot write the copy's folder"],
    ['two paths split by ", "', '(EPERM, rename /t/amicus-tree-a1/a b.js, /t/amicus-tree-a1/c d.js)', "(EPERM, rename the copy's folder, the copy's folder)"],
    ['a closing bracket ends a path', 'files [/t/amicus-tree-a1/a b.js] left', "files [the copy's folder] left"],
    ['a line break ends a path', 'at /t/amicus-tree-a1/a b.js\nthen stopped', "at the copy's folder then stopped"],
    ['a folder named in prose, with no separator before it: only that word', 'a folder named amicus-tree-demo was found in the repository',
      "a folder named the copy's folder was found in the repository"],
    // 4.19.0 release council round 2 B1/D6. Named mutant TAILEATSBRACKET (tree-outcome.js :: withoutCopyFolder: drop the
    // backtick and the brackets from rule 2's tail class again): the closing bracket or backtick is eaten and these redden.
    ['a bracketed folder name in prose: both brackets stay', 'the folder [amicus-tree-demo] is unusable', "the folder [the copy's folder] is unusable"],
    ['a backticked folder name in prose: both backticks stay', 'the folder `amicus-tree-demo` is unusable', "the folder `the copy's folder` is unusable"],
  ])('%s', (_n, said, want) => {
    const got = skipRecord(said).reason;
    expect(got).toBe(want);
    expect(got).not.toContain('amicus-tree-');
  });
});

test('skipRecord is one line of at most 400 characters without the Error: lead', () => {
  expect(skipRecord('Error: a\nb')).toEqual({ reason: 'a b' });
  const long = skipRecord(`Error: ${'x'.repeat(900)}`);
  expect(long.reason.length).toBeLessThanOrEqual(400);
  expect(long.reason).not.toMatch(/^Error/);
  expect(long.reason).not.toContain('\n');
});
