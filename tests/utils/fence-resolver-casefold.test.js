'use strict';
/**
 * The letter-case rule of the resolver (src/utils/fence-resolver.js, contract point 6): where names
 * ignore case, a component spelled in another case is stepped through under the spelling its parent
 * LISTS. Every judgement (lstat, the link test, readlink, the next step) must then be made on that listed
 * entry, never on the caller's spelling: the operating system's case table and JavaScript's lowercasing
 * can disagree, so the caller's text may open one entry while the listing's only fold match is another.
 * When more than one listed entry folds to the caller's text, the component is refused.
 *
 * An injected model filesystem only (no real filesystem call): `eq` maps a spelling to the entry the
 * operating system would open for it (an assumed volume case table), as an OS does and JS cannot see.
 */
const path = require('path');
const { resolvePhysical, resolveBelow } = require('../../src/utils/fence-resolver');

/** nodes keyed by exact text: 'dir', 'file' or {link}; `eq`: spelling -> the node the OS opens. */
function osFs(P, nodes, eq = {}) {
  const calls = [];
  const fail = (code) => Object.assign(new Error(code), { code });
  const look = (p) => {
    const k = eq[p] || p;
    if (!(k in nodes)) { throw fail('ENOENT', p); }
    return { k, v: nodes[k] };
  };
  return { calls, fs: {
    realpathSync: (p) => { calls.push(['realpath', p]); look(p); return p; },
    lstatSync: (p) => { calls.push(['lstat', p]); const { v } = look(p); return { isSymbolicLink: () => typeof v === 'object' }; },
    readlinkSync: (p) => { calls.push(['readlink', p]); const { v } = look(p); if (typeof v !== 'object') { throw fail('EINVAL'); } return v.link; },
    readdirSync: (p) => {
      calls.push(['readdir', p]);
      let { k, v } = look(p);
      if (typeof v === 'object') { k = v.link; v = nodes[k]; }
      if (v !== 'dir') { throw fail('ENOTDIR', p); }
      return Object.keys(nodes).filter((n) => P.dirname(n) === k && n !== k)
        .map((n) => ({ name: P.basename(n), isSymbolicLink: () => typeof nodes[n] === 'object' }));
    },
  } };
}

const THETA = '\u03B8'; const THETA_SYM = '\u03D1'; const CAP_THETA_SYM = '\u03F4';
/** win32: `ϑ` a plain dir (what the OS opens for `θ`), `ϴ` (JS folds it to `θ`) a link out of the project. */
function win32Shape() {
  const W = path.win32;
  const nodes = { 'C:\\': 'dir', 'C:\\p': 'dir', [`C:\\p\\${THETA_SYM}`]: 'dir', [`C:\\p\\${CAP_THETA_SYM}`]: { link: 'C:\\outside' },
    'C:\\outside': 'dir', 'C:\\outside\\secret.txt': 'file', [`C:\\p\\${THETA_SYM}\\secret.txt`]: 'file' };
  const eq = { [`C:\\p\\${THETA}`]: `C:\\p\\${THETA_SYM}`, [`C:\\p\\${CAP_THETA_SYM}\\secret.txt`]: 'C:\\outside\\secret.txt' };
  return { W, m: osFs(W, nodes, eq) };
}

test('win32: the link the listing picks is judged as a link, never passed as the entry the caller\'s spelling opened', () => {
  const { m } = win32Shape();
  const r = resolvePhysical('C:\\p', `${THETA}\\secret.txt`, { io: m.fs, platform: 'win32', memo: null });
  expect(m.calls).toContainEqual(['lstat', `C:\\p\\${CAP_THETA_SYM}`]);
  expect(m.calls).toContainEqual(['readlink', `C:\\p\\${CAP_THETA_SYM}`]); // its target was read, so it was gated
  expect(r).toEqual({ ok: true, physical: 'C:\\outside\\secret.txt', exists: true }); // outside: containment then refuses
});

test('win32: below a root where no link may be, the same spelling is refused as a link', () => {
  const { m } = win32Shape();
  expect(resolveBelow('C:\\p', `${THETA}\\secret.txt`, { fs: m.fs, platform: 'win32', memo: null })).toMatchObject({ ok: false, reason: 'link' });
});

test('darwin: a name the volume treats as the same (another normal form) is judged on the listed entry', () => {
  const X = path.posix;
  const nodes = { '/': 'dir', '/p': 'dir', '/p/e\u0301': 'dir', '/p/\u00C9': { link: '/outside' }, '/outside': 'dir', '/outside/s': 'file' };
  const m = osFs(X, nodes, { '/p/\u00E9': '/p/e\u0301', '/p/\u00C9/s': '/outside/s' });
  expect(resolveBelow('/p', '\u00E9/s', { fs: m.fs, platform: 'darwin', memo: null })).toMatchObject({ ok: false, reason: 'link' });
});

test('two listed entries that fold to the caller\'s text: refused, whichever one the OS would open', () => {
  const W = path.win32;
  const m = osFs(W, { 'C:\\': 'dir', 'C:\\p': 'dir', 'C:\\p\\Ab': 'dir', 'C:\\p\\aB': { link: 'C:\\outside' }, 'C:\\outside': 'dir' }, { 'C:\\p\\ab': 'C:\\p\\Ab' });
  expect(resolvePhysical('C:\\p', 'ab', { io: m.fs, platform: 'win32', memo: null })).toMatchObject({ ok: false, reason: 'name' });
});

test('control: an ordinary letter-case variant of a plain dir is walked under its listed spelling', () => {
  const W = path.win32;
  const m = osFs(W, { 'C:\\': 'dir', 'C:\\p': 'dir', 'C:\\p\\Abc': 'dir' }, { 'C:\\p\\abc': 'C:\\p\\Abc' });
  expect(resolvePhysical('C:\\p', 'abc', { io: m.fs, platform: 'win32', memo: null })).toEqual({ ok: true, physical: 'C:\\p\\Abc', exists: true });
});
