'use strict';
// B-IO-1: sessions-index.json must never hold a relative project path.
//
// `AMICUS_PROJECT_DIR=./proj` reached recordSession as './proj' (project-path.js ::
// canonicalProjectPath never resolves), and `amicus doctor --fix` then judged the row against ITS
// cwd. Task 1 covers the write side (this describe); Task 2 appends the prune side.
//
// Seam choice: the write side resolves with path.resolve, which reads process.cwd(), so a
// jest.spyOn(process, 'cwd') moves it without the process-wide, worker-unsafe process.chdir.
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  recordSession, lookupSessionProject, readIndex, isAbsoluteProjectPath,
} = require('../src/utils/session-index');
const { canonicalProjectPath } = require('../src/utils/project-path');

/** Run fn with process.cwd() reporting `dir`; always restored. */
function withCwd(dir, fn) {
  const spy = jest.spyOn(process, 'cwd').mockReturnValue(dir);
  try { return fn(); } finally { spy.mockRestore(); }
}

describe('session-index: a relative project is recorded absolute (B-IO-1, write side)', () => {
  let configDir;
  let prevConfigDir;
  const cwdA = path.join(os.tmpdir(), 'amicus-idxrel-cwd-a');
  const cwdB = path.join(os.tmpdir(), 'amicus-idxrel-cwd-b');

  beforeEach(() => {
    configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amicus-idxrel-'));
    prevConfigDir = process.env.AMICUS_CONFIG_DIR;
    process.env.AMICUS_CONFIG_DIR = configDir;
  });

  afterEach(() => {
    if (prevConfigDir === undefined) { delete process.env.AMICUS_CONFIG_DIR; }
    else { process.env.AMICUS_CONFIG_DIR = prevConfigDir; }
    fs.rmSync(configDir, { recursive: true, force: true });
  });

  test.each(['./proj', 'proj', '.', '../x'])(
    'a relative project %j is stored as the cwd-resolved canonical path',
    (rel) => {
      withCwd(cwdA, () => {
        recordSession('rel-task', rel);
        const stored = lookupSessionProject('rel-task');
        expect(stored).toBe(canonicalProjectPath(path.resolve(cwdA, rel)));
        expect(stored).not.toBe(rel);
        expect(isAbsoluteProjectPath(stored)).toBe(true);
      });
    },
  );

  test('the same relative spelling from two cwds yields two different absolute rows', () => {
    withCwd(cwdA, () => recordSession('from-a', './proj'));
    withCwd(cwdB, () => recordSession('from-b', './proj'));
    const index = readIndex();
    expect(index['from-a']).toBe(canonicalProjectPath(path.resolve(cwdA, 'proj')));
    expect(index['from-b']).toBe(canonicalProjectPath(path.resolve(cwdB, 'proj')));
    expect(index['from-a']).not.toBe(index['from-b']);
    expect(isAbsoluteProjectPath(index['from-a'])).toBe(true);
    expect(isAbsoluteProjectPath(index['from-b'])).toBe(true);
  });

  test('a drive-relative project (C:proj) is stored absolute on every platform', () => {
    withCwd(cwdA, () => {
      recordSession('drive-rel', 'C:proj');
      expect(isAbsoluteProjectPath(lookupSessionProject('drive-rel'))).toBe(true);
    });
  });

  // Preservation pins (GREEN at base): an already-absolute spelling must be stored exactly as
  // before, on every platform, so no existing row's meaning or the existing tests change.
  test.each([
    ['c:\\Users\\me\\projA\\', 'C:/Users/me/projA'],
    ['//srv/share/p', '//srv/share/p'],
    ['\\\\srv\\share\\p', '//srv/share/p'],
    ['/home/me/projA', '/home/me/projA'],
  ])('an absolute project %j is stored unchanged by resolution: %j', (input, expected) => {
    withCwd(cwdA, () => {
      recordSession('abs-task', input);
      expect(lookupSessionProject('abs-task')).toBe(expected);
    });
  });

  test.each(['', undefined])('an empty project %j records nothing', (empty) => {
    recordSession('empty-task', empty);
    expect(readIndex()).toEqual({});
  });
});

describe('session-index :: isAbsoluteProjectPath', () => {
  test.each([
    'C:/x', 'c:\\x', '//srv/share/p', '\\\\srv\\share\\p', '/home/me/projA', '/proj/a',
  ])('%j is absolute', (p) => { expect(isAbsoluteProjectPath(p)).toBe(true); });

  test.each([
    '', './proj', 'proj', '.', '..', 'a/b', 'C:proj', 'C:', undefined, null, 5, {},
  ])('%j is not absolute', (p) => { expect(isAbsoluteProjectPath(p)).toBe(false); });
});
