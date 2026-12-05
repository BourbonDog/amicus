'use strict';
/**
 * isPathInside (src/project-root-allowlist.js) learns on darwin whether a volume folds letter case by
 * stat'ing a folder. That folder is the TRUSTED side of the comparison: a path an agent picked is never
 * stat'ed for it, the text rule stats nothing at all, and an injected filesystem (tests) is the one probed.
 * `platform: 'darwin'` runs the macOS branch on every host; the touch spy records every real fs call.
 */
const path = require('path');
const { installFsTouchSpy } = require('../helpers/fs-touch-spy');
const { tempRoot } = require('../helpers/temp-root');

const allow = () => require('../../src/project-root-allowlist');

test('darwin: the probe stats the folder the caller names as trusted, not the agent\'s path', () => {
  const root = tempRoot('case-probe-');
  const home = path.join(root, 'home');
  const agentDir = path.join(root, 'agent-picked-decoy');
  const spy = installFsTouchSpy(['agent-picked-decoy']);
  let inside;
  try { inside = allow().isPathInside(home, agentDir, { probe: home, platform: 'darwin' }); } finally { spy.uninstall(); }
  expect(spy.touches).toEqual([]);
  expect(inside).toBe(false);
  // Without a named probe the parent is probed (the roots' case): the agent's folder would be stat'ed.
  const spy2 = installFsTouchSpy(['agent-picked-decoy']);
  try { allow().isPathInside(home, agentDir, { platform: 'darwin' }); } finally { spy2.uninstall(); }
  expect(spy2.touches.length).toBeGreaterThan(0);
});

test('darwin: the text rule for a network candidate makes no filesystem call', () => {
  const spy = installFsTouchSpy(['']); // every path
  let r;
  try { r = allow().passesPathTextRule('\\\\192.0.2.7\\share\\x', [], 'darwin'); } finally { spy.uninstall(); }
  expect({ value: r, touches: spy.touches }).toEqual({ value: false, touches: [] });
});

test('darwin: with an injected filesystem the probe asks it, never the real one', () => {
  const statSync = jest.fn(() => ({ ino: 1, dev: 1 }));
  const spy = installFsTouchSpy(['amicus-model-probe']);
  let inside;
  try {
    inside = allow().isPathInside(path.resolve('/amicus-model-probe/a/b'), path.resolve('/amicus-model-probe/a'), { fs: { statSync }, platform: 'darwin' });
  } finally { spy.uninstall(); }
  expect(spy.touches).toEqual([]);
  expect(statSync).toHaveBeenCalled();
  expect(inside).toBe(true);
});

test('darwin: an injected filesystem without statSync takes the default volume\'s rule (folds case)', () => {
  expect(allow().isPathInside(path.resolve('/amicus-model-probe/A/b'), path.resolve('/amicus-model-probe/a'), { fs: {}, platform: 'darwin' })).toBe(true);
  expect(allow().isPathInside(path.resolve('/amicus-model-probe/A/b'), path.resolve('/amicus-model-probe/a'), { fs: {}, platform: 'linux' })).toBe(false);
});

/** Run `fn` with process.platform answering 'darwin' (foldsCase reads it at call time); restored after. */
function asDarwin(fn) {
  const desc = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { ...desc, value: 'darwin' });
  try { return fn(); } finally { Object.defineProperty(process, 'platform', desc); }
}

test('darwin: the read roots for an agent\'s project stat home and the sources, never the project', () => {
  const root = tempRoot('case-probe-roots-');
  const agentDir = path.join(root, 'agent-picked-project');
  const { mcpReadRoots } = require('../../src/mcp-path-door');
  const spy = installFsTouchSpy(['agent-picked-project']);
  try { asDarwin(() => mcpReadRoots({ project: agentDir })); } finally { spy.uninstall(); }
  expect(spy.touches).toEqual([]);
});

test('darwin: containingRoot and insideAllowedRoot probe the injected filesystem, never the real one', () => {
  const model = { realpathSync: (p) => p }; // no statSync: the default volume's rule
  const spy = installFsTouchSpy(['amicus-model-roots']);
  let r; let inside;
  try {
    asDarwin(() => {
      r = allow().containingRoot(path.resolve('/amicus-model-roots/p/x'), [], [path.resolve('/amicus-model-roots/p')], { fs: model });
      inside = allow().insideAllowedRoot(path.resolve('/amicus-model-roots/p/x'), [], { fs: model }, [path.resolve('/amicus-model-roots/p')]);
    });
  } finally { spy.uninstall(); }
  expect(spy.touches).toEqual([]);
  expect(r).toBe(require('../../src/utils/project-path').canonicalProjectPath(path.resolve('/amicus-model-roots/p')));
  expect(inside).toBe(true);
});
