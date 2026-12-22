'use strict';

/**
 * Audit finding 9 (c): an interactive resume started its mirror empty, so every message the engine
 * session already held was counted into the usage again and logged to conversation.jsonl again.
 * Real runInteractive + real mirror; the engine and Electron are faked.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const mockGetMessages = jest.fn();
jest.mock('../../src/utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } }));
jest.mock('../../src/utils/agent-mapping', () => ({ mapAgentToOpenCode: () => ({ agent: 'chat' }) }));
jest.mock('../../src/utils/idle-watchdog', () => ({ IdleWatchdog: class { start() { return this; } touch() {} cancel() {} } }));
jest.mock('../../src/utils/activity-poller', () => ({ createActivityPoller: () => ({ stop: jest.fn() }), killIfAlive: jest.fn() }));
jest.mock('../../src/sidecar/electron-ensure', () => ({ ensureElectron: jest.fn().mockResolvedValue({ ok: true, path: '/fake/electron' }) }));
jest.mock('../../src/opencode-client', () => ({
  createSession: jest.fn().mockResolvedValue('ses_new'),
  sendPromptAsync: jest.fn().mockResolvedValue({}),
  getMessages: (...a) => mockGetMessages(...a),
  getSessionStatus: jest.fn().mockResolvedValue({}),
  abortSession: jest.fn().mockResolvedValue({}),
}));
jest.mock('../../src/sidecar/session-utils', () => ({
  startOpenCodeServer: jest.fn().mockResolvedValue({ client: {}, server: { url: 'http://127.0.0.1:1', close: jest.fn(async () => {}) } }),
}));
const mockOpenWindow = jest.fn();
jest.mock('child_process', () => ({
  spawn: jest.fn(() => {
    const handlers = {};
    mockOpenWindow(); // the window is open: from here on the user can ask something
    setImmediate(() => { handlers.close(0); });
    return { pid: 1, kill: jest.fn(), stdout: { on: () => {} }, stderr: { on: () => {} }, on: (ev, cb) => { handlers[ev] = cb; } };
  }),
}));

const { runInteractive } = require('../../src/sidecar/interactive');
const { logger } = require('../../src/utils/logger');

const said = (id, text, cost) => ({
  info: { role: 'assistant', id, time: { completed: 1 }, cost, tokens: { input: 10, output: 5, reasoning: 0, cache: { read: 0, write: 0 } } },
  parts: [{ id: `${id}:t`, type: 'text', text }],
});
const asked = (id) => ({ info: { role: 'user', id }, parts: [{ id: `${id}:t`, type: 'text', text: 'q' }] });
const OLD = [asked('u1'), said('m1', 'old one', 0.5), said('m2', 'old two', 0.25)];
const NEW = [asked('u2'), said('m3', 'new answer', 0.01)];

describe('interactive resume counts and logs only the new messages (audit finding 9c)', () => {
  let project; let stderr; let notices;
  const conversation = (taskId) => {
    try {
      return fs.readFileSync(path.join(project, '.claude', 'amicus_sessions', taskId, 'conversation.jsonl'), 'utf-8')
        .split('\n').filter(Boolean).map((l) => JSON.parse(l).content);
    } catch { return []; }
  };
  const resume = (taskId) => runInteractive('m/x', 'sys', 'hi', taskId, project, { isResume: true, opencodeSessionId: 'ses_old' });

  beforeEach(() => {
    jest.clearAllMocks();
    project = fs.mkdtempSync(path.join(os.tmpdir(), 'amicus-resume-mirror-'));
    notices = [];
    stderr = jest.spyOn(process.stderr, 'write').mockImplementation((s) => { notices.push(String(s)); return true; });
    let session = OLD;
    mockOpenWindow.mockImplementation(() => { session = [...OLD, ...NEW]; });
    mockGetMessages.mockImplementation(async () => session);
  });
  afterEach(() => { stderr.mockRestore(); fs.rmSync(project, { recursive: true, force: true }); });

  test('two old messages and one new: only the new one', async () => {
    const result = await resume('rsm00001');
    expect(result.usage.costReported).toBeCloseTo(0.01, 10);
    expect(result.usage.tokens).toEqual({ input: 10, output: 5, reasoning: 0, cacheRead: 0, cacheWrite: 0 });
    expect(conversation('rsm00001')).toEqual(['new answer']);
    expect(notices).toEqual([]);
  });

  test('a window closed with nothing asked spent nothing: no usage at all', async () => {
    mockOpenWindow.mockImplementation(() => {});
    const result = await resume('rsm00002');
    expect(result).not.toHaveProperty('usage');
    expect(conversation('rsm00002')).toEqual([]);
  });

  test('a question asked just before the window closed, with no answer yet, leaves the cost unknown', async () => {
    mockOpenWindow.mockImplementation(() => { mockGetMessages.mockImplementation(async () => [...OLD, asked('u2')]); });
    const result = await resume('rsm00005');
    expect(result.usage).toEqual({ tokens: null, costReported: 0 });
  });

  test('a session that really is empty is not told that its messages "could not be read"', async () => {
    mockGetMessages.mockImplementation(async () => []);
    mockOpenWindow.mockImplementation(() => {});
    await resume('rsm00006');
    expect(notices).toHaveLength(1);
    expect(notices[0]).not.toContain('could not');
    expect(notices[0]).toContain('If there are any');
  });

  test.each([
    ['throws', () => { throw new Error('gone'); }],
    ['returns nothing', () => []],
  ])('an engine that %s once the window is open leaves the cost unknown, never "nothing spent"', async (_name, lastRead) => {
    mockOpenWindow.mockImplementation(() => { mockGetMessages.mockImplementation(async () => lastRead()); });
    const result = await resume('rsm00004');
    expect(result.usage).toEqual({ tokens: null, costReported: 0 }); // the ledger row then says "unknown"
  });

  test.each([
    ['the read throws', () => { throw new Error('engine said no'); }, 'engine said no'],
    ['the engine answers with no messages (an error response reads as an empty list)', () => [], 'no messages'],
  ])('%s: the resume carries on and says so', async (_name, firstRead, why) => {
    mockGetMessages.mockImplementationOnce(async () => firstRead());
    const result = await resume('rsm00003');
    expect(result.error).toBeUndefined();
    expect(result.completed).toBe(true);
    expect(conversation('rsm00003')).toContain('new answer');
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('earlier messages'), expect.objectContaining({ error: expect.stringContaining(why) }));
    expect(notices.join('')).toContain('counted again');
  });

  test('a fresh session reads nothing first and mirrors everything', async () => {
    let readsBeforeWindow = null;
    mockOpenWindow.mockImplementation(() => { readsBeforeWindow = mockGetMessages.mock.calls.length; });
    const result = await runInteractive('m/x', 'sys', 'hi', 'frs00001', project, {});
    expect(readsBeforeWindow).toBe(0);
    expect(result.usage.costReported).toBeCloseTo(0.75, 10);
    expect(conversation('frs00001')).toEqual(['old one', 'old two']);
  });
});
