'use strict';
/**
 * A link committed to a repository is invisible to the text gate: the sessions dir, a pointer file or
 * a component of a run dir can be a symlink or junction whose TARGET names another machine (or, on
 * macOS, a /net automount path). So:
 * - the pointer readers refuse a sessions dir, a `.claude` dir or a pointer file that is itself a link
 *   (lstat, never followed);
 * - path-fence.js :: fenceRunDir walks the run dir's components below the project root with lstat, reads
 *   each link's target with readlink, and applies the TEXT gate to that target before following it.
 * The project root itself is trusted (a project reached through a link keeps working).
 *
 * Links are created only to local directories or, as a junction, to a TEST-NET-1 UNC path (creating a
 * junction writes the link's own data and touches no target). The fs spy refuses any call on a planted
 * address, and realpath on a planted link is recorded and refused, so nothing is ever followed.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { tempRoot } = require('./helpers/temp-root'); // canonical temp roots (8.3 names expanded)
// Links first: a junction to an unreachable target defeats a plain recursive remove (Node 22 on Windows).
const { removeTree } = require('./helpers/fs-decoy-spy');
const { installFsTouchSpy, wrapEveryFsFunction } = require('./helpers/fs-touch-spy');
const { fenceRunDir } = require('../src/utils/path-fence');
const runState = require('../src/council/run-state');
const { scanCouncilRuns } = require('../src/workspace/run-scan');
const { listCouncilRuns } = require('../src/mcp-council-awareness');

const DIR_LINK = process.platform === 'win32' ? 'junction' : 'dir';
const UNC = '\\\\192.0.2.5\\share\\x';
// A junction to a UNC path is the Windows form; elsewhere such text is only a local name, so the real
// UNC-link tests run on win32 and the real /net-link test on darwin (the injected walk runs everywhere).
const winOnly = process.platform === 'win32' ? test : test.skip;
const darwinOnly = process.platform === 'darwin' ? test : test.skip;

let root;
beforeEach(() => { root = tempRoot('link-gate-'); });
afterEach(() => { jest.restoreAllMocks(); removeTree(root); });

/** A directory link `link` -> `target`, or null when this machine refuses to create one. */
function linkDir(target, link) {
  try { fs.symlinkSync(target, link, DIR_LINK); return link; } catch { return null; }
}
/** Record (and refuse) every realpath call whose argument contains `marker`. */
function refuseRealpath(marker) {
  const calls = [];
  const real = fs.realpathSync;
  jest.spyOn(fs, 'realpathSync').mockImplementation((p, ...rest) => {
    if (String(p).includes(marker)) { calls.push(String(p)); throw Object.assign(new Error('refused'), { code: 'EACCES' }); }
    return real(p, ...rest);
  });
  return calls;
}

/**
 * The spy for the UNC-junction tests: refuses and records every fs call that names the planted address,
 * and every call that goes THROUGH `link` (review M8): a call on the link's own path other than lstat or
 * readlink (which look at the link without following it), or on any path below it. Such a call names
 * only the link's path, never the address, so the address marker alone let it reach the filesystem.
 * @param {string} link
 */
function linkSpy(link) {
  const touches = [];
  const fold = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
  const L = fold(path.resolve(link));
  const through = (bare, t) => {
    const f = fold(path.resolve(t));
    return f.startsWith(L + path.sep) || (f === L && !/^(lstat|readlink)(Sync)?$/.test(bare));
  };
  const w = wrapEveryFsFunction((key, label, paths) => {
    const bare = key.replace(/^promises\./, '');
    const texts = paths.map((a) => (typeof a === 'string' ? a : Buffer.isBuffer(a) ? a.toString() : null)).filter((t) => t !== null);
    if (!texts.some((t) => t.includes('192.0.2.5') || through(bare, t))) { return null; }
    touches.push(`${label}(${texts[0]})`);
    return Object.assign(new Error(`EACCES: link spy refused ${label}`), { code: 'EACCES' });
  });
  return { touches, uninstall: w.uninstall };
}

describe('the UNC-junction tests\' spy refuses a call that goes through the link (self-test, every platform)', () => {
  test('stat on the link path is refused before it reaches the filesystem; lstat and readlink only look at the link', () => {
    const link = path.join(root, 'proj', 'planted-link');
    const reached = [];
    // Stand-ins under the spy, so a call the spy lets through reaches no real filesystem (and no network).
    for (const k of ['statSync', 'lstatSync', 'readlinkSync', 'readdirSync']) {
      jest.spyOn(fs, k).mockImplementation((p) => { reached.push(`${k}(${p})`); return k === 'readdirSync' ? [] : ''; });
    }
    const spy = linkSpy(link);
    try {
      expect(() => fs.statSync(link)).toThrow(/refused/);
      expect(() => fs.readdirSync(path.join(link, 'council-a1'))).toThrow(/refused/);
      fs.lstatSync(link);
      fs.readlinkSync(link);
    } finally { spy.uninstall(); }
    expect(reached).toEqual([`lstatSync(${link})`, `readlinkSync(${link})`]);
  });
});

describe('fenceRunDir walks links below the project root before following them', () => {
  winOnly('a run-dir junction whose target is a network path is refused and never followed', () => {
    const project = path.join(root, 'proj');
    fs.mkdirSync(project);
    const link = linkDir(UNC, path.join(project, 'planted-link'));
    expect(link).not.toBeNull(); // a junction (Windows) or symlink (POSIX) to a path string needs no privilege
    const realpathCalls = refuseRealpath('planted-link');
    const spy = linkSpy(link);
    let res;
    try { res = fenceRunDir(project, link); } finally { spy.uninstall(); }
    expect(res.ok).toBe(false);
    expect(['escapes', 'unreadable']).toContain(res.reason);
    expect(realpathCalls).toEqual([]);
    expect(spy.touches).toEqual([]);
  });

  winOnly('the same for a deeper component: <project>/planted-link/council-a1', () => {
    const project = path.join(root, 'proj');
    fs.mkdirSync(project);
    const link = linkDir(UNC, path.join(project, 'planted-link'));
    expect(link).not.toBeNull();
    const realpathCalls = refuseRealpath('planted-link');
    const spy = linkSpy(link);
    let res;
    try { res = fenceRunDir(project, path.join(link, 'council-a1')); } finally { spy.uninstall(); }
    expect(res.ok).toBe(false);
    expect(realpathCalls).toEqual([]);
    expect(spy.touches).toEqual([]);
  });

  darwinOnly('macOS: a run-dir symlink into the /net automount map is refused and never followed', () => {
    const project = path.join(root, 'proj');
    fs.mkdirSync(project);
    const link = linkDir('/net/192.0.2.5/x', path.join(project, 'planted-link'));
    expect(link).not.toBeNull();
    const realpathCalls = refuseRealpath('planted-link');
    const spy = linkSpy(link);
    let res;
    try { res = fenceRunDir(project, link); } finally { spy.uninstall(); }
    expect(res).toEqual({ ok: false, reason: 'escapes' });
    expect(realpathCalls).toEqual([]);
    expect(spy.touches).toEqual([]);
  });

  test('a link inside the project that resolves inside the project is still contained', () => {
    const project = path.join(root, 'proj');
    fs.mkdirSync(path.join(project, 'real-run'), { recursive: true });
    const link = linkDir(path.join(project, 'real-run'), path.join(project, 'linked-run'));
    expect(link).not.toBeNull();
    expect(fenceRunDir(project, link)).toMatchObject({ ok: true });
  });

  test('a link inside the project that resolves to a local directory outside it still escapes', () => {
    const project = path.join(root, 'proj');
    fs.mkdirSync(project);
    fs.mkdirSync(path.join(root, 'outside'));
    const link = linkDir(path.join(root, 'outside'), path.join(project, 'linked-out'));
    expect(link).not.toBeNull();
    expect(fenceRunDir(project, link)).toEqual({ ok: false, reason: 'escapes' });
  });

  test('a project that is itself reached through a link keeps its runs (the project root is trusted)', () => {
    const real = path.join(root, 'real-proj');
    fs.mkdirSync(path.join(real, 'council-a1'), { recursive: true });
    const projLink = linkDir(real, path.join(root, 'proj-link'));
    expect(projLink).not.toBeNull();
    expect(fenceRunDir(projLink, path.join(projLink, 'council-a1'))).toMatchObject({ ok: true });
  });
});

describe('the walk with an injected filesystem (every platform, no real link)', () => {
  // A fake tree on the injected platform: <P> is the project, <P>/run is a link to `target`.
  function fakeFs(platform, target) {
    const lstatCalls = []; const realpathCalls = [];
    const isLink = (p) => p.replace(/\\/g, '/').endsWith('/p/run');
    const P = platform === 'win32' ? path.win32 : path.posix;
    // Every directory on the paths this model holds lists the next component (the resolver steps only
    // through a component its parent lists).
    const known = [P.join(ROOT[platform], 'run'), P.join(ROOT[platform], 'real-run'), P.join(ROOT[platform], 'council-a1'), P.resolve(target)];
    const readdirSync = (p) => known.map((k) => P.relative(P.resolve(p), k)).filter((r) => r && !r.startsWith('..') && !P.isAbsolute(r))
      .map((r) => ({ name: r.split(P.sep)[0], isSymbolicLink: () => isLink(P.join(p, r.split(P.sep)[0])) }));
    return {
      lstatCalls, realpathCalls,
      deps: {
        platform, readdirSync,
        lstatSync: (p) => { lstatCalls.push(p); return { isSymbolicLink: () => isLink(p) }; },
        readlinkSync: (p) => { if (!isLink(p)) { throw Object.assign(new Error('not a link'), { code: 'EINVAL' }); } return target; },
        realpathSync: (p) => { realpathCalls.push(p); return p; },
      },
    };
  }
  const ROOT = { win32: 'C:\\p', darwin: '/p', linux: '/p' };
  const join = (platform, ...parts) => (platform === 'win32' ? path.win32 : path.posix).join(...parts);
  test.each([
    ['a UNC target', UNC, 'win32'],
    ['a forward-slash UNC target', '//192.0.2.5/share/x', 'win32'],
    ['a device-namespace UNC target', '\\\\?\\UNC\\192.0.2.5\\share', 'win32'],
    ['a macOS /net automount target', '/net/192.0.2.5/x', 'darwin'],
  ])('%s is refused by its text and never resolved', (_label, target, platform) => {
    const f = fakeFs(platform, target);
    const res = pureFence(ROOT[platform], join(platform, ROOT[platform], 'run'), f.deps);
    expect(res.value).toEqual({ ok: false, reason: 'escapes' });
    expect(res.touches).toEqual([]);
    expect(f.realpathCalls.filter((p) => p.endsWith('run'))).toEqual([]);
  });

  test('on linux a /net target is local and is followed (only the Windows-root rule applies there)', () => {
    const f = fakeFs('linux', '/net/192.0.2.5/x');
    const res = pureFence('/p', '/p/run', f.deps);
    expect(res.touches).toEqual([]);
    expect(f.lstatCalls).toContain('/net/192.0.2.5/x'); // followed: looked at physically (the model only)
    expect(f.realpathCalls).toEqual(['/p']); // realpath on the trusted project only (fence-resolver.js, contract point 3)
    expect(res.value).toEqual({ ok: false, reason: 'escapes' }); // it lies outside the project
  });

  const HOST = process.platform === 'win32' ? 'win32' : 'linux';
  test('a local in-project target is followed', () => {
    const f = fakeFs(HOST, join(HOST, ROOT[HOST], 'real-run'));
    expect(pureFence(ROOT[HOST], join(HOST, ROOT[HOST], 'run'), f.deps).value).toMatchObject({ ok: true });
  });

  test('a link loop stops with ELOOP instead of walking forever', () => {
    const f = fakeFs(HOST, join(HOST, ROOT[HOST], 'run'));
    expect(pureFence(ROOT[HOST], join(HOST, ROOT[HOST], 'run'), f.deps).value).toEqual({ ok: false, reason: 'unreadable', code: 'ELOOP' });
  });

  // Fix wave A (fence-resolver.js contract point 6): the walk lists each component's PARENT, so a
  // component is used only under the name its parent lists (an alias is never stepped through). A
  // directory on the way that cannot be listed is therefore refused (it could hide an alias).
  test('lstat finds every component but a parent cannot be listed: refused as unreadable', () => {
    const f = fakeFs(HOST, join(HOST, ROOT[HOST], 'unused'));
    const readdir = jest.fn((p) => { if (p === ROOT[HOST]) { throw Object.assign(new Error('denied'), { code: 'EACCES' }); } return []; });
    const res = pureFence(ROOT[HOST], join(HOST, ROOT[HOST], 'council-a1'), { ...f.deps, readdirSync: readdir });
    expect(res.value).toEqual({ ok: false, reason: 'unreadable', code: 'EACCES' });
    expect(readdir.mock.calls.map(([p]) => p)).toEqual([ROOT[HOST]]);
  });

  test('the run dir itself cannot be listed: refused as unreadable (a link in it could not be ruled out)', () => {
    const f = fakeFs(HOST, join(HOST, ROOT[HOST], 'unused'));
    const readdir = jest.fn(() => { throw Object.assign(new Error('denied'), { code: 'EACCES' }); });
    const res = pureFence(ROOT[HOST], join(HOST, ROOT[HOST], 'council-a1'), { ...f.deps, readdirSync: readdir });
    expect(res.value).toEqual({ ok: false, reason: 'unreadable', code: 'EACCES' });
  });

  test('lstat fails AND the parent cannot be listed: refused as unreadable, the target never resolved', () => {
    const f = fakeFs(HOST, join(HOST, ROOT[HOST], 'unused'));
    const lstatSync = (p) => {
      if (p.endsWith('council-a1')) { throw Object.assign(new Error('gone'), { code: 'ENOENT' }); }
      return { isSymbolicLink: () => false };
    };
    const readdir = jest.fn(() => { throw Object.assign(new Error('denied'), { code: 'EPERM' }); });
    const res = pureFence(ROOT[HOST], join(HOST, ROOT[HOST], 'council-a1'), { ...f.deps, lstatSync, readdirSync: readdir });
    expect(res.value).toEqual({ ok: false, reason: 'unreadable', code: 'ENOENT' });
    expect(readdir).toHaveBeenCalledTimes(1);
    expect(f.realpathCalls.filter((p) => p.endsWith('council-a1'))).toEqual([]);
  });

  test('lstat fails and the listing lacks the name: a missing run dir, left to realpath (unreadable ENOENT)', () => {
    const f = fakeFs(HOST, join(HOST, ROOT[HOST], 'unused'));
    const lstatSync = (p) => {
      if (p.endsWith('council-a1')) { throw Object.assign(new Error('gone'), { code: 'ENOENT' }); }
      return { isSymbolicLink: () => false };
    };
    const realpathSync = (p) => { if (p.endsWith('council-a1')) { throw Object.assign(new Error('gone'), { code: 'ENOENT' }); } return p; };
    const res = pureFence(ROOT[HOST], join(HOST, ROOT[HOST], 'council-a1'), { ...f.deps, lstatSync, readdirSync: () => ['other'], realpathSync });
    expect(res.value).toEqual({ ok: false, reason: 'unreadable', code: 'ENOENT' });
  });

  /** fenceRunDir with every REAL filesystem call refused: the injected deps must be the only fs used. */
  function pureFence(dir, target, deps) {
    // ONE injected filesystem (fence-resolver.js :: resolveFenceFs): an empty listing unless a test gives one.
    const { platform, ...calls } = deps;
    const io = { readdirSync: () => [], ...calls };
    const all = installFsTouchSpy(['']);
    try { return { value: fenceRunDir(dir, target, { fs: io, platform }), touches: all.touches }; } finally { all.uninstall(); }
  }
});

describe('the pointer readers refuse a linked sessions dir or pointer file', () => {
  function project() {
    const p = path.join(root, 'proj');
    fs.mkdirSync(path.join(p, 'council-a1'), { recursive: true });
    return p;
  }
  // Fix round 2 (review N3): a link to a LOCAL directory inside the project is followed; a network, device
  // or unreadable target is refused (tests/session-dir-links.test.js), and so is one outside the project
  // (tests/session-dir-inside-project.test.js).
  test('a sessions dir that is a link to a local directory is read through the link', () => {
    const p = project();
    const elsewhere = path.join(p, 'elsewhere');
    fs.mkdirSync(elsewhere);
    fs.writeFileSync(path.join(elsewhere, 'council-a1.json'), JSON.stringify({ runId: 'a1', runDir: path.join(p, 'council-a1') }));
    fs.mkdirSync(path.join(p, '.claude'));
    expect(linkDir(elsewhere, path.join(p, '.claude', 'amicus_sessions'))).not.toBeNull();
    expect(runState.listPointers(p).map((x) => x.pointerId)).toEqual(['a1']);
    expect(runState.readPointer(p, 'a1')).toEqual({ runId: 'a1', runDir: path.join(p, 'council-a1') });
    expect(scanCouncilRuns(p).map((r) => r.runId)).toEqual(['a1']);
  });

  test('a .claude dir that is a link to a local directory is read through the link too', () => {
    const p = project();
    const elsewhere = path.join(p, 'elsewhere');
    fs.mkdirSync(path.join(elsewhere, 'amicus_sessions'), { recursive: true });
    fs.writeFileSync(path.join(elsewhere, 'amicus_sessions', 'council-a1.json'), JSON.stringify({ runId: 'a1', runDir: path.join(p, 'council-a1') }));
    expect(linkDir(elsewhere, path.join(p, '.claude'))).not.toBeNull();
    expect(runState.listPointers(p).map((x) => x.pointerId)).toEqual(['a1']);
    expect(runState.readPointer(p, 'a1')).toEqual({ runId: 'a1', runDir: path.join(p, 'council-a1') });
  });

  test('a pointer FILE that is a link is skipped (lstat reports the link; it is never read)', () => {
    const p = project();
    runState.writePointer(p, 'a1', path.join(p, 'council-a1'));
    runState.writePointer(p, 'b2', path.join(p, 'council-a1'));
    const linked = path.join(p, '.claude', 'amicus_sessions', 'council-a1.json');
    const realLstat = fs.lstatSync;
    jest.spyOn(fs, 'lstatSync').mockImplementation((q, ...rest) => {
      const st = realLstat(q, ...rest);
      return path.resolve(String(q)) === path.resolve(linked) ? Object.assign(Object.create(st), { isSymbolicLink: () => true }) : st;
    });
    const reads = jest.spyOn(fs, 'readFileSync');
    expect(runState.listPointers(p).map((x) => x.pointerId)).toEqual(['b2']);
    expect(runState.readPointer(p, 'a1')).toBeNull();
    expect(reads.mock.calls.filter(([q]) => path.resolve(String(q)) === path.resolve(linked))).toEqual([]);
  });

  test('an ordinary sessions dir is unchanged', () => {
    const p = project();
    runState.writePointer(p, 'a1', path.join(p, 'council-a1'));
    expect(runState.readPointer(p, 'a1')).toEqual({ runId: 'a1', runDir: path.join(p, 'council-a1') });
    expect(runState.listPointers(p)).toHaveLength(1);
  });
});
