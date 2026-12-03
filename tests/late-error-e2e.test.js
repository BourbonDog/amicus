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

describe('N-01 solo start: metadata.json, the stderr note, the --json document, the spend ledger', () => {
  const { startSidecar } = require('../src/sidecar/start');
  const { readSpendRows } = require('../src/utils/spend-ledger');
  const sessionMeta = (id) => JSON.parse(fs.readFileSync(path.join(tmp, '.claude', 'amicus_sessions', id, 'metadata.json'), 'utf-8'));
  async function startCapture(args) {
    const out = []; const err = [];
    const log = jest.spyOn(console, 'log').mockImplementation((...a) => { out.push(a.join(' ')); });
    const ew = jest.spyOn(process.stderr, 'write').mockImplementation((s) => { err.push(String(s)); return true; });
    try {
      await startSidecar({ model: 'openrouter/x/y', prompt: 'task', noUi: true, cwd: tmp, includeContext: false, ...args });
    } finally { log.mockRestore(); ew.mockRestore(); }
    return { out, err: err.join('') };
  }

  test('human: metadata carries lateError; ONE stderr note quotes it; stdout does not', async () => {
    mockGetMessages.mockResolvedValue(messages({ error: apiError(REFUSAL) }));
    const { out, err } = await startCapture({ taskId: 'n01s0001' });
    const meta = sessionMeta('n01s0001');
    expect(meta.status).toBe('complete');
    expect(meta.lateError).toBe(STORED); // STARTLATEDROPPED, SOLOLATEDROPPED
    expect(err.split('\n').filter((l) => l.startsWith('Note: the engine reported'))).toEqual([NOTE]);
    expect(out.join('\n')).not.toContain('the engine reported an error'); // LATENOTEONSTDOUT
    expect(leaks(out.join('\n') + err)).toBe(false);
    expect(leaks(meta)).toBe(false);
  }, 30000);

  test('--json: the document carries lateError as data, and stderr carries no note', async () => {
    mockGetMessages.mockResolvedValue(messages({ error: apiError(REFUSAL) }));
    const { out, err } = await startCapture({ taskId: 'n01s0002', json: true });
    const doc = JSON.parse(out[0]);
    expect(doc.status).toBe('complete');
    expect(doc.lateError).toBe(STORED);
    expect(err).not.toContain('the engine reported an error');
  }, 30000);

  test('the spend-ledger row is byte-identical to a run without the error, ts and taskId aside', async () => {
    mockGetMessages.mockResolvedValue(messages());
    await startCapture({ taskId: 'n01s0003', json: true });
    mockGetMessages.mockResolvedValue(messages({ error: apiError(REFUSAL) }));
    await startCapture({ taskId: 'n01s0004', json: true });
    const rows = readSpendRows(process.env.AMICUS_CONFIG_DIR).map(({ ts: _ts, taskId: _id, ...rest }) => rest);
    expect(rows).toHaveLength(2);
    expect(JSON.stringify(rows[1])).toBe(JSON.stringify(rows[0]));
  }, 30000);
});

/**
 * N-01 (controller ruling 2026-12-03): the property a user cares about, whichever layer delivers it. The
 * redact-then-cap ORDER is pinned by tests/utils/late-error.test.js and the redaction perimeter (RIDERCAPFIRST);
 * end to end it is invisible, because runHeadless's poll loop already redacts `sessionError` before the rider
 * leaf sees it. What IS observable here: a fake key in the raw provider error never reaches any file the leg
 * writes, the spend ledger, stdout or stderr, in either output mode.
 */
describe('N-01: a key in the raw provider error reaches no destination', () => {
  const { startSidecar } = require('../src/sidecar/start');
  const filesUnder = (dir) => fs.readdirSync(dir, { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? filesUnder(path.join(dir, e.name)) : [path.join(dir, e.name)]));
  test.each([['human', {}], ['--json', { json: true }]])('%s start: no file, stream or ledger row carries the key', async (_mode, extra) => {
    mockGetMessages.mockResolvedValue(messages({ error: apiError(REFUSAL) }));
    const out = []; const err = [];
    const log = jest.spyOn(console, 'log').mockImplementation((...a) => { out.push(a.join(' ')); });
    const ew = jest.spyOn(process.stderr, 'write').mockImplementation((s) => { err.push(String(s)); return true; });
    try {
      await startSidecar({ model: 'openrouter/x/y', prompt: 'task', noUi: true, cwd: tmp, includeContext: false, taskId: 'n01k0001', ...extra });
    } finally { log.mockRestore(); ew.mockRestore(); }
    const files = filesUnder(tmp);
    expect(files.some((f) => f.endsWith('metadata.json'))).toBe(true);
    for (const f of files) { expect([f, leaks(fs.readFileSync(f, 'utf-8'))]).toEqual([f, false]); }
    expect(leaks(out.join('\n'))).toBe(false);
    expect(leaks(err.join(''))).toBe(false);
    expect((out.join('\n') + err.join('')).includes('<redacted>')).toBe(true); // the error did reach a surface, redacted
  }, 30000);
});
