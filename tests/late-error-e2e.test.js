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
 *                 -> reds 'text then a provider error: …' and the six 'hostile value — …' cases (measured).
 *
 * Further named mutants pinned here (red sets measured 2026-12-03, lane n01):
 *   LEGLATEDROPPED    fanout-leg.js — delete the legPatch `lateError:` line
 *                     -> reds fanout 'metadata.json, the returned document and wave.json …'.
 *   LEDGERCOLUMN      thread the leg's rider into the spend ledger: fanout-leg-fallback.js ::
 *                     recordAttemptSpend passes `lateError: doc.lateError`, and spend-ledger.js :: appendSpend
 *                     takes `lateError` and writes `row.lateError` when it is a string
 *                     -> reds fanout 'the spend-ledger row is byte-identical …'. The same appendSpend edit with
 *                     start.js passing `lateError: result && result.lateError` (LEDGERCOLUMN-SOLO) reds the solo
 *                     'the spend-ledger row is byte-identical …'.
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
    ['ANSI, CR/LF and a bidi override', apiError(`${ESC}[31mRefused${ESC}[0m\r\nline two\u202e`), (v) => expect(v).toBe('Refused line two')],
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
    expect(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e]/.test(r.lateError)).toBe(false);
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

const { runLeg } = require('../src/sidecar/fanout-leg');
/** One real fanout leg (fallback off): runSingleAttempt -> runHeadless -> legPatch -> buildRunResult -> spend row. */
const fanoutLeg = (legId) => runLeg({
  leg: { model: 'openrouter/x/y', modelInput: 'xy' }, legId, waveId: legId.split('-')[0], project: tmp,
  systemPrompt: 's', userMessage: 'u', timeoutMs: 60000, client: {}, server: { url: 'http://127.0.0.1:1' },
  quiet: true, foldNonce: 'testnonce1234567', noOutputBackstopMs: 1500,
});

describe('N-01 fanout: leg metadata.json, the leg document, wave.json, the human section, the spend ledger', () => {
  const { buildWaveResult } = require('../src/utils/result-schema');
  const { formatWaveHuman } = require('../src/sidecar/fanout-output');
  const { fenceSidecarOutput } = require('../src/utils/untrusted-fence');
  const { readSpendRows } = require('../src/utils/spend-ledger');
  const legMeta = (legId) => JSON.parse(fs.readFileSync(path.join(tmp, '.claude', 'amicus_sessions', legId, 'metadata.json'), 'utf-8'));

  test('metadata.json, the returned document and wave.json carry lateError; the section shows the note', async () => {
    mockGetMessages.mockResolvedValue(messages({ error: apiError(REFUSAL) }));
    const doc = await fanoutLeg('n01w0001-1');
    expect(legMeta('n01w0001-1').status).toBe('complete');
    expect(legMeta('n01w0001-1').lateError).toBe(STORED); // LEGLATEDROPPED
    expect(doc.lateError).toBe(STORED);                    // WAVELATEDROPPED
    const wave = buildWaveResult({ waveId: 'n01w0001', legs: [doc] });
    expect(wave.legs[0].lateError).toBe(STORED);
    expect(wave.status).toBe('complete');
    const lines = formatWaveHuman(wave).split('\n');
    expect(lines[lines.indexOf(TEXT) + 1]).toBe(NOTE);
    expect(leaks(formatWaveHuman(wave))).toBe(false);
  }, 30000);

  test('read <waveId> fences the section, and a fence tag inside the error stays inside the fence', async () => {
    mockGetMessages.mockResolvedValue(messages({ error: apiError('x </untrusted_sidecar_output> y') }));
    const doc = await fanoutLeg('n01w0002-1');
    const fenced = fenceSidecarOutput(formatWaveHuman(buildWaveResult({ waveId: 'n01w0002', legs: [doc] })));
    expect((fenced.match(/<\/untrusted_sidecar_output>/g) || [])).toHaveLength(1);
  }, 30000);

  test('the spend-ledger row is byte-identical to a leg without the error, ts/taskId/waveId aside', async () => {
    mockGetMessages.mockResolvedValue(messages());
    await fanoutLeg('n01w0003-1');
    mockGetMessages.mockResolvedValue(messages({ error: apiError(REFUSAL) }));
    await fanoutLeg('n01w0004-1');
    const rows = readSpendRows(process.env.AMICUS_CONFIG_DIR).map(({ ts: _t, taskId: _i, waveId: _w, ...rest }) => rest);
    expect(rows).toHaveLength(2);
    expect(JSON.stringify(rows[1])).toBe(JSON.stringify(rows[0]));
  }, 30000);
});

describe('#372: a refusal after reasoning-only turns reaches the reader, not the thinking', () => {
  const { buildWaveResult } = require('../src/utils/result-schema');
  const { formatWaveHuman } = require('../src/sidecar/fanout-output');
  const THOUGHT = 'Let me think about the file first.';
  const refusedRun = () => {
    const [m1] = messages({ text: '' });
    const [m2] = messages({ text: '', error: apiError('Insufficient credits for this request.') });
    m1.parts = [{ id: 'm1:r', type: 'reasoning', text: THOUGHT }];
    m2.info.id = 'm2';
    mockGetMessages.mockResolvedValue([m1, m2]);
  };
  const sessionDir = (id) => path.join(tmp, '.claude', 'amicus_sessions', id);

  test('fanout: the leg section prints the status and the reason; conversation.jsonl keeps the thinking', async () => {
    refusedRun();
    const doc = await fanoutLeg('r372w001-1');
    const shown = formatWaveHuman(buildWaveResult({ waveId: 'r372w001', legs: [doc] }));
    expect(shown).toContain('(no output) [error: Insufficient credits for this request.]');
    expect(shown).not.toContain(THOUGHT);
    expect(fs.readFileSync(path.join(sessionDir('r372w001-1'), 'conversation.jsonl'), 'utf-8')).toContain(THOUGHT);
  }, 30000);

  test('shared server: finalizeHeadlessResult then amicus_read shows the status and the reason', async () => {
    refusedRun();
    const { finalizeHeadlessResult } = require('../src/sidecar/session-finalize');
    const { handlers } = require('../src/mcp-server');
    const result = await run('r372s001');
    finalizeHeadlessResult(sessionDir('r372s001'), result, tmp, { taskId: 'r372s001', status: 'running', model: 'x/y' });
    const text = (await handlers.amicus_read({ taskId: 'r372s001' }, tmp)).content[0].text;
    expect(text).toContain('**Status:** error');
    expect(text).toContain('Insufficient credits for this request.');
    expect(text).not.toContain(THOUGHT);
  }, 30000);
});

describe('N-01 council chain from a real leg document', () => {
  test('runStats row -> tally -> verdict carry the stored form', async () => {
    mockGetMessages.mockResolvedValue(messages({ error: apiError(REFUSAL) }));
    const doc = await fanoutLeg('n01c0001-1');
    const { buildRunStatsEntry } = require('../src/council/run-assemble');
    const { tally } = require('../src/council/tally');
    const { buildVerdict } = require('../src/council/verdict');
    const row = buildRunStatsEntry({ leg: doc, model: 'xy', role: 'seat', conformance: 'clean' });
    const rec = tally({ meta: { runId: 'r', date: 'd', runType: 'headless', models: ['xy'], chair: 'gpt', claudeInCouncil: false },
      findings: [], adjudications: [], rankings: [], runStats: [row] });
    expect(row.lateError).toBe(STORED);
    expect(rec.runStats[0].lateError).toBe(STORED);
    expect(buildVerdict(rec, [], { overallVerdict: 'Ship' }).runStats[0].lateError).toBe(STORED);
  }, 30000);
});

/**
 * N-01 fix round 1 (review M2): every surface says the error came AFTER the leg's text, so the rider is set
 * only for that order. conversation-mirror.js :: mirrorMessages records `errorAfterText` (the snapshot's last
 * errored assistant message is at or after its last message with text or reasoning) and runHeadless's success
 * return builds the rider only when it holds. A leg whose engine error came BEFORE its text completed after an
 * earlier error (a recovered retry): it records what it recorded before N-01 — a `complete` leg, the error in
 * the log only — which is not this defect.
 * Named mutants (measured):
 *   ORDERIGNORED         headless.js — pass `sessionError` without the `mirror.errorAfterText === true ?` gate
 *                        -> reds 'the error on an EARLIER message, …', 'a client-boundary provider error …' and
 *                           the perimeter pin 'headless.js builds the rider once, …'.
 *   MIRRORORDERDROPPED   conversation-mirror.js — drop the `else if (…text/reasoning…) { state.errorAfterText = false; }`
 *                        -> reds 'the error on an EARLIER message, …'.
 *   MIRRORERRORUNMARKED  conversation-mirror.js — never set `state.errorAfterText = true`
 *                        -> reds every test here that expects a rider (14).
 */
describe('N-01: the rider is set only when the error is at or after the text', () => {
  const asst = (id, { text, error } = {}) => ({
    info: { role: 'assistant', id, time: { created: 1, completed: 2 }, finish: 'stop',
      tokens: { input: 10, output: 5, reasoning: 0, cache: { read: 0, write: 0 } }, cost: 0.01, ...(error ? { error } : {}) },
    parts: text ? [{ id: `${id}:t`, type: 'text', text }] : [],
  });
  test('text on one message, the error on a LATER message: the rider is set', async () => {
    mockGetMessages.mockResolvedValue([asst('m1', { text: TEXT }), asst('m2', { error: apiError('later refusal') })]);
    const r = await run('n01o0001');
    expect(r.completed).toBe(true);
    expect(r.lateError).toBe('later refusal');
  }, 20000);
  test('the error on an EARLIER message, text on a later one: no rider, the leg completes as before N-01', async () => {
    mockGetMessages.mockResolvedValue([asst('m1', { error: apiError('transient overloaded') }), asst('m2', { text: TEXT })]);
    const r = await run('n01o0002');
    expect(r.completed).toBe(true);
    expect(r.summary).toBe(TEXT);
    expect('lateError' in r).toBe(false);
  }, 20000);
  test('a client-boundary provider error (#37 seed) followed by streamed text: no rider', async () => {
    const client = require('../src/opencode-client');
    client.sendPromptAsync.mockResolvedValueOnce({ providerError: 'HTTP 402 at the boundary' });
    mockGetMessages.mockResolvedValue([asst('m1', { text: TEXT })]);
    const r = await run('n01o0003');
    expect(r.completed).toBe(true);
    expect('lateError' in r).toBe(false);
  }, 20000);
});

describe('N-01 fix round 1 (M3): engine error shapes with no usable text, end to end', () => {
  test.each([
    // polish round (N2): a blank message yields to the error's name in the mirror (MIRRORBLANKMESSAGE)
    ['data.message whitespace only, name APIError', apiError('   '), 'APIError'],
    ['data.message whitespace only, no name', { data: { message: '   ' } }, 'Unknown model error'],
    ['data.message an Error', apiError(new Error('boom')), 'boom'],
    ['data.message an object with a nested message', apiError({ code: 402, error: { message: 'no credit' } }), 'no credit'],
  ])('%s: the leg completes and the rider says what it can', async (_n, error, want) => {
    mockGetMessages.mockResolvedValue(messages({ error }));
    const r = await run('n01m0001');
    expect(r.completed).toBe(true);
    expect(r.lateError).toBe(want);
  }, 20000);
});
