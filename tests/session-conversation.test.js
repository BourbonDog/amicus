'use strict';

/**
 * The saved conversation a reopened session sends to the model (audit finding 10): a headless resume used to put the
 * whole raw conversation.jsonl in its prompt and log that prompt back into the same file, so the prompt about doubled
 * with every resume. Drives the real resumeSidecar / continueSidecar and runHeadless against a stubbed engine.
 */

const mockEngine = {
  createSession: jest.fn(), sendPromptAsync: jest.fn(), getMessages: jest.fn(), checkHealth: jest.fn(),
  startServer: jest.fn(), abortSession: jest.fn(), getSessionStatus: jest.fn(),
  loadMcpConfig: jest.fn(() => null), parseMcpSpec: jest.fn(() => null),
};
jest.mock('../src/opencode-client', () => mockEngine);
jest.mock('../src/utils/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() } }));
jest.mock('../src/utils/mcp-discovery', () => ({ discoverParentMcps: jest.fn(() => null) }));
jest.mock('../src/utils/model-validator', () => ({ warnIfNotInCatalog: jest.fn() }));
jest.mock('../src/headless', () => { // the real one, polling fast
  const real = jest.requireActual('../src/headless');
  const fast = { pollIntervalMs: 2, usageSettleIntervalMs: 1 };
  return { ...real, runHeadless: (...a) => real.runHeadless(...a.slice(0, 7), { ...a[7], ...fast }) };
});

const fs = require('fs');
const os = require('os');
const path = require('path');
const { continueSidecar, buildContinuationContext } = require('../src/sidecar/continue');
const { resumeSidecar } = require('../src/sidecar/resume');
const { warnIfNotInCatalog } = require('../src/utils/model-validator');

const CUT_NOTE = 'Earlier messages were left out';
const AT = '2026-12-21T10:00:00.000Z';
const TIME = new Date(AT).toLocaleTimeString();
let projectDir;
let prevConfig;

beforeEach(() => {
  jest.clearAllMocks();
  projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'session-conv-'));
  prevConfig = process.env.AMICUS_CONFIG_DIR;
  process.env.AMICUS_CONFIG_DIR = path.join(projectDir, 'cfg');
  fs.mkdirSync(process.env.AMICUS_CONFIG_DIR);
  jest.spyOn(console, 'log').mockImplementation(() => {});
  mockEngine.checkHealth.mockResolvedValue(true);
  mockEngine.createSession.mockResolvedValue('ses_1');
  mockEngine.sendPromptAsync.mockResolvedValue(undefined);
  mockEngine.getSessionStatus.mockResolvedValue({ type: 'idle' });
  mockEngine.startServer.mockResolvedValue({ client: {}, server: { url: 'http://127.0.0.1:1', close: jest.fn().mockResolvedValue(undefined) } });
  mockEngine.getMessages.mockResolvedValue([{
    info: { role: 'assistant', id: 'm1', time: { completed: 1 }, cost: 0.01, tokens: { input: 1, output: 1 } },
    parts: [{ type: 'text', id: 'p1', text: 'the new answer' }],
  }]);
});
afterEach(() => {
  console.log.mockRestore();
  if (prevConfig === undefined) { delete process.env.AMICUS_CONFIG_DIR; } else { process.env.AMICUS_CONFIG_DIR = prevConfig; }
  fs.rmSync(projectDir, { recursive: true, force: true });
});

const dirOf = (id) => path.join(projectDir, '.claude', 'amicus_sessions', id);
const entry = (role, content, more = {}) => ({ role, content, timestamp: AT, ...more });
const readLog = (id) => fs.readFileSync(path.join(dirOf(id), 'conversation.jsonl'), 'utf-8').trim().split('\n').map((l) => JSON.parse(l));
const sentPrompts = () => mockEngine.sendPromptAsync.mock.calls.map((c) => c[2].parts[0].text);

function seed(id, messages, context = 'SYSTEM PROMPT') {
  fs.mkdirSync(dirOf(id), { recursive: true });
  fs.writeFileSync(path.join(dirOf(id), 'metadata.json'), JSON.stringify({
    taskId: id, model: 'google/gemini-2.5-flash', agent: 'build', briefing: 'the original task', createdAt: AT, status: 'complete',
  }));
  fs.writeFileSync(path.join(dirOf(id), 'initial_context.md'), context);
  fs.writeFileSync(path.join(dirOf(id), 'conversation.jsonl'), messages.map((m) => JSON.stringify(m) + '\n').join(''));
}
const resume = (id) => resumeSidecar({ taskId: id, project: projectDir, headless: true, timeout: 1, json: true });
const cont = (id, newId, more = {}) => continueSidecar({
  taskId: id, newTaskId: newId, briefing: 'follow-up', project: projectDir, headless: true, timeout: 1, json: true, ...more,
});

describe('a headless resume', () => {
  const system = `SYSTEM PROMPT ${'s'.repeat(5000)}`;

  test('three resumes in a row: no prompt holds an earlier resume prompt, and the size stays flat', async () => {
    seed('grow0001', [entry('system', system), entry('user', 'the original task'), entry('assistant', `first answer ${'a'.repeat(5000)}`)], system);
    for (let i = 0; i < 3; i++) { expect(await resume('grow0001')).toBe(0); }

    const prompts = sentPrompts();
    expect(prompts).toHaveLength(3);
    expect(prompts[2].length - prompts[0].length).toBeLessThan(500);
    for (const p of prompts) {
      expect(p.split('## PREVIOUS CONVERSATION')).toHaveLength(2);
      expect(p.split('You are resuming a previous session')).toHaveLength(2);
      expect(p).toContain('first answer');
      expect(p).not.toContain('SYSTEM PROMPT'); // sent as the system prompt, and logged again by every resume
    }
    expect(prompts[2].split('the new answer')).toHaveLength(3); // the answers of the two earlier resumes
  });

  test('conversation.jsonl gets a short user entry that says the session was resumed, not the prompt', async () => {
    seed('short001', [entry('user', 'the original task'), entry('assistant', 'first answer')]);
    await resume('short001');
    const added = readLog('short001').slice(2).filter((m) => m.role === 'user');
    expect(added).toHaveLength(1);
    expect(added[0].content).toMatch(/session resumed/i);
    expect(added[0].content.length).toBeLessThan(200);
    expect(added[0].timestamp).toEqual(expect.any(String));
  });

  test('a resume prompt that an older version logged is not sent again', async () => {
    seed('older001', [entry('user', 'the original task'), entry('assistant', 'first answer'),
      entry('user', '## PREVIOUS CONVERSATION\n\n{"role":"assistant","content":"NESTED COPY"}\n'), entry('assistant', 'second answer')]);
    await resume('older001');
    expect(sentPrompts()[0]).toContain('second answer');
    expect(sentPrompts()[0]).not.toContain('NESTED COPY');
  });

  test('a conversation above the cap loses its oldest part, and the prompt says so', async () => {
    seed('capped01', [entry('user', 'OLDEST'), entry('assistant', 'x'.repeat(330000)), entry('assistant', 'NEWEST')]);
    await resume('capped01');
    const [prompt] = sentPrompts();
    expect(prompt).not.toContain('OLDEST');
    expect(prompt).toContain('NEWEST');
    expect(prompt).toContain(CUT_NOTE);
    expect(prompt.length).toBeLessThan(80000 * 4 + 1000);
  });

  test('below the cap nothing is cut and no note appears', async () => {
    seed('small001', [entry('user', 'OLDEST'), entry('assistant', 'NEWEST')]);
    await resume('small001');
    expect(sentPrompts()[0]).toContain(`[user @ ${TIME}] OLDEST\n\n[assistant @ ${TIME}] NEWEST`);
    expect(sentPrompts()[0]).not.toContain(CUT_NOTE);
  });
});

describe('tool lines, as conversation-mirror.js writes them', () => {
  const { createMirrorState, mirrorMessages } = require('../src/sidecar/conversation-mirror');
  const lines = mirrorMessages([{ info: { role: 'assistant', id: 'm1' }, parts: [
    { type: 'tool', id: 't1', tool: 'read', state: { status: 'completed', input: { filePath: 'a.js' } } },
    { type: 'tool', id: 't2' }, // no name, no input recorded
    { type: 'tool_result', id: 'r1', tool_use_id: 't1', content: 'file text' },
    { type: 'tool_result', id: 'r2', tool_use_id: 't2', is_error: true, content: [{ type: 'text', text: 'no such file' }] },
    { type: 'tool_result', id: 'r3', tool_use_id: 't2' },
  ] }], createMirrorState(), { now: () => AT }).appendLines;

  test.each([['resume', (id) => resume(id)], ['continue', (id) => cont(id, 'toolnew1')]])('%s renders them readably', async (_name, run) => {
    seed('tools001', lines);
    await run('tools001');
    const [prompt] = sentPrompts();
    expect(prompt).toContain(`[assistant @ ${TIME}] Tool call: read {"filePath":"a.js"}`);
    expect(prompt).toContain(`[assistant @ ${TIME}] Tool call: unnamed tool`);
    expect(prompt).toContain(`[tool @ ${TIME}] Tool result: file text`);
    expect(prompt).toContain(`[tool @ ${TIME}] Tool error: [{"type":"text","text":"no such file"}]`);
    expect(prompt).not.toMatch(/undefined|\[object Object\]/);
  });
});

describe('continue', () => {
  test('ordinary messages read as before, and its own prompt is still logged in full', async () => {
    seed('plain001', [entry('system', 'SYS'), entry('user', 'question'), entry('assistant', 'answer')]);
    await cont('plain001', 'plainnew');
    const [prompt] = sentPrompts();
    expect(prompt).toContain('### Previous Conversation Excerpt\n'
      + `[system @ ${TIME}] SYS\n\n[user @ ${TIME}] question\n\n[assistant @ ${TIME}] answer\n\n---`);
    expect(prompt).not.toContain(CUT_NOTE);
    expect(readLog('plainnew').find((m) => m.role === 'user').content).toBe(prompt);
  });

  test('a cut excerpt keeps the newest part, says so, and starts on a whole character', () => {
    const text = buildContinuationContext({ taskId: 't' }, '', 'OLDEST \u{1F600}123', 1);
    expect(text).not.toContain('OLDEST');
    expect(text).toContain(CUT_NOTE);
    expect(text).toContain('\n123\n');
    expect(text).not.toMatch(/[\uDC00-\uDFFF]/);
  });

  test('a cap that is not a number cuts nothing, and does not say it did', () => {
    const text = buildContinuationContext({ taskId: 't' }, '', 'OLDEST', NaN);
    expect(text).toContain('OLDEST');
    expect(text).not.toContain(CUT_NOTE);
  });

  // A held lock refreshes itself for as long as the process lives, so one left behind blocks the session until then.
  test.each([
    ['before the new session exists', () => warnIfNotInCatalog.mockRejectedValueOnce(new Error('setup failed'))],
    ['once both locks are held', () => fs.mkdirSync(path.join(dirOf('locknew1'), 'initial_context.md'), { recursive: true })],
  ])('an error %s releases every lock it took', async (_name, breakSetup) => {
    seed('lockold1', [entry('user', 'q')]);
    breakSetup();
    await expect(cont('lockold1', 'locknew1')).rejects.toThrow();
    expect(mockEngine.sendPromptAsync).not.toHaveBeenCalled();
    for (const id of ['lockold1', 'locknew1']) { expect(fs.existsSync(path.join(dirOf(id), 'session.lock'))).toBe(false); }
  });
});
