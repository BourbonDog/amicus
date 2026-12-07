// tests/council/tree-sweep.test.js
'use strict';

/**
 * #307 step 3a, council round 1 (A4, C1, D3): the sweep of snapshot leftovers (src/council/tree-sweep.js, run by
 * tree-snapshot.js :: createSnapshotDir) removes a folder only when ALL hold: amicus's name pattern, a marker that
 * exists and parses, an owner pid that is not alive, and a start time over 24 hours old. Every folder here lives
 * under a private scratch root, so the machine's real temp folder is never touched.
 *
 * Named mutants: SWEEPSLIVE (drop `alive(marker.pid) ||`): "a live owner's folder 48 hours old is kept" reddens.
 * SWEEPSUNMARKED (a missing marker read as old and dead): "no marker" and "a marker that does not parse" redden.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { createSnapshotDir } = require('../../src/council/tree-snapshot');
const sweep = require('../../src/council/tree-sweep');

const H = 3600 * 1000;
let scratch; let tmpRoot;
beforeEach(() => {
  scratch = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'tree-sweep-')));
  tmpRoot = path.join(scratch, 'tmp');
  fs.mkdirSync(tmpRoot);
});
afterEach(() => { fs.rmSync(scratch, { recursive: true, force: true }); });

/** A leftover folder with a file in it and (unless `marker === null`) a marker with that body. */
function leftover(name, marker) {
  const dir = path.join(tmpRoot, name);
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'f.txt'), 'x');
  if (marker !== null) { fs.writeFileSync(`${dir}.owner.json`, typeof marker === 'string' ? marker : JSON.stringify(marker)); }
  return dir;
}

/** A pid that has exited: a child that ran and was reaped. */
function deadPid() {
  const r = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' });
  return Number(r.stdout);
}

const dead = () => false;
const old = () => Date.now() - 48 * H;

test('a dead owner, a marker that parses and an age over 24 hours: the folder and its marker are removed', () => {
  const dir = leftover('amicus-tree-AbC123', { pid: 99999, started: old() });
  sweep.sweepOld(tmpRoot, Date.now(), { pidAlive: dead });
  expect(fs.existsSync(dir)).toBe(false);
  expect(fs.existsSync(`${dir}.owner.json`)).toBe(false);
});

test('the real liveness check: a reaped child\'s pid is dead, this process is alive', () => {
  expect(sweep.pidAlive(process.pid)).toBe(true);
  const pid = deadPid();
  expect(Number.isSafeInteger(pid) && pid > 0).toBe(true);
  expect(sweep.pidAlive(pid)).toBe(false);
  const dir = leftover('amicus-tree-Dead01', { pid, started: old() });
  sweep.sweepOld(tmpRoot, Date.now());
  expect(fs.existsSync(dir)).toBe(false);
});

test('a live owner\'s folder 48 hours old is kept (a long or suspended run still owns it)', () => {
  const dir = leftover('amicus-tree-Live01', { pid: process.pid, started: old() });
  sweep.sweepOld(tmpRoot, Date.now()); // the real check: this process is alive
  expect(fs.existsSync(dir)).toBe(true);
  expect(fs.existsSync(`${dir}.owner.json`)).toBe(true);
});

test('an owner the system answers EPERM for counts as alive', () => {
  const kill = jest.spyOn(process, 'kill').mockImplementation(() => { const e = new Error('eperm'); e.code = 'EPERM'; throw e; });
  try { expect(sweep.pidAlive(4242)).toBe(true); } finally { kill.mockRestore(); }
});

test('no marker: the folder is left alone, however old', () => {
  const dir = leftover('amicus-tree-NoMrk1', null);
  const twoDays = new Date(old());
  fs.utimesSync(dir, twoDays, twoDays);
  sweep.sweepOld(tmpRoot, Date.now(), { pidAlive: dead });
  expect(fs.existsSync(dir)).toBe(true);
});

test.each([
  ['not JSON', 'not json'],
  ['no pid', JSON.stringify({ started: 0 })],
  ['a string pid', JSON.stringify({ pid: '5', started: 0 })],
  ['no start time', JSON.stringify({ pid: 5 })],
])('a marker that does not parse (%s): the folder is left alone', (_n, body) => {
  const dir = leftover('amicus-tree-BadMk1', body);
  sweep.sweepOld(tmpRoot, Date.now(), { pidAlive: dead });
  expect(fs.existsSync(dir)).toBe(true);
});

test('a dead owner but a start time under 24 hours: kept', () => {
  const dir = leftover('amicus-tree-Young1', { pid: 99999, started: Date.now() - 23 * H });
  sweep.sweepOld(tmpRoot, Date.now(), { pidAlive: dead });
  expect(fs.existsSync(dir)).toBe(true);
});

test.each(['amicus-tree-old', 'amicus-tree-AbC1234', 'amicus-tree-', 'xamicus-tree-AbC123', 'amicus-tree-Ab-123'])(
  'a name that is not the one amicus makes (%s) is left alone, even with a dead, old marker', (name) => {
    const dir = leftover(name, { pid: 99999, started: old() });
    sweep.sweepOld(tmpRoot, Date.now(), { pidAlive: dead });
    expect(fs.existsSync(dir)).toBe(true);
  });

test('createSnapshotDir sweeps with the same rule before it makes its own folder', () => {
  const gone = leftover('amicus-tree-Gone01', { pid: 99999, started: old() });
  const kept = leftover('amicus-tree-Kept01', null);
  const { dir, release } = createSnapshotDir('r', { tmpRoot, pidAlive: dead });
  try {
    expect(fs.existsSync(gone)).toBe(false);
    expect(fs.existsSync(kept)).toBe(true);
    expect(fs.existsSync(`${dir}.owner.json`)).toBe(true);
  } finally { release(); }
});

// Review M3: a real mkdtemp name under a temp root matches the sweep's pattern (a Node or libc change to mkdtemp's
// suffix would otherwise stop every sweep, silently), and the marker the copy writes is the one the sweep reads.
test('a real fs.mkdtempSync name matches the sweep pattern, and a real copy with a dead, old marker is swept', () => {
  for (let i = 0; i < 20; i++) {
    const d = fs.mkdtempSync(path.join(tmpRoot, 'amicus-tree-'));
    expect(path.basename(d)).toMatch(sweep.TREE_NAME);
    fs.rmdirSync(d);
  }
  const { dir, release } = createSnapshotDir('r', { tmpRoot });
  expect(path.basename(dir)).toMatch(sweep.TREE_NAME);
  expect(sweep.markerOf(dir)).toBe(path.join(tmpRoot, `${path.basename(dir)}.owner.json`));
  expect(sweep.readMarker(sweep.markerOf(dir))).toEqual({ pid: process.pid, started: expect.any(Number) });
  fs.writeFileSync(sweep.markerOf(dir), JSON.stringify({ pid: 99999, started: old() }));
  sweep.sweepOld(fs.realpathSync.native(tmpRoot), Date.now(), { pidAlive: dead });
  expect(fs.existsSync(dir)).toBe(false);
  expect(fs.readdirSync(tmpRoot)).toEqual([]);
  release(); // only drops the exit hook now
});

// Council round 3 B6: a marker whose folder is gone. Named mutant ORPHANMARKERKEPT (tree-sweep.js: the orphan branch's
// condition made `false`): the first row reddens.
describe('an orphan marker (its folder no longer exists)', () => {
  const orphan = (name, body) => { const f = path.join(tmpRoot, `${name}.owner.json`); fs.writeFileSync(f, typeof body === 'string' ? body : JSON.stringify(body)); return f; };

  test('a dead owner and an age over 24 hours: the marker is removed', () => {
    const f = orphan('amicus-tree-Orph01', { pid: 99999, started: old() });
    sweep.sweepOld(tmpRoot, Date.now(), { pidAlive: dead });
    expect(fs.existsSync(f)).toBe(false);
  });

  test('a live owner, an age under 24 hours, a marker that does not parse, or a name amicus does not make: kept', () => {
    const live = orphan('amicus-tree-Orph02', { pid: process.pid, started: old() });
    const young = orphan('amicus-tree-Orph03', { pid: 99999, started: Date.now() - 23 * H });
    const bad = orphan('amicus-tree-Orph04', 'not json');
    const foreign = orphan('amicus-tree-Orph0055', { pid: 99999, started: old() });
    sweep.sweepOld(tmpRoot, Date.now(), { pidAlive: (pid) => pid === process.pid });
    for (const f of [live, young, bad, foreign]) { expect(fs.existsSync(f)).toBe(true); }
  });

  test('a marker beside a folder that still exists is the folder rule\'s: a live owner keeps both', () => {
    const dir = leftover('amicus-tree-Orph05', { pid: process.pid, started: old() });
    sweep.sweepOld(tmpRoot, Date.now(), { pidAlive: (pid) => pid === process.pid });
    expect(fs.existsSync(dir)).toBe(true);
    expect(fs.existsSync(`${dir}.owner.json`)).toBe(true);
  });
});
