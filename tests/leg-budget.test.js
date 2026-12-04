'use strict';
/**
 * A status or read call inspects at most 64 wave records and reports at most 256 leg rows in total (or the
 * fan-out cap when AMICUS_FANOUT_MAX_LEGS sets it higher), saying so when it cut (`legsCut: true`). An
 * abort or a --retry-failed acts on EVERY leg a wave lists, up to a ceiling of 4096 legs (and 64 sub-waves
 * for a council run); above it the whole operation is refused before anything changes. The list it
 * returns is cut at 256 with the cut stated and the true count given (src/utils/leg-budget.js).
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

describe('abort and retry act on every leg up to the ceiling (4096), and report at most 256', () => {
  const CEIL = /lists more legs than amicus acts on in one abort or retry \(4096\); nothing was changed/;
  const waveStatus = (project, id) => JSON.parse(fs.readFileSync(path.join(project, '.claude', 'amicus_sessions', id, 'metadata.json'), 'utf-8')).status;

  test('CLI abort --json, a wave of 300 running legs: all 300 aborted; the list is cut at 256 and the true count given', async () => {
    const project = path.join(root, 'p'); fs.mkdirSync(project);
    fanoutWave(project, 'wreal', ids(300), 300);
    const r = await capture(() => require('../src/cli-handlers-abort').handleAbort({ _: ['abort', 'wreal'], cwd: project, json: true }));
    const doc = JSON.parse(r.out);
    expect(ids(300).filter((id) => legStatus(project, id) !== 'aborted')).toEqual([]);
    expect(doc.aborted).toHaveLength(257); // the wave and the first 256 legs
    expect(doc).toMatchObject({ legsCut: true, legsAbortedCount: 300 });
  });

  test('CLI abort (human), 300 running legs: all aborted, the count says 300', async () => {
    const project = path.join(root, 'p'); fs.mkdirSync(project);
    fanoutWave(project, 'wreal', ids(300), 300);
    const r = await capture(() => require('../src/cli-handlers-abort').handleAbort({ _: ['abort', 'wreal'], cwd: project }));
    expect(r.out).toMatch(/Wave wreal marked as aborted \(300 running leg\(s\) aborted\)/);
    expect(ids(300).filter((id) => legStatus(project, id) !== 'aborted')).toEqual([]);
  });

  test('CLI abort, a record listing 4097 legs: refused before anything is changed', async () => {
    const project = path.join(root, 'p'); fs.mkdirSync(project);
    fanoutWave(project, 'wbig', ids(4097), 3);
    const r = await capture(() => require('../src/cli-handlers-abort').handleAbort({ _: ['abort', 'wbig'], cwd: project }));
    expect(`${r.out}${r.err}`).toMatch(CEIL);
    expect(r.ret).toBe(1);
    expect(waveStatus(project, 'wbig')).toBe('running');
    expect(ids(3).map((id) => legStatus(project, id))).toEqual(['running', 'running', 'running']);
  });

  test('CLI abort --json, 4097 legs: refused as a JSON error, nothing changed', async () => {
    const project = path.join(root, 'p'); fs.mkdirSync(project);
    fanoutWave(project, 'wbig', ids(4097), 3);
    const r = await capture(() => require('../src/cli-handlers-abort').handleAbort({ _: ['abort', 'wbig'], cwd: project, json: true }));
    expect(`${r.out}${r.err}`).toMatch(CEIL);
    expect(waveStatus(project, 'wbig')).toBe('running');
    expect(legStatus(project, ids(1)[0])).toBe('running');
  });

  test('MCP wave abort, 300 running legs: all aborted, legsAborted 300', async () => {
    const project = path.join(root, 'p'); fs.mkdirSync(project);
    fanoutWave(project, 'wreal', ids(300), 300);
    const doc = JSON.parse((await require('../src/mcp-server').handlers.amicus_abort({ taskId: 'wreal' }, project)).content[0].text);
    expect(doc.legsAborted).toBe(300);
    expect(ids(300).filter((id) => legStatus(project, id) !== 'aborted')).toEqual([]);
  });

  test('MCP wave abort, 4097 legs: refused, nothing changed', async () => {
    const project = path.join(root, 'p'); fs.mkdirSync(project);
    fanoutWave(project, 'wbig', ids(4097), 3);
    const res = await require('../src/mcp-server').handlers.amicus_abort({ taskId: 'wbig' }, project);
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toMatch(CEIL);
    expect(waveStatus(project, 'wbig')).toBe('running');
    expect(legStatus(project, ids(1)[0])).toBe('running');
  });

  test('council abort, more than 64 sub-wave records: refused, run.json unchanged', async () => {
    const { project, runDir } = councilWithWaves(65);
    const res = await require('../src/mcp-server').handlers.amicus_abort({ taskId: 'r1' }, project);
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toMatch(/more sub-waves than amicus acts on in one abort \(64\); nothing was changed/);
    expect(JSON.parse(fs.readFileSync(path.join(runDir, 'run.json'), 'utf-8')).status).toBe('running');
  });

  test('council abort, 17 sub-waves of 256 legs (4352 > 4096): refused, nothing changed', async () => {
    const { project, runDir } = councilWithWaves(16); // plus the stage's own w1: 17 records
    const res = await require('../src/mcp-server').handlers.amicus_abort({ taskId: 'r1' }, project);
    expect(res.content[0].text).toMatch(/acts on in one abort or retry \(4096\); nothing was changed/);
    expect(JSON.parse(fs.readFileSync(path.join(runDir, 'run.json'), 'utf-8')).status).toBe('running');
  });

  test('control: council abort within the bounds aborts the run', async () => {
    const { project, runDir } = councilWithWaves(2);
    const doc = JSON.parse((await require('../src/mcp-server').handlers.amicus_abort({ taskId: 'r1' }, project)).content[0].text);
    expect(doc.status).toBe('aborted');
    expect(JSON.parse(fs.readFileSync(path.join(runDir, 'run.json'), 'utf-8')).status).toBe('aborted');
  });

  test('retry, a record listing 300 legs: every leg is considered', () => {
    const project = path.join(root, 'p'); fs.mkdirSync(project);
    const sessions = path.join(project, '.claude', 'amicus_sessions');
    fanoutWave(project, 'wdone', ids(300), 0, 'complete');
    for (const id of ids(300)) { json(path.join(sessions, id, 'metadata.json'), { taskId: id, status: 'error', model: 'm' }); }
    const plan = require('../src/sidecar/fanout-retry').buildRetryPlan('wdone', project, {});
    expect(plan.error).toBeUndefined();
    expect(plan.eligible).toHaveLength(300);
  });

  test('retry, a record listing 4097 legs: refused before anything is launched', () => {
    const project = path.join(root, 'p'); fs.mkdirSync(project);
    fanoutWave(project, 'wbig', ids(4097), 0, 'complete');
    const plan = require('../src/sidecar/fanout-retry').buildRetryPlan('wbig', project, {});
    expect(plan.eligible).toEqual([]);
    expect(plan.error).toMatch(CEIL);
  });
});

describe('fix round 3', () => {
  test('council abort acts on the legs it counted, not on a record that changed after the count', async () => {
    const { project, runSessions } = councilWithWaves(2);
    const rec = path.join(runSessions, 'w00000', 'metadata.json');
    const orig = fs.readFileSync;
    let reads = 0;
    jest.spyOn(fs, 'readFileSync').mockImplementation((p, ...a) => {
      if (path.resolve(String(p)) === path.resolve(rec) && ++reads === 2) { return JSON.stringify({ type: 'wave', legs: ids(5000, 'x') }); }
      return orig.call(fs, p, ...a);
    });
    const lstats = jest.spyOn(fs, 'lstatSync');
    await require('../src/mcp-server').handlers.amicus_abort({ taskId: 'r1' }, project);
    expect(lstats.mock.calls.filter(([p]) => /[\\/]x\d{5}/.test(String(p)))).toEqual([]); // the swapped-in ids are never looked at
  });

  test('CLI wave abort names at most 256 skipped legs on stderr, then one line with the rest counted', async () => {
    const project = path.join(root, 'p'); fs.mkdirSync(project);
    fanoutWave(project, 'wbad', Array.from({ length: 300 }, (_, i) => `bad/${i}`));
    const r = await capture(() => require('../src/cli-handlers-abort').handleAbort({ _: ['abort', 'wbad'], cwd: project }));
    const lines = r.err.split('\n').filter(Boolean);
    expect(lines.filter((l) => l.startsWith('Skipped leg '))).toHaveLength(256);
    expect(lines).toContain('... and 44 more legs skipped (refused by the session door).');
  });
});
