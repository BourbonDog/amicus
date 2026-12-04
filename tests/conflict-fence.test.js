'use strict';
/**
 * conflict.js :: detectConflicts reads a session's `filesWritten` (a FILE-derived list, reached from
 * resume through session-utils.js :: finalizeSession): each entry goes through path-fence.js ::
 * resolveInProject, and an entry it refuses is skipped, never stat-ed. Links point at LOCAL decoy
 * directories under the OS temp dir.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { tempRoot } = require('./helpers/temp-root'); // canonical temp roots (8.3 names expanded)
const { installDecoySpy } = require('./helpers/fs-decoy-spy');
const { detectConflicts } = require('../src/conflict');

const DIR_LINK = process.platform === 'win32' ? 'junction' : 'dir';
let root; let project; let outside;
beforeEach(() => {
  root = tempRoot('conflict-fence-');
  project = path.join(root, 'proj');
  outside = path.join(root, 'outside');
  fs.mkdirSync(path.join(project, 'src'), { recursive: true });
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'a.txt'), 'changed outside');
  fs.writeFileSync(path.join(project, 'src', 'b.txt'), 'changed inside');
  fs.symlinkSync(outside, path.join(project, 'lib'), DIR_LINK);
});
afterEach(() => {
  try { fs.unlinkSync(path.join(project, 'lib')); } catch { /* gone */ } // the link first
  fs.rmSync(root, { recursive: true, force: true });
});

test('a refused entry is skipped and never looked at; an ordinary changed file is still reported', () => {
  const start = new Date(Date.now() - 60 * 60 * 1000);
  const written = ['../outside/a.txt', path.join(outside, 'a.txt'), 'lib/a.txt', 'C:outside', 7, 'src/b.txt'];
  // Watched, not refused: the resolver may look AT what a link leads to (lstat, a listing) before it
  // refuses the entry by containment; detectConflicts itself must never stat or test it.
  const spy = installDecoySpy([path.join(outside, 'a.txt')], { refuse: false });
  let conflicts;
  try { conflicts = detectConflicts({ written }, project, start); } finally { spy.uninstall(); }
  expect(spy.touches.filter((t) => !/^(lstatSync|readdirSync|readlinkSync)\(/.test(t))).toEqual([]);
  expect(conflicts.map((c) => c.file)).toEqual(['src/b.txt']);
});
