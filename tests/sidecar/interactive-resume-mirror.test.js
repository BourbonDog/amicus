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

const LATER = 9e15; // made after the window opened
const said = (id, text, cost, created = 1) => ({
  info: { role: 'assistant', id, time: { created, completed: created }, cost, tokens: { input: 10, output: 5, reasoning: 0, cache: { read: 0, write: 0 } } },
  parts: [{ id: `${id}:t`, type: 'text', text }],
});
const asked = (id, created = 1) => ({ info: { role: 'user', id, time: { created } }, parts: [{ id: `${id}:t`, type: 'text', text: 'q' }] });
const OLD = [asked('u1'), said('m1', 'old one', 0.5), said('m2', 'old two', 0.25)];
const NEW = [asked('u2', LATER), said('m3', 'new answer', 0.01, LATER)];

describe('interactive resume counts and logs only the new messages (audit finding 9c)', () => {
  let project; let stderr; let notices;
  const conversation = (taskId) => {
    try {
      return fs.readFileSync(path.join(project, '.claude', 'amicus_sessions', taskId, 'conversation.jsonl'), 'utf-8')
        .split('\n').filter(Boolean).map((l) => JSON.parse(l).content);
    } catch { return []; }
  };
  /** Resume a session whose log holds `log`: by default all that OLD's run said. */
  const resume = (taskId, log = ['old one', 'old two'], extra = {}) => {
    const dir = path.join(project, '.claude', 'amicus_sessions', taskId);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'conversation.jsonl'), log.map((content) => `${JSON.stringify({ role: 'assistant', content })}\n`).join(''));
    return runInteractive('m/x', 'sys', 'hi', taskId, project, { isResume: true, opencodeSessionId: 'ses_old', ...extra });
  };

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
    expect(conversation('rsm00001')).toEqual(['old one', 'old two', 'new answer']);
    expect(notices).toEqual([]);
  });

  test('a window closed with nothing asked spent nothing: no usage at all', async () => {
    mockOpenWindow.mockImplementation(() => {});
    const result = await resume('rsm00002');
    expect(result).not.toHaveProperty('usage');
    expect(conversation('rsm00002')).toEqual(['old one', 'old two']);
  });

  test('a question asked just before the window closed, with no answer yet, leaves the cost unknown', async () => {
    mockOpenWindow.mockImplementation(() => { mockGetMessages.mockImplementation(async () => [...OLD, asked('u2', LATER)]); });
    const result = await resume('rsm00005');
    expect(result.usage).toEqual({ tokens: null, costReported: 0 });
  });

  test('a session that really is empty is not told that its messages "could not be read"', async () => {
    mockGetMessages.mockImplementation(async () => []);
    mockOpenWindow.mockImplementation(() => {});
    await resume('rsm00006');
    expect(notices).toHaveLength(1);
    expect(notices[0]).not.toContain('could not');
    expect(notices[0]).toContain('the engine returned no messages');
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
  ])('%s: the resume says so, and the next read still tells the earlier messages from the new ones', async (_name, firstRead, why) => {
    mockGetMessages.mockImplementationOnce(async () => firstRead());
    const result = await resume('rsm00003');
    expect(result.error).toBeUndefined();
    expect(result.completed).toBe(true);
    expect(conversation('rsm00003')).toEqual(['old one', 'old two', 'new answer']);
    expect(result.usage.costReported).toBeCloseTo(0.01, 10);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('earlier messages'), expect.objectContaining({ error: expect.stringContaining(why) }));
    expect(notices.join('')).toContain('reads them again');
  });

  test.each([
    ['an answer the cut-off run never logged', ['old one'], ['old one', 'old two', 'new answer']],
    ['an answer it logged only in part', ['old one', 'old t'], ['old one', 'old t', 'wo', 'new answer']],
    ['nothing logged at all', [], ['old one', 'old two', 'new answer']],
  ])('%s is added to the log, and its cost is not counted here', async (_name, log, expected) => {
    const result = await resume('rsm00007', log, { earlierSpend: 'interrupted' });
    expect(conversation('rsm00007')).toEqual(expected);
    expect(result.usage.costReported).toBeCloseTo(0.01, 10);
  });

  test('a run that may be still going logs its own answers: nothing is added for it', async () => {
    await resume('rsm00008', ['old one'], { earlierSpend: 'live' });
    expect(conversation('rsm00008')).toEqual(['old one', 'new answer']);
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

describe('unloggedLines', () => {
  const { unloggedLines } = require('../../src/sidecar/interactive-mirror');
  const answer = (id, ...parts) => ({ info: { role: 'assistant', id, time: { created: 1, completed: 1 } }, parts });
  const text = (id, t) => ({ id, type: 'text', text: t });
  const tool = (id) => ({ id, type: 'tool', tool: 'read', state: { status: 'completed', input: {} } });
  const log = (...lines) => lines.map((l) => JSON.stringify({ role: 'assistant', ...l })).join('\n');
  const said2 = (messages, jsonl) => unloggedLines(messages, jsonl).map((l) => (l.toolCall ? l.toolCall.id : l.content));

  test('the same short answer twice: the second is still seen as missing', () => {
    expect(said2([answer('a', text('a1', 'Done.')), answer('b', text('b1', 'Done.'))], log({ content: 'Done.' }))).toEqual(['Done.']);
  });

  test('a tool call is known by its id', () => {
    const messages = [answer('a', tool('t1')), answer('b', tool('t2'), text('b1', 'end'))];
    expect(said2(messages, log({ type: 'tool_use', toolCall: { id: 't1' } }))).toEqual(['t2', 'end']);
  });

  test('a log that holds answers but none of these: nothing, never the whole conversation again', () => {
    expect(said2([answer('a', text('a1', 'one')), answer('b', text('b1', 'two'))], log({ content: 'something else' }))).toEqual([]);
  });

  test('an answer that is only reasoning is added after a log that holds only a tool call, once', () => {
    const messages = [answer('a', tool('t1')), answer('b', { id: 'r', type: 'reasoning', text: 'the answer' })];
    expect(said2(messages, log({ type: 'tool_use', toolCall: { id: 't1' } }))).toEqual(['the answer']);
    expect(said2(messages, log({ type: 'tool_use', toolCall: { id: 't1' } }, { content: 'the answer' }))).toEqual([]);
  });

  test('what was added is not added again by the next resume', () => {
    const messages = [answer('a', text('a1', 'one')), answer('b', tool('t2'), text('b1', 'two words'))];
    const cutOff = log({ content: 'one' });
    const added = unloggedLines(messages, cutOff);
    expect(added).toHaveLength(2);
    expect(unloggedLines(messages, [cutOff, ...added.map((l) => JSON.stringify(l))].join('\n'))).toEqual([]);
  });

  test('the reasoning of an answer that was logged is not added', () => {
    expect(said2([answer('a', { id: 'r', type: 'reasoning', text: 'hm' }, text('a1', 'one'))], log({ content: 'one' }))).toEqual([]);
  });
});
