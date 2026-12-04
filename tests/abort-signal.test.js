'use strict';
/**
 * src/utils/abort-signal.js: the one bridge from an abort to a signal. It looks the process up in the
 * user-level record (src/utils/process-record.js) and returns the pid to signal (the record's, never a
 * file's) and the one fixed sentence for the outcome; before every signal it looks the record up again.
 * The census of signal sites is tests/signal-census.test.js. Every kill here is injected; no real process
 * is probed or signalled.
 */
const fs = require('fs');
const path = require('path');
const { tempRoot } = require('./helpers/temp-root');

const rec = require('../src/utils/process-record');
const sig = require('../src/utils/abort-signal');
const { waitThenKill } = require('../src/utils/abort-coordinator');

const ALIVE = () => true;
const dead = () => { const e = new Error('ESRCH'); e.code = 'ESRCH'; throw e; };
const BOOT = 1_700_000_000_000;
const base = { kill: ALIVE, readStart: () => null, bootTime: () => BOOT, uptime: () => 3_600_000, bootId: () => null, hostname: () => 'h', token: () => 'a'.repeat(32) };

let project;
beforeEach(() => { project = tempRoot('asig-'); fs.rmSync(rec.recordsDir(), { recursive: true, force: true }); });
afterEach(() => { fs.rmSync(project, { recursive: true, force: true }); });

const key = () => ({ project, kind: 'session', id: 's1' });
const plan = (filePid, deps = {}) => {
  const p = sig.planSignal({ project, kind: 'session', id: 's1', filePid }, { ...base, ...deps });
  return { pid: p.pid, notices: p.notices };
};
const plant = (pid, deps = {}) => rec.recordProcess({ kind: 'session', id: 's1', project, pid }, { ...base, ...deps });

describe('planSignal: one fixed sentence per outcome', () => {
  test('no record and a pid in the file: no pid, and the no-record sentence, which names no single cause', () => {
    expect(plan(4242)).toEqual({ pid: null, notices: [sig.SENTENCES.none] });
    expect(sig.SENTENCES.none).toMatch(/^amicus has no record of starting this run's process on this machine, so it did not stop it\./);
    expect(sig.SENTENCES.none).toMatch(/may have been started by an earlier version of amicus, on another machine, or with another configuration folder/);
    expect(sig.SENTENCES.none).not.toMatch(/was started by an earlier version/);
    expect(sig.SENTENCES.none).toMatch(/end it yourself/);
  });

  test.each([[null], [undefined], [0], [1], [-1], ['4242'], ['x'], [false], [''], [4242.5]])(
    'no record and a file value %p that is no pid: nothing to say', (v) => {
      expect(plan(v)).toEqual({ pid: null, notices: [] });
    });

  test("a record: the record's pid; the same pid in the file says nothing", () => {
    plant(4242);
    expect(plan(4242)).toEqual({ pid: 4242, notices: [] });
    expect(plan(null)).toEqual({ pid: 4242, notices: [] });
  });

  test("a record and a different pid in the file: the record's pid, and the file's value is named as ignored", () => {
    plant(4242);
    expect(plan(5555)).toEqual({ pid: 4242, notices: [sig.SENTENCES.fileIgnored] });
    expect(sig.SENTENCES.fileIgnored).not.toMatch(/5555/);
  });

  test('a record naming this process or its parent: no pid, the self sentence', () => {
    plant(process.pid);
    expect(plan(process.pid)).toEqual({ pid: null, notices: [sig.SENTENCES.self] });
    plant(process.ppid);
    expect(plan(null)).toEqual({ pid: null, notices: [sig.SENTENCES.self] });
  });

  test('this boot, the process has exited: no pid, the gone sentence, which says it exited', () => {
    plant(4242); expect(plan(4242, { kill: dead })).toEqual({ pid: null, notices: [sig.SENTENCES.gone] });
    expect(sig.SENTENCES.gone).toMatch(/has exited/);
  });

  test('another boot or machine and a process with that id alive here: no pid, the unconfirmed sentence', () => {
    plant(4242); expect(plan(4242, { bootTime: () => BOOT + 120_000 })).toEqual({ pid: null, notices: [sig.SENTENCES.unconfirmed] });
    expect(plan(4242, { token: () => 'b'.repeat(32) })).toEqual({ pid: null, notices: [sig.SENTENCES.unconfirmed] });
    expect(sig.SENTENCES.unconfirmed).toMatch(/cannot confirm/);
    expect(sig.SENTENCES.unconfirmed).toMatch(/end it yourself/);
    expect(sig.SENTENCES.unconfirmed).not.toMatch(/no longer running|has exited/);
  });

  test('another boot or machine and no such process here: no pid, the other-boot sentence', () => {
    plant(4242); expect(plan(4242, { bootTime: () => BOOT + 120_000, kill: dead })).toEqual({ pid: null, notices: [sig.SENTENCES.otherBoot] });
    expect(sig.SENTENCES.otherBoot).toMatch(/end it yourself/);
  });

  test('a record whose Linux start identity differs: no pid, the mismatch sentence', () => {
    plant(4242, { readStart: () => 'proc:1' });
    expect(plan(4242, { readStart: () => 'proc:2' })).toEqual({ pid: null, notices: [sig.SENTENCES.mismatch] });
  });

  test('a record older than the age limit: no pid, the over-age sentence', () => {
    const t0 = Date.parse('2026-01-01T00:00:00Z');
    plant(4242, { now: () => t0 });
    expect(plan(4242, { now: () => t0 + rec.MAX_AGE_MS + 1 })).toEqual({ pid: null, notices: [sig.SENTENCES.overAge] });
  });

  test('a refused record folder: no pid, one sentence naming the reason', () => {
    fs.mkdirSync(path.dirname(rec.recordsDir()), { recursive: true });
    fs.writeFileSync(rec.recordsDir(), 'x');
    try {
      expect(plan(4242)).toEqual({ pid: null, notices: [sig.refusedSentence('notFolder')] });
      expect(sig.refusedSentence('notFolder')).toMatch(/no signal was sent/);
    } finally { fs.rmSync(rec.recordsDir(), { force: true }); }
  });

  test('every outcome has its own sentence', () => {
    const all = [...Object.values(sig.SENTENCES), sig.refusedSentence('link')];
    expect(new Set(all).size).toBe(all.length);
  });

  test('mergePlans: the pids to signal, the sentences once each', () => {
    const m = sig.mergePlans([{ pid: 1234, notices: ['a'] }, { pid: null, notices: ['a', 'b'] }, { pid: 1234, notices: [] }]);
    expect(m).toEqual({ pids: [1234], notices: ['a', 'b'] });
  });
});

describe('stopPlanned signals only planned pids, and looks the record up again before every signal', () => {
  const fast = (kill, extra = {}) => ({ graceMs: 0, pollMs: 1, deps: { kill, sleep: async () => {} }, lookupDeps: base, ...extra });

  test('a planned pid whose record still holds: signalled after the grace window; nothing else', async () => {
    plant(4242);
    const kill = jest.fn(ALIVE);
    const r = await sig.stopPlanned([{ pid: 4242, notices: [], key: key() }, { pid: null, notices: [], key: key() }], fast(kill));
    expect(kill.mock.calls.filter((c) => c[1] !== 0)).toEqual([[4242, 'SIGTERM']]);
    expect(r.refused).toEqual([]);
  });

  test('the record removed during the grace window (its run ended): not signalled, listed as ended, not refused', async () => {
    plant(4242);
    const kill = jest.fn(ALIVE);
    const sleep = async () => { fs.rmSync(rec.recordFilePath(project, 'session', 's1'), { force: true }); };
    const r = await sig.stopPlanned([{ pid: 4242, notices: [], key: key() }], { graceMs: 5, pollMs: 1, deps: { kill, sleep }, lookupDeps: base });
    expect(kill.mock.calls.filter((c) => c[1] !== 0)).toEqual([]);
    expect(r.ended).toEqual([4242]);
    expect(r.refused).toEqual([]);
  });

  test('the record naming another pid at the signal: refused, not ended', async () => {
    plant(4242);
    const kill = jest.fn(ALIVE);
    const sleep = async () => { plant(5151); };
    const r = await sig.stopPlanned([{ pid: 4242, notices: [], key: key() }], { graceMs: 5, pollMs: 1, deps: { kill, sleep }, lookupDeps: base });
    expect(r.refused).toEqual([4242]);
    expect(r.ended).toEqual([]);
  });

  test('the record now naming another pid: not signalled', async () => {
    plant(4242);
    const kill = jest.fn(ALIVE);
    const sleep = async () => { plant(5151); };
    await sig.stopPlanned([{ pid: 4242, notices: [], key: key() }], { graceMs: 5, pollMs: 1, deps: { kill, sleep }, lookupDeps: base });
    expect(kill.mock.calls.filter((c) => c[1] !== 0)).toEqual([]);
  });

  test('Linux: the start identity changes during the grace window: not signalled', async () => {
    plant(4242, { readStart: () => 'proc:1' });
    let start = 'proc:1';
    const kill = jest.fn(ALIVE);
    const sleep = async () => { start = 'proc:9'; };
    await sig.stopPlanned([{ pid: 4242, notices: [], key: key() }],
      { graceMs: 5, pollMs: 1, deps: { kill, sleep }, lookupDeps: { ...base, readStart: () => start } });
    expect(kill.mock.calls.filter((c) => c[1] !== 0)).toEqual([]);
  });

  test('no planned pid: no kill at all', async () => {
    const kill = jest.fn(ALIVE);
    await sig.stopPlanned([{ pid: null, notices: [], key: key() }], fast(kill));
    expect(kill).not.toHaveBeenCalled();
  });

  test('waitThenKill asks verify before the SIGKILL too', async () => {
    const kill = jest.fn(ALIVE);
    let n = 0; const verify = () => { n += 1; return n === 1; }; // yes before SIGTERM, no before SIGKILL
    const r = await waitThenKill([4242], { graceMs: 0, pollMs: 1, verify, escalate: { killGraceMs: 0 }, deps: { kill, sleep: async () => {} } });
    expect(kill.mock.calls.filter((c) => c[1] !== 0)).toEqual([[4242, 'SIGTERM']]);
    expect(r.refused).toEqual([4242]);
  });
});
