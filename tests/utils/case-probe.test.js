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

describe('darwin through the MCP file door (agentPath)', () => {
  const os = require('os');
  const fs = require('fs');
  afterEach(() => { jest.restoreAllMocks(); });

  // As tests/mcp-cfix-minors.test.js runs on a Mac: the process is darwin, the injected model is this host's shape.
  test('with an injected filesystem the door makes no real call: the read root\'s case probe asks the injected one', () => {
    const root = tempRoot('case-probe-door-');
    const tmp = path.join(root, 'tmp');
    jest.spyOn(os, 'tmpdir').mockReturnValue(tmp);
    const { modelFs } = require('../helpers/model-fs');
    const P = path;
    const platform = process.platform === 'win32' ? 'win32' : 'linux';
    const m = modelFs(platform, { [P.parse(tmp).root]: 'dir', [tmp]: 'dir', [P.join(tmp, 'brief.md')]: { link: P.join(tmp, 'x.md') } });
    for (const d of P.relative(P.parse(tmp).root, tmp).split(P.sep).reduce((acc, c) => [...acc, P.join(acc.length ? acc[acc.length - 1] : P.parse(tmp).root, c)], [])) { m.set(d, 'dir'); }
    const spy = installFsTouchSpy(['case-probe-door-']);
    let r;
    try { r = asDarwin(() => require('../../src/mcp-path-door').agentPath(P.join(tmp, 'brief.md'), { label: 'briefingFile', deps: { fs: m.fs, platform, memo: null } })); } finally { spy.uninstall(); }
    expect(spy.touches).toEqual([]);
    expect(r.message).toMatch(/^briefingFile goes through a link \(brief\.md\)/);
  });

  // Production (no injection) on a Mac: the case rule's stat is intended, of the trusted read root only. Runs on darwin.
  (process.platform === 'darwin' ? test : test.skip)('on the real filesystem the only stat for the case rule is of the trusted read root, never of the agent\'s path', () => {
    const root = tempRoot('case-probe-real-');
    const tmp = path.join(root, 'trusted-tmp');
    fs.mkdirSync(tmp);
    fs.writeFileSync(path.join(tmp, 'agent-brief.md'), 'x');
    jest.spyOn(os, 'tmpdir').mockReturnValue(tmp);
    const stats = [];
    const real = fs.statSync;
    jest.spyOn(fs, 'statSync').mockImplementation((p, ...a) => { stats.push(String(p)); return real(p, ...a); });
    let r;
    try { r = require('../../src/mcp-path-door').agentPath(path.join(tmp, 'agent-brief.md'), { label: 'briefingFile' }); } finally { jest.restoreAllMocks(); }
    expect(r.ok).toBe(true);
    const swapped = (s) => s.replace(/[a-z]/gi, (ch) => (ch === ch.toLowerCase() ? ch.toUpperCase() : ch.toLowerCase()));
    const { canonicalProjectPath } = require('../../src/utils/project-path');
    const t = path.resolve(canonicalProjectPath(tmp));
    expect(stats.filter((s) => /agent-brief/i.test(s))).toEqual([]); // never the agent's path
    expect(stats.every((s) => [t, swapped(t)].includes(s))).toBe(true); // only the trusted root (and its case twin)
  });
});

test('darwin: home\'s check probes home\'s own folder at the project\'s depth, spelled from home, not from the project', () => {
  const os = require('os');
  const fs = require('fs');
  const root = tempRoot('case-probe-home-');
  const home = path.join(root, 'users', 'me');
  fs.mkdirSync(home, { recursive: true });
  jest.spyOn(os, 'homedir').mockReturnValue(home);
  const project = path.join(root, 'USERS'); // the folder that holds home, in another letter case
  const stats = [];
  const real = fs.statSync;
  jest.spyOn(fs, 'statSync').mockImplementation((p, ...a) => { stats.push(String(p)); return real(p, ...a); });
  try { asDarwin(() => require('../../src/mcp-path-door').mcpReadRoots({ project })); } finally { jest.restoreAllMocks(); }
  const spelledFromHome = allow().resolvedPath(path.join(root, 'users'));
  expect(stats).toContain(spelledFromHome);
  expect(stats).not.toContain(allow().resolvedPath(project)); // never the project's own spelling
});

test('the text rule compares a network candidate exactly off Windows and ignoring case on Windows, with no probe', () => {
  const spy = installFsTouchSpy(['']);
  let r;
  try {
    r = [allow().passesPathTextRule('/net/nas/team/x', ['/net/nas/Team'], 'darwin'),
      allow().passesPathTextRule('/net/nas/Team/x', ['/net/nas/Team'], 'darwin'),
      allow().passesPathTextRule('\\\\192.0.2.7\\SHARE\\x', ['\\\\192.0.2.7\\share'], 'win32')];
  } finally { spy.uninstall(); }
  expect({ r, touches: spy.touches }).toEqual({ r: [false, true, true], touches: [] });
});
