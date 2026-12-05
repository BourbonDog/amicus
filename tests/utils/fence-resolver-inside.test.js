'use strict';
/**
 * The resolver's `inside` option (src/utils/fence-resolver.js :: resolvePhysical): every component the walk
 * steps to, and the path it ends on, must lie inside the trusted root (by its spelling or its real path).
 * A component outside is refused (reason 'outside') BEFORE it is looked at, so a link that leads out is
 * never stepped through. Without the option the walk is unchanged. Model filesystems only; an fs spy
 * refuses every real call.
 */
const path = require('path');
const { modelFs } = require('../helpers/model-fs');
const { installFsTouchSpy } = require('../helpers/fs-touch-spy');
const { resolvePhysical } = require('../../src/utils/fence-resolver');

function walk(platform, nodes, trusted, target, extra) {
  const m = modelFs(platform, nodes);
  const all = installFsTouchSpy(['']);
  let r;
  try { r = resolvePhysical(trusted, target, { io: m.fs, platform, memo: null, ...extra }); } finally { all.uninstall(); }
  expect(all.touches).toEqual([]);
  return { r, calls: m.calls.map(([op, p]) => [op, path.posix.resolve(p)]) };
}

const TREE = { '/': 'dir', '/h': 'dir', '/h/p': 'dir', '/h/p/in': 'dir', '/h/other': 'dir' };

test('a link whose target is a filesystem root, at the last component, is refused', () => {
  const { r } = walk('linux', { ...TREE, '/h/p/.claude': { link: '/' } }, '/h/p', '/h/p/.claude', { inside: true });
  expect(r).toEqual({ ok: false, reason: 'outside', at: '/h/p/.claude', viaLink: true });
});

test('a relative link that climbs out is refused before the folder it names is looked at', () => {
  const { r, calls } = walk('linux', { ...TREE, '/h/p/.claude': { link: '../other' }, '/h/other/x': 'dir' }, '/h/p', '/h/p/.claude/x', { inside: true });
  expect(r).toEqual({ ok: false, reason: 'outside', at: '/h/p/.claude', viaLink: true });
  expect(calls.filter(([, p]) => p.startsWith('/h/other'))).toEqual([]);
});

test('darwin: a component whose LISTED spelling lies outside is refused before that spelling is looked at', () => {
  // `..` climbs to `/h`, and `p` is listed there as `P`: by its listed spelling the walk would step outside `/h/p`.
  const nodes = { '/': 'dir', '/h': 'dir', '/h/P': 'dir', '/h/P/.claude': { link: '../p' } };
  const { r, calls } = walk('darwin', nodes, '/h/p', '/h/p/.claude', { inside: true, realBase: null });
  expect(r).toEqual({ ok: false, reason: 'outside', at: '/h/p/.claude', viaLink: true });
  expect(calls.filter(([op, p]) => op === 'lstat' && p === '/h/P')).toEqual([]);
});

test('control: a link to a folder inside the trusted root is followed', () => {
  const { r } = walk('linux', { ...TREE, '/h/p/.claude': { link: '/h/p/in' } }, '/h/p', '/h/p/.claude', { inside: true });
  expect(r).toEqual({ ok: true, physical: '/h/p/in', exists: true });
});

test('without the option, the same link out is followed as before', () => {
  const { r } = walk('linux', { ...TREE, '/h/p/.claude': { link: '../other' } }, '/h/p', '/h/p/.claude');
  expect(r).toEqual({ ok: true, physical: '/h/other', exists: true });
});
