'use strict';
/**
 * A council abort counts every sub-wave's legs first and acts second (src/council/abort-council.js), so the
 * ceiling it counts against (utils/leg-budget.js :: ACTION_CEILING) is the bound on what it acts on. A wave
 * whose record could not be looked up while the legs were counted is not acted on at all: it is named in
 * the refusals the abort already returns (the CLI's `Skipped, not written: …`, MCP's `refused`), with the
 * id shown only when it meets the task-id pattern. The run itself is still marked aborted, and every
 * other wave is cascaded as before. A REAL temp project (helpers/hostile-tree.js :: seedProject, no pid
 * recorded, so nothing is signalled); the one lookup failure is injected on session-manager.js.
 */
const fs = require('fs');
const path = require('path');
const { tempRoot } = require('../helpers/temp-root');
const { seedProject, capture } = require('../helpers/hostile-tree');

const sm = require('../../src/session-manager');
const { ID_NOT_SHOWN } = require('../../src/mcp-agent-text');

let root;
beforeEach(() => { root = tempRoot('abort-uncounted-'); });
afterEach(() => { jest.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }); });

const json = (p, v) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(v)); };
const statusOf = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'metadata.json'), 'utf-8')).status;
const NOW = '2026-12-05T00:00:00.000Z';

/** seedProject's run r1 with two more sub-waves `wa` (leg `la`) and `wb` (leg `lb`), every leg running. */
function seed() {
  const s = seedProject(root);
  for (const [w, l] of [['wa', 'la'], ['wb', 'lb']]) {
    json(path.join(s.runSessions, w, 'metadata.json'), { taskId: w, type: 'wave', status: 'running', legs: [l], createdAt: NOW });
    json(path.join(s.runSessions, l, 'metadata.json'), { taskId: l, status: 'running', model: 'm', createdAt: NOW });
  }
  const runFile = path.join(s.runDir, 'run.json');
  const run = JSON.parse(fs.readFileSync(runFile, 'utf-8'));
  run.stages[0].waveIds = ['wa', 'wb'];
  fs.writeFileSync(runFile, JSON.stringify(run));
  return s;
}

/** The FIRST lookup of `waveId` throws (the counting pass); every other call is the real one. Returns the ids looked up. */
function failFirstLookupOf(waveId) {
  const real = sm.getRunSessionDir;
  const asked = [];
  let failed = false;
  jest.spyOn(sm, 'getRunSessionDir').mockImplementation((r, id) => {
    asked.push(id);
    if (id === waveId && !failed) { failed = true; throw new Error('the record could not be looked up just now'); }
    return real.call(sm, r, id);
  });
  return asked;
}

const abort = (project) => require('../../src/mcp-council-awareness').abortCouncilRun(project, 'r1');

describe('a wave that could not be counted is not acted on', () => {
  test('its legs are never looked up or marked, the wave is not marked, and it is named as not read', () => {
    const s = seed();
    const asked = failFirstLookupOf('wa');
    const res = abort(s.project);
    expect(asked.filter((id) => id === 'la')).toEqual([]); // never acted on: not even looked up
    expect(asked.filter((id) => id === 'wa')).toHaveLength(1); // the counting lookup only
    expect(statusOf(path.join(s.runSessions, 'la'))).toBe('running');
    expect(statusOf(path.join(s.runSessions, 'wa'))).toBe('running');
    expect(res.refused).toEqual(['wa: the session door refused it (the record could not be looked up just now), so the wave and its legs were not aborted.']);
    expect(res.refusedIds).toEqual([{ id: 'wa', why: 'the session door refused it (the record could not be looked up just now), so the wave and its legs were not aborted.' }]);
  });

  test('the run is still marked aborted and every other wave is cascaded', () => {
    const s = seed();
    failFirstLookupOf('wa');
    const res = abort(s.project);
    expect(res).toMatchObject({ aborted: true, cascaded: 2 }); // l1 and lb
    expect(statusOf(path.join(s.runSessions, 'l1'))).toBe('aborted');
    expect(statusOf(path.join(s.runSessions, 'lb'))).toBe('aborted');
    expect(statusOf(path.join(s.runSessions, 'wb'))).toBe('aborted');
    expect(JSON.parse(fs.readFileSync(path.join(s.runDir, 'run.json'), 'utf-8')).status).toBe('aborted');
  });

  test('control: with no failed lookup every wave and leg is aborted and nothing is named', () => {
    const s = seed();
    const res = abort(s.project);
    expect(res).toEqual({ aborted: true, cascaded: 3 });
    for (const id of ['la', 'lb', 'l1', 'wa', 'wb']) { expect(statusOf(path.join(s.runSessions, id))).toBe('aborted'); }
  });

  test('CLI abort: the wave is named on stderr in the existing refusal line; the run is reported aborted', async () => {
    const s = seed();
    failFirstLookupOf('wa');
    const r = await capture(() => require('../../src/cli-handlers-abort').handleAbort({ _: ['abort', 'r1'], cwd: s.project }));
    expect(r.ret).toBe(0);
    expect(r.out).toContain('Council run r1 marked as aborted (2 running leg(s) aborted).');
    expect(r.err.split('\n')).toContain('Skipped, not written: wa: the session door refused it (the record could not be looked up just now), so the wave and its legs were not aborted.');
  });

  test('MCP amicus_abort: the wave is a `refused` line; an id that fails the task-id pattern is the placeholder', async () => {
    const s = seed();
    failFirstLookupOf('wa');
    const doc = JSON.parse((await require('../../src/mcp-server').handlers.amicus_abort({ taskId: 'r1' }, s.project)).content[0].text);
    expect(doc).toMatchObject({ status: 'aborted', legsAborted: 2 });
    expect(doc.refused).toEqual([expect.stringMatching(/^wa: the session door refused it /)]);
  });

  test.each([
    ['not valid JSON', (f) => fs.writeFileSync(f, '{"legs": ["la"'), 'its record (metadata.json) is not valid JSON'],
    ['not a JSON object', (f) => fs.writeFileSync(f, '["la"]'), 'its record (metadata.json) is not a JSON object'],
    ['null', (f) => fs.writeFileSync(f, 'null'), 'its record (metadata.json) is not a JSON object'],
    ['no list of legs', (f) => fs.writeFileSync(f, JSON.stringify({ taskId: 'wa', type: 'wave', status: 'running', legs: 'la' })), 'its record (metadata.json) has no list of legs'],
    ['a hard link', (f) => { const other = path.join(root, 'other.json'); fs.renameSync(f, other); fs.linkSync(other, f); },
      'its record (metadata.json) was not read because it shares its contents with another name on disk (a hard link)'],
  ])('a wave record that is %s: the wave and its legs are not marked, and it is named', (_l, spoil, problem) => {
    const s = seed();
    spoil(path.join(s.runSessions, 'wa', 'metadata.json'));
    const res = abort(s.project);
    expect(res).toMatchObject({ aborted: true, cascaded: 2 });
    expect(res.refused).toEqual([`wa: ${problem}, so the wave and its legs were not aborted.`]);
    expect(statusOf(path.join(s.runSessions, 'la'))).toBe('running');
    expect(fs.readFileSync(path.join(s.runSessions, 'wa', 'metadata.json'), 'utf-8')).not.toMatch(/aborted/);
    expect(JSON.parse(fs.readFileSync(path.join(s.runDir, 'run.json'), 'utf-8')).status).toBe('aborted');
  });

  test('a wave record that could not be read for another reason names the error code only', () => {
    const s = seed();
    const rf = require('../../src/utils/run-file-read');
    const real = rf.readSessionFile;
    const rec = path.join(s.runSessions, 'wa', 'metadata.json');
    jest.spyOn(rf, 'readSessionFile').mockImplementation((f, ...a) => {
      if (path.resolve(String(f)) === path.resolve(rec)) { throw Object.assign(new Error('EIO MARK-NOT-PRINTED'), { code: 'EIO' }); }
      return real.call(rf, f, ...a);
    });
    const res = abort(s.project);
    expect(res.refused).toEqual(['wa: its record (metadata.json) could not be read (EIO), so the wave and its legs were not aborted.']);
    expect(statusOf(path.join(s.runSessions, 'la'))).toBe('running');
  });

  test('control: a wave that lists no legs (an empty list) is marked aborted and not named', () => {
    const s = seed();
    fs.writeFileSync(path.join(s.runSessions, 'wa', 'metadata.json'), JSON.stringify({ taskId: 'wa', type: 'wave', status: 'running', legs: [] }));
    const res = abort(s.project);
    expect(res).toEqual({ aborted: true, cascaded: 2 });
    expect(statusOf(path.join(s.runSessions, 'wa'))).toBe('aborted');
    expect(statusOf(path.join(s.runSessions, 'la'))).toBe('running'); // no longer listed by its wave
  });

  test('control: a wave with no record yet is not named, as before', () => {
    const s = seed();
    fs.rmSync(path.join(s.runSessions, 'wa', 'metadata.json'));
    const res = abort(s.project);
    expect(res).toEqual({ aborted: true, cascaded: 2 });
  });

  test('the placeholder:a wave id the task-id pattern refuses is never shown, and nothing below it is looked up', () => {
    const s = seed();
    const runFile = path.join(s.runDir, 'run.json');
    const run = JSON.parse(fs.readFileSync(runFile, 'utf-8'));
    run.stages[0].waveIds = ['wa', 'no such/id'];
    fs.writeFileSync(runFile, JSON.stringify(run));
    const res = abort(s.project);
    expect(res.refused).toEqual([expect.stringMatching(new RegExp(`^${ID_NOT_SHOWN.replace(/[()]/g, '\\$&')}: the session door refused it `))]);
    expect(res.refusedIds).toEqual([{ id: 'no such/id', why: expect.any(String) }]);
    expect(statusOf(path.join(s.runSessions, 'la'))).toBe('aborted');
  });
});
