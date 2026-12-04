'use strict';
/**
 * The resolver (src/utils/fence-resolver.js) and the sessions dir's door judge EVERY component of a
 * relative path that comes from a file or an id, so no caller has to remember to validate it:
 * - resolveBelow and resolveSessionsPath take one plain relative path: an absolute or drive-relative
 *   one, a `..`, `.` or empty component, or a result that is not strictly below the root is refused;
 * - an existing component must be spelled exactly as its parent lists it (a letter-case variant is
 *   taken in the listing's spelling; a short name or any other alias is refused), so an alias cannot
 *   name a link without the resolver judging that link;
 * - a component that does not exist yet must be a plain name: no control character anywhere, and on
 *   Windows no `:`, no trailing dot or space, no reserved device name and no short-name shape.
 * Driven through an injected model filesystem with every REAL filesystem call refused; planted
 * network addresses are TEST-NET-1 only and reach no real call.
 */
const path = require('path');
const { installFsTouchSpy } = require('../helpers/fs-touch-spy');
const { modelFs } = require('../helpers/model-fs');
const { resolveBelow } = require('../../src/utils/fence-resolver');
const { resolveSessionsPath } = require('../../src/session-manager');
require('../../src/council/run-text'); // loaded before the spy: the refusal text needs it

const CTRL = `x${String.fromCharCode(1)}y`;
/** fn() with every REAL filesystem call refused and recorded. */
function pure(fn) {
  const spy = installFsTouchSpy(['']);
  try { return { value: fn(), touches: spy.touches }; } finally { spy.uninstall(); }
}
const ROOTS = { linux: '/r', darwin: '/r', win32: 'C:\\r' };
const J = (platform, ...parts) => (platform === 'win32' ? path.win32 : path.posix).join(...parts);

describe('resolveBelow refuses a relative path that is not plainly below its root', () => {
  const HOSTILE = (platform) => [
    ['..', '..'], ['../../x', '../../x'], ['a/../b', 'a/../b'], ['.', '.'], ['a/./b', 'a/./b'], ['empty', ''],
    ['a//b', 'a//b'], ['a trailing separator', 'a/'],
    ['an absolute path', platform === 'win32' ? 'C:\\elsewhere\\x' : '/elsewhere/x'],
    ['a rooted path', platform === 'win32' ? '\\elsewhere' : '/'],
    ['a drive-relative path', 'C:x'],
    ['a network root', platform === 'win32' ? '\\\\192.0.2.1\\s\\x' : '//192.0.2.1/s/x'],
    ['a control character', CTRL],
  ];
  for (const platform of Object.keys(ROOTS)) {
    test.each(HOSTILE(platform))(`${platform}: %s is refused, with no filesystem call`, (_label, rel) => {
      const root = ROOTS[platform];
      const m = modelFs(platform, { [root]: 'dir', [J(platform, root, 'a')]: 'dir', [J(platform, root, 'a', 'b')]: 'dir' });
      const r = pure(() => resolveBelow(root, rel, { fs: m.fs, platform, memo: null }));
      expect(r.value.ok).toBe(false);
      expect(r.touches).toEqual([]);
    });
    test(`${platform}: a plain entry and a plain nested path are resolved below the root (control)`, () => {
      const root = ROOTS[platform];
      const m = modelFs(platform, { [root]: 'dir', [J(platform, root, 'a')]: 'dir', [J(platform, root, 'a', 'b')]: 'dir' });
      expect(pure(() => resolveBelow(root, 'a', { fs: m.fs, platform, memo: null })).value)
        .toEqual({ ok: true, physical: J(platform, root, 'a'), exists: true });
      expect(pure(() => resolveBelow(root, J(platform, 'a', 'b', 'new'), { fs: m.fs, platform, memo: null })).value)
        .toEqual({ ok: true, physical: J(platform, root, 'a', 'b', 'new'), exists: false });
    });
  }
});

describe('Windows: a name that is not a plain entry is refused, existing or not', () => {
  const root = 'C:\\r';
  const NET = '\\\\192.0.2.1\\s';
  const tree = () => modelFs('win32', {
    [root]: 'dir', [`${root}\\victimlongname`]: { link: NET, enoent: true }, [`${root}\\longdirname`]: 'dir',
    [`${root}\\LongDir`]: 'dir',
  }, { [`${root}\\VICTIM~1`]: `${root}\\victimlongname`, [`${root}\\LONGDI~1`]: `${root}\\longdirname` });
  test.each([
    ['a short name of a link Windows cannot stat', 'VICTIM~1\\metadata.json'],
    ['a trailing dot', 'victimlongname.\\metadata.json'],
    ['a trailing space', 'victimlongname \\metadata.json'],
    ['a stream', 'victimlongname::$DATA'],
    ['a named stream', 'x:y'],
    ['a reserved device name', 'CON'],
    ['a reserved device name with an extension', 'nul.txt'],
    ['a short name of an ordinary directory', 'LONGDI~1'],
    ['a short-name shape that does not exist', 'x~1'],
    ['a control character', CTRL],
  ])('%s is refused', (_label, rel) => {
    const m = tree();
    const r = pure(() => resolveBelow(root, rel, { fs: m.fs, platform: 'win32', memo: null }));
    expect(r.value.ok).toBe(false);
    expect(r.touches).toEqual([]);
    expect(m.calls.filter(([, p]) => /192\.0\.2\.1/.test(String(p)))).toEqual([]);
  });
  test('a letter-case variant of an existing entry is resolved in the listing\'s own spelling', () => {
    const m = tree();
    expect(pure(() => resolveBelow(root, 'longdir\\x', { fs: m.fs, platform: 'win32', memo: null })).value)
      .toEqual({ ok: true, physical: `${root}\\LongDir\\x`, exists: false });
  });
  test('a letter-case variant of a link Windows cannot stat is refused as that link', () => {
    const m = tree();
    expect(pure(() => resolveBelow(root, 'VICTIMLONGNAME\\metadata.json', { fs: m.fs, platform: 'win32', memo: null })).value.ok).toBe(false);
  });
  test('control: a plain new name below an existing entry is accepted', () => {
    const m = tree();
    expect(pure(() => resolveBelow(root, 'LongDir\\new-1', { fs: m.fs, platform: 'win32', memo: null })).value)
      .toEqual({ ok: true, physical: `${root}\\LongDir\\new-1`, exists: false });
  });
});

describe('darwin: an existing component is spelled as listed', () => {
  test('a letter-case variant resolves to the listed spelling; a component the listing does not hold but lstat finds is refused', () => {
    const m = modelFs('darwin', { '/r': 'dir', '/r/Sess': 'dir' }, { '/r/alias': '/r/Sess' });
    expect(pure(() => resolveBelow('/r', 'sess', { fs: m.fs, platform: 'darwin', memo: null })).value)
      .toEqual({ ok: true, physical: '/r/Sess', exists: true });
    expect(pure(() => resolveBelow('/r', 'alias', { fs: m.fs, platform: 'darwin', memo: null })).value.ok).toBe(false);
  });
});

describe('the sessions dir\'s door judges its `rel` the same way', () => {
  const HOSTILE = [['..', '..'], ['../../x', '../../x'], ['an absolute path', '/elsewhere'], ['a drive-relative path', 'C:x'],
    ['.', '.'], ['a//b', 'a//b'], ['a/../b', 'a/../b'], ['a control character', CTRL]];
  const tree = () => modelFs('linux', { '/p': 'dir', '/p/.claude': 'dir', '/p/.claude/amicus_sessions': 'dir',
    '/p/.claude/amicus_sessions/s1': 'dir', '/p/.claude/amicus_sessions/s1/sub': 'dir',
    '/p/.claude/amicus_sessions/s1/sub/deep': { link: '/q' }, '/q': 'dir' });
  test.each(HOSTILE)('%s is refused', (_label, rel) => {
    const m = tree();
    const r = pure(() => resolveSessionsPath('/p', rel, { fs: m.fs, platform: 'linux', memo: null }));
    expect(r.value.ok).toBe(false);
    expect(r.touches).toEqual([]);
  });
  test('a link deeper below the sessions dir, on the path a caller opens, is refused', () => {
    const m = tree();
    expect(pure(() => resolveSessionsPath('/p', 's1/sub/deep/x', { fs: m.fs, platform: 'linux', memo: null })).value.ok).toBe(false);
  });
  test('control: a plain entry, and a plain path below it, are accepted', () => {
    const m = tree();
    expect(pure(() => resolveSessionsPath('/p', 's1', { fs: m.fs, platform: 'linux', memo: null })).value)
      .toEqual({ ok: true, physical: '/p/.claude/amicus_sessions/s1', exists: true });
    expect(pure(() => resolveSessionsPath('/p', 's2/metadata.json', { fs: m.fs, platform: 'linux', memo: null })).value)
      .toEqual({ ok: true, physical: '/p/.claude/amicus_sessions/s2/metadata.json', exists: false });
  });
});
