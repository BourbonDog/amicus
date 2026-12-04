'use strict';
/**
 * Writers into a council run dir go through the same rule as its readers (src/utils/fence-resolver.js,
 * contract point 4): no link below a run dir is followed, for a write either. A run dir whose `.claude`,
 * sessions dir, `_scratch` or `_scratch/.claude` is a link (a folder chosen as --out-dir that already held
 * one) is refused before anything is written, with the entry named, instead of writing a run that no
 * reader would ever read back. Real temp trees with LOCAL junctions/symlinks to LOCAL decoys; nothing is
 * launched: the wave launcher is driven with its fanout seam, which records and never runs.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { installDecoySpy, snapshot, removeTree } = require('../helpers/fs-decoy-spy');

const DIR_LINK = process.platform === 'win32' ? 'junction' : 'dir';
let root; let project; let runDir; let decoy;
beforeEach(() => {
  jest.resetModules();
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'run-writers-')));
  project = path.join(root, 'proj');
  runDir = path.join(project, 'out');
  decoy = path.join(root, 'decoy');
  fs.mkdirSync(path.join(decoy, 'amicus_sessions'), { recursive: true });
  fs.mkdirSync(runDir, { recursive: true });
});
afterEach(() => { jest.restoreAllMocks(); removeTree(root); });

const seed = () => ({ runDir, runId: 'r1', project, models: ['a'], chair: 'a', critic: null, lenses: [], template: null });
const LINKS = [['.claude'], [path.join('.claude', 'amicus_sessions')], ['_scratch'], [path.join('_scratch', '.claude')]];
function plantAt(rel) {
  const at = path.join(runDir, rel);
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.symlinkSync(decoy, at, DIR_LINK);
}

describe('initCouncilRun: a link below the run dir is refused before anything is written', () => {
  test.each(LINKS)('%s', (rel) => {
    plantAt(rel);
    const before = snapshot(decoy);
    const spy = installDecoySpy([decoy]);
    let threw = null;
    try { require('../../src/council/run-state').initCouncilRun(seed()); } catch (e) { threw = e; } finally { spy.uninstall(); }
    expect(spy.touches).toEqual([]);
    expect(snapshot(decoy)).toEqual(before);
    expect(threw && threw.message).toMatch(/is a link inside a run directory/);
    expect(threw.message).toContain(rel.split(path.sep)[0]);
    expect(fs.existsSync(path.join(runDir, 'run.json'))).toBe(false);
  });
  test('control: a plain run dir is seeded', () => {
    require('../../src/council/run-state').initCouncilRun(seed());
    expect(fs.existsSync(path.join(runDir, 'run.json'))).toBe(true);
  });
});

describe('launchWave: a stage root with a link below the run dir is refused, and nothing is launched', () => {
  test.each(LINKS)('%s', async (rel) => {
    plantAt(rel);
    const fanoutFn = jest.fn(async () => ({ wave: null, exitCode: 0 }));
    const { launchWave } = require('../../src/council/run-launch').createLaunchers({ fanoutFn });
    const stage = rel.startsWith('_scratch') ? path.join(runDir, '_scratch') : runDir;
    const spy = installDecoySpy([decoy]);
    let threw = null;
    try { await launchWave({ models: ['a'], prompt: 'p', project: stage, waveId: 'w1', role: 'seat' }); } catch (e) { threw = e; } finally { spy.uninstall(); }
    expect(spy.touches).toEqual([]);
    expect(fanoutFn).not.toHaveBeenCalled();
    expect(threw && threw.message).toMatch(/is a link inside a run directory/);
  });
});

test('the door writers used before (getSessionDir) follows a `.claude` link inside a run dir: why the launch checks first', () => {
  plantAt('.claude');
  const dir = require('../../src/session-manager').getSessionDir(runDir, 'n1');
  expect(path.relative(decoy, dir).startsWith('..')).toBe(false); // a NEW session dir would be created in the decoy
});
