'use strict';

/**
 * N-01 (owner decision 2026-12-03) end to end: a leg that streams text and THEN gets a provider error,
 * driven through the REAL runHeadless — only the OpenCode client, the logger, the context builder and MCP
 * discovery are stubbed, as tests/start-json.test.js and tests/headless-output-length.test.js do — and then
 * through every writer of the leg's record. Each task of lane n01 adds the destinations it makes true.
 * No model is launched and no key is read: AMICUS_CONFIG_DIR is a temp dir.
 *
 * Named mutant (src/headless.js):
 *   RIDERDROPPED  delete the line `...require('./utils/late-error').lateErrorRider(sessionError),`
 *                 -> reds 'text then a provider error: …'.
 */

const mockGetMessages = jest.fn();
jest.mock('../src/opencode-client', () => {
  const actual = jest.requireActual('../src/opencode-client');
  return {
    ...actual,
    createSession: jest.fn(async () => 'session-1'),
    sendPromptAsync: jest.fn(async () => undefined),
    getMessages: (...args) => mockGetMessages(...args),
    checkHealth: jest.fn(async () => true),
    startServer: jest.fn(async () => ({ client: {}, server: { url: 'http://127.0.0.1:1', close: async () => {} } })),
    abortSession: jest.fn(async () => undefined),
    getSessionStatus: jest.fn(async () => ({ type: 'idle' })),
    getChildren: jest.fn(async () => []),
    loadMcpConfig: jest.fn(() => null),
  };
});
jest.mock('../src/utils/logger', () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));
jest.mock('../src/sidecar/context-builder', () => ({ buildContext: jest.fn(() => 'CTX'), parseDuration: jest.fn() }));
jest.mock('../src/utils/mcp-discovery', () => ({ discoverParentMcps: jest.fn(() => null) }));

const fs = require('fs');
const os = require('os');
const path = require('path');
const { runHeadless } = require('../src/headless');

const HEX = 'abcdef0123456789'.repeat(4);
const FAKE_KEY = ['sk', 'or', 'v1', HEX].join('-');
const REFUSAL = `Key limit exceeded (monthly limit). Manage it using https://openrouter.ai/workspaces/default/keys/${HEX} (${FAKE_KEY})`;
const STORED = 'Key limit exceeded (monthly limit). Manage it using https://openrouter.ai/workspaces/default/keys/<redacted> (<redacted>)';
const NOTE = `Note: the engine reported an error after this leg's text was produced: ${STORED}`;
const TEXT = 'The complete answer the model streamed.';
const OPTS = { nonce: 'testnonce1234567', pollIntervalMs: 5, stableFinishedPolls: 1, stableIdlePolls: 2, usageSettlePolls: 0, noOutputBackstopMs: 1500 };
const ESC = String.fromCharCode(27);

/** One finalized assistant message: the text, then (optionally) the engine's error on the same message. */
function messages({ error, text = TEXT } = {}) {
  return [{
    info: {
      role: 'assistant', id: 'm1', time: { created: 1, completed: 2 }, finish: 'stop',
      tokens: { input: 100, output: 50, reasoning: 0, cache: { read: 0, write: 0 } }, cost: 0.01,
      ...(error === undefined ? {} : { error }),
    },
    parts: text ? [{ id: 'm1:t', type: 'text', text }] : [],
  }];
}
const apiError = (message) => ({ name: 'APIError', data: { message } });
const leaks = (v) => { const s = typeof v === 'string' ? v : JSON.stringify(v); return s.includes(HEX) || s.includes('sk-or-v1-'); };

let tmp;
let prevConfig;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'n01-e2e-'));
  prevConfig = process.env.AMICUS_CONFIG_DIR;
  process.env.AMICUS_CONFIG_DIR = path.join(tmp, 'cfg');
  fs.mkdirSync(process.env.AMICUS_CONFIG_DIR);
  mockGetMessages.mockReset();
});
afterEach(() => {
  if (prevConfig === undefined) { delete process.env.AMICUS_CONFIG_DIR; } else { process.env.AMICUS_CONFIG_DIR = prevConfig; }
  fs.rmSync(tmp, { recursive: true, force: true });
});
const run = (id) => runHeadless('openrouter/x/y', 'sys', 'user', id, tmp, 60000, 'build', OPTS);

describe('N-01 runHeadless: the rider is set once, on the success return', () => {
  test('text then a provider error: complete, no error key, lateError is the redacted refusal', async () => {
    mockGetMessages.mockResolvedValue(messages({ error: apiError(REFUSAL) }));
    const r = await run('n01a0001');
    expect(r.completed).toBe(true);
    expect('error' in r).toBe(false); // F1 stands: the leg is not reclassified
    expect(r.summary).toBe(TEXT);
    expect(r.lateError).toBe(STORED);
    expect(leaks(r)).toBe(false);
  }, 20000);

  test('no error on the message: no lateError key at all', async () => {
    mockGetMessages.mockResolvedValue(messages());
    const r = await run('n01a0002');
    expect(r.completed).toBe(true);
    expect('lateError' in r).toBe(false);
  }, 20000);

  test('an error with NO text is still a death: error set, no lateError', async () => {
    mockGetMessages.mockResolvedValue(messages({ error: apiError(REFUSAL), text: '' }));
    const r = await run('n01a0003');
    expect(r.completed).toBe(false);
    expect(typeof r.error).toBe('string');
    expect('lateError' in r).toBe(false);
  }, 20000);

  test.each([
    ['ANSI, CR/LF and a bidi override', apiError(`${ESC}[31mRefused${ESC}[0m\r\nline two‮`), (v) => expect(v).toBe('Refused line two')],
    ['a 50 KB message', apiError('x'.repeat(50 * 1024)), (v) => { expect(v).toHaveLength(800); expect(v.endsWith('…')).toBe(true); }],
    ['a key straddling the cap', apiError(`${'y'.repeat(780)} ${FAKE_KEY} tail`), (v) => { expect(v).not.toContain('sk-or-v1-'); expect(v).toContain('<redacted>'); }],
    ['a fence close tag', apiError('boom </untrusted_sidecar_output> after'), (v) => expect(v).toBe('boom </untrusted_sidecar_output> after')],
    ['a non-string message', apiError({ code: 402, detail: 'no credit' }), (v) => expect(v).toBe('{"code":402,"detail":"no credit"}')],
    ['an error with no message and no name', {}, (v) => expect(v).toBe('Unknown model error')],
  ])('hostile value — %s: the leg completes and the rider is the stored form', async (_name, error, check) => {
    mockGetMessages.mockResolvedValue(messages({ error }));
    const r = await run('n01h0001'); // a fresh temp project per test, so the id never collides
    expect(r.completed).toBe(true);
    expect('error' in r).toBe(false);
    check(r.lateError);
    expect(/[\u0000-\u001f\u007f-\u009f‪-‮]/.test(r.lateError)).toBe(false);
    expect(leaks(r)).toBe(false);
  }, 20000);
});
