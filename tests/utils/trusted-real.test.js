'use strict';
/**
 * The trusted project root's real path (src/utils/fence-resolver.js contract point 3: the only path that
 * may go through realpath). Node's JS fs.realpathSync keeps an 8.3 short name (`C:\PROGRA~1` stays so),
 * while every directory listing spells the long name, so a project opened through a short spelling (a cwd
 * or TEMP spelled `C:\Users\RUNNER~1\...`) had its runs, recorded with the long spelling, refused as
 * lying outside it. The trusted root now goes through fs.realpathSync.native, except where the native
 * answer is a network share for a root that was not opened as one (a mapped drive): there the root is
 * kept as the user opened it.
 *
 * The first two rows replace fs.realpathSync with stand-ins (no real call); the last needs a real 8.3
 * name and runs only on Windows with short names on (listed as skipped by name elsewhere).
 */
const fs = require('fs');
const path = require('path');
const { tempRoot, shortPath } = require('../helpers/temp-root');

/** Run fn with fs.realpathSync (and its .native) replaced by stand-ins. */
function withRealpath(js, native, fn) {
  const orig = fs.realpathSync;
  js.native = native;
  fs.realpathSync = js;
  try { return fn(); } finally { fs.realpathSync = orig; }
}

describe('the resolver\'s trusted-root realpath', () => {
  // Loaded BEFORE realpath is replaced: loading a module cold (jest's transform) calls realpath itself.
  let io;
  beforeEach(() => { jest.resetModules(); require('../../src/utils/trusted-real'); io = require('../../src/utils/fence-resolver').resolverOptions().io; });
  test('goes through fs.realpathSync.native (which expands an 8.3 short name)', () => {
    const js = jest.fn(() => { throw new Error('JS realpath used'); });
    const native = jest.fn(() => path.join(path.parse(process.cwd()).root, 'Long Name', 'proj'));
    const got = withRealpath(js, native, () => io.realpathSync('anything'));
    expect(got).toBe(path.join(path.parse(process.cwd()).root, 'Long Name', 'proj'));
    expect(native).toHaveBeenCalledTimes(1);
    expect(js).not.toHaveBeenCalled();
  });
  test('keeps the root as opened when the native answer is a share and the root was not one (a mapped drive)', () => {
    const js = jest.fn(() => 'Z:\\proj');
    const native = jest.fn(() => '\\\\192.0.2.9\\share\\proj'); // TEST-NET-1: a stand-in's answer, never a real call
    const got = withRealpath(js, native, () => io.realpathSync('Z:\\proj'));
    expect(got).toBe('Z:\\proj');
  });
});

const sp = (() => {
  if (process.platform !== 'win32') { return null; }
  const root = tempRoot('trusted-short-');
  const project = path.join(root, 'a-long-project-name');
  fs.mkdirSync(path.join(project, 'council-r1'), { recursive: true });
  const short = shortPath(project);
  if (!short) { fs.rmSync(root, { recursive: true, force: true }); return null; }
  return { root, project, short };
})();
afterAll(() => { if (sp) { fs.rmSync(sp.root, { recursive: true, force: true }); } });

// Needs a real 8.3 name: Windows with short-name creation on. Listed as skipped BY NAME elsewhere; the two rows
// above pin the mechanism on every platform.
(sp ? test : test.skip)('a project opened through its 8.3 spelling keeps a run recorded with the long spelling (real, Windows)', () => {
  const { fenceRunDir } = require('../../src/utils/path-fence');
  const r = fenceRunDir(sp.short, path.join(sp.project, 'council-r1'));
  expect(r).toMatchObject({ ok: true, realTarget: path.join(sp.project, 'council-r1') });
});
