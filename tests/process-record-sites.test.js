'use strict';
/**
 * Where the user-level process record (src/utils/process-record.js) is written: every process amicus
 * starts and an abort may later signal records itself when it starts (a session, a fan-out wave, a
 * council run, a resumed session), a wave records the engine it started for itself, and the MCP server
 * records each CLI child it starts by the pid spawn returned. The record a session is looked up by is
 * keyed by the project whose sessions directory holds it (utils/session-path.js :: sessionOwnerProject).
 * Nothing here starts or signals a process: the pids are this process's own or fixture numbers.
 */
const fs = require('fs');
const path = require('path');
const { tempRoot } = require('./helpers/temp-root');

jest.mock('../src/utils/logger', () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));

const rec = require('../src/utils/process-record');
const readRec = (project, kind, id) => {
  try { return JSON.parse(fs.readFileSync(rec.recordFilePath(project, kind, id), 'utf-8')); } catch { return null; }
};

let project;
beforeEach(() => { project = tempRoot('prec-sites-'); fs.rmSync(rec.recordsDir(), { recursive: true, force: true }); });
afterEach(() => { rec.removeOwnRecords(); fs.rmSync(project, { recursive: true, force: true }); });

describe('a process records itself', () => {
  test('a session (createSessionMetadata): its own pid, before the metadata names it', () => {
    const { createSessionMetadata } = require('../src/sidecar/start-metadata');
    createSessionMetadata('beef5001', project, { model: 'm', prompt: 'p', noUi: true });
    expect(readRec(project, 'session', 'beef5001')).toMatchObject({ pid: process.pid, kind: 'session', id: 'beef5001' });
  });

  test('a fan-out wave (writeWaveMetadata with its own pid); a later patch records nothing new', () => {
    const { writeWaveMetadata } = require('../src/sidecar/fanout-wave-io');
    const waveDir = path.join(project, '.claude', 'amicus_sessions', 'cafe5001');
    fs.mkdirSync(waveDir, { recursive: true });
    writeWaveMetadata(waveDir, { taskId: 'cafe5001', type: 'wave', status: 'running', pid: process.pid, project });
    expect(readRec(project, 'wave', 'cafe5001')).toMatchObject({ pid: process.pid, kind: 'wave' });
    writeWaveMetadata(waveDir, { taskId: 'cafe5002', pid: 4242, project }); // not this process: never recorded from a patch
    expect(readRec(project, 'wave', 'cafe5002')).toBeNull();
  });

  test('a wave records the engine it started for itself, by its server handle pid', () => {
    const { recordWaveEngine } = require('../src/sidecar/fanout-wave-io');
    const waveDir = path.join(project, '.claude', 'amicus_sessions', 'cafe5003');
    fs.mkdirSync(waveDir, { recursive: true });
    jest.spyOn(process, 'kill').mockImplementation(() => true); // the fixture engine pid reads alive to the prune a write may run
    try { recordWaveEngine(waveDir, { waveId: 'cafe5003', project, goPid: 4343 }); } finally { jest.restoreAllMocks(); }
    expect(readRec(project, 'wave-engine', 'cafe5003')).toMatchObject({ pid: 4343, kind: 'wave-engine' });
    expect(JSON.parse(fs.readFileSync(path.join(waveDir, 'metadata.json'), 'utf-8')).goPid).toBe(4343);
  });

  test('a council run (initCouncilRun): for its project, and for its own run dir when that is outside the project', () => {
    const runState = require('../src/council/run-state');
    const outside = tempRoot('prec-sites-out-');
    try {
      runState.initCouncilRun({ project, runId: 'c0de5001', runDir: path.join(project, 'council-c0de5001'), models: ['a', 'b'], chair: 'c', critic: null, lenses: null });
      expect(readRec(project, 'council', 'c0de5001')).toMatchObject({ pid: process.pid, kind: 'council' });
      runState.initCouncilRun({ project, runId: 'c0de5002', runDir: outside, models: ['a', 'b'], chair: 'c', critic: null, lenses: null });
      expect(readRec(project, 'council', 'c0de5002')).toMatchObject({ pid: process.pid });
      expect(readRec(outside, 'council', 'c0de5002')).toMatchObject({ pid: process.pid });
    } finally { fs.rmSync(outside, { recursive: true, force: true }); }
  });

  test('a finished wave (finishWave) drops its own record at once; the engine record stays until exit', async () => {
    const { writeWaveMetadata, finishWave, recordWaveEngine } = require('../src/sidecar/fanout-wave-io');
    const waveDir = path.join(project, '.claude', 'amicus_sessions', 'cafe5101');
    fs.mkdirSync(waveDir, { recursive: true });
    writeWaveMetadata(waveDir, { taskId: 'cafe5101', type: 'wave', status: 'running', pid: process.pid, project });
    jest.spyOn(process, 'kill').mockImplementation(() => true);
    try { recordWaveEngine(waveDir, { waveId: 'cafe5101', project, goPid: 4343 }); } finally { jest.restoreAllMocks(); }
    await finishWave({ wave: { status: 'complete', counts: {}, usage: null }, waveDir, waveId: 'cafe5101', project, exitCode: 0,
      completedAt: new Date().toISOString(), follow: false, emit: () => {}, onComplete: undefined });
    expect(readRec(project, 'wave', 'cafe5101')).toBeNull();
    expect(readRec(project, 'wave-engine', 'cafe5101')).toMatchObject({ pid: 4343 });
  });

  test('a record that cannot be written: one warning on stderr that abort cannot stop this run', () => {
    const { createSessionMetadata } = require('../src/sidecar/start-metadata');
    const { SENTENCES } = require('../src/utils/abort-signal');
    fs.mkdirSync(path.dirname(rec.recordsDir()), { recursive: true });
    fs.writeFileSync(rec.recordsDir(), 'x'); // the folder cannot be created
    const err = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      createSessionMetadata('beef5003', project, { model: 'm', prompt: 'p', noUi: true });
      createSessionMetadata('beef5004', project, { model: 'm', prompt: 'p', noUi: true });
    } finally { fs.rmSync(rec.recordsDir(), { force: true }); }
    const calls = err.mock.calls.slice(); err.mockRestore();
    const lines = calls.map((c) => String(c[0])).filter((s) => s.includes(SENTENCES.unrecorded));
    expect(lines).toEqual([`Warning: ${SENTENCES.unrecorded}\n`]);
  });

  test('a resumed session names its own process in metadata.json too (no file/record disagreement)', () => {
    const { updateSessionStatus } = require('../src/sidecar/resume');
    const dir = path.join(project, '.claude', 'amicus_sessions', 'beef5005');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'metadata.json'), JSON.stringify({ taskId: 'beef5005', status: 'complete', pid: 51515 }));
    expect(updateSessionStatus(dir, 'running').pid).toBe(process.pid);
  });

  test('the exit step removes what this process recorded for itself', () => {
    const { createSessionMetadata } = require('../src/sidecar/start-metadata');
    createSessionMetadata('beef5002', project, { model: 'm', prompt: 'p', noUi: true });
    rec.removeOwnRecords();
    expect(readRec(project, 'session', 'beef5002')).toBeNull();
  });
});

describe('the record key follows the project whose sessions directory holds the session', () => {
  const { sessionOwnerProject } = require('../src/utils/session-path');
  const mkSession = (p, id) => fs.mkdirSync(path.join(p, '.claude', 'amicus_sessions', id), { recursive: true });

  test('a session under the given project: that project', () => {
    mkSession(project, 'beef5101');
    expect(sessionOwnerProject(project, 'beef5101')).toBe(project);
  });

  test('a session only under the project the user-level index recorded: that project', () => {
    const other = tempRoot('prec-sites-idx-');
    try {
      mkSession(other, 'beef5102');
      require('../src/utils/session-index').recordSession('beef5102', other);
      expect(sessionOwnerProject(project, 'beef5102')).toBe(require('../src/utils/project-path').canonicalProjectPath(other)); // the index's spelling
    } finally { fs.rmSync(other, { recursive: true, force: true }); }
  });

  test('a session under the given project wins over the index', () => {
    const other = tempRoot('prec-sites-idx2-');
    try {
      mkSession(other, 'beef5103'); mkSession(project, 'beef5103');
      require('../src/utils/session-index').recordSession('beef5103', other);
      expect(sessionOwnerProject(project, 'beef5103')).toBe(project);
    } finally { fs.rmSync(other, { recursive: true, force: true }); }
  });

  test('an index entry whose project has no such session: the given project', () => {
    const other = tempRoot('prec-sites-idx3-');
    try {
      require('../src/utils/session-index').recordSession('beef5104', other);
      expect(sessionOwnerProject(project, 'beef5104')).toBe(project);
    } finally { fs.rmSync(other, { recursive: true, force: true }); }
  });
});

describe('wiring: the starters record by the pid they hold, never a file value', () => {
  const ROOT = path.join(__dirname, '..');
  const code = (r) => fs.readFileSync(path.join(ROOT, r), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');

  test('the MCP server records each CLI child it starts by the spawned pid (start, resume, fan-out)', () => {
    const t = code('src/mcp-server.js');
    expect(t).toMatch(/recordChild\(taskId, cwd, child\);\s*recordSession\(taskId, cwd\)/);
    expect(t).toMatch(/const \{ owner, dir: sessionDir \} = require\('\.\/utils\/session-path'\)\.sessionOwnerAndDir\(cwd, input\.taskId\);[\s\S]{0,800}recordChild\(input\.taskId, owner, child\)/);
    expect(t).toMatch(/recordChild\(newTaskId, cwd, child\);/);
    expect(t).toMatch(/recordChild\(waveId, cwd, child\)/);
    expect(t).toMatch(/function recordChild\(id, project, child\) \{ require\('\.\/mcp-launch-record'\)\.recordLaunch\(id, project, child\); \}/);
  });

  test('the MCP council handler records its CLI child by the spawned pid, before spawn.pid names it', () => {
    const t = code('src/mcp-council-run.js');
    expect(t).toMatch(/recordLaunch\(runId, project, child\)/);
    expect(t.indexOf('recordLaunch(runId')).toBeLessThan(t.indexOf('runState.writeSpawnPid(runDir, child.pid)'));
  });

  test('a fan-out leg drops its record as soon as its terminal status is written; a wave as soon as it finishes', () => {
    expect(code('src/sidecar/fanout-leg.js')).toMatch(/finalMeta = writeLegPatch\(legDir, legPatch\);\s*require\('\.\.\/utils\/process-record'\)\.removeOwnRecord\('session', legId, project\);/);
    expect(code('src/sidecar/fanout-wave-io.js')).toMatch(/writeWaveMetadata\(waveDir, \{ status: wave\.status, completedAt \}\);\s*require\('\.\.\/utils\/process-record'\)\.removeOwnRecord\('wave', waveId, project\);/);
  });

  test('a resumed session records itself under the project that holds the session, never over a live original (recordResume)', () => {
    expect(code('src/sidecar/resume.js')).toMatch(/recordResume\(taskId, require\('\.\.\/utils\/session-path'\)\.sessionOwnerProject\(project, taskId\)\)/);
    expect(code('src/sidecar/resume.js')).not.toMatch(/recordOwn\(/);
  });

  test('m-c: a started session records itself only once it holds its session lock', () => {
    const t = code('src/sidecar/start.js');
    expect(t).toMatch(/createSessionMetadata\(taskId, effectiveProject, \{[^}]*record: false/);
    expect(t).toMatch(/acquireLock\(sessDir, effectiveHeadless \? 'headless' : 'interactive'\);\s*require\('\.\.\/utils\/process-record'\)\.recordOwn\('session', taskId, effectiveProject\);/);
  });

  test('a continued session records itself only once it holds its session lock', () => {
    expect(code('src/sidecar/continue.js')).toMatch(/acquireLock\(sessionDir, headless \? 'headless' : 'interactive'\);\s*require\('\.\.\/utils\/process-record'\)\.recordOwn\('session', newTaskId, project\);/);
  });

  test('a fan-out records its engine through recordWaveEngine, and only an owned one', () => {
    expect(code('src/sidecar/fanout.js')).toMatch(/if \(!externalServer && server\.goPid\) \{ recordWaveEngine\(waveDir, \{ waveId, project, goPid: server\.goPid \}\); \}/);
  });
});
