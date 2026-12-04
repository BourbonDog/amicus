'use strict';
/**
 * path-fence.js :: resolveInProject, the door for a path a file recorded RELATIVE to the project (a
 * session's `filesRead` and `filesWritten` entries), on a REAL tree: its text must stay inside the
 * project, a link on the way is followed only to a target the text gate passes, and the physical path
 * reached must lie inside the project. Links point at LOCAL directories under the OS temp dir only.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { tempRoot } = require('../helpers/temp-root'); // canonical temp roots (8.3 names expanded)
const { resolveInProject } = require('../../src/utils/path-fence');

const DIR_LINK = process.platform === 'win32' ? 'junction' : 'dir';
let root; let project; let outside;
beforeEach(() => {
  root = tempRoot('in-project-');
  project = path.join(root, 'proj');
  outside = path.join(root, 'outside');
  fs.mkdirSync(path.join(project, 'src'), { recursive: true });
  fs.mkdirSync(path.join(project, 'real'), { recursive: true });
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'a.txt'), 'outside');
  fs.writeFileSync(path.join(project, 'real', 'a.txt'), 'inside');
  fs.writeFileSync(path.join(project, 'src', 'b.txt'), 'b');
  fs.symlinkSync(outside, path.join(project, 'lib'), DIR_LINK); // a link to a LOCAL directory outside the project
  fs.symlinkSync(path.join(project, 'real'), path.join(project, 'alias'), DIR_LINK); // a link that stays inside
});
afterEach(() => {
  for (const l of ['lib', 'alias']) { try { fs.unlinkSync(path.join(project, l)); } catch { /* gone */ } } // links first
  fs.rmSync(root, { recursive: true, force: true });
});

describe('refused', () => {
  test.each([
    ['a path through a link to a local directory outside the project', () => 'lib/a.txt'],
    ['the link to a local directory outside the project itself', () => 'lib'],
    ['`..`', () => '..'],
    ['a `..` chain out of the project', () => '../outside/a.txt'],
    ['a `..` chain through a subdirectory', () => 'src/../../outside/a.txt'],
    ['a `..` chain after the link, out of the project', () => 'lib/../../outside/a.txt'],
    ['an absolute path', () => path.join(outside, 'a.txt')],
    ['an absolute path inside the project', () => path.join(project, 'src', 'b.txt')],
    ['a drive-relative path', () => 'C:outside'],
    ['a POSIX-rooted path', () => '/outside/a.txt'],
    ['empty', () => ''],
    ['not a string', () => 7],
  ])('%s', (_label, rel) => {
    expect(resolveInProject(project, rel())).toEqual({ ok: false });
  });
});

describe('accepted (controls)', () => {
  test('a plain file: its physical path', () => {
    expect(resolveInProject(project, path.join('src', 'b.txt'))).toEqual({ ok: true, physical: path.join(project, 'src', 'b.txt'), exists: true });
  });
  test('a file through a link that stays inside the project: the physical path, not the link\'s spelling', () => {
    expect(resolveInProject(project, path.join('alias', 'a.txt'))).toEqual({ ok: true, physical: path.join(project, 'real', 'a.txt'), exists: true });
  });
  test('a missing file: exists false, and the path it would have', () => {
    expect(resolveInProject(project, path.join('src', 'missing.txt'))).toEqual({ ok: true, physical: path.join(project, 'src', 'missing.txt'), exists: false });
  });
});
