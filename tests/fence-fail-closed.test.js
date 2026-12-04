'use strict';
/**
 * Fail closed (src/utils/fence-resolver.js) when the REAL `fs` module lacks a function the resolver
 * uses, as about twenty test files' partial mocks once did (they now complete their mocks with
 * tests/helpers/fs-mock-complete.js). The resolver calls the real fs through wrappers looked up at call
 * time (resolveFenceFs), so a missing function throws a TypeError inside the walk, and the walk turns
 * that into a refusal. Each row drops one function (a getter on the mocked module); the paths are fake
 * local ones, or a real temp tree with LOCAL links only.
 */
const mockDropped = new Set();
jest.mock('fs', () => {
  const real = jest.requireActual('fs');
  const out = { ...real };
  for (const k of ['lstatSync', 'readdirSync', 'readlinkSync', 'realpathSync']) {
    Object.defineProperty(out, k, { enumerable: true, configurable: true, get: () => (mockDropped.has(k) ? undefined : real[k]) });
  }
  return out;
});
const fs = require('fs');
const os = require('os');
const path = require('path');
const { tempRoot } = require('./helpers/temp-root'); // canonical temp roots (8.3 names expanded)
const { getSessionDir, sessionsPathRefusal, resolveSessionsPath } = require('../src/session-manager');
const { fenceRunDir } = require('../src/utils/path-fence');

let root;
afterEach(() => {
  mockDropped.clear();
  if (root) { // links first, so the delete never recurses through one
    try { fs.unlinkSync(path.join(root, 'proj', '.claude')); } catch { /* none */ }
    fs.rmSync(root, { recursive: true, force: true }); root = null;
  }
});
function tree({ linkedClaude = false } = {}) {
  root = tempRoot('fail-closed-');
  const project = path.join(root, 'proj');
  fs.mkdirSync(path.join(project, 'council-r1'), { recursive: true });
  if (linkedClaude) {
    fs.mkdirSync(path.join(project, 'shared', 'amicus_sessions'), { recursive: true }); // inside the project (session-manager.js)
    fs.symlinkSync(path.join(project, 'shared'), path.join(project, '.claude'), process.platform === 'win32' ? 'junction' : 'dir');
  } else { fs.mkdirSync(path.join(project, '.claude', 'amicus_sessions'), { recursive: true }); }
  return project;
}

test('with lstatSync and readdirSync missing from fs, the walk\'s calls throw and the sessions path is refused, not passed', () => {
  mockDropped.add('lstatSync'); mockDropped.add('readdirSync');
  expect(sessionsPathRefusal('/fail-closed/proj', 'abc')).toMatch(/which amicus does not follow/);
  expect(() => getSessionDir('/fail-closed/proj', 'abc')).toThrow(/which amicus does not follow/);
});

test('with readlinkSync missing, a link on the way cannot be read and is refused; control: present, it is followed', () => {
  const project = tree({ linkedClaude: true });
  expect(resolveSessionsPath(project)).toMatchObject({ ok: true });
  mockDropped.add('readlinkSync');
  expect(resolveSessionsPath(project)).toMatchObject({ ok: false, message: expect.stringMatching(/which amicus does not follow/) });
});

test('with realpathSync missing, the run dir\'s door cannot place the trusted project and refuses; control: present, it passes', () => {
  const project = tree();
  expect(fenceRunDir(project, path.join(project, 'council-r1'))).toMatchObject({ ok: true });
  mockDropped.add('realpathSync');
  expect(fenceRunDir(project, path.join(project, 'council-r1'))).toMatchObject({ ok: false, reason: 'dir-unreadable' });
});
