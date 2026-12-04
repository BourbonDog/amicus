'use strict';
/**
 * The resolver (src/utils/fence-resolver.js: read its contract) on its own.
 *
 * Shapes a platform cannot build for real (a relative symlink needs symlink privilege on Windows) are
 * driven through ONE injected model filesystem, under a spy that refuses every real filesystem call,
 * with POSIX (darwin, linux) and Windows semantics simulated on every platform. The last block checks
 * the resolver against the operating system itself, on ordinary LOCAL paths only: it must reach the
 * same directory fs.realpathSync.native reaches. Planted network addresses are TEST-NET-1 only and
 * reach no real filesystem call.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { tempRoot } = require('../helpers/temp-root'); // canonical temp roots (8.3 names expanded)
const cp = require('child_process');
const { installFsTouchSpy } = require('../helpers/fs-touch-spy');
const { resolvePhysical, resolveBelow, linksIn, MAX_LINKS } = require('../../src/utils/fence-resolver');
const { fenceRunDir } = require('../../src/utils/path-fence');
const { withFenceMemo } = require('../../src/utils/fence-memo');

/** A model filesystem: `nodes` maps a path to 'dir', 'file' or {link: target}. Records every call. */
function modelFs(platform, nodes) {
  const P = platform === 'win32' ? path.win32 : path.posix;
  const key = (p) => (platform === 'win32' ? P.resolve(p).toLowerCase() : P.resolve(p));
  const map = new Map(Object.entries(nodes).map(([k, v]) => [key(k), v]));
  const calls = [];
  const fail = (code, p) => Object.assign(new Error(`${code} ${p}`), { code });
  // A filesystem root always exists and is a directory (the resolver lists each parent it steps through).
  const node = (p) => { if (P.parse(P.resolve(p)).root === P.resolve(p)) { return 'dir'; } if (!map.has(key(p))) { throw fail('ENOENT', p); } return map.get(key(p)); };
  const isLink = (n) => typeof n === 'object';
  return {
    calls,
    set(p, v) { map.set(key(p), v); },
    fs: {
      realpathSync: (p) => { calls.push(['realpath', p]); node(p); return P.resolve(p); },
      lstatSync: (p) => { calls.push(['lstat', p]); const n = node(p); return { isSymbolicLink: () => isLink(n) }; },
      readlinkSync: (p) => { calls.push(['readlink', p]); const n = node(p); if (!isLink(n)) { throw fail('EINVAL', p); } return n.link; },
      readdirSync: (p, o) => {
        calls.push(['readdir', p]);
        if (node(p) !== 'dir') { throw fail('ENOTDIR', p); }
        const base = key(p);
        const names = [...map.keys()].filter((k) => P.dirname(k) === base && k !== base);
        return names.map((k) => (o && o.withFileTypes ? { name: P.basename(k), isSymbolicLink: () => isLink(map.get(k)) } : P.basename(k)));
      },
    },
  };
}
/** fn() with every REAL filesystem call refused and recorded. */
function pure(fn) {
  const spy = installFsTouchSpy(['']);
  try { return { value: fn(), touches: spy.touches }; } finally { spy.uninstall(); }
}
const netCalls = (calls) => calls.filter(([, p]) => /192\.0\.2\.1/.test(String(p)));
const SHAPES = {
  darwin: { project: '/p', net: '/net/192.0.2.1/e' },
  linux: { project: '/p', net: '//192.0.2.1/e' },
  win32: { project: 'C:\\p', net: '\\\\192.0.2.1\\s' },
};
const J = (platform, ...parts) => (platform === 'win32' ? path.win32 : path.posix).join(...parts);
/** A link target exactly as written (never joined: a join would collapse its `..`), in the platform's separator. */
const RAW = (platform, t) => (platform === 'win32' ? t.split('/').join('\\') : t);

describe('a relative link target is walked physically, never collapsed as text (N2b)', () => {
  // run -> sub/../x, sub -> a/b, a/x a real dir, x -> a network target. The TEXT `sub/../x` collapses to
  // `x` (the network link); the kernel, and the resolver, go through `sub` first and reach `a/x`.
  test.each(Object.keys(SHAPES))('%s: the run dir resolves to a/x; nothing names the network target; realpath only on the project', (platform) => {
    const { project, net } = SHAPES[platform];
    const m = modelFs(platform, { [project]: 'dir', [J(platform, project, 'run')]: { link: RAW(platform, 'sub/../x') },
      [J(platform, project, 'sub')]: { link: RAW(platform, 'a/b') }, [J(platform, project, 'a')]: 'dir',
      [J(platform, project, 'a', 'b')]: 'dir', [J(platform, project, 'a', 'x')]: 'dir', [J(platform, project, 'x')]: { link: net } });
    const r = pure(() => fenceRunDir(project, J(platform, project, 'run'), { fs: m.fs, platform }));
    expect(r.value).toEqual({ ok: true, realDir: project, realTarget: J(platform, project, 'a', 'x') });
    expect(r.touches).toEqual([]);
    expect(netCalls(m.calls)).toEqual([]);
    expect(m.calls.filter(([op]) => op === 'realpath')).toEqual([['realpath', project]]);
  });

  test.each(Object.keys(SHAPES))('%s: when the physical walk reaches the link to the network target, it is refused unread', (platform) => {
    const { project, net } = SHAPES[platform];
    const m = modelFs(platform, { [project]: 'dir', [J(platform, project, 'run')]: { link: RAW(platform, 'sub/../x') },
      [J(platform, project, 'sub')]: { link: RAW(platform, 'a/b') }, [J(platform, project, 'a')]: 'dir',
      [J(platform, project, 'a', 'b')]: 'dir', [J(platform, project, 'a', 'x')]: { link: net } });
    const r = pure(() => fenceRunDir(project, J(platform, project, 'run'), { fs: m.fs, platform }));
    expect(r.value).toEqual({ ok: false, reason: 'escapes' });
    expect(r.touches).toEqual([]);
    expect(netCalls(m.calls)).toEqual([]);
  });
});

describe('below a run dir no link is followed, wherever it points', () => {
  test.each([
    ['run.json -> a file inside the run dir', 'run.json', { link: 'records/run.json' }],
    ['_scratch -> a directory inside the project', '_scratch', { link: '/p/elsewhere' }],
    ['.claude -> a local directory outside the project', '.claude', { link: '/q' }],
  ])('%s: the run is refused, naming the entry', (_label, name, node) => {
    const m = modelFs('linux', { '/p': 'dir', '/p/run': 'dir', '/p/run/records': 'dir', '/p/elsewhere': 'dir', '/q': 'dir', [`/p/run/${name}`]: node });
    const r = pure(() => fenceRunDir('/p', '/p/run', { fs: m.fs, platform: 'linux' }));
    expect(r.value).toEqual({ ok: false, reason: 'escapes', link: name });
    expect(r.touches).toEqual([]);
    expect(m.calls.filter(([op]) => op === 'readlink')).toEqual([]); // looked AT, never read or followed
  });

  test('resolveBelow refuses a link at any depth, naming it as the caller spelled it', () => {
    const m = modelFs('linux', { '/r': 'dir', '/r/a': 'dir', '/r/a/b': { link: '/r/a' } });
    expect(pure(() => resolveBelow('/r', 'a/b/c', { fs: m.fs, platform: 'linux', memo: null })).value)
      .toEqual({ ok: false, reason: 'link', at: '/r/a/b' });
  });
});

describe('on the way to the sessions dir a link is followed to a local target only (linkDepth)', () => {
  const o = (m, platform, linkDepth) => ({ io: m.fs, platform, memo: null, linkDepth });
  test('a .claude linked to a local directory is followed; the physical path is returned', () => {
    const m = modelFs('linux', { '/p': 'dir', '/p/.claude': { link: '/shared/c' }, '/shared': 'dir', '/shared/c': 'dir',
      '/shared/c/amicus_sessions': 'dir', '/shared/c/amicus_sessions/s1': 'dir' });
    expect(pure(() => resolvePhysical('/p', '/p/.claude/amicus_sessions/s1', o(m, 'linux', 2))).value)
      .toEqual({ ok: true, physical: '/shared/c/amicus_sessions/s1', exists: true });
  });

  test('a link one component past linkDepth is refused, naming it under the project', () => {
    const m = modelFs('linux', { '/p': 'dir', '/p/.claude': { link: '/shared/c' }, '/shared': 'dir', '/shared/c': 'dir',
      '/shared/c/amicus_sessions': 'dir', '/shared/c/amicus_sessions/s1': { link: '/q' }, '/q': 'dir' });
    expect(pure(() => resolvePhysical('/p', '/p/.claude/amicus_sessions/s1', o(m, 'linux', 2))).value)
      .toEqual({ ok: false, reason: 'link', at: '/p/.claude/amicus_sessions/s1' });
  });

  test.each([['win32', 'C:\\p', '\\\\192.0.2.1\\share\\c'], ['darwin', '/p', '/net/192.0.2.1/c']])(
    '%s: a .claude linked to a network target is refused by its text, never looked at', (platform, project, net) => {
      const m = modelFs(platform, { [project]: 'dir', [J(platform, project, '.claude')]: { link: net } });
      const r = pure(() => resolvePhysical(project, J(platform, project, '.claude', 'amicus_sessions'), o(m, platform, 2)));
      expect(r.value).toEqual({ ok: false, reason: 'escapes', at: J(platform, project, '.claude') });
      expect(netCalls(m.calls)).toEqual([]);
      expect(r.touches).toEqual([]);
    });
});

describe('edges', () => {
  const o = (m) => ({ io: m.fs, platform: 'linux', memo: null });
  test('a missing component: exists false, the rest joined below it', () => {
    const m = modelFs('linux', { '/p': 'dir' });
    expect(resolvePhysical('/p', '/p/a/b', o(m))).toEqual({ ok: true, physical: '/p/a/b', exists: false });
  });

  test('a `..` after a missing component is refused (it cannot be walked physically)', () => {
    const m = modelFs('linux', { '/p': 'dir', '/p/l': { link: 'gone/../x' }, '/p/x': 'dir' });
    expect(resolvePhysical('/p', '/p/l', o(m))).toEqual({ ok: false, reason: 'unreadable', code: 'ENOENT', at: '/p/l' });
  });

  test(`more than ${MAX_LINKS} links on one path is a loop (ELOOP)`, () => {
    const m = modelFs('linux', { '/p': 'dir', '/p/a': { link: '/p/b' }, '/p/b': { link: '/p/a' } });
    expect(resolvePhysical('/p', '/p/a', o(m))).toEqual({ ok: false, reason: 'unreadable', code: 'ELOOP', at: '/p/a' });
  });

  test('linksIn: the links in one listing; a missing dir or a file holds none; an unlistable dir is refused', () => {
    const m = modelFs('linux', { '/r': 'dir', '/r/f': 'file', '/r/l': { link: 'f' } });
    expect(linksIn('/r', o(m))).toEqual({ ok: true, links: ['l'] });
    expect(linksIn('/gone', o(m))).toEqual({ ok: true, links: [] });
    expect(linksIn('/r/f', o(m))).toEqual({ ok: true, links: [] });
    const denied = { ...o(m), io: { ...m.fs, readdirSync: () => { throw Object.assign(new Error('x'), { code: 'EACCES' }); } } };
    expect(linksIn('/r', denied)).toEqual({ ok: false, code: 'EACCES' });
  });
});

describe('the memo lasts one reader call', () => {
  test('within withFenceMemo the project is resolved once and each path looked at once; a new call sees a changed tree', () => {
    const m = modelFs('linux', { '/p': 'dir', '/p/r1': 'dir', '/p/r2': 'dir' });
    const fence = (t) => fenceRunDir('/p', t, { fs: m.fs, platform: 'linux' });
    const first = withFenceMemo(() => [fence('/p/r1'), fence('/p/r2'), fence('/p/r1')].map((r) => r.ok));
    expect(first).toEqual([true, true, true]);
    expect(m.calls.filter(([op]) => op === 'realpath')).toHaveLength(1);
    expect(m.calls.filter(([op, p]) => op === 'lstat' && p === '/p/r1')).toHaveLength(1);
    m.set('/p/r1/run.json', { link: '/elsewhere' });
    expect(withFenceMemo(() => fence('/p/r1'))).toEqual({ ok: false, reason: 'escapes', link: 'run.json' });
    expect(m.calls.filter(([op]) => op === 'realpath')).toHaveLength(2);
  });

  test('outside withFenceMemo nothing is remembered', () => {
    const m = modelFs('linux', { '/p': 'dir', '/p/r1': 'dir' });
    fenceRunDir('/p', '/p/r1', { fs: m.fs, platform: 'linux' });
    fenceRunDir('/p', '/p/r1', { fs: m.fs, platform: 'linux' });
    expect(m.calls.filter(([op]) => op === 'realpath')).toHaveLength(2);
  });
});

describe('fail closed: an answer of no known shape is a refusal', () => {
  const io = (over) => ({ realpathSync: (p) => p, lstatSync: () => ({ isSymbolicLink: () => false }),
    readlinkSync: () => { throw Object.assign(new Error('x'), { code: 'EINVAL' }); }, readdirSync: () => [], ...over });
  test('a stat without isSymbolicLink is refused, never read as "not a link"', () => {
    expect(resolvePhysical('/p', '/p/a', { io: io({ lstatSync: () => ({}) }), platform: 'linux', memo: null }))
      .toEqual({ ok: false, reason: 'unreadable', code: 'EINVAL', at: '/p/a' });
  });
  test('a listing whose entries do not say whether they are links is refused', () => {
    expect(linksIn('/r', { io: io({ readdirSync: () => ['run.json'] }), memo: null })).toEqual({ ok: false, code: 'EINVAL' });
  });
  test('a listing that is not an array is refused', () => {
    expect(linksIn('/r', { io: io({ readdirSync: () => undefined }), memo: null })).toEqual({ ok: false, code: 'EINVAL' });
  });
});

// The resolver against the operating system, on ordinary LOCAL paths: it reaches the directory
// fs.realpathSync.native reaches (compared through native realpath on both, since the resolver keeps
// the trusted project's own spelling), and no component it returns below the project is a link.
describe('agreement with fs.realpathSync.native on local paths', () => {
  let root; let project;
  beforeAll(() => {
    root = tempRoot('resolver-agree-');
    project = path.join(root, 'proj');
    fs.mkdirSync(path.join(project, 'a', 'b', 'averylongdirectoryname'), { recursive: true });
    fs.symlinkSync(path.join(project, 'a'), path.join(project, 'j'), process.platform === 'win32' ? 'junction' : 'dir');
    fs.symlinkSync(path.join(project, 'j'), path.join(project, 'jj'), process.platform === 'win32' ? 'junction' : 'dir');
  });
  afterAll(() => { fs.rmSync(root, { recursive: true, force: true }); });

  const shortName = (p) => {
    if (process.platform !== 'win32') { return null; }
    try {
      const s = cp.execFileSync('cmd', ['/d', '/s', '/c', `for %I in ("${p}") do @echo %~sI`], { encoding: 'utf8', windowsVerbatimArguments: true }).trim();
      return s && s !== p ? s : null;
    } catch { return null; }
  };
  // [label, target, project as the caller spells it (default: as created)]
  const cases = () => [
    ['a plain nested path', path.join(project, 'a', 'b')],
    ['a trailing separator', `${path.join(project, 'a', 'b')}${path.sep}`],
    ['`.` and `..` segments', path.join(project, 'a', '.', 'b', '..', 'b')],
    ['a junction or symlink inside the project', path.join(project, 'j', 'b')],
    ['a chain of two links', path.join(project, 'jj', 'b')],
    ...(process.platform === 'win32' ? [['another letter case', path.join(project, 'A', 'B')]] : []),
    ...(shortName(project) ? [['a project and run both spelled with 8.3 short names', path.join(shortName(project), 'a', 'b'), shortName(project)]] : []),
  ];
  // Fix wave A (fence-resolver.js contract point 6): a component below the project must be listed by its
  // parent under the name it is spelled by, so an 8.3 short name there is refused (it is an alias), while a
  // letter-case variant takes the listed spelling (above).
  test('an 8.3 short name below the project is refused', () => {
    const s = shortName(path.join(project, 'a', 'b', 'averylongdirectoryname'));
    if (!s) { return; } // short names are off on this volume (or not Windows): nothing to alias
    expect(fenceRunDir(project, path.join(project, 'a', 'b', path.basename(s))).ok).toBe(false);
  });

  test('every case reaches the same directory as fs.realpathSync.native', () => {
    for (const [label, target, spelled] of cases()) {
      const r = fenceRunDir(spelled || project, target);
      expect({ label, ok: r.ok }).toEqual({ label, ok: true });
      expect({ label, at: fs.realpathSync.native(r.realTarget) }).toEqual({ label, at: fs.realpathSync.native(target) });
      const rel = path.relative(r.realDir, r.realTarget);
      let cur = r.realDir;
      for (const c of rel ? rel.split(path.sep) : []) {
        cur = path.join(cur, c);
        expect({ label, cur, link: fs.lstatSync(cur).isSymbolicLink() }).toEqual({ label, cur, link: false });
      }
    }
  });
});

// Fix round 4 (review M1): a Windows link target that is root-relative (`\data\run`: a root, no drive) names a
// folder on the LINK's own drive, as Windows follows it, never on the drive the process happens to run from.
describe('a win32 root-relative link target resolves on the link\'s drive', () => {
  const W = (...parts) => path.win32.join(...parts);
  test.each([['D:', W('D:\\', 'p')], ['E:', W('E:\\', 'work', 'p')]])('a link on %s', (drive, project) => {
    const m = modelFs('win32', { [project]: 'dir', [W(project, '.claude')]: { link: W('\\', 'data', 'shared') },
      [W(drive + '\\', 'data')]: 'dir', [W(drive + '\\', 'data', 'shared')]: 'dir',
      [W('C:\\', 'data', 'shared')]: 'dir', [W('Z:\\', 'data', 'shared')]: 'dir' });
    const r = pure(() => resolvePhysical(project, W(project, '.claude'), { io: m.fs, platform: 'win32', memo: null }));
    expect(r.touches).toEqual([]);
    expect(r.value).toEqual({ ok: true, physical: W(drive + '\\', 'data', 'shared'), exists: true });
  });
});
