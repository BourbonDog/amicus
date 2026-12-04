'use strict';
/**
 * `amicus resume` warns about files that changed since a session's last activity, reading
 * `filesRead` from the session's metadata.json, a file in the project tree. Each entry is joined to
 * the project and stat'ed, so an entry that climbs out of the project (`../../..`), or is absolute,
 * could reach any path, on macOS the /net automount map included. Each entry is now judged by its
 * TEXT first (utils/path-fence.js :: isInsideByText): only a relative path that stays inside the
 * project is looked at. Planted paths use TEST-NET-1 only; the fs spy refuses any call on them.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { tempRoot } = require('../helpers/temp-root'); // canonical temp roots (8.3 names expanded)
const { installFsTouchSpy } = require('../helpers/fs-touch-spy');
const { checkFileDrift } = require('../../src/sidecar/resume');

let project;
beforeEach(() => { project = tempRoot('resume-drift-'); });
afterEach(() => { fs.rmSync(project, { recursive: true, force: true }); });

test.each([
  ['a climb into the macOS automount map', '../../../../../../../../net/192.0.2.6/x'],
  ['a backslash climb', '..\\..\\..\\..\\..\\..\\192.0.2.6\\x'],
  ['a UNC path', '\\\\192.0.2.6\\share\\x'],
  ['a forward-slash UNC path', '//192.0.2.6/share/x'],
  ['an absolute POSIX path', '/192.0.2.6/abs'],
  ['an absolute drive path', 'C:\\192.0.2.6\\abs'],
  ['a drive-relative path', 'C:192.0.2.6'],
])('%s is never stat\'ed', (_label, entry) => {
  const spy = installFsTouchSpy(['192.0.2.6']);
  let drift;
  try { drift = checkFileDrift({ filesRead: [entry], createdAt: '2020-01-01T00:00:00.000Z' }, project); } finally { spy.uninstall(); }
  expect(spy.touches).toEqual([]);
  expect(drift.changedFiles).toEqual([]);
});

test('an ordinary relative file inside the project is still checked (unchanged)', () => {
  fs.mkdirSync(path.join(project, 'src'));
  fs.writeFileSync(path.join(project, 'src', 'a.js'), 'x');
  const drift = checkFileDrift({ filesRead: ['src/a.js', 'src/../src/a.js'], createdAt: '2020-01-01T00:00:00.000Z' }, project);
  expect(drift.changedFiles).toEqual(['src/a.js', 'src/../src/a.js']);
});
