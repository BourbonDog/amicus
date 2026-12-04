'use strict';
/**
 * One call's budget for leg ids and wave records taken from files (src/utils/leg-budget.js): a status,
 * abort or read result carries at most LEG_CAP leg rows in total across all waves (256, or the fan-out cap
 * when AMICUS_FANOUT_MAX_LEGS sets it higher) and inspects at most 64 wave records. Past either bound the
 * result is cut and says so (`legsCut: true`, or a sentence for the terminal).
 *
 * A real wave can list more legs than the bound only when it was launched under a higher
 * AMICUS_FANOUT_MAX_LEGS than the abort runs with. Then the first LEG_CAP legs are marked aborted, the
 * wave itself is marked aborted, the rest keep running until they end on their own, and the result says
 * the list was cut (each remaining leg can be aborted by its own id). With the same setting every leg is
 * aborted. Both cases are rows below.
 */
const fs = require('fs');
const path = require('path');
const { tempRoot } = require('./helpers/temp-root');
const { seedProject, capture } = require('./helpers/hostile-tree');

let root; let saved;
beforeEach(() => { saved = process.env.AMICUS_FANOUT_MAX_LEGS; delete process.env.AMICUS_FANOUT_MAX_LEGS; root = tempRoot('leg-budget-'); });
afterEach(() => {
  jest.restoreAllMocks();
  if (saved === undefined) { delete process.env.AMICUS_FANOUT_MAX_LEGS; } else { process.env.AMICUS_FANOUT_MAX_LEGS = saved; }
  fs.rmSync(root, { recursive: true, force: true });
});

const ids = (n, p = 'l') => Array.from({ length: n }, (_, i) => `${p}${String(i).padStart(5, '0')}`);
const json = (p, v) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(v)); };
/** How many wave records (a `w…` session's metadata.json) were opened. */
const waveReads = (spy) => spy.mock.calls.filter(([p]) => /[\\/]w\d{5}[\\/]metadata\.json$/.test(String(p))).length;

/** A council run whose running stage lists `n` sub-waves, each listing 256 leg ids. */
function councilWithWaves(n) {
  const s = seedProject(root);
  const waves = ids(n, 'w');
  waves.forEach((w, i) => { json(path.join(s.runSessions, w, 'metadata.json'), { type: 'wave', legs: ids(256).map((_, j) => `l${String(i * 256 + j).padStart(5, '0')}`) }); }); // distinct leg ids per wave
  const run = JSON.parse(fs.readFileSync(path.join(s.runDir, 'run.json'), 'utf-8'));
  run.stages[0].waveIds = waves;
  fs.writeFileSync(path.join(s.runDir, 'run.json'), JSON.stringify(run));
  return s;
}
/** A fan-out wave in the project's sessions dir listing `legs`, with `running` of them as running leg sessions. */
function fanoutWave(project, waveId, legs, running = 0, status = 'running') {
  const sessions = path.join(project, '.claude', 'amicus_sessions');
  json(path.join(sessions, waveId, 'metadata.json'), { taskId: waveId, type: 'wave', status, legs, createdAt: new Date().toISOString() });
  for (const id of legs.slice(0, running)) { json(path.join(sessions, id, 'metadata.json'), { taskId: id, status: 'running', model: 'm' }); }
}
const legStatus = (project, id) => JSON.parse(fs.readFileSync(path.join(project, '.claude', 'amicus_sessions', id, 'metadata.json'), 'utf-8')).status;

describe('status', () => {
  test('amicus_status on a council run: at most 64 wave records inspected, at most 256 leg rows, cut and said', () => {
    const { project } = councilWithWaves(100);
    const reads = jest.spyOn(fs, 'readFileSync');
    const p = require('../src/mcp-council-awareness').buildCouncilStatusPayload(project, 'r1');
    expect(waveReads(reads)).toBeLessThanOrEqual(64); // each inspected record is read once for its ids
    expect(p.legs.length).toBeLessThanOrEqual(256);
    expect(p.legsTotal).toBeLessThanOrEqual(256);
    expect(p.legsCut).toBe(true);
  });

  test('amicus_status on a fan-out wave: at most 256 leg rows, cut and said', async () => {
    const project = path.join(root, 'p'); fs.mkdirSync(project);
    fanoutWave(project, 'wbig', ids(5000), 0, 'complete');
    const res = await require('../src/mcp-server').handlers.amicus_status({ taskId: 'wbig' }, project);
    const doc = JSON.parse(res.content[0].text);
    expect(doc.legs.length).toBe(256);
    expect(doc.legsCut).toBe(true);
  });

  test('amicus_read of a wave with no wave.json: the count says the list was cut, never the file\'s number', async () => {
    const project = path.join(root, 'p'); fs.mkdirSync(project);
    fanoutWave(project, 'wbig', ids(5000));
    const res = await require('../src/mcp-server').handlers.amicus_read({ taskId: 'wbig' }, project);
    expect(res.content[0].text).toMatch(/more than 256 legs/);
    expect(res.content[0].text).not.toContain('5000');
  });

  test('control: an ordinary wave is not cut', async () => {
    const project = path.join(root, 'p'); fs.mkdirSync(project);
    fanoutWave(project, 'wsmall', ids(3), 0, 'complete');
    const doc = JSON.parse((await require('../src/mcp-server').handlers.amicus_status({ taskId: 'wsmall' }, project)).content[0].text);
    expect(doc.legs).toHaveLength(3);
    expect(doc).not.toHaveProperty('legsCut');
  });
});

describe('abort', () => {
  test('MCP wave abort: at most 256 leg ids taken from the record, cut and said', async () => {
    const project = path.join(root, 'p'); fs.mkdirSync(project);
    fanoutWave(project, 'wbig', ids(5000));
    const reads = jest.spyOn(fs, 'readFileSync');
    const res = await require('../src/mcp-server').handlers.amicus_abort({ taskId: 'wbig' }, project);
    const legReads = reads.mock.calls.filter(([p]) => /[\\/]l\d{5}[\\/]/.test(String(p))).length;
    expect(legReads).toBeLessThanOrEqual(256);
    expect(JSON.parse(res.content[0].text).legsCut).toBe(true);
  });

  test('MCP council abort: at most 64 wave records and 256 leg ids, cut and said', async () => {
    const { project } = councilWithWaves(100);
    const reads = jest.spyOn(fs, 'readFileSync');
    const lstats = jest.spyOn(fs, 'lstatSync');
    const res = await require('../src/mcp-server').handlers.amicus_abort({ taskId: 'r1' }, project);
    const legIdsTouched = new Set(lstats.mock.calls.map(([p]) => (String(p).match(/l[0-9]{5}/) || [])[0]).filter(Boolean));
    expect(legIdsTouched.size).toBeLessThanOrEqual(256); // leg ids looked at: one budget for the call
    expect(waveReads(reads)).toBeLessThanOrEqual(64 * 2); // each record read for its ids, then by its own abort mark
    expect(reads.mock.calls.filter(([p]) => /[\\/]l\d{5}[\\/]/.test(String(p))).length).toBeLessThanOrEqual(256); // leg ids: one budget for the call
    const doc = JSON.parse(res.content[0].text);
    expect(doc.legsCut).toBe(true);
  });

  test('CLI abort --json on a wave: cut and said', async () => {
    const project = path.join(root, 'p'); fs.mkdirSync(project);
    fanoutWave(project, 'wbig', ids(5000));
    const r = await capture(() => require('../src/cli-handlers-abort').handleAbort({ _: ['abort', 'wbig'], cwd: project, json: true }));
    expect(JSON.parse(r.out).legsCut).toBe(true);
  });

  test('CLI abort on a wave: cut and said on stderr', async () => {
    const project = path.join(root, 'p'); fs.mkdirSync(project);
    fanoutWave(project, 'wbig', ids(5000));
    const r = await capture(() => require('../src/cli-handlers-abort').handleAbort({ _: ['abort', 'wbig'], cwd: project }));
    expect(r.err).toMatch(/lists more legs than amicus reads from one call \(256\)/);
  });

  test('a real wave of 300 running legs, aborted with the same AMICUS_FANOUT_MAX_LEGS it ran under: every leg is aborted', async () => {
    process.env.AMICUS_FANOUT_MAX_LEGS = '300';
    const project = path.join(root, 'p'); fs.mkdirSync(project);
    fanoutWave(project, 'wreal', ids(300), 300);
    const r = await capture(() => require('../src/cli-handlers-abort').handleAbort({ _: ['abort', 'wreal'], cwd: project, json: true }));
    const doc = JSON.parse(r.out);
    expect(doc.aborted).toHaveLength(301); // the wave and its 300 legs
    expect(doc).not.toHaveProperty('legsCut');
    expect(ids(300).filter((id) => legStatus(project, id) !== 'aborted')).toEqual([]);
  });

  test('the same wave aborted WITHOUT that setting: the first 256 legs and the wave are aborted, 44 keep running, and it says so', async () => {
    const project = path.join(root, 'p'); fs.mkdirSync(project);
    fanoutWave(project, 'wreal', ids(300), 300);
    const r = await capture(() => require('../src/cli-handlers-abort').handleAbort({ _: ['abort', 'wreal'], cwd: project, json: true }));
    const doc = JSON.parse(r.out);
    expect(doc.aborted).toHaveLength(257);
    expect(doc.legsCut).toBe(true);
    expect(ids(300).filter((id) => legStatus(project, id) === 'running')).toEqual(ids(300).slice(256));
  });
});

describe('retry', () => {
  test('a retry of a wave whose record lists more legs than one call reads is refused before anything is launched', () => {
    const project = path.join(root, 'p'); fs.mkdirSync(project);
    fanoutWave(project, 'wbig', ids(5000), 0, 'complete');
    const plan = require('../src/sidecar/fanout-retry').buildRetryPlan('wbig', project, {});
    expect(plan.eligible).toEqual([]);
    expect(plan.error).toMatch(/lists more legs than amicus reads from one call \(256\)/);
  });
});
