'use strict';

/**
 * Audit finding 9 (c), fix round 1: an interactive resume must not count an earlier run twice, and must
 * not drop the cost of an earlier run that was cut off before it recorded anything (an in-server
 * amicus_start whose server was shut down leaves exactly that: an engine session id and no usage).
 * Real resume, runInteractive, mirror, metadata and ledger; the engine and Electron are faked.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const mockGetMessages = jest.fn();
const mockOpenWindow = jest.fn();
jest.mock('../../src/utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } }));
jest.mock('../../src/utils/mcp-discovery', () => ({ discoverParentMcps: jest.fn(() => null) }));
jest.mock('../../src/utils/model-validator', () => ({ warnIfNotInCatalog: jest.fn() }));
jest.mock('../../src/utils/idle-watchdog', () => ({ IdleWatchdog: class { start() { return this; } touch() {} cancel() {} } }));
jest.mock('../../src/utils/activity-poller', () => ({ createActivityPoller: () => ({ stop: jest.fn() }), killIfAlive: jest.fn() }));
jest.mock('../../src/sidecar/electron-ensure', () => ({ ensureElectron: jest.fn().mockResolvedValue({ ok: true, path: '/fake/electron' }) }));
jest.mock('../../src/opencode-client', () => ({
  ...jest.requireActual('../../src/opencode-client'),
  getMessages: (...a) => mockGetMessages(...a),
}));
jest.mock('../../src/sidecar/session-utils', () => ({
  ...jest.requireActual('../../src/sidecar/session-utils'),
  startOpenCodeServer: jest.fn(async () => ({ client: {}, server: { url: 'http://127.0.0.1:1', close: jest.fn(async () => {}) } })),
}));
jest.mock('child_process', () => ({
  ...jest.requireActual('child_process'),
  spawn: jest.fn(() => {
    const handlers = {};
    mockOpenWindow();
    setImmediate(() => { handlers.close(0); });
    return { pid: 1, kill: jest.fn(), stdout: { on: () => {} }, stderr: { on: () => {} }, on: (ev, cb) => { handlers[ev] = cb; } };
  }),
}));

const { resumeAmicus } = require('../../src/index');
const { earlierSpend, finalizeSpendForReopen } = require('../../src/sidecar/reopen-spend');
const { finalizeHeadlessResult } = require('../../src/sidecar/session-finalize');
const { createMirrorState, mirrorUsageOnly } = require('../../src/sidecar/conversation-mirror');
const { sumPerMessageUsage } = require('../../src/utils/pricing');
const { readSpendRows } = require('../../src/utils/spend-ledger');

const said = (id, text, cost, parentID) => ({
  info: { role: 'assistant', id, parentID, time: { completed: 1 }, cost, tokens: { input: 10, output: 5, reasoning: 0, cache: { read: 0, write: 0 } } },
  parts: [{ id: `${id}:t`, type: 'text', text }],
});
const asked = (id) => ({ info: { role: 'user', id }, parts: [{ id: `${id}:t`, type: 'text', text: 'q' }] });
const OLD = [asked('u1'), said('m1', 'old answer', 5, 'u1')];
const usage = (amount) => ({ tokens: null, cost: { amount, currency: 'USD', source: 'reported' } });
const T = '2026-12-01T00:00:00.000Z';
const ALIVE = process.pid; // an engine that still runs
const DEAD = jest.requireActual('child_process').spawnSync(process.execPath, ['-e', '0']).pid; // one that has ended

describe('what an interactive resume does with the cost of the runs before it', () => {
  let project; let ledgerDir; let prevConfigDir; let session; let notices; let spies;
  const id = 'spd00001';
  const dirOf = () => path.join(project, '.claude', 'amicus_sessions', id);
  const meta = () => JSON.parse(fs.readFileSync(path.join(dirOf(), 'metadata.json'), 'utf-8'));
  const logged = () => fs.readFileSync(path.join(dirOf(), 'conversation.jsonl'), 'utf-8').split('\n').filter(Boolean).map((l) => JSON.parse(l).content);
  const costs = () => readSpendRows(ledgerDir).map((r) => r.cost.amount);
  const costNotices = () => notices.filter((n) => n.includes('cut off'));

  /** The record as an in-server amicus_start writes it at launch: no pid of its own, the shared engine's in `goPid`. */
  function seed(extra) {
    fs.mkdirSync(dirOf(), { recursive: true });
    fs.writeFileSync(path.join(dirOf(), 'metadata.json'), JSON.stringify({
      taskId: id, model: 'openrouter/a/b', agent: 'chat', briefing: 'b', createdAt: T, opencodeSessionId: 'ses_old', pid: null, goPid: DEAD, ...extra,
    }));
    fs.writeFileSync(path.join(dirOf(), 'conversation.jsonl'), `${JSON.stringify({ role: 'assistant', content: 'old answer' })}\n`);
  }
  /** One resume in which the user asks for `answers` (none: opens the window and closes it). */
  async function resume(...answers) {
    mockOpenWindow.mockImplementation(() => { session = [...session, ...answers]; });
    await resumeAmicus({ taskId: id, project, headless: false });
  }
  /** The in-server start ends: what mcp-server.js does then, over every message its session holds of its own question. */
  function startEnds(messages) {
    const state = createMirrorState();
    mirrorUsageOnly(messages, state);
    const result = { completed: true, summary: 'done', usage: sumPerMessageUsage(state.usageByMsg) };
    const metadata = meta();
    finalizeSpendForReopen({ taskId: id, model: 'openrouter/a/b', mode: 'headless', op: 'start', result, status: 'complete', project, metadata });
    finalizeHeadlessResult(dirOf(), result, project, metadata);
  }

  beforeEach(() => {
    jest.clearAllMocks();
    project = fs.mkdtempSync(path.join(os.tmpdir(), 'amicus-resume-spend-'));
    ledgerDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amicus-resume-spend-ledger-'));
    prevConfigDir = process.env.AMICUS_CONFIG_DIR;
    process.env.AMICUS_CONFIG_DIR = ledgerDir;
    session = OLD;
    mockGetMessages.mockImplementation(async () => session);
    notices = [];
    spies = [
      jest.spyOn(console, 'log').mockImplementation(() => {}),
      jest.spyOn(process.stderr, 'write').mockImplementation((s) => { notices.push(String(s)); return true; }),
    ];
  });
  afterEach(() => {
    spies.forEach((s) => s.mockRestore());
    if (prevConfigDir === undefined) { delete process.env.AMICUS_CONFIG_DIR; } else { process.env.AMICUS_CONFIG_DIR = prevConfigDir; }
    for (const d of [project, ledgerDir]) { fs.rmSync(d, { recursive: true, force: true }); }
  });

  test('an earlier run that recorded no usage is counted once, and not logged again', async () => {
    seed({ status: 'running' }); // an in-server start whose server was shut down
    await resume(); // nothing asked: the $5 is still owed to the totals
    expect(costs()).toEqual([5]);
    expect(meta().usage.cost.amount).toBe(5);
    expect(logged()).toEqual(['old answer']);

    await resume(asked('u2'), said('m2', 'new answer', 0.25)); // a second resume counts only its own
    expect(costs()).toEqual([5, 0.25]);
    expect(logged()).toEqual(['old answer', 'new answer']);
    expect(costNotices()).toEqual([]);
  });

  test('an uncounted earlier run and a new question land in the same row', async () => {
    seed({ status: 'aborted', abortedAt: T });
    await resume(asked('u2'), said('m2', 'new answer', 0.25));
    expect(costs()).toEqual([5.25]);
    expect(logged()).toEqual(['old answer', 'new answer']);
  });

  test('a normally finished earlier run is not counted again', async () => {
    seed({ status: 'complete', completedAt: T, usage: usage(5) });
    await resume(asked('u2'), said('m2', 'new answer', 0.25));
    expect(costs()).toEqual([0.25]);
    expect(costNotices()).toEqual([]);
  });

  test.each(['running', 'crashed'])('an attempt cut off (%s) after an earlier counted one: skipped, and said once', async (status) => {
    seed({ status, resumedAt: T, usage: usage(5) });
    session = [...OLD, asked('u2'), said('m2', 'cut off', 3)];
    await resume(asked('u3'), said('m3', 'new answer', 0.25));
    expect(costs()).toEqual([0.25]);
    expect(costNotices()).toHaveLength(1);
    expect(costNotices()[0]).toMatch(/^Notice: .*not in the spend totals.*\n$/);

    await resume(asked('u4'), said('m4', 'again', 0.5)); // that resume finished, so nothing is said the next time
    expect(costs()).toEqual([0.25, 0.5]);
    expect(costNotices()).toHaveLength(1);
  });

  test('when the earlier messages cannot be read, the cut-off notice is not printed: it would not be true', async () => {
    seed({ status: 'running', resumedAt: T, usage: usage(5) });
    mockGetMessages.mockImplementationOnce(async () => []);
    await resume();
    expect(costNotices()).toEqual([]);
    expect(notices.join('')).toContain('counted again');
  });

  test('an uncounted run whose messages cannot be read first is still counted, and is not said to be counted twice', async () => {
    seed({ status: 'running' });
    mockGetMessages.mockImplementationOnce(async () => []);
    await resume();
    expect(costs()).toEqual([5]);
    expect(notices.join('')).toContain('logged again');
    expect(notices.join('')).not.toContain('counted again');
  });

  describe('a resume of an in-server start that is STILL GOING: that run records its own cost', () => {
    const goingNotices = () => notices.filter((n) => n.includes('still going'));

    test('the resume ends first: one row in total, and a later resume adds nothing', async () => {
      seed({ status: 'running', goPid: ALIVE });
      await resume();
      expect(costs()).toEqual([]);
      expect(goingNotices()).toHaveLength(1);
      expect(goingNotices()[0]).toMatch(/^Notice: .*\n$/);
      await resume(); // still going: the resume that just ended says nothing about the start
      expect(costs()).toEqual([]);

      startEnds(OLD);
      expect(costs()).toEqual([5]);
      await resume();
      expect(costs()).toEqual([5]);
      expect(logged()).toEqual(['old answer']);
    });

    test('the start ends first, with an answer that came after the window opened: still one row, and its record stays', async () => {
      seed({ status: 'running', goPid: ALIVE });
      const all = [...OLD, said('m1b', 'late answer', 1, 'u1')];
      mockOpenWindow.mockImplementation(() => { session = all; startEnds(all); });
      await resumeAmicus({ taskId: id, project, headless: false });
      expect(costs()).toEqual([6]);
      expect(logged()).toEqual(['old answer']); // the start logs its own answers
      expect(meta().usage.cost.amount).toBe(6);

      await resume();
      expect(costs()).toEqual([6]);
    });

    test('a question asked in the resume is the resume\'s, a late answer to the start\'s is not', async () => {
      seed({ status: 'running', goPid: ALIVE });
      await resume(said('m1b', 'late answer', 1, 'u1'), asked('u2'), said('m2', 'new answer', 0.25, 'u2'));
      expect(costs()).toEqual([0.25]);
      expect(logged()).toEqual(['old answer', 'new answer']);
    });

    test('its server is shut down after a resume: the next resume counts it, once', async () => {
      seed({ status: 'running', goPid: ALIVE });
      await resume();
      fs.writeFileSync(path.join(dirOf(), 'metadata.json'), JSON.stringify({ ...meta(), goPid: DEAD }));
      await resume();
      await resume();
      expect(costs()).toEqual([5]);
    });

    test('no engine pid was recorded: it may still be going, so it is left out; the next resume counts it', async () => {
      seed({ status: 'running', goPid: null });
      await resume();
      expect(costs()).toEqual([]);
      expect(goingNotices()).toHaveLength(1);
      await resume();
      expect(costs()).toEqual([5]);
    });
  });
});

describe('earlierSpend: which stored states mean "never finalized"', () => {
  const U = { usage: usage(5) };
  test.each([
    ['no usage, running, its engine is gone', { status: 'running', goPid: DEAD }, 'uncounted'],
    ['no usage, running, its engine runs', { status: 'running', goPid: ALIVE }, 'live'],
    ['no usage, running, the server wrote that it found no engine pid', { status: 'running', goPid: null }, 'live'],
    ['no usage, running, no engine pid key: a CLI session, whose process is gone', { status: 'running' }, 'uncounted'],
    ['no usage, crashed, no engine pid key', { status: 'crashed', crashedAt: T }, 'uncounted'],
    ['no usage, aborted a moment ago, its engine runs', { status: 'aborted', abortedAt: T, goPid: ALIVE }, 'live'],
    ['no usage, evicted as idle, its engine runs (the run still ends and records)', { status: 'idle-timeout', completedAt: T, goPid: ALIVE }, 'live'],
    ['no usage, a resume ended over a start whose engine still runs', { status: 'complete', completedAt: T, resumedAt: T, goPid: ALIVE }, 'live'],
    ['no usage, though finished (an in-server start recorded none before this fix)', { status: 'complete', completedAt: T, goPid: ALIVE }, 'uncounted'],
    ['finished', { ...U, status: 'complete', completedAt: T }, 'counted'],
    ['finished with an error', { ...U, status: 'error', completedAt: T }, 'counted'],
    ['finished after a time limit', { ...U, status: 'timed-out', completedAt: T }, 'counted'],
    ['aborted, and the run then finished its own teardown', { ...U, status: 'aborted', abortedAt: T, completedAt: T }, 'counted'],
    ['still running', { ...U, status: 'running' }, 'interrupted'],
    ['crashed', { ...U, status: 'crashed', crashedAt: T }, 'interrupted'],
    ['aborted, and the process was killed before its teardown', { ...U, status: 'aborted', abortedAt: T }, 'interrupted'],
    ['the crash handler\'s error', { ...U, status: 'error', errorAt: T }, 'interrupted'],
    ['the idle backstop, which exits at once', { ...U, status: 'timed-out', completedAt: T, reason: 'Idle backstop timeout' }, 'interrupted'],
  ])('%s', (_name, metadata, expected) => {
    expect(earlierSpend(metadata)).toBe(expected);
  });
});
