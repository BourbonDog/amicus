'use strict';
/**
 * A wave record's `legs` list is read from a file in the project tree, so its length is the file's to say.
 * countWaveLegs / waveLegIds (src/council/wave-legs.js) take at most WAVE_LEGS_CAP ids from it (256, or the
 * fan-out cap when AMICUS_FANOUT_MAX_LEGS raises it past that: no limit on what a wave on disk holds
 * exists to derive it from); past the cap only the capped part is counted and the result says it was cut,
 * and amicus_status says so (`legsCut`). A wave within the cap reads exactly as before.
 */
const fs = require('fs');
const path = require('path');
const { tempRoot } = require('../helpers/temp-root');
const { seedProject } = require('../helpers/hostile-tree');

let root; let saved;
beforeEach(() => { saved = process.env.AMICUS_FANOUT_MAX_LEGS; delete process.env.AMICUS_FANOUT_MAX_LEGS; root = tempRoot('wave-cap-'); });
afterEach(() => {
  jest.restoreAllMocks();
  if (saved === undefined) { delete process.env.AMICUS_FANOUT_MAX_LEGS; } else { process.env.AMICUS_FANOUT_MAX_LEGS = saved; }
  fs.rmSync(root, { recursive: true, force: true });
});

const ids = (n) => Array.from({ length: n }, (_, i) => `l${String(i).padStart(5, '0')}`);
function wave(runRoot, waveId, legs) {
  const dir = path.join(runRoot, '.claude', 'amicus_sessions', waveId);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'metadata.json'), JSON.stringify({ type: 'wave', legs }));
}
function leg(runRoot, id, status) {
  const dir = path.join(runRoot, '.claude', 'amicus_sessions', id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'metadata.json'), JSON.stringify({ taskId: id, status, model: 'm' }));
}

test('the cap is 256', () => {
  expect(require('../../src/council/wave-legs').waveLegsCap()).toBe(256);
});

test('a wave record past the cap: only the capped part is read and counted, and the result says it was cut', () => {
  const wl = require('../../src/council/wave-legs');
  const runRoot = path.join(root, 'run');
  wave(runRoot, 'w1', ids(5000));
  for (const id of ids(3)) { leg(runRoot, id, 'complete'); }
  const reads = jest.spyOn(fs, 'readFileSync');
  const c = wl.countWaveLegs(runRoot, 'w1');
  const opened = reads.mock.calls.length;
  expect(c).toEqual({ total: 256, complete: 3, cut: true });
  expect(opened).toBeLessThanOrEqual(257);
  expect(wl.waveLegIds(runRoot, 'w1')).toEqual(ids(256));
});

test('AMICUS_FANOUT_MAX_LEGS past 256 raises the cap with it', () => {
  process.env.AMICUS_FANOUT_MAX_LEGS = '300';
  const wl = require('../../src/council/wave-legs');
  const runRoot = path.join(root, 'run');
  wave(runRoot, 'w1', ids(301));
  expect(wl.countWaveLegs(runRoot, 'w1')).toEqual({ total: 300, complete: 0, cut: true });
});

test('control: a wave within the cap reads as before (no `cut`)', () => {
  const wl = require('../../src/council/wave-legs');
  const runRoot = path.join(root, 'run');
  wave(runRoot, 'w1', ids(256));
  leg(runRoot, ids(1)[0], 'running');
  expect(wl.countWaveLegs(runRoot, 'w1')).toEqual({ total: 256, complete: 0 });
  expect(wl.waveLegIds(runRoot, 'w1')).toHaveLength(256);
});

test('amicus_status says the list was cut, and its payload holds at most the cap of legs', () => {
  const { project, runSessions } = seedProject(root);
  wave(path.dirname(path.dirname(runSessions)), 'w1', ids(1000));
  const p = require('../../src/mcp-council-awareness').buildCouncilStatusPayload(project, 'r1');
  expect(p.legsTotal).toBe(256);
  expect(p.legsCut).toBe(true);
  expect(p.legs.length).toBeLessThanOrEqual(256);
});

test('control: amicus_status for an ordinary wave has no legsCut', () => {
  const { project } = seedProject(root);
  const p = require('../../src/mcp-council-awareness').buildCouncilStatusPayload(project, 'r1');
  expect(p.legsTotal).toBe(1);
  expect(p).not.toHaveProperty('legsCut');
});
