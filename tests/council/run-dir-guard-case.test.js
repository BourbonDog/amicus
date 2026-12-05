'use strict';
/**
 * The council run dir's `inside` door (src/council/run-dir-guard.js :: guardRunDir) and letter case.
 * - On darwin, an absolute run dir that spells the project folder in another letter case lies inside the
 *   project when the project's own volume ignores case: the resolver walks it from the project, under the
 *   spellings the project's folders list (src/utils/fence-resolver.js, contract point 6). Whether the volume
 *   ignores case is asked of the TRUSTED project only: its path and the same path with every letter's case
 *   swapped must be one entry (lstat: same device and inode). The run dir's own text is never looked at for it.
 * - On a case-sensitive darwin volume, and always on Linux, `/p/Proj` and `/p/proj` are two folders: such a
 *   run dir is refused, and the refusal says it does not lie inside the project, without naming a link.
 * - A run dir that leaves the project through a link is refused naming the link, as before.
 * Every row runs on every host: `platform` and a model filesystem are injected, and a spy refuses every REAL
 * filesystem call.
 */
const path = require('path');
const { guardRunDir } = require('../../src/council/run-dir-guard');
const { installFsTouchSpy } = require('../helpers/fs-touch-spy');

/**
 * nodes: exact path -> 'dir' | {link}; `fold`: lookups ignore letter case (a case-insensitive volume). Every entry
 * has its own inode; a lookup by another spelling answers the same entry. Every call is recorded.
 */
function volume(P, nodes, fold) {
  const calls = [];
  const norm = (p) => (fold ? P.resolve(p).toLowerCase() : P.resolve(p));
  const byKey = new Map(Object.entries(nodes).map(([k, v], i) => [norm(k), { name: P.basename(k), v, ino: i + 1, path: P.resolve(k) }]));
  const fail = (code, p) => Object.assign(new Error(`${code} ${p}`), { code });
  const get = (p) => { const n = byKey.get(norm(p)); if (!n) { throw fail('ENOENT', p); } return n; };
  const isLink = (n) => typeof n.v === 'object';
  return { calls, fs: {
    realpathSync: (p) => { calls.push(['realpath', p]); return get(p).path; },
    lstatSync: (p) => { calls.push(['lstat', p]); const n = get(p); return { isSymbolicLink: () => isLink(n), isFile: () => false, isDirectory: () => n.v === 'dir', ino: n.ino, dev: 7 }; },
    readlinkSync: (p) => { calls.push(['readlink', p]); const n = get(p); if (!isLink(n)) { throw fail('EINVAL', p); } return n.v.link; },
    readdirSync: (p) => {
      calls.push(['readdir', p]);
      const d = get(p);
      if (d.v !== 'dir') { throw fail('ENOTDIR', p); }
      return [...byKey.values()].filter((n) => n.path !== d.path && P.dirname(n.path) === d.path).map((n) => ({ name: n.name, isSymbolicLink: () => isLink(n) }));
    },
  } };
}

const X = path.posix;
const PROJECT = '/Users/ann/Proj';
const TREE = { '/': 'dir', '/Users': 'dir', '/Users/ann': 'dir', '/Users/ann/Proj': 'dir', '/Users/ann/Proj/Out': 'dir', '/elsewhere': 'dir' };
const NOT_INSIDE = /does not lie inside the project/;

let spy;
beforeEach(() => { spy = installFsTouchSpy(['']); });
afterEach(() => { spy.uninstall(); expect(spy.touches).toEqual([]); });

const guard = (platform, m, runDir) => guardRunDir(PROJECT, runDir, { inside: true, flag: 'an --out-dir', deps: { fs: m.fs, platform, memo: null } });

describe('darwin, a volume that ignores case', () => {
  test('an out-dir spelling the project in another case is inside: placed under the listed spellings', () => {
    const m = volume(X, TREE, true);
    expect(guard('darwin', m, '/users/ANN/proj/out')).toEqual({ ok: true, physical: '/Users/ann/Proj/Out', exists: true });
    expect(guard('darwin', m, '/users/ann/proj/new-run')).toEqual({ ok: true, physical: '/Users/ann/Proj/new-run', exists: false });
  });

  test('the volume is asked about the project only, never about the out-dir\'s own spelling of it', () => {
    const m = volume(X, TREE, true);
    guard('darwin', m, '/users/ann/proj/out');
    const looked = m.calls.filter(([k]) => k === 'lstat' || k === 'realpath').map(([, p]) => p);
    expect(looked).toContain('/uSERS/ANN/pROJ'); // the project with every letter's case swapped
    expect(looked.filter((p) => /^\/users/.test(p))).toEqual([]); // nothing under the out-dir's spelling
  });

  test('control: an out-dir outside the project in any case is still refused, naming no link', () => {
    const m = volume(X, TREE, true);
    const r = guard('darwin', m, '/ELSEWHERE/run');
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(NOT_INSIDE);
    expect(r.message).not.toMatch(/link/);
  });

  test('a case-folded sibling of the project is not the project', () => {
    const m = volume(X, { ...TREE, '/Users/ann/Proj2': 'dir' }, true);
    const r = guard('darwin', m, '/users/ann/proj2/out');
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(NOT_INSIDE);
  });
});

describe('a volume that does not ignore case: /Users/ann/Proj and /users/ann/proj are two folders', () => {
  test('darwin, case-sensitive: refused as not inside the project, and the refusal names no link', () => {
    const m = volume(X, { ...TREE, '/users': 'dir', '/users/ann': 'dir', '/users/ann/proj': 'dir' }, false);
    const r = guard('darwin', m, '/users/ann/proj/out');
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(NOT_INSIDE);
    expect(r.message).not.toMatch(/link/);
  });

  test('darwin, case-sensitive, the swapped spelling a different folder: refused (not the same entry)', () => {
    const swapped = { '/uSERS': 'dir', '/uSERS/ANN': 'dir', '/uSERS/ANN/pROJ': 'dir' };
    const m = volume(X, { ...TREE, ...swapped, '/users': 'dir', '/users/ann': 'dir', '/users/ann/proj': 'dir' }, false);
    const r = guard('darwin', m, '/users/ann/proj/out');
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(NOT_INSIDE);
  });

  test('linux: refused as not inside the project, without asking the volume anything', () => {
    const m = volume(X, TREE, false);
    const r = guard('linux', m, '/users/ann/proj/out');
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(NOT_INSIDE);
    expect(r.message).not.toMatch(/link/);
    expect(m.calls.filter(([, p]) => /pROJ/.test(p))).toEqual([]);
  });

  test('control: linux, the project spelled as it is, is inside', () => {
    const m = volume(X, TREE, false);
    expect(guard('linux', m, '/Users/ann/Proj/Out')).toEqual({ ok: true, physical: '/Users/ann/Proj/Out', exists: true });
  });
});

describe('the link wording is kept for a link', () => {
  test.each(['darwin', 'linux'])('%s: an out-dir that leaves the project through a link is refused naming the link', (platform) => {
    const m = volume(X, { ...TREE, '/Users/ann/Proj/jump': { link: '/elsewhere' } }, platform === 'darwin');
    const r = guard(platform, m, '/Users/ann/Proj/jump/run');
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/leads, through a link, to a folder outside the project/);
  });
});

test('control: win32 already compares the project in any case', () => {
  const W = path.win32;
  const m = volume(W, { 'C:\\': 'dir', 'C:\\Users': 'dir', 'C:\\Users\\ann': 'dir', 'C:\\Users\\ann\\Proj': 'dir' }, true);
  const r = guardRunDir('C:\\Users\\ann\\Proj', 'c:\\users\\ann\\proj\\run', { inside: true, deps: { fs: m.fs, platform: 'win32', memo: null } });
  expect(r).toMatchObject({ ok: true, exists: false });
});
