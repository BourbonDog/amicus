'use strict';
/**
 * The link walk in front of fenceRunDir's realpath (src/utils/link-walk.js) follows a link the way
 * the kernel does: a RELATIVE target's own components are walked one by one from the link's
 * directory, each looked at with lstat before it is traversed, and `..` pops the PHYSICAL path
 * reached so far (not the target string). Every path is judged by the text gate before it is looked
 * at, so a climb or a link chain into a network, device or macOS /net path is refused without any
 * filesystem call on it.
 *
 * The filesystem here is a small injected model (no real link is created), driven through ONE
 * injected fs object under a spy that refuses every real filesystem call. Simulated POSIX (darwin,
 * linux) and Windows semantics. Planted addresses are TEST-NET-1 only.
 */
const path = require('path');
const { installFsTouchSpy } = require('./helpers/fs-touch-spy');
const { fenceRunDir } = require('../src/utils/path-fence');

/** A model filesystem: `nodes` maps a path to 'dir' or {link: target}. Records every call. */
function modelFs(platform, nodes) {
  const P = platform === 'win32' ? path.win32 : path.posix;
  const key = (p) => (platform === 'win32' ? P.resolve(p).toLowerCase() : P.resolve(p));
  const map = new Map(Object.entries(nodes).map(([k, v]) => [key(k), v]));
  const calls = [];
  const enoent = (p) => Object.assign(new Error(`ENOENT ${p}`), { code: 'ENOENT' });
  const node = (p) => { if (!map.has(key(p))) { throw enoent(p); } return map.get(key(p)); };
  /** realpath through the model: follows links component by component (physically). */
  const realpath = (p, hops = 0) => {
    if (hops > 40) { throw Object.assign(new Error('ELOOP'), { code: 'ELOOP' }); }
    const abs = P.resolve(p); const root = P.parse(abs).root;
    let cur = root;
    for (const comp of abs.slice(root.length).split(P.sep).filter(Boolean)) {
      const next = P.join(cur, comp);
      const n = node(next);
      cur = n === 'dir' ? next : realpath(P.resolve(P.dirname(next), n.link), hops + 1);
    }
    return cur;
  };
  return {
    calls,
    fs: {
      realpathSync: (p) => { calls.push(['realpath', p]); return realpath(p); },
      lstatSync: (p) => { calls.push(['lstat', p]); const n = node(p); return { isSymbolicLink: () => n !== 'dir' }; },
      readlinkSync: (p) => { calls.push(['readlink', p]); const n = node(p); if (n === 'dir') { throw Object.assign(new Error('EINVAL'), { code: 'EINVAL' }); } return n.link; },
      readdirSync: (p) => {
        calls.push(['readdir', p]); node(p);
        const base = key(p);
        return [...map.keys()].filter((k) => P.dirname(k) === base && k !== base).map((k) => P.basename(k));
      },
    },
  };
}
/** fenceRunDir through the model, with every REAL filesystem call refused. */
function fence(platform, nodes, project, target) {
  const m = modelFs(platform, nodes);
  const spy = installFsTouchSpy(['']);
  let value;
  try { value = fenceRunDir(project, target, { fs: m.fs, platform }); } finally { spy.uninstall(); }
  return { value, calls: m.calls, touches: spy.touches };
}
const touchedNet = (calls) => calls.filter(([, p]) => /192\.0\.2\.4/.test(String(p)));

describe('simulated POSIX (darwin): relative targets are walked physically', () => {
  const base = { '/': 'dir', '/p': 'dir', '/p/x': 'dir' };

  test('run -> sub/../x beside sub -> /net/<host>/d is refused, and nothing under /net is looked at', () => {
    const r = fence('darwin', { ...base, '/p/sub': { link: '/net/192.0.2.4/d' }, '/p/run': { link: 'sub/../x' } }, '/p', '/p/run');
    expect(r.value).toEqual({ ok: false, reason: 'escapes' });
    expect(touchedNet(r.calls)).toEqual([]);
    expect(r.calls.filter(([op, p]) => op === 'realpath' && p === '/p/run')).toEqual([]);
    expect(r.touches).toEqual([]);
  });

  test('a relative climb ../../net/<host>/x is refused before /net is looked at', () => {
    const r = fence('darwin', { ...base, '/p/run': { link: '../../net/192.0.2.4/x' } }, '/p', '/p/run');
    expect(r.value).toEqual({ ok: false, reason: 'escapes' });
    expect(r.calls.filter(([, p]) => String(p).startsWith('/net'))).toEqual([]);
  });

  test('`..` pops the physical path: run -> lnk/../ok where lnk -> /p/deep/inner resolves to /p/deep/ok (inside)', () => {
    const nodes = { ...base, '/p/deep': 'dir', '/p/deep/inner': 'dir', '/p/deep/ok': 'dir',
      '/p/lnk': { link: '/p/deep/inner' }, '/p/run': { link: 'lnk/../ok' } };
    const r = fence('darwin', nodes, '/p', '/p/run');
    // The walk looked at /p/deep/ok, the physical result, not the lexical /p/ok. (The verdict is then
    // realpath's: the model's, like Node's, resolves the target string lexically.)
    expect(r.calls).toContainEqual(['lstat', '/p/deep/ok']);
    expect(r.calls).not.toContainEqual(['lstat', '/p/ok']);
  });

  test('a local relative target inside the project is followed (unchanged)', () => {
    const r = fence('darwin', { ...base, '/p/sub': 'dir', '/p/run': { link: 'sub/../x' } }, '/p', '/p/run');
    expect(r.value).toMatchObject({ ok: true, realTarget: '/p/x' });
  });

  test('a chain longer than the hop limit is refused (ELOOP)', () => {
    const nodes = { ...base };
    for (let i = 0; i < 20; i++) { nodes[`/p/l${i}`] = { link: `l${i + 1}` }; }
    nodes['/p/l20'] = 'dir';
    expect(fence('darwin', nodes, '/p', '/p/l0').value).toEqual({ ok: false, reason: 'unreadable', code: 'ELOOP' });
  });

  test('a short chain is followed', () => {
    const r = fence('darwin', { ...base, '/p/a': { link: 'b' }, '/p/b': { link: './c' }, '/p/c': 'dir' }, '/p', '/p/a');
    expect(r.value).toMatchObject({ ok: true, realTarget: '/p/c' });
  });
});

describe('simulated POSIX (linux): /net is an ordinary directory, only the Windows-root rule applies', () => {
  test('run -> sub/../x beside sub -> /net/<host>/d is walked physically (no /net rule on linux); realpath decides', () => {
    const nodes = { '/': 'dir', '/p': 'dir', '/net': 'dir', '/net/192.0.2.4': 'dir', '/net/192.0.2.4/d': 'dir', '/net/192.0.2.4/x': 'dir',
      '/p/sub': { link: '/net/192.0.2.4/d' }, '/p/run': { link: 'sub/../x' } };
    const r = fence('linux', nodes, '/p', '/p/run');
    // The walk reached the PHYSICAL /net/192.0.2.4/x (on linux a local directory), not the lexical /p/x.
    expect(r.calls).toContainEqual(['lstat', '/net/192.0.2.4/x']);
    expect(r.calls).not.toContainEqual(['lstat', '/p/x']);
    expect(r.value.ok).toBe(false); // the model's realpath, like Node's, resolves the target lexically to the missing /p/x
  });
});

describe('simulated Windows', () => {
  const base = { 'C:\\': 'dir', 'C:\\p': 'dir', 'C:\\p\\x': 'dir' };

  test('run -> sub\\..\\x beside sub -> \\\\<host>\\share is refused, and the share is never looked at', () => {
    const r = fence('win32', { ...base, 'C:\\p\\sub': { link: '\\\\192.0.2.4\\share' }, 'C:\\p\\run': { link: 'sub\\..\\x' } }, 'C:\\p', 'C:\\p\\run');
    expect(r.value).toEqual({ ok: false, reason: 'escapes' });
    expect(touchedNet(r.calls)).toEqual([]);
  });

  test('a relative target spelled with forward slashes is walked the same way', () => {
    const r = fence('win32', { ...base, 'C:\\p\\sub': { link: '//192.0.2.4/share' }, 'C:\\p\\run': { link: 'sub/../x' } }, 'C:\\p', 'C:\\p\\run');
    expect(r.value).toEqual({ ok: false, reason: 'escapes' });
    expect(touchedNet(r.calls)).toEqual([]);
  });

  test('a local relative target inside the project is followed (unchanged)', () => {
    const r = fence('win32', { ...base, 'C:\\p\\sub': 'dir', 'C:\\p\\run': { link: 'sub\\..\\x' } }, 'C:\\p', 'C:\\p\\run');
    expect(r.value).toMatchObject({ ok: true });
  });
});
