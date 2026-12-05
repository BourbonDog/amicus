'use strict';
/**
 * The root gate (src/utils/path-fence.js :: passesRootGate): a run dir recorded in a FILE (a council
 * pointer) is judged by its text before any filesystem call. A Windows network or device root other
 * than the project's own is refused; on macOS a /net path is refused when the project is not under
 * /net. Every assertion here runs on every platform: the gate is pure string work, the platform is
 * injected where it matters, and the fs spy refuses (never forwards) any call on a planted path.
 * Only TEST-NET-1 (192.0.2.0/24, RFC 5737) addresses and placeholder names are used.
 */
const fs = require('fs');
const path = require('path');
const { tempRoot } = require('../helpers/temp-root'); // canonical temp roots (8.3 names expanded)
const { installFsTouchSpy } = require('../helpers/fs-touch-spy');
const { passesRootGate, fenceRunDir, containsOnDisk, isRunOwnRoot } = require('../../src/utils/path-fence');

const PROJECT = 'C:\\proj';
// [label, project, run dir]. Every one is refused, with no filesystem call.
const REFUSED = [
  ['a UNC path', PROJECT, '\\\\192.0.2.1\\share\\x'],
  ['a forward-slash UNC path', PROJECT, '//192.0.2.1/share/x'],
  ['a UNC path with mixed slashes (1)', PROJECT, '\\/192.0.2.1/share\\x'],
  ['a UNC path with mixed slashes (2)', PROJECT, '/\\192.0.2.1\\share/x'],
  ['a UNC path with a doubled separator', PROJECT, '\\\\192.0.2.1\\\\x'],
  ['a device-namespace UNC path (\\\\?\\UNC\\)', PROJECT, '\\\\?\\UNC\\192.0.2.1\\share\\x'],
  ['a device-namespace UNC path (\\\\.\\UNC\\)', PROJECT, '\\\\.\\UNC\\192.0.2.1\\share\\x'],
  ['a device-namespace drive path (\\\\?\\C:\\)', PROJECT, '\\\\?\\C:\\proj\\council-a1'],
  ['a device-namespace path with .. segments', PROJECT, '\\\\?\\C:\\..\\..\\192.0.2.1\\share'],
  ['a device pipe', PROJECT, '\\\\.\\pipe\\x'],
  ['a device name (\\\\.\\CON)', PROJECT, '\\\\.\\CON'],
  ['a host with a trailing dot', PROJECT, '\\\\192.0.2.1.\\share\\x'],
  ['a host with a trailing space', PROJECT, '\\\\192.0.2.1 \\share\\x'],
  ['an IPv6-literal host name', PROJECT, '\\\\fe80--1.ipv6-literal.net\\share\\x'],
  ['the local administrative share by name', PROJECT, '\\\\localhost\\c$\\proj\\council-a1'],
  ['the local administrative share by loopback address', PROJECT, '\\\\127.0.0.1\\c$\\proj\\council-a1'],
  ['a WebDAV-style host (@80)', PROJECT, '\\\\192.0.2.1@80\\share\\x'],
  ['a WebDAV-style host (@SSL)', PROJECT, '\\\\192.0.2.1@SSL\\share\\x'],
  ['another share on the project\'s own server', '\\\\nas\\team\\proj', '\\\\nas\\other\\council-a1'],
  ['another server under a project on a share', '\\\\nas\\team\\proj', '\\\\192.0.2.1\\team\\proj\\council-a1'],
  ['a non-ASCII case variant of the project\'s server (U+212A KELVIN SIGN)', '\\\\nask\\team\\proj', '\\\\nas\u212A\\team\\proj\\council-a1'],
  ['the project\'s server spelled with a trailing dot', '\\\\nas\\team\\proj', '\\\\nas.\\team\\proj\\council-a1'],
  ['a device-namespace UNC on another server', '\\\\?\\UNC\\nas\\team\\proj', '\\\\?\\UNC\\192.0.2.1\\team\\x'],
  ['a share run under a mapped-drive project (the accepted cost)', 'Z:\\proj', '\\\\nas\\team\\proj\\council-a1'],
  ['a double-slash path under a POSIX project', '/home/u/proj', '//192.0.2.1/share'],
];
// [label, project, run dir]. The gate lets each through to the realpath containment check.
const PASSED = [
  ['a nested local run dir', PROJECT, 'C:\\proj\\council-a1'],
  ['another drive (realpath containment decides)', PROJECT, 'D:\\x\\council-a1'],
  ['a mapped drive (realpath containment decides)', PROJECT, 'Z:\\proj\\council-a1'],
  ['a host-only UNC, which Node reads as a path on the current drive', PROJECT, '\\\\192.0.2.1'],
  ['an alternate data stream on a drive path', PROJECT, 'C:\\proj\\run:stream'],
  ['a device name inside a drive path', PROJECT, 'C:\\proj\\CON'],
  ['a relative path', PROJECT, 'council-a1'],
  ['a run under a project on a share (same root)', '\\\\nas\\team\\proj', '\\\\nas\\team\\proj\\council-a1'],
  ['an ASCII case variant of the project\'s share', '\\\\nas\\team\\proj', '\\\\NAS\\TEAM\\proj\\council-a1'],
  ['a project on a share spelled with forward slashes', '//nas/team/proj', '\\\\nas\\team\\proj\\council-a1'],
  ['a device-namespace UNC on the project\'s own share', '\\\\?\\UNC\\nas\\team\\proj', '\\\\?\\UNC\\nas\\team\\proj\\council-a1'],
  ['a mapped-drive run under a project on a share (realpath decides)', '\\\\nas\\team\\proj', 'Z:\\proj\\council-a1'],
  ['an ordinary POSIX run dir', '/home/u/proj', '/home/u/proj/council-a1'],
];

/** Run fn with EVERY filesystem call refused and recorded (the empty marker matches any path): pure code records none. */
function pure(fn) {
  const all = installFsTouchSpy(['']);
  try { return { value: fn(), touches: all.touches }; } finally { all.uninstall(); }
}

describe('passesRootGate: the text is judged before any filesystem call', () => {
  test.each(REFUSED)('refuses %s', (_label, project, runDir) => {
    expect(pure(() => passesRootGate(project, runDir))).toEqual({ value: false, touches: [] });
    expect(pure(() => fenceRunDir(project, runDir))).toEqual({ value: { ok: false, reason: 'escapes' }, touches: [] });
  });

  test.each(PASSED)('lets %s through to the containment check', (_label, project, runDir) => {
    expect(pure(() => passesRootGate(project, runDir))).toEqual({ value: true, touches: [] });
  });

  test('a path at the platform length limit is judged quickly and passes; one character more is refused (utils/path-length.js)', () => {
    const limit = require('../../src/utils/path-length').limitsFor(process.platform).path;
    const [head, sep] = process.platform === 'win32' ? ['C:\\', '\\'] : ['/', '/'];
    const long = `${head}${`a${sep}`.repeat(limit)}`.slice(0, limit - 1) + 'x';
    expect(long.length).toBe(limit);
    const t0 = Date.now();
    expect(passesRootGate(PROJECT, long)).toBe(true);
    expect(passesRootGate(PROJECT, `${long}x`)).toBe(false);
    expect(Date.now() - t0).toBeLessThan(500);
  });

  test.each([[12345], [{ a: 1 }], [['x']], [null], [undefined], [''], [true], [Buffer.from('C:\\proj\\x')]])(
    'refuses the non-string or empty value %p as unreadable (EINVAL)', (value) => {
      expect(pure(() => passesRootGate(PROJECT, value))).toEqual({ value: false, touches: [] });
      expect(pure(() => fenceRunDir(PROJECT, value))).toEqual({ value: { ok: false, reason: 'unreadable', code: 'EINVAL' }, touches: [] });
      expect(pure(() => containsOnDisk(PROJECT, value))).toEqual({ value: false, touches: [] });
    });
});

describe('the macOS /net rule (platform injected)', () => {
  const NET = [['/net/192.0.2.1/export'], ['/NET/192.0.2.1/x'], ['/./net/192.0.2.1/x'], ['/a/../net/192.0.2.1/x'], ['/net']];
  test.each(NET)('darwin refuses %s under a project that is not under /net', (runDir) => {
    expect(pure(() => passesRootGate('/Users/u/proj', runDir, 'darwin'))).toEqual({ value: false, touches: [] });
  });
  test.each(NET)('linux and win32 add nothing for %s (only the Windows-root rule applies there)', (runDir) => {
    expect(pure(() => passesRootGate('/Users/u/proj', runDir, 'linux'))).toEqual({ value: true, touches: [] });
    expect(pure(() => passesRootGate('/Users/u/proj', runDir, 'win32'))).toEqual({ value: true, touches: [] });
  });
  test('darwin keeps a run under a project that itself lives under /net', () => {
    expect(pure(() => passesRootGate('/net/192.0.2.1/proj', '/net/192.0.2.1/proj/council-a1', 'darwin'))).toEqual({ value: true, touches: [] });
  });
  // Per host, as the Windows rule compares roots: /net/<host> is the root key.
  test('darwin refuses a run under another /net host than the project\'s own', () => {
    expect(pure(() => passesRootGate('/net/192.0.2.1/proj', '/net/192.0.2.9/proj/council-a1', 'darwin'))).toEqual({ value: false, touches: [] });
    expect(pure(() => passesRootGate('/net/192.0.2.1/proj', '/net', 'darwin'))).toEqual({ value: false, touches: [] });
  });
  test('darwin keeps a run under the project\'s own /net host, in any ASCII case', () => {
    expect(pure(() => passesRootGate('/net/nas-a/proj', '/NET/NAS-A/proj/council-a1', 'darwin'))).toEqual({ value: true, touches: [] });
  });
  test('darwin does not mistake /network for /net', () => {
    expect(pure(() => passesRootGate('/Users/u/proj', '/network/x', 'darwin'))).toEqual({ value: true, touches: [] });
  });
});

describe('fenceRunDir: legitimate places keep working (injected realpath, no real share)', () => {
  // Windows paths, judged as Windows judges them on every host (`platform: 'win32'`): on POSIX a share or
  // drive spelling is only a relative file name.
  const REAL_P = path.win32.join('C:\\', 'amicus-fence-fake', 'proj');
  const REAL_R = path.win32.join(REAL_P, 'council-a1');
  /**
   * A whole injected filesystem (fence-resolver.js :: resolveFenceFs): no component is a link; a `proj`
   * directory lists its run dir (the resolver steps only through a component its parent lists).
   */
  const fakeFs = (realpathSync) => ({ realpathSync, lstatSync: () => ({ isSymbolicLink: () => false }),
    readlinkSync: () => { throw Object.assign(new Error('not a link'), { code: 'EINVAL' }); },
    readdirSync: (p) => (path.win32.basename(String(p)) === 'proj' ? [{ name: 'council-a1', isSymbolicLink: () => false }] : []) });
  const fakeRealpath = (map) => jest.fn((p) => {
    if (Object.prototype.hasOwnProperty.call(map, p)) { return map[p]; }
    throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
  });

  test('a project on a UNC share keeps its runs, which share its root', () => {
    const realpathSync = fakeRealpath({ '\\\\nas\\team\\proj': REAL_P, '\\\\nas\\team\\proj\\council-a1': REAL_R });
    expect(pure(() => fenceRunDir('\\\\nas\\team\\proj', '\\\\nas\\team\\proj\\council-a1', { fs: fakeFs(realpathSync), platform: 'win32' })))
      .toEqual({ value: { ok: true, realDir: REAL_P, realTarget: REAL_R }, touches: [] });
  });

  test('a project on a mapped drive keeps its runs', () => {
    const realpathSync = fakeRealpath({ 'Z:\\proj': REAL_P, 'Z:\\proj\\council-a1': REAL_R });
    expect(pure(() => fenceRunDir('Z:\\proj', 'Z:\\proj\\council-a1', { fs: fakeFs(realpathSync), platform: 'win32' }))).toMatchObject({ value: { ok: true }, touches: [] });
  });

  // The accepted cost (owner decision 2026-12-03): one project opened under two spellings.
  test('a project opened as Z:\\proj does not see a run recorded under \\\\server\\share, and realpath is never called', () => {
    const realpathSync = jest.fn(() => { throw new Error('realpath must not be called'); });
    expect(fenceRunDir('Z:\\proj', '\\\\nas\\team\\proj\\council-a1', { fs: fakeFs(realpathSync) })).toEqual({ ok: false, reason: 'escapes' });
    expect(realpathSync).not.toHaveBeenCalled();
  });

  test('an fs error code rides out only when it is a bare errno; the project failing is its own reason', () => {
    const throwing = (code) => () => { throw Object.assign(new Error('C:\\secret\\path'), { code }); };
    expect(fenceRunDir(PROJECT, 'C:\\proj\\x', { fs: fakeFs(throwing('EACCES')) })).toEqual({ ok: false, reason: 'dir-unreadable', code: 'EACCES' });
    expect(fenceRunDir(PROJECT, 'C:\\proj\\x', { fs: fakeFs(throwing('not an errno')) })).toEqual({ ok: false, reason: 'dir-unreadable', code: 'UNKNOWN' });
    const onlyProject = (p) => { if (p === PROJECT) { return p; } throw Object.assign(new Error('x'), { code: 'ENOENT' }); };
    // The run dir is missing: lstat says so (realpath is never called on it: fence-resolver.js, contract point 3).
    const missingX = (p) => { if (String(p).endsWith('x')) { throw Object.assign(new Error('x'), { code: 'ENOENT' }); } return { isSymbolicLink: () => false }; };
    expect(fenceRunDir(PROJECT, 'C:\\proj\\x', { fs: { ...fakeFs(onlyProject), lstatSync: missingX } })).toEqual({ ok: false, reason: 'unreadable', code: 'ENOENT' });
  });
});

// One injected filesystem, all or nothing (fence-resolver.js :: resolveFenceFs): a resolver injected alone
// would leave the walk's lstat/readlink/readdir real, so a placeholder share name could be looked up.
describe('fenceRunDir takes ONE injected filesystem object', () => {
  const realpathSync = (p) => p;
  test.each([
    ['realpathSync alone, loose on deps', { realpathSync }],
    ['lstatSync alone, loose on deps', { lstatSync: () => ({ isSymbolicLink: () => false }) }],
    ['a deps.fs missing readdirSync', { fs: { realpathSync, lstatSync: () => ({}), readlinkSync: () => '' } }],
    ['a deps.fs that is not an object', { fs: 'nope' }],
  ])('%s throws, before any filesystem call, even for a target the gate refuses', (_label, deps) => {
    for (const target of ['\\\\nas\\team\\proj\\council-a1', '\\\\192.0.2.1\\share\\x']) {
      const r = pure(() => { try { fenceRunDir('\\\\nas\\team\\proj', target, deps); return 'returned'; } catch (e) { return e.constructor.name; } });
      expect(r).toEqual({ value: 'TypeError', touches: [] });
    }
  });

  test('a complete deps.fs is the only filesystem used (no real call on a placeholder share)', () => {
    const calls = [];
    const rec = (name, fn) => (p) => { calls.push(name); return fn(p); };
    const io = { realpathSync: rec('realpath', (p) => p), lstatSync: rec('lstat', () => ({ isSymbolicLink: () => false })),
      readlinkSync: rec('readlink', () => ''), readdirSync: rec('readdir', () => []) };
    expect(pure(() => fenceRunDir('\\\\nas\\team\\proj', '\\\\nas\\team\\proj\\council-a1', { fs: io })).touches).toEqual([]);
    expect(calls).toEqual(expect.arrayContaining(['realpath', 'lstat']));
  });
});

describe('fenceRunDir and containsOnDisk on the real disk', () => {
  let root;
  beforeEach(() => { root = tempRoot('fence-real-'); });
  afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

  test('a nested run dir is contained; a sibling outside is not', () => {
    const project = path.join(root, 'proj');
    fs.mkdirSync(path.join(project, 'council-a1'), { recursive: true });
    fs.mkdirSync(path.join(root, 'outside'));
    expect(fenceRunDir(project, path.join(project, 'council-a1')).ok).toBe(true);
    expect(fenceRunDir(project, path.join(root, 'outside'))).toEqual({ ok: false, reason: 'escapes' });
  });

  test('a run dir reached through a junction or symlink inside the project that resolves inside is still contained', () => {
    const project = path.join(root, 'proj');
    const target = path.join(project, 'real-run');
    fs.mkdirSync(target, { recursive: true });
    const link = path.join(project, 'linked-run');
    fs.symlinkSync(target, link, 'junction');
    expect(containsOnDisk(project, link)).toBe(true);
  });

  test('containsOnDisk refuses a UNC run dir without resolving it', () => {
    const project = path.join(root, 'proj');
    fs.mkdirSync(project);
    expect(pure(() => containsOnDisk(project, '\\\\192.0.2.1\\share\\x'))).toEqual({ value: false, touches: [] });
  });
});

describe('isRunOwnRoot: is a path stored in run.json the fenced run dir or its _scratch directory?', () => {
  test.each([
    ['C:\\proj\\council-a1', 'C:\\proj\\council-a1', 'win32', true],
    ['C:\\proj\\council-a1\\_scratch', 'C:\\proj\\council-a1', 'win32', true],
    ['c:\\PROJ\\council-a1', 'C:\\proj\\council-a1', 'win32', true],
    ['C:/proj/council-a1/_scratch/', 'C:\\proj\\council-a1', 'win32', true],
    ['\\\\192.0.2.1\\share', 'C:\\proj\\council-a1', 'win32', false],
    ['C:\\proj', 'C:\\proj\\council-a1', 'win32', false],
    ['C:\\proj\\council-a1\\other', 'C:\\proj\\council-a1', 'win32', false],
    ['C:\\proj\\council-a1\\_scratch\\deeper', 'C:\\proj\\council-a1', 'win32', false],
    ['/p/council-a1', '/p/council-a1', 'linux', true],
    ['/p/council-a1/_scratch', '/p/council-a1', 'linux', true],
    ['/P/council-a1', '/p/council-a1', 'linux', false],
    ['', '/p', 'linux', false],
    [12345, '/p', 'linux', false],
  ])('isRunOwnRoot(%p, %p, %s) is %p', (value, runDir, platform, expected) => {
    expect(pure(() => isRunOwnRoot(value, runDir, platform))).toEqual({ value: expected, touches: [] });
  });
});
