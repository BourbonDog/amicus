'use strict';
/**
 * amicus_wait and amicus_status right after amicus_resume and amicus_continue: until the child has taken the session
 * over they say `running`, never the previous run's answer and never "not found"; a child that ends before that is
 * reported. The real handlers, with a real child process that starts no engine (tests/helpers/fake-reopen-child.js).
 */
const fs = require('fs');
const path = require('path');
const { tempRoot } = require('./helpers/temp-root');

jest.mock('child_process', () => {
  const real = jest.requireActual('child_process');
  const fake = require('path').join(__dirname, 'helpers', 'fake-reopen-child.js');
  return { ...real, spawn: jest.fn((cmd, args, opts) => {
    const child = real.spawn(cmd, [fake, ...args.slice(1)], opts); // args[0] is bin/amicus.js
    globalThis.__reopenChildren.push(new Promise((r) => { child.once('exit', r); }));
    if (globalThis.__onReopenSpawn) { globalThis.__onReopenSpawn(child); } // before spawn returns to the server
    return child;
  }) };
});
jest.mock('../src/utils/logger', () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));

process.env.AMICUS_WAIT_POLL_INTERVAL_MS = '25'; // read when mcp-wait.js loads
process.env.AMICUS_MCP_CLIENT = 'code-local'; // no MCP client here: nothing to detect, no warning
const rec = require('../src/utils/process-record');
const { handlers } = require('../src/mcp-server');

const OLD = { status: 'complete', createdAt: '2026-01-01T00:00:00.000Z', completedAt: '2026-01-01T00:01:00.000Z', headless: true, mode: 'headless', model: 'm' };
const DEAD_PID = 2 ** 30; // above every platform's pid range
let project;
beforeEach(() => {
  project = tempRoot('mcp-reopen-');
  globalThis.__reopenChildren = [];
  fs.rmSync(rec.recordsDir(), { recursive: true, force: true });
});
afterEach(async () => {
  go();
  await Promise.all(globalThis.__reopenChildren);
  delete process.env.FAKE_REOPEN; delete globalThis.__onReopenSpawn;
  fs.rmSync(project, { recursive: true, force: true });
});
afterAll(() => { delete process.env.AMICUS_WAIT_POLL_INTERVAL_MS; delete process.env.AMICUS_MCP_CLIENT; });

const go = () => fs.writeFileSync(path.join(project, 'go'), '');
const hold = () => fs.rmSync(path.join(project, 'go'), { force: true });
const dirOf = (id) => path.join(project, '.claude', 'amicus_sessions', id);
const metaOf = (id) => JSON.parse(fs.readFileSync(path.join(dirOf(id), 'metadata.json'), 'utf-8'));
function seed(id, meta = {}) {
  fs.mkdirSync(dirOf(id), { recursive: true });
  fs.writeFileSync(path.join(dirOf(id), 'metadata.json'), JSON.stringify({ taskId: id, ...OLD, ...meta }));
  fs.writeFileSync(path.join(dirOf(id), 'summary.md'), 'old answer');
}
const parse = (r) => { expect(r.isError ? r.content[0].text : '').toBe(''); return JSON.parse(r.content[0].text); };
const resume = async (taskId, mode) => { process.env.FAKE_REOPEN = mode; return parse(await handlers.amicus_resume({ taskId, noUi: true }, project)); };
const cont = async (taskId, mode) => { process.env.FAKE_REOPEN = mode; return parse(await handlers.amicus_continue({ taskId, prompt: 'more', noUi: true }, project)); };
const status = async (taskId, opts) => parse(await handlers.amicus_status({ taskId }, project, null, opts));
const wait = async (taskId, timeoutMs = 20000) => parse(await handlers.amicus_wait({ taskId, timeoutMs }, project));

describe('amicus_resume, then amicus_wait', () => {
  test('the wait does not return the previous run; it ends with the new one', async () => {
    seed('beef0001');
    require('../src/sidecar/progress').writeProgress(dirOf('beef0001'), 'complete'); // the previous run's
    await resume('beef0001', 'ok');
    const early = await wait('beef0001', 1000);
    expect(early).toMatchObject({ status: 'running', phase: 'starting', timedOut: true });
    expect(early.stalled).toBeUndefined();
    go();
    const done = await wait('beef0001');
    expect(done).toMatchObject({ status: 'complete', timedOut: false });
    expect(done.resumeFailed).toBeUndefined();
    expect(metaOf('beef0001').completedAt > OLD.completedAt).toBe(true);
    expect((await handlers.amicus_read({ taskId: 'beef0001' }, project)).content[0].text).toContain('new answer');
  }, 40000);

  test('it says running when the launch could not be recorded', async () => {
    seed('beef0002');
    fs.mkdirSync(path.dirname(rec.recordsDir()), { recursive: true });
    fs.writeFileSync(rec.recordsDir(), 'x'); // a file where the record folder belongs
    try {
      await resume('beef0002', 'ok');
      expect((await status('beef0002')).status).toBe('running');
      go();
      expect((await wait('beef0002')).status).toBe('complete');
    } finally { fs.rmSync(rec.recordsDir(), { force: true }); }
  }, 40000);

  test('a session whose earlier process died is not marked crashed while its resume is starting', async () => {
    seed('beef0003', { status: 'running', completedAt: undefined, pid: DEAD_PID });
    await resume('beef0003', 'ok');
    expect((await status('beef0003')).status).toBe('running');
    expect(metaOf('beef0003').status).toBe('running'); // nothing written over the record the child is about to update
    go();
    expect((await wait('beef0003')).status).toBe('complete');
  }, 40000);

  test('two sessions resumed together are waited on separately', async () => {
    seed('beef0004'); seed('beef0005');
    await resume('beef0004', 'ok'); await resume('beef0005', 'refused');
    go();
    const [a, b] = await Promise.all([wait('beef0004'), wait('beef0005')]);
    expect([a.resumeFailed, typeof b.resumeFailed]).toEqual([undefined, 'string']);
    expect(metaOf('beef0005').completedAt).toBe(OLD.completedAt);
  }, 40000);
});

describe('a resume whose process ends before it took the session over', () => {
  test('the stored status comes with resumeFailed, naming the log; the next successful resume clears it', async () => {
    seed('beef0011');
    await resume('beef0011', 'refused');
    go();
    const failed = await wait('beef0011');
    expect(failed).toMatchObject({ status: 'complete', timedOut: false });
    expect(failed.hint).toContain('The resume did not start');
    expect(failed.resumeFailed).toContain('did not start');
    expect(failed.resumeFailed).toContain('exit code 1');
    expect(failed.resumeFailed).toContain('The status and result shown are from an earlier run, not from this resume. '
      + 'Read them before you call amicus_resume again.');
    expect(failed.resumeFailed).toContain(path.join(dirOf('beef0011'), 'debug.log'));
    expect((await status('beef0011', { agentFacing: true })).resumeFailed).toBe(failed.resumeFailed); // unchanged by the agent text pass
    const validate = new (require('ajv/dist/2020'))({ strict: false }).compile(require('../schemas/run-live.schema.json'));
    expect(validate(failed)).toBe(true);
    expect(validate({ ...failed, resumeFailed: true })).toBe(false);

    hold();
    await resume('beef0011', 'ok');
    const pending = await status('beef0011');
    expect([pending.status, pending.resumeFailed]).toEqual(['running', undefined]);
    go();
    const done = await wait('beef0011');
    expect([done.status, done.resumeFailed, done.hint]).toEqual(['complete', undefined, undefined]);
  }, 60000);

  test('a record that cannot be read when the resume is asked for: refused, and no process is started', async () => {
    seed('beef0015', { resumedAt: '2026-01-02T00:00:00.000Z' });
    const file = path.join(dirOf('beef0015'), 'metadata.json');
    fs.writeFileSync(file, '{ "taskId": "beef00'); // caught half-written
    const refused = await handlers.amicus_resume({ taskId: 'beef0015', noUi: true }, project);
    expect(refused.isError).toBe(true);
    expect(refused.content[0].text).toContain('Failed to resume');
    expect(globalThis.__reopenChildren).toHaveLength(0);
  }, 40000);

  test('a later resume from the command line clears it too', async () => {
    seed('beef0014');
    await resume('beef0014', 'refused');
    go();
    expect((await wait('beef0014')).resumeFailed).toContain('did not start');
    require('../src/sidecar/resume').updateSessionStatus(dirOf('beef0014'), 'running'); // this process is that resume
    const s = await status('beef0014');
    expect([s.status, s.resumeFailed]).toEqual(['running', undefined]);
  }, 40000);

  test('refused because the session is still running: status stays running and says so', async () => {
    seed('beef0012', { status: 'running', completedAt: undefined, pid: process.pid });
    await resume('beef0012', 'refused');
    go();
    await Promise.all(globalThis.__reopenChildren);
    const s = await status('beef0012');
    expect(s.status).toBe('running');
    expect(s.resumeFailed).toContain('did not start');
  }, 40000);

  test('one that ends after it took the session over is a crash, not a failed start', async () => {
    seed('beef0013');
    await resume('beef0013', 'killed');
    go();
    const s = await wait('beef0013');
    expect([s.status, s.resumeFailed]).toEqual(['crashed', undefined]);
  }, 40000);
});

describe('two resumes of the same session, both started before either took it over', () => {
  const takeOver = (id) => require('../src/sidecar/resume').updateSessionStatus(dirOf(id), 'running'); // the first resume's child
  const lastExit = () => globalThis.__reopenChildren[globalThis.__reopenChildren.length - 1];

  test('the first takes it over, then the second is refused: the new answer carries no resumeFailed', async () => {
    seed('beef0041');
    await resume('beef0041', 'refused');
    takeOver('beef0041');
    go();
    await lastExit();
    const s = await status('beef0041');
    expect([s.status, s.resumeFailed]).toEqual(['running', undefined]);
    fs.writeFileSync(path.join(dirOf('beef0041'), 'metadata.json'), JSON.stringify({ ...metaOf('beef0041'), status: 'complete' }));
    const done = await wait('beef0041');
    expect([done.status, done.resumeFailed]).toEqual(['complete', undefined]);
  }, 40000);

  test('the second is refused, then the first takes it over: running throughout, and no resumeFailed at the end', async () => {
    seed('beef0042');
    await resume('beef0042', 'ok'); // held until go
    const first = globalThis.__reopenChildren[0];
    process.env.FAKE_REOPEN = 'refused-now'; // ends without waiting for go
    parse(await handlers.amicus_resume({ taskId: 'beef0042', noUi: true }, project));
    await lastExit();
    const s = await status('beef0042');
    expect([s.status, s.resumeFailed]).toEqual(['running', undefined]);
    go();
    const done = await wait('beef0042');
    expect([done.status, done.resumeFailed]).toEqual(['complete', undefined]);
    await first;
  }, 40000);

  test('a takeover that lands before the spawn returns is seen as one', async () => {
    seed('beef0043');
    globalThis.__onReopenSpawn = () => takeOver('beef0043');
    await resume('beef0043', 'refused');
    go();
    await lastExit();
    expect((await status('beef0043')).resumeFailed).toBeUndefined();
  }, 40000);

  test('a child given the pid the previous run had has not taken the session over by that', async () => {
    seed('beef0044');
    globalThis.__onReopenSpawn = (child) => seed('beef0044', { pid: child.pid });
    await resume('beef0044', 'refused');
    expect((await status('beef0044')).status).toBe('running');
    go();
    expect((await wait('beef0044')).resumeFailed).toContain('did not start');
  }, 40000);
});

describe('launch records', () => {
  const launch = (id, pid) => expect(rec.recordProcess({ kind: 'launch', id, project, pid })).toBe(true);

  test('resume.js writes running before the step that removes its launch record', async () => {
    seed('beef0024');
    jest.spyOn(require('../src/utils/model-validator'), 'warnIfNotInCatalog').mockResolvedValue(undefined); // no catalog fetch
    let seen = null;
    jest.spyOn(rec, 'recordResume').mockImplementation(() => { seen = metaOf('beef0024').status; throw new Error('stop before the engine'); });
    try {
      await expect(require('../src/sidecar/resume').resumeSidecar({ taskId: 'beef0024', project, headless: true, noMcp: true }))
        .rejects.toThrow('stop before the engine');
      expect(seen).toBe('running');
    } finally { jest.restoreAllMocks(); }
  });

  test('a resume another amicus server is starting reads as running here too', async () => {
    seed('beef0021', { pid: DEAD_PID });
    launch('beef0021', process.pid);
    expect((await status('beef0021')).status).toBe('running');
  });

  test('a start whose child already wrote its end keeps that end while the record is still there', async () => {
    seed('beef0022', { status: 'error', reason: 'boom', pid: process.pid });
    launch('beef0022', process.pid);
    expect(await status('beef0022')).toMatchObject({ status: 'error', reason: 'boom' });
  });

  test('a finished wave is not changed by one', async () => {
    seed('beef0023', { type: 'wave', legs: [], pid: DEAD_PID });
    launch('beef0023', process.pid);
    expect(await status('beef0023')).toMatchObject({ type: 'wave', status: 'complete' });
  });
});

describe('amicus_continue, then amicus_wait', () => {
  test('the new session is running at once, and the wait ends with its result', async () => {
    seed('beef0031');
    const { taskId } = await cont('beef0031', 'ok');
    expect(await status(taskId)).toMatchObject({ taskId, status: 'running', mode: 'headless' });
    expect(metaOf(taskId)).toMatchObject({ briefing: 'more', headless: true });
    go();
    expect(await wait(taskId)).toMatchObject({ status: 'complete', timedOut: false });
    expect(metaOf(taskId)).toMatchObject({ continuesFrom: 'beef0031', briefing: 'b' }); // the child's record replaced the seed
  }, 40000);

  test.each(['refused', 'killed'])('a child that ends early (%s) ends the wait with a crash', async (mode) => {
    seed('beef0032');
    const { taskId } = await cont('beef0032', mode);
    go();
    expect(await wait(taskId)).toMatchObject({ status: 'crashed', timedOut: false, reason: expect.any(String) });
  }, 40000);
});

describe('the placeholder record written for a child that has started (amicus_start writes its own the same way)', () => {
  const metaPathOf = (args) => path.join(dirOf(args.find((a) => a.startsWith('--task-id=')).slice(10)), 'metadata.json');
  afterEach(() => { jest.restoreAllMocks(); });

  /** Run `act` at the last moment before the placeholder is written: after any check that came first. */
  function beforePlaceholder(act) {
    const real = fs.writeFileSync.bind(fs);
    const spy = jest.spyOn(fs, 'writeFileSync').mockImplementation((p, ...rest) => {
      if (String(p).includes('metadata.json') && String(rest[0]).includes('"briefing": "more"')) { spy.mockRestore(); act(real); }
      return real(p, ...rest);
    });
  }

  test('never replaces the record the child wrote first', async () => {
    seed('beef0033');
    beforePlaceholder((write) => {
      const args = require('child_process').spawn.mock.calls.at(-1)[1];
      write(metaPathOf(args), JSON.stringify({ taskId: 'x', model: 'child-model', status: 'running' }));
    });
    const { taskId } = await cont('beef0033', 'ok');
    expect(metaOf(taskId).model).toBe('child-model');
  }, 40000);

  test('a placeholder that cannot be written does not report the running continuation as failed', async () => {
    seed('beef0034');
    beforePlaceholder(() => { throw Object.assign(new Error('EBUSY: injected'), { code: 'EBUSY' }); });
    const { taskId } = await cont('beef0034', 'ok'); // parse() fails on an error result
    go();
    await Promise.all(globalThis.__reopenChildren);
    expect(metaOf(taskId)).toMatchObject({ status: 'complete', continuesFrom: 'beef0034' });
  }, 40000);
});
