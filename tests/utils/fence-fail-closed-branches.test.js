'use strict';
/**
 * The resolver's fail-closed branches, each on its own (src/utils/fence-resolver.js), with an injected
 * model filesystem (no real filesystem call; paths are fake local ones):
 * - a listing whose entries are objects without isSymbolicLink cannot rule a link out: refused;
 * - an lstat that answers nothing (`!st`) is refused as unreadable at that component, not crashed into;
 * - a parent that exists but cannot be listed (EACCES) is refused, never read as "not listed".
 * The real-fs halves (a missing readlink or realpath on the `fs` module) are in
 * tests/fence-fail-closed.test.js.
 */
const { resolvePhysical, linksIn } = require('../../src/utils/fence-resolver');

/** A model fs over posix paths: /p (dir), /p/a (dir); `over` replaces any of the four calls. */
function io(over = {}) {
  const dirs = new Set(['/', '/p', '/p/a']);
  const fail = (code, p) => Object.assign(new Error(`${code} ${p}`), { code });
  return {
    realpathSync: (p) => p,
    lstatSync: (p) => { if (!dirs.has(p)) { throw fail('ENOENT', p); } return { isSymbolicLink: () => false }; },
    readlinkSync: (p) => { throw fail('EINVAL', p); },
    readdirSync: (p) => {
      if (!dirs.has(p)) { throw fail('ENOENT', p); }
      return [...dirs].filter((d) => d !== '/' && d.slice(0, d.lastIndexOf('/')) === (p === '/' ? '' : p))
        .map((d) => ({ name: d.slice(d.lastIndexOf('/') + 1), isSymbolicLink: () => false }));
    },
    ...over,
  };
}
const opts = (over) => ({ io: io(over), platform: 'linux', memo: null });

test('control: the model walks /p/a', () => {
  expect(resolvePhysical('/p', '/p/a', opts())).toEqual({ ok: true, physical: '/p/a', exists: true });
});

test('a listing of objects without isSymbolicLink cannot rule a link out: linksIn refuses it', () => {
  expect(linksIn('/p', { io: io({ readdirSync: () => [{ name: 'a' }] }), memo: null })).toEqual({ ok: false, code: 'EINVAL' });
});

test('an lstat that answers nothing is refused as unreadable at that component (code EINVAL), not a crash', () => {
  const r = resolvePhysical('/p', '/p/a', opts({ lstatSync: () => undefined }));
  expect(r).toEqual({ ok: false, reason: 'unreadable', code: 'EINVAL', at: '/p/a' });
});

test('a parent that exists but cannot be listed refuses the component (EACCES), never "not listed"', () => {
  const denied = (p) => { throw Object.assign(new Error(`EACCES ${p}`), { code: 'EACCES' }); };
  const r = resolvePhysical('/p', '/p/a', opts({ readdirSync: denied }));
  expect(r).toEqual({ ok: false, reason: 'unreadable', code: 'EACCES', at: '/p/a' });
});
