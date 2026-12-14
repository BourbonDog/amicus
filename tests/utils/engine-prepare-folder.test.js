// tests/utils/engine-prepare-folder.test.js
'use strict';

/**
 * src/utils/engine-prepare-folder.js: the engine's config folders, the readiness check (the engine's own
 * skip test), the npm arguments, one npm run and the stop of npm's process tree. No test reads or writes
 * the real home folder or the real engine folder: env, homedir and every folder are temp folders, and npm
 * is never started (commandFor, spawn and killTree are injected; process.kill is mocked).
 */
const EventEmitter = require('events');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ef = require('../../src/utils/engine-prepare-folder');
const { system32Exe, shellLine } = require('../../src/utils/program-path');

const V = '1.18.15';
// H3 (council round 2): npm's own settings are pinned on its command line, which outranks the environment.
const ARGS = ['install', '--no-workspaces', '--ignore-scripts', '--no-audit', '--no-fund',
  '--fetch-timeout=30000', '--fetch-retries=1',
  '--no-dry-run', '--no-package-lock-only', '--package-lock', '--no-global', '--save',
  '--location=user']; // J3: npm_config_location=global sets `global` itself, past --no-global; no package spec (E2); no --prefix (R-E6)
const STILL_NOT_PREPARED = (dir) => `npm finished but ${dir} is still not prepared (the plugin package is not in its lock file or its node_modules)`;
const NOT_STARTED = 'npm could not be started from its installed location';
/** A character below 0x20, or 0x7f (Review Focus 4). */
const hasControl = (s) => [...s].some((c) => c.codePointAt(0) < 0x20 || c.codePointAt(0) === 0x7f);

let tmp;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-prepare-folder-')); });
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  fs.rmSync(tmp, { recursive: true, force: true });
});

/** What npm leaves of the plugin itself: its own package.json under node_modules (H3). */
function writePlugin(dir) {
  fs.mkdirSync(path.join(dir, 'node_modules', '@opencode-ai', 'plugin'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'node_modules', '@opencode-ai', 'plugin', 'package.json'), JSON.stringify({ name: '@opencode-ai/plugin', version: V }));
}

/** The folder npm leaves (Task 1's measured shape), with overrides for one file at a time. */
function writeFolder(dir, { pkg, lockDeps, nodeModules = true, plugin = true } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  if (nodeModules) { fs.mkdirSync(path.join(dir, 'node_modules'), { recursive: true }); }
  if (nodeModules && plugin) { writePlugin(dir); }
  if (pkg !== null) {
    fs.writeFileSync(path.join(dir, 'package.json'), typeof pkg === 'string' ? pkg : JSON.stringify(pkg || { dependencies: { '@opencode-ai/plugin': V } }));
  }
  if (lockDeps !== null) {
    const lock = { name: 'opencode', lockfileVersion: 3, requires: true, packages: { '': { dependencies: lockDeps || { '@opencode-ai/plugin': V } } } };
    fs.writeFileSync(path.join(dir, 'package-lock.json'), JSON.stringify(lock));
  }
  return dir;
}

describe('engineFolders', () => {
  const homeWith = (legacy) => {
    const home = path.join(tmp, 'home');
    fs.mkdirSync(home);
    if (legacy === 'folder') { fs.mkdirSync(path.join(home, '.opencode')); }
    if (legacy === 'file') { fs.writeFileSync(path.join(home, '.opencode'), ''); }
    return home;
  };

  test('the global folder (XDG_CONFIG_HOME), then ~/.opencode, then OPENCODE_CONFIG_DIR, in that order', () => {
    const home = homeWith('folder');
    const xdg = path.join(tmp, 'xdg');
    const custom = path.join(tmp, 'custom');
    const env = { XDG_CONFIG_HOME: xdg, OPENCODE_CONFIG_DIR: custom };
    expect(ef.engineFolders({ env, homedir: () => home })).toEqual([
      path.join(xdg, 'opencode'), path.join(home, '.opencode'), custom,
    ]);
  });

  test('without XDG_CONFIG_HOME the global folder is ~/.config/opencode', () => {
    const home = homeWith(null);
    expect(ef.engineFolders({ env: {}, homedir: () => home })).toEqual([path.join(home, '.config', 'opencode')]);
  });

  test('~/.opencode is listed only when it exists as a folder', () => {
    const absent = homeWith(null);
    expect(ef.engineFolders({ env: {}, homedir: () => absent })).not.toContain(path.join(absent, '.opencode'));
    fs.rmSync(absent, { recursive: true });
    const file = homeWith('file');
    expect(ef.engineFolders({ env: {}, homedir: () => file })).toEqual([path.join(file, '.config', 'opencode')]);
  });

  test('every folder is absolute, and an empty OPENCODE_CONFIG_DIR adds nothing', () => {
    const home = homeWith(null);
    const out = ef.engineFolders({ env: { OPENCODE_CONFIG_DIR: '' }, homedir: () => home });
    expect(out).toHaveLength(1);
    expect(out.every((f) => path.isAbsolute(f))).toBe(true);
  });

  test('a duplicate by resolved path is removed (case-insensitively on win32)', () => {
    const home = homeWith(null);
    const global = path.join(home, '.config', 'opencode');
    const same = path.join(home, '.config', 'x', '..', 'opencode');
    expect(ef.engineFolders({ env: { OPENCODE_CONFIG_DIR: same }, homedir: () => home })).toEqual([global]);
    const otherCase = global.toUpperCase();
    const out = ef.engineFolders({ env: { OPENCODE_CONFIG_DIR: otherCase }, homedir: () => home });
    expect(out).toEqual(process.platform === 'win32' ? [global] : [global, otherCase]);
  });
});

describe('isFolderPrepared', () => {
  test('true for the folder npm leaves (Task 1 shape)', () => {
    expect(ef.isFolderPrepared(writeFolder(path.join(tmp, 'oc')))).toBe(true);
  });

  test('false without node_modules', () => {
    expect(ef.isFolderPrepared(writeFolder(path.join(tmp, 'oc'), { nodeModules: false }))).toBe(false);
  });

  test("false when package.json names a dependency (a user's my-plugin) that the lock root lacks", () => {
    const dir = writeFolder(path.join(tmp, 'oc'), { pkg: { dependencies: { '@opencode-ai/plugin': V, 'my-plugin': '1.0.0' } } });
    expect(ef.isFolderPrepared(dir)).toBe(false);
  });

  test('true when the lock lists the plugin at a different version (names only)', () => {
    const dir = writeFolder(path.join(tmp, 'oc'), { lockDeps: { '@opencode-ai/plugin': '1.0.0' } });
    expect(ef.isFolderPrepared(dir)).toBe(true);
  });

  test('no package.json counts as {} plus the plugin: the lock must list the plugin', () => {
    expect(ef.isFolderPrepared(writeFolder(path.join(tmp, 'a'), { pkg: null }))).toBe(true);
    expect(ef.isFolderPrepared(writeFolder(path.join(tmp, 'b'), { pkg: null, lockDeps: { other: '1.0.0' } }))).toBe(false);
  });

  test('a package.json without the plugin still needs the plugin in the lock', () => {
    const dir = writeFolder(path.join(tmp, 'oc'), { pkg: { dependencies: { 'my-plugin': '1.0.0' } }, lockDeps: { 'my-plugin': '1.0.0' } });
    expect(ef.isFolderPrepared(dir)).toBe(false);
  });

  test('false, with no throw, for invalid JSON or a missing lock or folder', () => {
    const badPkg = writeFolder(path.join(tmp, 'p'), { pkg: '{ not json' });
    const badLock = writeFolder(path.join(tmp, 'l'), { lockDeps: null });
    fs.writeFileSync(path.join(badLock, 'package-lock.json'), '{"packages":');
    const noLock = writeFolder(path.join(tmp, 'n'), { lockDeps: null });
    for (const dir of [badPkg, badLock, noLock, path.join(tmp, 'absent')]) {
      expect(() => ef.isFolderPrepared(dir)).not.toThrow();
      expect(ef.isFolderPrepared(dir)).toBe(false);
    }
  });
});

describe('isFolderWritable', () => {
  const winTest = process.platform === 'win32' ? test : test.skip;
  const posixNonRootTest = process.platform !== 'win32' && process.getuid && process.getuid() !== 0 ? test : test.skip;

  test('a writable folder: true, and the probe file is gone afterwards', () => {
    const dir = path.join(tmp, 'oc');
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'opencode.json'), '{}');
    expect(ef.isFolderWritable(dir)).toBe(true);
    expect(fs.readdirSync(dir)).toEqual(['opencode.json']);
  });

  test('a missing folder that can be created: true, and it is created (as npm and the engine would)', () => {
    const dir = path.join(tmp, 'xdg', 'opencode');
    expect(ef.isFolderWritable(dir)).toBe(true);
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  test('a missing folder that cannot be created (under a file): false, no throw', () => {
    const file = path.join(tmp, 'a-file');
    fs.writeFileSync(file, '');
    expect(ef.isFolderWritable(path.join(file, 'opencode'))).toBe(false);
  });

  test('a folder that refuses the probe write is not writable, whatever accessSync says (Windows ACLs)', () => {
    const dir = path.join(tmp, 'oc');
    const denied = Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' });
    const model = { ...fs, accessSync: () => {}, writeFileSync: jest.fn(() => { throw denied; }) };
    expect(ef.isFolderWritable(dir, { fs: model })).toBe(false);
    expect(model.writeFileSync).toHaveBeenCalledWith(expect.stringContaining(path.join(dir, '.amicus-write-probe-')), '', { flag: 'wx' });
  });

  winTest('Windows only: a deny-write ACL, which accessSync(W_OK) does not see, makes it false', () => {
    const dir = path.join(tmp, 'denied');
    fs.mkdirSync(dir);
    const icacls = (args) => execFileSync(system32Exe('icacls'), [dir, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    icacls(['/deny', '*S-1-1-0:(WD,AD)']);
    try {
      expect(() => fs.accessSync(dir, fs.constants.W_OK)).not.toThrow();
      expect(ef.isFolderWritable(dir)).toBe(false);
    } finally {
      icacls(['/remove:d', '*S-1-1-0']);
    }
  });

  posixNonRootTest('POSIX (not root): a folder without write permission is false', () => {
    const dir = path.join(tmp, 'ro');
    fs.mkdirSync(dir, { mode: 0o555 });
    try {
      expect(ef.isFolderWritable(dir)).toBe(false);
    } finally {
      fs.chmodSync(dir, 0o755);
    }
  });
});

/**
 * H7 (council round 2): the read-only callers (engine-prepare.js :: isEngineReady, the plain doctor row) never
 * create a folder. A missing folder counts as writable without being made (the engine creates its own); only an
 * existing folder is probed. Every write goes through the injected fs, whose writes are spies.
 */
describe('isFolderWritableWithoutCreating', () => {
  const watched = () => ({ ...fs, mkdirSync: jest.fn(), writeFileSync: jest.fn(), rmSync: jest.fn() });
  const untouched = (model) => { for (const m of ['mkdirSync', 'writeFileSync', 'rmSync']) { expect([m, model[m].mock.calls]).toEqual([m, []]); } };

  test('a missing folder under an existing folder: true, and nothing is made or written', () => {
    const dir = path.join(tmp, 'xdg', 'opencode');
    const model = watched();
    expect(ef.isFolderWritableWithoutCreating(dir, { fs: model })).toBe(true);
    untouched(model);
    expect(fs.existsSync(path.join(tmp, 'xdg'))).toBe(false);
  });

  test('a missing folder that cannot be made (a file is in its path): false, and nothing is made or written', () => {
    const file = path.join(tmp, 'a-file');
    fs.writeFileSync(file, '');
    const model = watched();
    expect(ef.isFolderWritableWithoutCreating(path.join(file, 'x', 'opencode'), { fs: model })).toBe(false);
    untouched(model);
  });

  test('a file where the folder should be: false, with no probe', () => {
    const file = path.join(tmp, 'opencode');
    fs.writeFileSync(file, '');
    const model = watched();
    expect(ef.isFolderWritableWithoutCreating(file, { fs: model })).toBe(false);
    untouched(model);
  });

  test('an existing folder is probed, as isFolderWritable probes it', () => {
    const dir = path.join(tmp, 'oc');
    fs.mkdirSync(dir);
    expect(ef.isFolderWritableWithoutCreating(dir)).toBe(true);
    expect(fs.readdirSync(dir)).toEqual([]);
    const denied = Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' });
    const model = { ...fs, writeFileSync: jest.fn(() => { throw denied; }) };
    expect(ef.isFolderWritableWithoutCreating(dir, { fs: model })).toBe(false);
    expect(model.writeFileSync).toHaveBeenCalledWith(expect.stringContaining(path.join(dir, '.amicus-write-probe-')), '', { flag: 'wx' });
  });

  test('a folder whose state cannot be read (not ENOENT): false, never a throw', () => {
    const model = { ...watched(), statSync: () => { throw Object.assign(new Error('EACCES'), { code: 'EACCES' }); } };
    expect(ef.isFolderWritableWithoutCreating(path.join(tmp, 'oc'), { fs: model })).toBe(false);
    untouched(model);
  });
});

describe('NPM_ARGS', () => {
  test('is the exact argument list', () => {
    expect(ef.NPM_ARGS(V)).toEqual(ARGS);
  });

  test('NPM_ARGS has no package spec and no --save-exact, and keeps --save', () => {
    const args = ef.NPM_ARGS('1.19.0-beta.2');
    expect(args.some((a) => a.startsWith('@opencode-ai/plugin'))).toBe(false);
    expect(args).not.toContain('--save-exact');
    expect(args).toContain('--save');
    expect(args.filter((a) => a !== '--save-exact')).toEqual(ARGS);
  });

  // R-E6: `--prefix` sets npm's global prefix too, and npm 10 on Windows (its global folder is that prefix) then installs
  // the folder into itself on an install with no package spec (10.9.11: exit 1, "Cannot read properties of undefined
  // (reading 'spec')"). npm's folder is its working folder; --no-workspaces keeps it from moving up to a workspace root.
  // The workspace-root behaviour itself is tested against a real npm: tests/engine-prepare-save-types.integration.test.js.
  test('NPM_ARGS names no --prefix, and has --no-workspaces', () => {
    const args = ef.NPM_ARGS(V);
    expect(args.filter((a) => /^--prefix\b/.test(a))).toEqual([]);
    expect(args).toContain('--no-workspaces');
  });

  test('NPM_ARGS still refuses a version that is not a plain release or prerelease number', () => {
    expect(() => ef.NPM_ARGS('1.18.15; rm')).toThrow(/not an engine version/);
    expect(() => ef.NPM_ARGS('latest')).toThrow(/not an engine version/);
  });

  // H3: npm.cmd runs through a shell line, which takes only fixed words (program-path.js :: shellLine).
  test('every word is a fixed word, so npm.cmd can still be started with them', () => {
    for (const word of ef.NPM_ARGS(V)) { expect([word, shellLine('C:\\nodejs\\npm.cmd', [word])]).not.toEqual([word, null]); }
    expect(shellLine('C:\\nodejs\\npm.cmd', ef.NPM_ARGS(V))).not.toBeNull();
  });

  test.each(['1.18.15; rm', '1.18', '', 'latest', '1.18.15 --global', undefined])('throws on %j', (v) => {
    expect(() => ef.NPM_ARGS(v)).toThrow();
  });
});

/** A child npm: closes with `code` after writing `stderr` (in chunks), unless `close` is false. */
function fakeChild({ code = 0, sig = null, stderr = [], close = true, pid = 4242 } = {}) {
  const child = new EventEmitter();
  child.pid = pid;
  child.stderr = new EventEmitter();
  if (close) {
    process.nextTick(() => {
      for (const chunk of [].concat(stderr)) { child.stderr.emit('data', Buffer.from(chunk)); }
      child.emit('close', code, sig);
    });
  }
  return child;
}

function rig(child, over = {}) {
  const calls = [];
  const deps = {
    commandFor: jest.fn((_name, args) => ({ command: '/opt/node/bin/npm', args, shell: false })),
    // the fake npm leaves the plugin's own package.json (H3), in a temp folder only
    spawn: jest.fn((cmd, args, opts) => { calls.push({ cmd, args, opts }); if (opts.cwd.startsWith(tmp)) { writePlugin(opts.cwd); } return child; }),
    killTree: jest.fn(),
    // the fake npm writes nothing: the check after exit 0 (council F3) is told the folder is prepared
    isFolderPrepared: jest.fn(() => true),
    ...over,
  };
  return { deps, calls };
}

/** Run `fn` with process.platform reading `platform` (restored before returning). */
function asPlatform(platform, fn) {
  const real = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { ...real, value: platform });
  try { return fn(); } finally { Object.defineProperty(process, 'platform', real); }
}

describe('runNpmInstall', () => {
  test('spawns the command program-path builds, with the engine folder as cwd, npm stdout never piped, and the given env', async () => {
    const dir = path.join(tmp, 'opencode');
    const env = { PATH: '/opt/node/bin', npm_config_cache: path.join(tmp, 'cache') };
    const { deps, calls } = rig(fakeChild());
    const r = await ef.runNpmInstall(dir, { version: V, env, deps });
    expect(r.ok).toBe(true);
    expect(typeof r.ms).toBe('number');
    expect(deps.commandFor).toHaveBeenCalledWith('npm', ARGS);
    expect(calls).toHaveLength(1);
    expect(calls[0].cmd).toBe('/opt/node/bin/npm');
    expect(calls[0].args).toEqual(ARGS);
    expect(calls[0].opts).toEqual({
      cwd: dir, env, stdio: ['ignore', 'ignore', 'pipe'], shell: false, windowsHide: true, detached: false,
    });
    expect(calls[0].opts.env).not.toBe(env); // a copy (R12): the caller's object is never handed on or changed
    expect(fs.statSync(dir).isDirectory()).toBe(true); // made before npm starts
  });

  test('runNpmInstall declares the plugin in package.json before npm starts', async () => {
    const dir = path.join(tmp, 'oc');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'x', devDependencies: { '@opencode-ai/plugin': '^1.0.0' } }));
    let seen = null;
    const { deps, calls } = rig(fakeChild());
    const inner = deps.spawn;
    deps.spawn = jest.fn((cmd, args, opts) => { seen = JSON.parse(fs.readFileSync(path.join(opts.cwd, 'package.json'), 'utf8')); return inner(cmd, args, opts); });
    expect((await ef.runNpmInstall(dir, { version: V, deps })).ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(seen.dependencies['@opencode-ai/plugin']).toBe(V);
    expect(seen.devDependencies['@opencode-ai/plugin']).toBeUndefined();
  });

  test('runNpmInstall: a package.json declarePlugin refuses starts no npm and returns its cause', async () => {
    const dir = path.join(tmp, 'oc');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'package.json'), '{');
    const { deps, calls } = rig(fakeChild());
    const r = await ef.runNpmInstall(dir, { version: V, deps });
    expect(calls).toHaveLength(0);
    // refused (ruling R-E7b): engine-prepare.js :: fail says REFUSED, as the engine's own installer fails on it too
    expect(r).toEqual({ ok: false, ms: expect.any(Number), cause: expect.stringContaining('is not valid JSON'), refused: true });
    expect(r.cause).toContain(path.join(dir, 'package.json'));
  });

  // B-ENG-10 (a): the unfinished-preparation marker (engine-prepare-marker.js) is in the folder from just before npm
  // starts until a verified success. Every other end leaves it, so the next run reads the folder as unfinished.
  const { MARKER_FILE } = require('../../src/utils/engine-prepare-marker');
  const marked = (d) => fs.existsSync(path.join(d, MARKER_FILE));

  test('the marker exists while npm runs', async () => {
    const dir = path.join(tmp, 'oc');
    let seen = null;
    const { deps } = rig(fakeChild());
    const inner = deps.spawn;
    deps.spawn = jest.fn((cmd, args, opts) => { seen = { marked: marked(opts.cwd), pkg: fs.existsSync(path.join(opts.cwd, 'package.json')) }; return inner(cmd, args, opts); });
    expect((await ef.runNpmInstall(dir, { version: V, deps })).ok).toBe(true);
    expect(seen).toEqual({ marked: true, pkg: true });
  });

  test('a verified success removes the marker', async () => {
    const dir = path.join(tmp, 'oc');
    const child = fakeChild();
    // the real check (isFolderPrepared and the plugin's own package.json): this npm leaves the whole prepared folder
    const { deps } = rig(child, { isFolderPrepared: undefined, spawn: jest.fn((_c, _a, opts) => { writeFolder(opts.cwd); return child; }) });
    expect(await ef.runNpmInstall(dir, { version: V, deps })).toEqual({ ok: true, ms: expect.any(Number) });
    expect(deps.spawn).toHaveBeenCalledTimes(1);
    expect(marked(dir)).toBe(false);
  });

  test.each([
    ['exit code 1', (dir) => ef.runNpmInstall(dir, { version: V, deps: rig(fakeChild({ code: 1 })).deps }),
      () => ({ cause: 'npm exited with code 1' })],
    ['exit 0 but the folder not prepared', (dir) => ef.runNpmInstall(dir, { version: V, deps: rig(fakeChild(), { isFolderPrepared: undefined }).deps }),
      (dir) => ({ cause: STILL_NOT_PREPARED(dir) })],
    ['npm interrupted (Ctrl+C)', (dir) => ef.runNpmInstall(dir, { version: V, deps: rig(fakeChild({ code: null, sig: 'SIGINT' })).deps }),
      () => ({ stopped: true })],
    ['the time limit', (dir) => {
      jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
      let t = 1000;
      const pending = ef.runNpmInstall(dir, { version: V, deps: rig(fakeChild({ close: false }), { now: () => t }).deps });
      t += 300001;
      jest.advanceTimersByTime(1000);
      return pending;
    }, () => ({ timedOut: true })],
    ['an abort', (dir) => {
      const ac = new AbortController();
      const pending = ef.runNpmInstall(dir, { version: V, signal: ac.signal, deps: rig(fakeChild({ close: false })).deps });
      ac.abort();
      return pending;
    }, () => ({ stopped: true, cause: 'the preparation was stopped' })],
  ])('each unsuccessful end leaves the marker: %s', async (_end, run, expected) => {
    const dir = path.join(tmp, 'oc');
    const r = await run(dir);
    expect(r).toMatchObject({ ok: false, ...expected(dir) });
    expect(marked(dir)).toBe(true);
  });

  test('npm closing after the preparation was stopped leaves the marker (by then it may be a successor\'s)', async () => {
    const dir = path.join(tmp, 'oc');
    const child = fakeChild({ close: false });
    const { deps } = rig(child); // its spawn leaves the plugin and its check says prepared: a late success would verify
    const ac = new AbortController();
    const pending = ef.runNpmInstall(dir, { version: V, signal: ac.signal, deps });
    ac.abort();
    expect(await pending).toMatchObject({ ok: false, stopped: true });
    child.emit('close', 0, null); // a kill that did not take: npm finishes after the stop was reported
    expect(deps.isFolderPrepared).not.toHaveBeenCalled();
    expect(marked(dir)).toBe(true);
  });

  test('a failed mark starts no npm and returns the marker cause', async () => {
    const dir = path.join(tmp, 'oc');
    const denied = Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
    const model = { ...fs, writeFileSync: (p, ...rest) => { if (p === path.join(dir, MARKER_FILE)) { throw denied; } return fs.writeFileSync(p, ...rest); } };
    const { deps, calls } = rig(fakeChild(), { fs: model });
    const r = await ef.runNpmInstall(dir, { version: V, deps });
    expect(r).toEqual({ ok: false, ms: expect.any(Number), cause: `the folder ${dir} could not be marked as being prepared (EACCES)` });
    expect(calls).toHaveLength(0);
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).dependencies['@opencode-ai/plugin']).toBe(V); // declared first
  });

  test('a package.json declarePlugin refuses leaves no marker (the mark comes after the declaration)', async () => {
    const dir = path.join(tmp, 'oc');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'package.json'), '{');
    const { deps, calls } = rig(fakeChild());
    expect((await ef.runNpmInstall(dir, { version: V, deps })).ok).toBe(false);
    expect(calls).toHaveLength(0);
    expect(marked(dir)).toBe(false);
  });

  test('a verified success whose marker cannot be removed is still ok, with a debug log only', async () => {
    const dir = path.join(tmp, 'oc');
    const busy = Object.assign(new Error('EBUSY: resource busy'), { code: 'EBUSY' });
    const refuse = (real) => (p, ...rest) => { if (p === path.join(dir, MARKER_FILE)) { throw busy; } return real(p, ...rest); };
    const model = { ...fs, rmSync: refuse(fs.rmSync), unlinkSync: refuse(fs.unlinkSync) };
    const debug = jest.spyOn(require('../../src/utils/logger').logger, 'debug').mockImplementation(() => {});
    const r = await ef.runNpmInstall(dir, { version: V, deps: rig(fakeChild(), { fs: model }).deps });
    expect(r).toEqual({ ok: true, ms: expect.any(Number) });
    expect(debug).toHaveBeenCalledWith(expect.stringContaining('marker'), { folder: dir });
    expect(marked(dir)).toBe(true);
  });

  // Council F2: npm is never started detached, on any platform. In its own process group (POSIX detached) a
  // terminal's Ctrl+C never reached it: it kept installing after amicus died, and the next run read the lock as
  // stale and started a second npm in the same folder.
  test.each(['linux', 'darwin', 'win32'])('npm is started in amicus\'s own process group on %s (detached: false)', async (platform) => {
    const { deps, calls } = rig(fakeChild());
    const pending = asPlatform(platform, () => ef.runNpmInstall(path.join(tmp, 'oc'), { version: V, deps }));
    expect((await pending).ok).toBe(true);
    expect(calls[0].opts.detached).toBe(false);
  });

  // Council F3: exit 0 alone is not trusted. An inherited setting (npm_config_dry_run=true, for one) exits 0
  // and writes nothing; the folder is checked with the engine's own test.
  test('exit 0 with the folder still unprepared: not ok, with the exact cause (the real check by default)', async () => {
    const dir = path.join(tmp, 'oc');
    const { deps } = rig(fakeChild(), { isFolderPrepared: undefined });
    const r = await ef.runNpmInstall(dir, { version: V, deps });
    expect(r).toEqual({ ok: false, ms: expect.any(Number), cause: STILL_NOT_PREPARED(dir) });
  });

  // H3: a lock-only run (npm_config_package_lock_only=true, say) writes a lock that lists the plugin, so the folder
  // passes isFolderPrepared, with no plugin files at all. Exit 0 then also needs the plugin's own package.json.
  test('exit 0 with the lock listing the plugin but no plugin package.json under node_modules: not ok, the same cause', async () => {
    const dir = writeFolder(path.join(tmp, 'oc'), { plugin: false });
    expect(ef.isFolderPrepared(dir)).toBe(true); // the engine's skip test passes: it must not change (H3)
    const child = fakeChild();
    const { deps } = rig(child, { isFolderPrepared: undefined, spawn: jest.fn(() => child) }); // this npm leaves nothing
    expect(await ef.runNpmInstall(dir, { version: V, deps })).toEqual({ ok: false, ms: expect.any(Number), cause: STILL_NOT_PREPARED(dir) });
    writePlugin(dir);
    const again = fakeChild();
    expect(await ef.runNpmInstall(dir, { version: V, deps: rig(again, { isFolderPrepared: undefined, spawn: jest.fn(() => again) }).deps }))
      .toEqual({ ok: true, ms: expect.any(Number) });
  });

  test('exit 0 with the folder prepared: ok (the real check by default), and the check is of that folder', async () => {
    const dir = path.join(tmp, 'oc');
    const child = fakeChild();
    const { deps } = rig(child, { isFolderPrepared: undefined });
    const pending = ef.runNpmInstall(dir, { version: V, deps });
    writeFolder(dir); // what npm leaves, written before the fake npm closes (next tick)
    expect(await pending).toEqual({ ok: true, ms: expect.any(Number) });
    const injected = rig(fakeChild(), { isFolderPrepared: jest.fn(() => true) });
    await ef.runNpmInstall(dir, { version: V, deps: injected.deps });
    expect(injected.deps.isFolderPrepared).toHaveBeenCalledWith(dir, { fs: undefined });
  });

  // Follow-up G1: npm ended by a stop signal or a console interrupt (a terminal's Ctrl+C reaches it now that it is not
  // detached) is STOPPED, as an abort is: the result says so, and prepareEngine records no failure for it.
  test.each([
    ['SIGINT (POSIX)', null, 'SIGINT'],
    ['SIGTERM (POSIX)', null, 'SIGTERM'],
    ['SIGHUP (POSIX)', null, 'SIGHUP'],
    ['SIGBREAK', null, 'SIGBREAK'],
    ['exit 130 (npm caught SIGINT)', 130, null],
    ['0xC000013A (Windows console Ctrl+C)', 3221225786, null],
    ['0xC000013A, signed', -1073741510, null],
  ])('npm ended by %s: stopped, not failed', async (_what, code, sig) => {
    const { deps } = rig(fakeChild({ code, sig }));
    const r = await ef.runNpmInstall(path.join(tmp, 'oc'), { version: V, deps });
    expect(r).toEqual({ ok: false, stopped: true, ms: expect.any(Number), cause: `npm was interrupted (${sig || code})` });
    expect(deps.isFolderPrepared).not.toHaveBeenCalled();
  });

  // r1 B1: any other signal is not a stop. An npm the OOM killer ends (SIGKILL), or one that crashes (SIGSEGV, SIGABRT),
  // failed: the result is an ordinary failure (prepareEngine records it and says FAILED), and its cause names the signal.
  test.each(['SIGKILL', 'SIGSEGV', 'SIGABRT'])('npm ended on %s: failed, not stopped, and the cause names the signal', async (sig) => {
    const { deps } = rig(fakeChild({ code: null, sig }));
    const r = await ef.runNpmInstall(path.join(tmp, 'oc'), { version: V, deps });
    expect(r).toEqual({ ok: false, ms: expect.any(Number), cause: `npm ended on signal ${sig}` });
    expect(deps.isFolderPrepared).not.toHaveBeenCalled();
    const said = rig(fakeChild({ code: null, sig, stderr: 'npm http fetch GET 200 https://registry.npmjs.org/x\n' }));
    const withLine = await ef.runNpmInstall(path.join(tmp, 'oc2'), { version: V, deps: said.deps });
    expect(withLine.cause).toBe(`npm ended on signal ${sig}: npm http fetch GET 200 https://registry.npmjs.org/x`);
  });

  // R6: `timedOut` marks the time limit's kill only, so engine-prepare.js :: prepareFolder can tell it from other failures
  test('an ordinary failure, and the time limit (our own kill), are not "stopped"; only the time limit is "timedOut"', async () => {
    const failed = await ef.runNpmInstall(path.join(tmp, 'a'), { version: V, deps: rig(fakeChild({ code: 1 })).deps });
    expect(failed.stopped).toBeUndefined();
    expect(failed.timedOut).toBeUndefined();
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
    let t = 1000;
    const { deps } = rig(fakeChild({ close: false, pid: 779 }), { now: () => t });
    const pending = ef.runNpmInstall(path.join(tmp, 'b'), { version: V, deps });
    t += 300001;
    jest.advanceTimersByTime(1000);
    const r = await pending;
    expect(deps.killTree).toHaveBeenCalledWith(779);
    expect(r).toEqual({ ok: false, ms: 300001, cause: 'npm did not finish within 300 s', timedOut: true });
    expect(r.stopped).toBeUndefined();
  });

  test('a non-zero exit is the exit cause; the folder is not checked', async () => {
    const { deps } = rig(fakeChild({ code: 1 }));
    const r = await ef.runNpmInstall(path.join(tmp, 'oc'), { version: V, deps });
    expect(r.cause).toBe('npm exited with code 1');
    expect(deps.isFolderPrepared).not.toHaveBeenCalled();
  });

  // R12: npm exec / npm run / npx put the user's .npmrc `allow-scripts` into a child's environment as
  // npm_config_allow_scripts, and npm 11.16 refuses it for a project-scoped install (EALLOWSCRIPTS: measured
  // exit 1 in 0.85 s under `npm exec`). The MCP server runs under `npx -y amicus@latest`.
  test('npm_config_allow_scripts in any case or spelling never reaches npm; every other key does; the caller\'s env is untouched', async () => {
    const env = {
      PATH: '/opt/node/bin', npm_config_cache: '/c', npm_config_ignore_scripts: 'true', npm_config_allow_scripts_extra: 'kept',
      npm_config_allow_scripts: 'a', NPM_CONFIG_ALLOW_SCRIPTS: 'b', 'npm_config_allow-scripts': 'c', Npm_Config_Allow_Scripts: 'd',
    };
    const before = { ...env };
    const { deps, calls } = rig(fakeChild());
    const r = await ef.runNpmInstall(path.join(tmp, 'oc'), { version: V, env, deps });
    expect(r.ok).toBe(true);
    expect(calls[0].opts.env).toEqual({
      PATH: '/opt/node/bin', npm_config_cache: '/c', npm_config_ignore_scripts: 'true', npm_config_allow_scripts_extra: 'kept',
    });
    expect(env).toEqual(before);
  });

  // K3 (council round 3): inherited save-type settings put the plugin outside `dependencies` (the readiness check then
  // fails after a "successful" npm), and inherited workspace settings make npm fail (ENOWORKSPACES) or install elsewhere.
  const DROPPED = ['allow_scripts', 'save_dev', 'save_optional', 'save_peer', 'save_bundle', 'workspace', 'workspaces', 'include_workspace_root'];
  /** Every spelling npm reads for one setting: any case, `-` or `_` between its words. */
  const spellings = (name) => {
    const dashed = name.replace(/_/g, '-');
    return [`npm_config_${name}`, `NPM_CONFIG_${name.toUpperCase()}`, `npm_config_${dashed}`, `Npm_Config_${dashed.toUpperCase()}`,
      `npm_config_${name.split('_').map((w, i) => (i % 2 ? w.toUpperCase() : w)).join('-')}`];
  };
  const KEPT = {
    PATH: '/opt/node/bin', npm_config_cache: '/c', npm_config_save: 'true', npm_config_save_exact: 'true', npm_config_save_prod: 'true',
    npm_config_save_dev_extra: 'kept', npm_config_workspace_root: 'kept', npm_config_include: 'dev', npm_config_workspaces_update: 'kept',
    npm_config_userconfig: '/u/.npmrc', save_dev: 'kept', NPM_SAVE_DEV: 'kept',
  };

  test('npmEnv drops every save-type and workspace setting in every spelling, keeps every other key, and never changes its input', () => {
    const { npmEnv } = require('../../src/utils/engine-prepare-npm');
    const env = { ...KEPT };
    for (const name of DROPPED) { for (const key of spellings(name)) { env[key] = 'true'; } }
    const before = { ...env };
    expect(npmEnv(env)).toEqual(KEPT);
    expect(env).toEqual(before);
  });

  test.each(DROPPED)('npm_config_%s never reaches npm through runNpmInstall', async (name) => {
    const env = { ...KEPT, ...Object.fromEntries(spellings(name).map((k) => [k, 'foo'])) };
    const { deps, calls } = rig(fakeChild());
    expect((await ef.runNpmInstall(path.join(tmp, 'oc'), { version: V, env, deps })).ok).toBe(true);
    expect(calls[0].opts.env).toEqual(KEPT);
  });

  // L1 (pre-merge): no save-type word is pinned. npm's exclusive-config check ignores the value, so any explicit
  // save-dev / save-optional / save-peer line in a .npmrc (even `=false`) conflicts with --save-prod and fails the
  // install (exit 1); the --no-save-X words conflict with each other. npmEnv removes the inherited environment route.
  test('NPM_ARGS pins no save type (--save-prod, --save-dev, --save-optional, --save-peer, --save-bundle or a --no- form)', () => {
    expect(ef.NPM_ARGS(V).filter((a) => /^--(?:no-)?save-(?:prod|dev|optional|peer|bundle)\b/.test(a))).toEqual([]);
  });

  test('commandFor returning null: the exact "could not be started" cause, and nothing spawned', async () => {
    const { deps } = rig(fakeChild(), { commandFor: jest.fn(() => null) });
    const r = await ef.runNpmInstall(path.join(tmp, 'oc'), { version: V, deps });
    expect(r).toEqual({ ok: false, ms: expect.any(Number), cause: NOT_STARTED });
    expect(deps.spawn).not.toHaveBeenCalled();
  });

  test('a spawn that throws or emits error: the same cause, never a throw', async () => {
    const thrower = rig(null, { spawn: jest.fn(() => { throw Object.assign(new Error('EINVAL'), { code: 'EINVAL' }); }) });
    expect((await ef.runNpmInstall(path.join(tmp, 'a'), { version: V, deps: thrower.deps })).cause).toBe(NOT_STARTED);
    const child = new EventEmitter();
    child.stderr = new EventEmitter();
    process.nextTick(() => child.emit('error', Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' })));
    expect((await ef.runNpmInstall(path.join(tmp, 'b'), { version: V, deps: rig(child).deps })).cause).toBe(NOT_STARTED);
  });

  test('exit code 1 with ANSI and control characters on stderr: one clean line', async () => {
    const { deps } = rig(fakeChild({ code: 1, stderr: '\u001b[31mnpm ERR! network\u0007 ETIMEDOUT\n' }));
    const r = await ef.runNpmInstall(path.join(tmp, 'oc'), { version: V, deps });
    expect(r).toEqual({ ok: false, ms: expect.any(Number), cause: 'npm exited with code 1: npm ERR! network ETIMEDOUT' });
  });

  test('the cause quotes the LAST non-empty stderr line', async () => {
    const { deps } = rig(fakeChild({ code: 1, stderr: ['npm ERR! code E404\nnpm ERR! 404 Not', ' Found\n\n\u001b[0m\n'] }));
    const r = await ef.runNpmInstall(path.join(tmp, 'oc'), { version: V, deps });
    expect(r.cause).toBe('npm exited with code 1: npm ERR! 404 Not Found');
  });

  // R12: npm's closing "A complete log of this run can be found in" line names a log file, never the cause.
  const ALLOW = 'npm error --allow-scripts is not allowed in project-scoped installs. Add the entries to the "allowScripts" field in package.json, or to .npmrc, instead.';
  test.each([
    ['npm 10+ (one line)', `npm error code EALLOWSCRIPTS\n${ALLOW}\nnpm error A complete log of this run can be found in: C:\\x\\debug-0.log\n`, ALLOW],
    ['npm 10+ in colour', `npm error code EALLOWSCRIPTS\n${ALLOW}\n\u001b[31mnpm\u001b[39m \u001b[31merror\u001b[39m A complete log of this run can be found in: C:\\x\\debug-0.log\n`, ALLOW],
    ['npm 7-9 (two lines)', 'npm ERR! code E404\nnpm ERR! 404 Not Found - GET https://registry.example/x\n\nnpm ERR! A complete log of this run can be found in:\nnpm ERR!     /home/u/.npm/_logs/2020-01-01-debug.log\n',
      'npm ERR! 404 Not Found - GET https://registry.example/x'],
  ])("npm's log trailer is skipped: %s", async (_form, stderr, line) => {
    const { deps } = rig(fakeChild({ code: 1, stderr }));
    const r = await ef.runNpmInstall(path.join(tmp, 'oc'), { version: V, deps });
    expect(r.cause).toBe(`npm exited with code 1: ${line}`);
  });

  test('a stderr that is only the trailer still gives it as the cause (never an empty one)', async () => {
    const trailer = 'npm error A complete log of this run can be found in: C:\\x\\debug-0.log';
    const { deps } = rig(fakeChild({ code: 1, stderr: `${trailer}\n` }));
    const r = await ef.runNpmInstall(path.join(tmp, 'oc'), { version: V, deps });
    expect(r.cause).toBe(`npm exited with code 1: ${trailer}`);
  });

  test('a 5 MB stderr gives a cause of at most 230 characters, with no control character', async () => {
    const mb = `npm ERR! ${'x\u0001\u007f'.repeat(349525)}`;
    const { deps } = rig(fakeChild({ code: 1, stderr: [mb, mb, mb, mb, mb] }));
    const r = await ef.runNpmInstall(path.join(tmp, 'oc'), { version: V, deps });
    expect(r.cause.startsWith('npm exited with code 1: ')).toBe(true);
    expect(r.cause.length).toBeLessThanOrEqual(230);
    expect(hasControl(r.cause)).toBe(false);
    expect(hasControl('a\u0007b')).toBe(true); // the check itself sees one
  });

  test('a clock past timeoutMs stops npm and its children and gives the "did not finish" cause', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
    let t = 1000;
    const child = fakeChild({ close: false, pid: 777 });
    const { deps } = rig(child, { now: () => t });
    const pending = ef.runNpmInstall(path.join(tmp, 'oc'), { version: V, deps });
    t += 299999;
    jest.advanceTimersByTime(1000);
    expect(deps.killTree).not.toHaveBeenCalled();
    t += 2;
    jest.advanceTimersByTime(1000);
    const r = await pending;
    expect(deps.killTree).toHaveBeenCalledWith(777);
    expect(r).toEqual({ ok: false, ms: 300001, cause: 'npm did not finish within 300 s', timedOut: true });
  });

  test('an aborted signal stops npm and its children', async () => {
    const child = fakeChild({ close: false, pid: 778 });
    const { deps } = rig(child);
    const ac = new AbortController();
    const pending = ef.runNpmInstall(path.join(tmp, 'oc'), { version: V, signal: ac.signal, deps });
    ac.abort();
    const r = await pending;
    expect(deps.killTree).toHaveBeenCalledWith(778);
    expect(r.ok).toBe(false);
    expect(r.cause).toBe('the preparation was stopped');
    expect(r.stopped).toBe(true);
    expect(r.timedOut).toBeUndefined();
  });

  test('a folder named "with space é" is the working folder and never an argument (Review Focus 1)', async () => {
    const dir = path.join(tmp, 'with space é');
    const { deps, calls } = rig(fakeChild());
    const r = await ef.runNpmInstall(dir, { version: V, deps });
    expect(r.ok).toBe(true);
    expect(calls[0].opts.cwd).toBe(dir);
    const words = [...deps.commandFor.mock.calls[0][1], ...calls[0].args, calls[0].cmd];
    expect(words.filter((w) => w.includes('with space') || w.includes(tmp))).toEqual([]);
  });

  test('a folder that cannot be made or written: the exact cause, and nothing spawned', async () => {
    const file = path.join(tmp, 'a-file');
    fs.writeFileSync(file, '');
    const dir = path.join(file, 'opencode');
    const { deps } = rig(fakeChild());
    const r = await ef.runNpmInstall(dir, { version: V, deps });
    expect(r).toEqual({ ok: false, ms: expect.any(Number), cause: `the folder ${dir} cannot be written` });
    expect(deps.spawn).not.toHaveBeenCalled();
  });

  // Final review M5: cmd.exe cannot use a \\server\share working folder; it silently runs in %SystemRoot%,
  // where npm would install instead of in the folder. So npm through a shell never starts in one.
  test.each([
    '\\\\server\\share\\opencode',
    '//server/share/opencode',
  ])('a network-share folder (%s) with npm run through a shell: the exact cause, and nothing spawned', async (dir) => {
    const { deps } = rig(fakeChild(), {
      isFolderWritable: jest.fn(() => true),
      commandFor: jest.fn(() => ({ command: 'C:\\Program Files\\nodejs\\npm.cmd install', args: [], shell: true })),
    });
    const r = await ef.runNpmInstall(dir, { version: V, deps });
    expect(r).toEqual({ ok: false, ms: expect.any(Number), cause: `npm cannot run in the network-share folder ${dir} on Windows` });
    expect(deps.spawn).not.toHaveBeenCalled();
  });

  test('a network-share folder with npm started directly (no shell) still runs npm', async () => {
    const dir = '\\\\server\\share\\opencode';
    const pluginFile = path.join(dir, 'node_modules', '@opencode-ai', 'plugin', 'package.json');
    const shareFs = {
      statSync: jest.fn((p) => { if (p === pluginFile) { return { isFile: () => true }; } throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); }),
      readFileSync: jest.fn(() => JSON.stringify({ dependencies: { '@opencode-ai/plugin': V } })), // already declared: declarePlugin writes nothing
      writeFileSync: jest.fn(), // the unfinished-preparation marker (B-ENG-10 (a))
      rmSync: jest.fn(), // ...removed after the verified success
    };
    const { deps, calls } = rig(fakeChild(), { isFolderWritable: jest.fn(() => true), fs: shareFs }); // no real network path is read
    const r = await ef.runNpmInstall(dir, { version: V, deps });
    expect(r.ok).toBe(true);
    expect(calls[0].opts.cwd).toBe(dir);
    expect(shareFs.writeFileSync).toHaveBeenCalledWith(path.join(dir, '.amicus-prepare-unfinished'), expect.any(String));
  });

  test('an invalid version: no npm, no throw', async () => {
    const { deps } = rig(fakeChild());
    const r = await ef.runNpmInstall(path.join(tmp, 'oc'), { version: '1.18.15; rm', deps });
    expect(r.ok).toBe(false);
    expect(deps.spawn).not.toHaveBeenCalled();
  });
});

describe('killTree', () => {
  test('win32: taskkill /pid <pid> /T /F from System32 by its absolute path, run to completion (spawnSync, at most 5 s)', () => {
    // No real taskkill may start, whatever path the code takes.
    const cp = require('child_process');
    const real = [jest.spyOn(cp, 'spawn').mockImplementation(() => new EventEmitter()), jest.spyOn(cp, 'spawnSync').mockImplementation(() => ({}))];
    const spawnSync = jest.fn(() => ({ status: 0 }));
    ef.killTree(4242, { platform: 'win32', spawnSync });
    expect(spawnSync).toHaveBeenCalledWith(system32Exe('taskkill'), ['/pid', '4242', '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 5000 });
    for (const r of real) { expect(r).not.toHaveBeenCalled(); }
  });

  test('win32: a taskkill that cannot be started never throws', () => {
    expect(() => ef.killTree(4242, { platform: 'win32', spawnSync: () => { throw new Error('ENOENT'); } })).not.toThrow();
  });

  // Council F2: npm is not started detached, so it has no process group of its own: SIGKILL goes to its pid.
  // Under --ignore-scripts npm starts no lifecycle children.
  test.each(['linux', 'darwin'])("%s: SIGKILL to npm's own pid, never to a group (-pid)", (platform) => {
    const kill = jest.spyOn(process, 'kill').mockImplementation(() => true);
    ef.killTree(4242, { platform });
    expect(kill).toHaveBeenCalledWith(4242, 'SIGKILL');
    expect(kill).not.toHaveBeenCalledWith(-4242, expect.anything());
    expect(kill).toHaveBeenCalledTimes(1);
  });

  test.each([undefined, 0, 1, -7, process.pid])('a pid that may not be signalled (%j): nothing is started or sent', (pid) => {
    const kill = jest.spyOn(process, 'kill').mockImplementation(() => true);
    const spawnSync = jest.fn();
    ef.killTree(pid, { platform: 'win32', spawnSync });
    ef.killTree(pid, { platform: 'linux' });
    expect(spawnSync).not.toHaveBeenCalled();
    expect(kill).not.toHaveBeenCalled();
  });
});
