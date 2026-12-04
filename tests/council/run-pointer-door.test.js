'use strict';
/**
 * run-state.js :: writePointer (council/run-pointer.js), on the launch path of a council run, writes the
 * pointer only through the sessions dir's door (session-manager.js :: resolveSessionsPath): below the
 * PHYSICAL sessions dir, following a link on the way only when its target passes the text gate, and
 * never through a link below it. Driven through the function on a REAL temp tree; no run is launched.
 * Links point at LOCAL decoy directories under the OS temp dir; a decoy that stands in for a network
 * target is judged as one by the text gate only (helpers/hostile-tree.js :: markRemote).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { tempRoot } = require('../helpers/temp-root'); // canonical temp roots (8.3 names expanded)
const { markRemote } = require('../helpers/hostile-tree');
const { installDecoySpy, snapshot } = require('../helpers/fs-decoy-spy');

const DIR_LINK = process.platform === 'win32' ? 'junction' : 'dir';
let root; let project; let decoy; let links;
beforeEach(() => {
  jest.resetModules();
  root = tempRoot('ptr-door-');
  project = path.join(root, 'proj');
  decoy = path.join(root, 'decoy');
  fs.mkdirSync(project);
  fs.mkdirSync(decoy);
  fs.writeFileSync(path.join(decoy, 'keep.txt'), 'decoy');
  links = [];
});
afterEach(() => {
  jest.restoreAllMocks();
  for (const l of links) { try { fs.unlinkSync(l); } catch { /* gone */ } } // links first
  fs.rmSync(root, { recursive: true, force: true });
});
const link = (at) => { fs.mkdirSync(path.dirname(at), { recursive: true }); fs.symlinkSync(decoy, at, DIR_LINK); links.push(at); };
const runState = () => require('../../src/council/run-state');
const runDir = () => path.join(project, 'council-r1');

describe('refused: nothing is created or written through the link', () => {
  test.each([
    ['.claude, a link to a network stand-in', () => link(path.join(project, '.claude')), true],
    ['the sessions dir, a link to a network stand-in', () => link(path.join(project, '.claude', 'amicus_sessions')), true],
    ['the pointer, a link inside the sessions dir', () => link(path.join(project, '.claude', 'amicus_sessions', 'council-r1.json')), false],
  ])('%s', (_label, plant, remote) => {
    plant();
    if (remote) { markRemote([decoy]); }
    const before = snapshot(decoy);
    const spy = installDecoySpy([decoy]);
    let threw = null;
    try { runState().writePointer(project, 'r1', runDir()); } catch (e) { threw = e.message; } finally { spy.uninstall(); }
    expect(threw).toMatch(/link/);
    expect(spy.touches).toEqual([]);
    expect(snapshot(decoy)).toEqual(before);
  });

  test.each([['../x'], ['a/b'], [''], ['x.'], [`x${String.fromCharCode(1)}`]])('a run id %p that is not one is refused, nothing created', (id) => {
    expect(() => runState().writePointer(project, id, runDir())).toThrow(/Invalid run ID/);
    expect(fs.readdirSync(project)).toEqual([]);
  });
});

describe('accepted (controls)', () => {
  test('a fresh project: the sessions dir is created and the pointer written in it', () => {
    const p = runState().writePointer(project, 'r1', runDir());
    expect(p).toBe(path.join(project, '.claude', 'amicus_sessions', 'council-r1.json'));
    expect(runState().readPointer(project, 'r1')).toEqual({ runId: 'r1', runDir: runDir() });
  });

  test('a .claude linked to a LOCAL directory inside the project: the pointer is written below the physical sessions dir', () => {
    const inner = path.join(project, 'kept-claude');
    fs.mkdirSync(inner, { recursive: true });
    fs.symlinkSync(inner, path.join(project, '.claude'), DIR_LINK); links.push(path.join(project, '.claude'));
    const p = runState().writePointer(project, 'council-r1', runDir());
    expect(p).toBe(path.join(inner, 'amicus_sessions', 'council-r1.json'));
    expect(JSON.parse(fs.readFileSync(p, 'utf-8'))).toEqual({ runId: 'r1', runDir: runDir() });
    expect(runState().readPointer(project, 'r1')).toEqual({ runId: 'r1', runDir: runDir() });
  });

  test('a second write replaces the pointer', () => {
    runState().writePointer(project, 'r1', runDir());
    runState().writePointer(project, 'r1', path.join(project, 'other'));
    expect(runState().readPointer(project, 'r1').runDir).toBe(path.join(project, 'other'));
  });
});
