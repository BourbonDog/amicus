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
const { earlierSpend } = require('../../src/sidecar/reopen-spend');
const { readSpendRows } = require('../../src/utils/spend-ledger');

const said = (id, text, cost) => ({
  info: { role: 'assistant', id, time: { completed: 1 }, cost, tokens: { input: 10, output: 5, reasoning: 0, cache: { read: 0, write: 0 } } },
  parts: [{ id: `${id}:t`, type: 'text', text }],
});
const asked = (id) => ({ info: { role: 'user', id }, parts: [{ id: `${id}:t`, type: 'text', text: 'q' }] });
const OLD = [asked('u1'), said('m1', 'old answer', 5)];
const usage = (amount) => ({ tokens: null, cost: { amount, currency: 'USD', source: 'reported' } });
const T = '2026-12-01T00:00:00.000Z';

describe('what an interactive resume does with the cost of the runs before it', () => {
  let project; let ledgerDir; let prevConfigDir; let session; let notices; let spies;
  const id = 'spd00001';
  const dirOf = () => path.join(project, '.claude', 'amicus_sessions', id);
  const meta = () => JSON.parse(fs.readFileSync(path.join(dirOf(), 'metadata.json'), 'utf-8'));
  const logged = () => fs.readFileSync(path.join(dirOf(), 'conversation.jsonl'), 'utf-8').split('\n').filter(Boolean).map((l) => JSON.parse(l).content);
  const costs = () => readSpendRows(ledgerDir).map((r) => r.cost.amount);
  const costNotices = () => notices.filter((n) => n.includes('cut off'));

  function seed(extra) {
    fs.mkdirSync(dirOf(), { recursive: true });
    fs.writeFileSync(path.join(dirOf(), 'metadata.json'), JSON.stringify({
      taskId: id, model: 'openrouter/a/b', agent: 'chat', briefing: 'b', createdAt: T, opencodeSessionId: 'ses_old', ...extra,
    }));
    fs.writeFileSync(path.join(dirOf(), 'conversation.jsonl'), `${JSON.stringify({ role: 'assistant', content: 'old answer' })}\n`);
  }
  /** One resume in which the user asks for `answers` (none: opens the window and closes it). */
  async function resume(...answers) {
    mockOpenWindow.mockImplementation(() => { session = [...session, ...answers]; });
    await resumeAmicus({ taskId: id, project, headless: false });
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
});

describe('earlierSpend: which stored states mean "never finalized"', () => {
  const U = { usage: usage(5) };
  test.each([
    ['no usage, still running', { status: 'running' }, 'uncounted'],
    ['no usage, though finished (an in-server start recorded none before this fix)', { status: 'complete', completedAt: T }, 'uncounted'],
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
