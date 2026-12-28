'use strict';

/**
 * Issue 377: a search or provider failure that carries a key, driven through the REAL runHeadless, fan-out leg, council
 * finish, logger and MCP readers. Only the OpenCode client is a stand-in. No key is real, none is read from a file.
 * Three made-up keys, one per way of knowing a key: by the words around it, by its own shape, and only by its value.
 *
 * Named mutant "LOGRAW" (src/utils/logger.js): print the entry unmasked -> reds 'a log line …'.
 */

const mockGetMessages = jest.fn();
jest.mock('../src/opencode-client', () => ({
  ...jest.requireActual('../src/opencode-client'),
  createSession: jest.fn(async () => 'session-1'),
  sendPromptAsync: jest.fn(async () => undefined),
  getMessages: (...args) => mockGetMessages(...args),
  checkHealth: jest.fn(async () => true),
  abortSession: jest.fn(async () => undefined),
  getSessionStatus: jest.fn(async () => ({ type: 'idle' })),
  getChildren: jest.fn(async () => []),
}));

const fs = require('fs');
const os = require('os');
const path = require('path');
const { runLeg } = require('../src/sidecar/fanout-leg');
const { runCouncil } = require('../src/council/run');
const { handlers } = require('../src/mcp-server');
const { AGENT_FACING } = require('../src/mcp-agent-text');
const { logger } = require('../src/utils/logger');
const { review, judgeOut, mkLeg, scriptedLaunchers, happyScript, baseOptions } = require('./council/helpers/fake-launchers');

const AROUND = 'Zq9madeUp4search7Key2value';
const SHAPED = ['tvly', 'dev', 'Ab12Cd34Ef56Gh78Ij90Kl12Mn34Op56'].join('-');
const HELD = 'made-up-key-of-letters';
const ERROR = `Transport error (POST https://mcp.exa.ai/mcp?exaApiKey=${AROUND}); Authorization: Bearer ${AROUND}; tried ${SHAPED} and ${HELD}`;
const MASKED = 'Transport error (POST https://mcp.exa.ai/mcp?exaApiKey=<redacted>); Authorization: Bearer <redacted>; tried <redacted> and <redacted>';
const leaks = (text) => [AROUND, SHAPED, HELD].filter((k) => text.includes(k));
const filesUnder = (dir) => fs.readdirSync(dir, { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? filesUnder(path.join(dir, e.name)) : [path.join(dir, e.name)]));

let tmp;
let stderr;
const saved = {};
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'key-leak-'));
  for (const n of ['AMICUS_CONFIG_DIR', 'LOG_LEVEL', 'PARALLEL_API_KEY']) { saved[n] = process.env[n]; }
  process.env.AMICUS_CONFIG_DIR = path.join(tmp, 'cfg');
  fs.mkdirSync(process.env.AMICUS_CONFIG_DIR);
  process.env.LOG_LEVEL = 'debug';
  process.env.PARALLEL_API_KEY = HELD;
  stderr = [];
  jest.spyOn(console, 'error').mockImplementation((...a) => { stderr.push(a.join(' ')); });
  jest.spyOn(process.stderr, 'write').mockImplementation((s) => { stderr.push(String(s)); return true; });
});
afterEach(() => {
  jest.restoreAllMocks();
  for (const [n, v] of Object.entries(saved)) { if (v === undefined) { delete process.env[n]; } else { process.env[n] = v; } }
  fs.rmSync(tmp, { recursive: true, force: true });
});

/** One real leg that searched, was refused, and died of an error that carries all three keys. */
function deadLeg(legId) {
  mockGetMessages.mockResolvedValue([{
    info: { role: 'assistant', id: 'm1', time: { created: 1, completed: 2 }, error: { name: 'APIError', data: { message: ERROR } } },
    parts: [{ id: 'p1', type: 'tool', tool: 'websearch', state: { status: 'error', input: { query: 'q' }, error: ERROR } }],
  }]);
  return runLeg({
    leg: { model: 'openrouter/x/y', modelInput: 'gemini' }, legId, waveId: legId.replace(/-\d+$/, ''), project: tmp,
    systemPrompt: 's', userMessage: 'u', timeoutMs: 60000, client: {}, server: { url: 'http://127.0.0.1:1' },
    quiet: false, foldNonce: 'testnonce1234567', noOutputBackstopMs: 1500,
  });
}

test('a leg that dies of it: the document, every file, stderr and the MCP replies say why, without a key', async () => {
  const doc = await deadLeg('k377w001-1');
  expect(doc.error).toBe(MASKED);
  const files = filesUnder(tmp);
  for (const name of ['metadata.json', 'conversation.jsonl', 'progress.json']) { expect(files.some((f) => f.endsWith(name))).toBe(true); }
  for (const f of files) { expect([f, leaks(fs.readFileSync(f, 'utf-8'))]).toEqual([f, []]); }
  expect(stderr.join('\n')).toContain(MASKED);
  expect(leaks(stderr.join('\n'))).toEqual([]);
  for (const reply of [await handlers.amicus_read({ taskId: 'k377w001-1' }, tmp, AGENT_FACING), await handlers.amicus_status({ taskId: 'k377w001-1' }, tmp, AGENT_FACING)]) {
    expect(reply.content[0].text).toContain('tried <redacted> and <redacted>');
    expect(leaks(JSON.stringify(reply))).toEqual([]);
  }
}, 30000);

test('the council run that lost the seat: run.json, verdict.json and every other file', async () => {
  const dead = await deadLeg('k377w002-1');
  const runDir = path.join(tmp, 'run');
  const wave = (legs) => ({ wave: { waveId: 'w', status: 'partial', legs }, exitCode: 0 });
  const script = { ...happyScript(),
    'abc123-s1': (o) => wave(o.models.map((m) => (m === 'gemini' ? { ...dead } : mkLeg(m, review(m))))),
    'abc123-s1r1': () => wave([{ ...dead }]), // the seat's one retry dies of the same
    'abc123-s2': (o) => wave(o.models.map((m) => mkLeg(m, judgeOut(['Review A', 'Review B'], [{ id: 'A1', verdict: 'agree' }, { id: 'B1', verdict: 'agree' }])))) };
  const { exitCode } = await runCouncil(baseOptions(tmp, { runDir }), { launchers: scriptedLaunchers(script), appendRunFn: jest.fn(), statsFn: () => [], installSignalAbortFn: () => () => {} });
  expect(exitCode).toBe(2); // a seat was lost
  for (const name of ['run.json', 'verdict.json']) { expect(fs.readFileSync(path.join(runDir, name), 'utf-8')).toContain('tried <redacted> and <redacted>'); }
  for (const f of filesUnder(tmp)) { expect([f, leaks(fs.readFileSync(f, 'utf-8'))]).toEqual([f, []]); }
  expect(leaks(stderr.join('\n'))).toEqual([]);
}, 30000);

test.each([
  'missing keys:\nOPENAI_API_KEY=\nANTHROPIC_API_KEY=\nGOOGLE=1',
  'x-api-key:\nnothing here',
  'x-api-key: \tnothing-but-ordinary-words',
  'OPENAI_API_KEY=\u001b[31mundefined-value',
])('a log line of %j parses and keeps its text', (error) => {
  logger.error('m', { error });
  expect(JSON.parse(stderr[0])).toMatchObject({ msg: 'm', error });
});

test('a log line whose caller passed a raw error is masked, and still one JSON object', () => {
  logger.error('made-up failure', { error: ERROR, nested: { stack: `Error: ${ERROR}` }, sessionId: 'ses_2a3b4c5d6e7f8a9b0c1d2e3f4a' });
  expect(JSON.parse(stderr[0])).toMatchObject({ msg: 'made-up failure', error: MASKED, nested: { stack: `Error: ${MASKED}` }, sessionId: 'ses_2a3b4c5d6e7f8a9b0c1d2e3f4a' });
});
