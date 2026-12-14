// tests/utils/engine-prepare-marker.test.js
'use strict';

/**
 * src/utils/engine-prepare-marker.js: the unfinished-preparation marker (B-ENG-10 (a)), on real temp folders. A
 * marker is written just before npm starts and removed only after a verified success, so a folder a preparation left
 * half-done (an older package-lock.json plus a partial node_modules passes the engine's own skip test) is never read
 * as prepared. Modification times are set with fs.utimesSync; no test reads or writes a real engine folder.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const mk = require('../../src/utils/engine-prepare-marker');
const ef = require('../../src/utils/engine-prepare-folder');

const V = '1.18.15';

let tmp;
let dir;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-prepare-marker-'));
  dir = path.join(tmp, 'opencode');
  fs.mkdirSync(dir);
});
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

const markerFile = () => path.join(dir, mk.MARKER_FILE);
const lockFile = () => path.join(dir, 'package-lock.json');

/** The folder npm leaves: package.json, a lock listing the plugin, node_modules with (or without) the plugin's own package.json. */
function writePrepared({ plugin = true } = {}) {
  fs.mkdirSync(path.join(dir, 'node_modules'), { recursive: true });
  if (plugin) {
    fs.mkdirSync(path.join(dir, 'node_modules', '@opencode-ai', 'plugin'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'node_modules', '@opencode-ai', 'plugin', 'package.json'), JSON.stringify({ name: '@opencode-ai/plugin', version: V }));
  }
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ dependencies: { '@opencode-ai/plugin': V } }));
  fs.writeFileSync(lockFile(), JSON.stringify({ packages: { '': { dependencies: { '@opencode-ai/plugin': V } } } }));
}

/** Set a file's modification (and access) time, in seconds since the epoch. */
const setMtime = (file, seconds) => fs.utimesSync(file, seconds, seconds);
const T = 1700000000;

test('MARKER_FILE is the exact name', () => {
  expect(mk.MARKER_FILE).toBe('.amicus-prepare-unfinished');
});

test('markUnfinished writes the marker; isUnfinished is then true; clearUnfinished removes it', () => {
  expect(mk.isUnfinished(dir)).toBe(false);
  expect(mk.markUnfinished(dir, { now: () => 12345 })).toEqual({ ok: true });
  expect(JSON.parse(fs.readFileSync(markerFile(), 'utf8'))).toEqual({ pid: process.pid, at: 12345 });
  expect(mk.isUnfinished(dir)).toBe(true);
  expect(mk.markUnfinished(dir, { now: () => 67890 })).toEqual({ ok: true }); // not exclusive: it overwrites
  expect(JSON.parse(fs.readFileSync(markerFile(), 'utf8'))).toEqual({ pid: process.pid, at: 67890 });
  expect(mk.clearUnfinished(dir)).toBe(true);
  expect(fs.existsSync(markerFile())).toBe(false);
  expect(mk.isUnfinished(dir)).toBe(false);
  expect(mk.clearUnfinished(dir)).toBe(true); // no marker: nothing to remove
});

test('a marker in a folder that passes isFolderPrepared is still unfinished when package-lock.json is older', () => {
  // The B-ENG-10 (a) shape: a failed or stopped npm left an older lock and a partial node_modules.
  writePrepared({ plugin: false });
  mk.markUnfinished(dir);
  setMtime(lockFile(), T);
  setMtime(markerFile(), T + 60);
  expect(ef.isFolderPrepared(dir)).toBe(true); // the engine's own skip test passes
  expect(mk.isUnfinished(dir)).toBe(true);
  writePrepared(); // the plugin's own files too: an older lock still does not supersede the marker
  setMtime(lockFile(), T);
  expect(mk.isUnfinished(dir)).toBe(true);
});

test('a marker is superseded when the plugin\'s package.json exists and package-lock.json is strictly newer; nothing is written', () => {
  writePrepared();
  mk.markUnfinished(dir);
  setMtime(markerFile(), T);
  setMtime(lockFile(), T + 1);
  const watched = { ...fs, writeFileSync: jest.fn(), rmSync: jest.fn(), unlinkSync: jest.fn(), renameSync: jest.fn(), utimesSync: jest.fn() };
  expect(mk.isUnfinished(dir, { fs: watched })).toBe(false);
  for (const m of ['writeFileSync', 'rmSync', 'unlinkSync', 'renameSync', 'utimesSync']) { expect([m, watched[m].mock.calls]).toEqual([m, []]); }
  expect(mk.isUnfinished(dir)).toBe(false);
  expect(fs.existsSync(markerFile())).toBe(true); // isUnfinished never writes: the marker is still there
});

test.each([
  ['the plugin\'s own package.json is missing', () => { writePrepared({ plugin: false }); }],
  ['the folder fails isFolderPrepared (package.json names a dependency the lock lacks)', () => {
    writePrepared();
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ dependencies: { '@opencode-ai/plugin': V, 'my-plugin': '1.0.0' } }));
  }],
])('a newer package-lock.json does not supersede the marker when %s', (_what, arrange) => {
  arrange();
  mk.markUnfinished(dir);
  setMtime(markerFile(), T);
  setMtime(lockFile(), T + 60);
  expect(mk.isUnfinished(dir)).toBe(true);
});

test('equal mtimes: still unfinished', () => {
  // Review Focus 5: a coarse file system cannot date the install, so npm runs again rather than trust it.
  writePrepared();
  mk.markUnfinished(dir);
  setMtime(markerFile(), T);
  setMtime(lockFile(), T);
  expect(fs.statSync(markerFile()).mtimeMs).toBe(fs.statSync(lockFile()).mtimeMs);
  expect(mk.isUnfinished(dir)).toBe(true);
});

test('isFolderComplete: prepared and unmarked → true; prepared and marked → false; unprepared → false', () => {
  expect(mk.isFolderComplete(dir)).toBe(false); // unprepared (an empty folder)
  expect(mk.isFolderComplete(path.join(tmp, 'absent'))).toBe(false);
  writePrepared();
  expect(mk.isFolderComplete(dir)).toBe(true);
  mk.markUnfinished(dir);
  setMtime(lockFile(), T);
  setMtime(markerFile(), T + 60);
  expect(mk.isFolderComplete(dir)).toBe(false);
  mk.clearUnfinished(dir);
  expect(mk.isFolderComplete(dir)).toBe(true);
});

test('a marker that cannot be stat\'ed (EACCES) counts as unfinished', () => {
  writePrepared();
  const denied = Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
  const model = { ...fs, statSync: (p, ...rest) => { if (p === markerFile()) { throw denied; } return fs.statSync(p, ...rest); } };
  expect(fs.existsSync(markerFile())).toBe(false); // no marker on disk: only its state is unreadable
  expect(() => mk.isUnfinished(dir, { fs: model })).not.toThrow();
  expect(mk.isUnfinished(dir, { fs: model })).toBe(true);
  expect(mk.isFolderComplete(dir, { fs: model })).toBe(false);
  expect(mk.isFolderComplete(dir)).toBe(true); // the real file system: prepared and unmarked
});

test('a marker path whose folder is a file (ENOTDIR) has no marker: isUnfinished is false (ruling R-E3)', () => {
  // A file in the folder's place: no preparation ran there, so it must not read as "stopped before it finished".
  const notDir = Object.assign(new Error('ENOTDIR: not a directory'), { code: 'ENOTDIR' });
  const model = { ...fs, statSync: (p, ...rest) => { if (p === markerFile()) { throw notDir; } return fs.statSync(p, ...rest); } };
  expect(() => mk.isUnfinished(dir, { fs: model })).not.toThrow();
  expect(mk.isUnfinished(dir, { fs: model })).toBe(false);
});

test('markUnfinished: a failed write returns the marker cause with the error code', () => {
  const denied = Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' });
  const model = { ...fs, writeFileSync: jest.fn(() => { throw denied; }) };
  expect(mk.markUnfinished(dir, { fs: model })).toEqual({ ok: false, cause: `the folder ${dir} could not be marked as being prepared (EPERM)` });
  expect(model.writeFileSync).toHaveBeenCalledWith(markerFile(), expect.any(String));
  expect(fs.existsSync(markerFile())).toBe(false);
});

test('clearUnfinished: a remove that fails returns false and never throws', () => {
  mk.markUnfinished(dir);
  const busy = Object.assign(new Error('EBUSY: resource busy'), { code: 'EBUSY' });
  const model = { ...fs, rmSync: () => { throw busy; }, unlinkSync: () => { throw busy; } };
  expect(() => mk.clearUnfinished(dir, { fs: model })).not.toThrow();
  expect(mk.clearUnfinished(dir, { fs: model })).toBe(false);
  expect(fs.existsSync(markerFile())).toBe(true);
});
