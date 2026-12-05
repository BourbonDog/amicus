'use strict';
/**
 * Launch records (src/mcp-launch-record.js): what the MCP server writes for an amicus CLI child it starts.
 * Each is its own record, keyed by (project, id, child pid) under the kind `launch`; it never overwrites a
 * session's record. The server removes it when the child exits (it holds the handle), and the child
 * removes it when it records itself. Abort stops every confirmed record for the id and lists them.
 * child_process is a spy that starts nothing; process.kill is a mock (probes answer from `alive`).
 */
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const { tempRoot } = require('./helpers/temp-root');

let nextPid = 47000;
const children = [];
jest.mock('child_process', () => {
  const refuse = (name) => () => { throw new Error(`REFUSED child_process.${name}`); };
  return {
    spawn: jest.fn(() => {
      const { EventEmitter: EE } = require('events');
      const c = new EE(); c.pid = (nextPid += 1); c.unref = () => {}; children.push(c);
      globalThis.__launchAlive.add(c.pid); // a child is alive from its spawn
      return c;
    }),
    spawnSync: refuse('spawnSync'), exec: refuse('exec'), execSync: refuse('execSync'),
    execFile: refuse('execFile'), execFileSync: refuse('execFileSync'), fork: refuse('fork'),
  };
});
// The machine's own OpenCode auth.json (os.homedir()) must not decide a route here: a CI runner has none.
jest.mock('../src/utils/auth-json', () => ({ ...jest.requireActual('../src/utils/auth-json'), readAuthJsonKeys: () => ({}) }));
// amicus_start routes its model in-process before the spawn: a resolving route, so no key on this machine decides it.
jest.mock('../src/utils/route-launch', () => ({
  ...jest.requireActual('../src/utils/route-launch'),
  resolveRouteForLaunch: jest.fn(async ({ model }) => ({ kind: 'resolved', gateway: 'direct', executableId: model, provenance: {} })),
}));
jest.mock('../src/utils/logger', () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));

const rec = require('../src/utils/process-record');
const { handlers } = require('../src/mcp-server');

const ORIGINAL = 46001;
let project; let killSpy; let alive;
beforeEach(() => {
  process.env.AMICUS_ABORT_GRACE_MS = '20';
  project = tempRoot('mcp-launch-');
  fs.rmSync(rec.recordsDir(), { recursive: true, force: true });
  children.length = 0;
  alive = new Set([ORIGINAL]); globalThis.__launchAlive = alive;
  killSpy = jest.spyOn(process, 'kill').mockImplementation((pid, s) => {
    if (s === 0) { if (alive.has(pid)) { return true; } const e = new Error('ESRCH'); e.code = 'ESRCH'; throw e; }
    return true; // a mocked SIGTERM: recorded, delivers nothing
  });
});
afterEach(async () => {
  await new Promise((r) => setTimeout(r, 100));
  killSpy.mockRestore(); delete process.env.AMICUS_ABORT_GRACE_MS;
  fs.rmSync(project, { recursive: true, force: true });
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sent = () => killSpy.mock.calls.filter((c) => c[1] !== 0).map((c) => c[0]);
const records = (id) => rec.lookupAll({ project, id }).map((r) => `${r.kind}:${r.state}`);
function seed(id, meta) {
  const dir = path.join(project, '.claude', 'amicus_sessions', id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'metadata.json'), JSON.stringify({ taskId: id, status: 'running', createdAt: new Date().toISOString(), ...meta }));
}

test('amicus_resume of a running session: the original\'s record stays; the child that exits at the lock leaves nothing; abort stops the original', async () => {
  seed('beefd001', { pid: ORIGINAL });
  rec.recordProcess({ kind: 'session', id: 'beefd001', project, pid: ORIGINAL }, { readStart: () => null });
  await handlers.amicus_resume({ taskId: 'beefd001' }, project);
  const child = children[0]; alive.add(child.pid);
  expect(records('beefd001')).toEqual(['launch:ok', 'session:ok']);
  alive.delete(child.pid); child.emit('exit', 1, null); // the child found the session lock held and exited
  expect(records('beefd001')).toEqual(['session:ok']);
  const r = await handlers.amicus_abort({ taskId: 'beefd001' }, project); await sleep(450);
  expect(sent()).toEqual([ORIGINAL]);
  expect(JSON.parse(r.content[0].text).processes).toEqual([{ kind: 'session', pid: ORIGINAL }]);
});

test('amicus_resume of an idle session: one confirmed process (the child) is stopped', async () => {
  seed('beefd002', { pid: ORIGINAL }); alive.delete(ORIGINAL);
  await handlers.amicus_resume({ taskId: 'beefd002' }, project);
  const child = children[0]; alive.add(child.pid);
  const r = await handlers.amicus_abort({ taskId: 'beefd002' }, project); await sleep(450);
  expect(sent()).toEqual([child.pid]);
  expect(JSON.parse(r.content[0].text).processes).toEqual([{ kind: 'launch', pid: child.pid }]);
});

test('amicus_start: the launch record goes when the child exits; it never touches another record', async () => {
  const before = rec.recordProcess({ kind: 'session', id: 'unrelated', project, pid: ORIGINAL }, { readStart: () => null });
  expect(before).toBe(true);
  const res = await handlers.amicus_start({ prompt: 'hello', model: 'gemini', noUi: true }, project);
  expect({ isError: !!res.isError, text: res.isError ? res.content[0].text : '' }).toEqual({ isError: false, text: '' }); // the refusal, if any, is shown
  const id = JSON.parse(res.content[0].text).taskId;
  const child = children[0];
  alive.add(child.pid);
  expect(records(id)).toEqual(['launch:ok']);
  alive.delete(child.pid); child.emit('exit', 0, null);
  expect(records(id)).toEqual([]);
  expect(records('unrelated')).toEqual(['session:ok']);
});

test('a launch record that cannot be written is said on the result', async () => {
  seed('beefd003', { pid: ORIGINAL });
  fs.mkdirSync(path.dirname(rec.recordsDir()), { recursive: true });
  fs.writeFileSync(rec.recordsDir(), 'x');
  try {
    const res = await handlers.amicus_resume({ taskId: 'beefd003' }, project);
    expect(res.content.map((c) => c.text).join('\n')).toContain(require('../src/utils/abort-signal').SENTENCES.unrecorded);
  } finally { fs.rmSync(rec.recordsDir(), { force: true }); }
});

test('m-f: the server refreshes a launch record while its child is alive, so a slow child keeps it past ten minutes', async () => {
  seed('beefd004', { pid: ORIGINAL }); alive.delete(ORIGINAL);
  const t0 = Date.now();
  await handlers.amicus_resume({ taskId: 'beefd004' }, project);
  const child = children[0];
  rec.heartbeatOwnRecords({ now: () => t0 + 9 * 60_000 });
  const later = { now: () => t0 + 15 * 60_000 };
  expect(rec.lookupAll({ project, id: 'beefd004' }, later).map((r) => `${r.kind}:${r.state}`)).toEqual(['launch:ok']);
  alive.delete(child.pid); child.emit('exit', 0, null);
  expect(rec.lookupAll({ project, id: 'beefd004' })).toEqual([]);
});

test('m-g: the processes list names each pid once, and is capped', () => {
  const ap = require('../src/abort-process');
  const plan = (kind, pid) => ({ pid, notices: [], key: { kind } });
  expect(ap.processesField([plan('session', 5), plan('launch', 5)])).toEqual({ processes: [{ kind: 'session', pid: 5 }] });
  const many = Array.from({ length: 20 }, (_, i) => plan('launch', 100 + i));
  const f = ap.processesField(many);
  expect(f.processes).toHaveLength(ap.MAX_LISTED);
  expect(f).toMatchObject({ processesCut: true, processesCount: 20 });
});
