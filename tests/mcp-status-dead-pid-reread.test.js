'use strict';

/**
 * amicus_status sees a dead pid: everything that process wrote is on disk by then, so the record is read again before
 * it is marked crashed. The fake `kill` writes the process's last record, then reports the pid gone.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { handlers } = require('../src/mcp-server');

const PID = 999999991; // never signalled: process.kill is replaced
let tmp;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-reread-')); });
afterEach(() => { jest.restoreAllMocks(); fs.rmSync(tmp, { recursive: true, force: true }); });

const fileOf = (id) => path.join(tmp, '.claude', 'amicus_sessions', id, 'metadata.json');
const onDisk = (id) => fs.readFileSync(fileOf(id), 'utf-8');
function plant(id, meta) {
  fs.mkdirSync(path.dirname(fileOf(id)), { recursive: true });
  const text = JSON.stringify({ taskId: id, createdAt: '2026-12-26T00:00:00.000Z', ...meta });
  fs.writeFileSync(fileOf(id), text);
  return text;
}
/** PID is dead; `last` runs once, at the first probe of it. Every other pid is alive. */
function dying(last) {
  let ran = false;
  jest.spyOn(process, 'kill').mockImplementation((pid) => {
    if (pid !== PID) { return true; }
    if (!ran) { ran = true; last(); }
    throw Object.assign(new Error('kill ESRCH'), { code: 'ESRCH' });
  });
}
const status = async (id) => JSON.parse((await handlers.amicus_status({ taskId: id }, tmp)).content[0].text);
const DONE = { status: 'complete', completedAt: '2026-12-26T00:01:00.000Z', pid: PID };

test('session: a run that finished between the read and the probe is complete, and its record is not rewritten', async () => {
  plant('s1', { status: 'running', pid: PID });
  let last;
  dying(() => { last = plant('s1', DONE); });
  const doc = await status('s1');
  expect(doc.status).toBe('complete');
  expect(doc).not.toHaveProperty('reason');
  expect(onDisk('s1')).toBe(last);
});

test('session: a record another process has taken over since is running, and not rewritten', async () => {
  plant('s2', { status: 'running', pid: PID });
  let last;
  dying(() => { last = plant('s2', { status: 'running', pid: process.pid }); });
  expect((await status('s2')).status).toBe('running');
  expect(onDisk('s2')).toBe(last);
});

test('session: one that still says running is marked crashed, keeping what the process wrote last', async () => {
  plant('s3', { status: 'running', pid: PID });
  dying(() => { plant('s3', { status: 'running', pid: PID, opencodeSessionId: 'late' }); });
  expect(await status('s3')).toMatchObject({ status: 'crashed', reason: 'Process exited unexpectedly' });
  expect(JSON.parse(onDisk('s3'))).toMatchObject({ status: 'crashed', opencodeSessionId: 'late' });
});

test('wave: one that finished between the read and the probe is complete, its legs too, and nothing is rewritten', async () => {
  plant('w1', { type: 'wave', status: 'running', pid: PID, legs: ['w1-1'] });
  plant('w1-1', { status: 'running', pid: PID });
  let last;
  dying(() => { last = [plant('w1-1', DONE), plant('w1', { type: 'wave', legs: ['w1-1'], ...DONE })]; });
  const doc = await status('w1');
  expect(doc).toMatchObject({ status: 'complete', legsComplete: 1, legs: [{ status: 'complete', phase: 'terminal' }] });
  expect([onDisk('w1-1'), onDisk('w1')]).toEqual(last);
});

test('wave: a crash marks only the legs the dead process left running', async () => {
  plant('w2', { type: 'wave', status: 'running', pid: PID, legs: ['w2-1', 'w2-2', 'w2-3'] });
  plant('w2-1', { status: 'running', pid: PID });
  plant('w2-2', { status: 'running', pid: PID });
  const resumed = plant('w2-3', { status: 'running', pid: process.pid }); // resumed on its own by a live process
  let last;
  dying(() => { last = plant('w2-1', DONE); });
  const doc = await status('w2');
  expect(doc).toMatchObject({ status: 'crashed', reason: 'Fan-out process exited unexpectedly', legsComplete: 2 });
  expect(doc.legs.map((l) => [l.status, l.reason])).toEqual([
    ['complete', undefined], ['crashed', 'Parent fan-out process killed'], ['running', undefined],
  ]);
  expect(onDisk('w2-1')).toBe(last);
  expect(onDisk('w2-3')).toBe(resumed);
});

test('session: an abort that landed since wins', async () => {
  plant('s4', { status: 'running', pid: PID });
  let last;
  dying(() => { last = plant('s4', { status: 'aborted', pid: PID, reason: 'Aborted (manual abort)', abortedAt: '2026-12-26T00:01:00.000Z' }); });
  expect((await status('s4')).status).toBe('aborted');
  expect(onDisk('s4')).toBe(last);
});

test('session: a record that is gone is not created again', async () => {
  plant('s5', { status: 'running', pid: PID });
  dying(() => { fs.unlinkSync(fileOf('s5')); });
  expect((await status('s5')).status).toBe('running');
  expect(fs.existsSync(fileOf('s5'))).toBe(false);
});

test.each(['session', 'wave'])('%s: when the second read fails, nothing is written and nothing is called crashed', async (kind) => {
  plant('u1', { status: 'running', pid: PID, ...(kind === 'wave' ? { type: 'wave', legs: ['u1-1'] } : {}) });
  const leg = plant('u1-1', { status: 'running', pid: PID });
  dying(() => { fs.writeFileSync(fileOf('u1'), '{"status":"runn'); });
  expect((await status('u1')).status).toBe('running');
  expect(onDisk('u1')).toBe('{"status":"runn');
  expect(onDisk('u1-1')).toBe(leg);
});

test('wave: a leg id the session door refuses, or a leg record that does not parse, does not stop the cascade', async () => {
  plant('w3', { type: 'wave', status: 'running', pid: PID, legs: ['../w3-x', 'w3-1', 'w3-2'] });
  plant('w3-1', {});
  fs.writeFileSync(fileOf('w3-1'), '{');
  plant('w3-2', { status: 'running', pid: PID });
  dying(() => {});
  const doc = await status('w3');
  expect(doc.legs.map((l) => l.status)).toEqual(['unknown', 'unknown', 'crashed']);
  expect(onDisk('w3-1')).toBe('{');
});

test('wave: a listed session that belongs to another project is never written', async () => {
  const other = path.join(tmp, 'other');
  const file = path.join(other, '.claude', 'amicus_sessions', 'theirs', 'metadata.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const theirs = JSON.stringify({ taskId: 'theirs', status: 'running', pid: PID, createdAt: '2026-12-26T00:00:00.000Z' });
  fs.writeFileSync(file, theirs);
  require('../src/utils/session-index').recordSession('theirs', other);
  plant('w4', { type: 'wave', status: 'running', pid: PID, legs: ['theirs', 'w4-1'] });
  plant('w4-1', { status: 'running', pid: PID });
  dying(() => {});
  const doc = await status('w4');
  expect(doc.legs.map((l) => l.status)).toEqual(['unknown', 'crashed']); // nor read: a wave's legs are in its own project
  expect(fs.readFileSync(file, 'utf-8')).toBe(theirs);
});

// Named mutants LEGSUNDERCALLER (the caller's project) and LEGSTHROUGHINDEX (safeSessionDir, which follows the index).
test('wave: one found through the index in another project has its own legs marked, on the first call, and no one else\'s', async () => {
  const { recordSession } = require('../src/utils/session-index');
  const inProject = (project, id, meta) => {
    const file = path.join(tmp, project, '.claude', 'amicus_sessions', id, 'metadata.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ taskId: id, status: 'running', pid: PID, createdAt: '2026-12-26T00:00:00.000Z', ...meta }));
    recordSession(id, path.join(tmp, project));
    return () => fs.readFileSync(file, 'utf-8');
  };
  const wave = inProject('b', 'w5', { type: 'wave', legs: ['w5-1', 'third'] });
  const leg = inProject('b', 'w5-1');
  const third = inProject('c', 'third');
  const thirdBefore = third();
  fs.mkdirSync(path.join(tmp, 'a'));
  dying(() => {});
  const doc = JSON.parse((await handlers.amicus_status({ taskId: 'w5' }, path.join(tmp, 'a'))).content[0].text);
  expect(JSON.parse(wave()).status).toBe('crashed');
  expect(JSON.parse(leg())).toMatchObject({ status: 'crashed', reason: 'Parent fan-out process killed' });
  expect(doc.legs.map((l) => l.status)).toEqual(['crashed', 'unknown']);
  expect(third()).toBe(thirdBefore);
});
