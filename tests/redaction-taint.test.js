// tests/redaction-taint.test.js
'use strict';

/**
 * B-SEC-5 + #263-B1: THE REDACTION PROPERTY, TESTED BY VALUE.
 *
 * tests/utils/redaction-perimeter.test.js is a census: it reads source text and
 * classifies each death-reason assignment by what the text LOOKS like. That is a
 * tripwire, and it was blind to a template that interpolated the engine's retry
 * message (RETRY_BEYOND_DEADLINE, #263-B1). This file asserts the property itself.
 * One obviously fake key-management id is planted in each engine- or
 * provider-authored input this suite can drive, and it must reach none of:
 *   - the returned leg `error`, the value every writer below copies;
 *   - a persisted reason: `metadata.json`, written by the REAL writers
 *     `sidecar/session-finalize.js :: finalizeHeadlessResult` (start/continue/
 *     resume and the shared-server MCP path) and `sidecar/fanout-leg.js ::
 *     writeLegPatch`, called with the `reason: result.error` patch that
 *     `fanout-leg.js :: runSingleAttempt` writes for a fanout leg;
 *   - stderr, through the REAL logger at the shipped level (LOG_LEVEL unset, so
 *     'error'), plus any direct `process.stderr.write`.
 * Each test also asserts that the redacted marker DID reach the reason and the
 * persisted reasons, so a pass means "redacted", never "the text was dropped".
 *
 * COVERED, one test each (T1-T8, R):
 *   T1 the assistant message's own error;
 *   T2/T3 the PRE-SEND backstop, with a `retry` status message / a rejected status probe;
 *   T4/T5 the POLL-LOOP backstop, the same two inputs;
 *   T6 RETRY_BEYOND_DEADLINE (a `retry` whose next attempt lies past the deadline);
 *   T7 the engine-log excerpt a backstop folds in, and T7b the same with the id
 *      straddling the excerpt's 200-character cut;
 *   T8 F4, a message poll that keeps failing;
 *   R  every RouteResult field `route-error.js :: toCliMessage` renders, through
 *      `fanout-leg.js :: buildRoutingFailureLeg`.
 *
 * NOT COVERED, by name. Each is amicus-authored text, or off at the shipped level:
 *   - the client-boundary reason (`opencode-client.js :: providerErrorReason`: fixed
 *     strings and an HTTP status number, never provider prose);
 *   - the tool-call stall (`Tool call stalled: <tool name>`: the model's own tool name);
 *   - the output-length reason (amicus numbers and the configured budget);
 *   - the backstop decision-failure catch (amicus's own exception; pinned in
 *     tests/headless-backstop-decision-throws.test.js);
 *   - `fanout-leg.js :: runSingleAttempt`'s catch (`err.message` of a setup throw)
 *     and `sidecar/crash-handler.js` (`metadata.reason = err.message`): Node and
 *     amicus exceptions, not driven here;
 *   - debug-level log lines, emitted only with LOG_LEVEL=debug: `headless.js ::
 *     sessionStatusSafe`'s "session-status probe failed" line, "session.status
 *     unavailable" and "Polling error" log the raw engine/SDK message;
 *   - the `[fanout] leg <id> (<modelInput>): error (routing)` stderr line prints
 *     `modelInput`, the user's own model argument, as typed;
 *   - the two engine/SDK error-body log lines in `opencode-client.js` (`sendPrompt`'s
 *     "promptAsync returned error (continuing to poll)" at ERROR, `getMessages`'s
 *     "no data array" at WARN): this suite stubs the whole client, so they cannot run
 *     here. Both redact (lane sec fix round 1, review M3), pinned by value in
 *     tests/opencode-client.test.js ("the logged SDK error body is redacted").
 * "The shipped level" above is the CLI's ('error'). An MCP-spawned run logs at
 * LOG_LEVEL 'info' into `<sessionDir>/debug.log` (mcp-server.js ::
 * spawnSidecarProcess), so WARN and INFO lines persist there too; the debug-only
 * lines named above stay off at 'info' as well.
 * Since the owner's amendment of 2026-12-03 the planted text also carries a bare
 * vendor key in the `sk-or-` shape; the other twelve key shapes are pinned one by one
 * in tests/utils/redact-provider-error.test.js.
 */

const fs = require('fs');

jest.mock('fs', () => require('./helpers/fs-mock-complete').completeFsMock({
  existsSync: jest.fn(() => true),
  mkdirSync: jest.fn(),
  appendFileSync: jest.fn(),
  writeFileSync: jest.fn(),
  unlinkSync: jest.fn(),
  renameSync: jest.fn(),
  rmSync: jest.fn(),
  readFileSync: jest.fn(() => JSON.stringify({ status: 'running' })),
}));

const mockCreateSession = jest.fn();
const mockSendPromptAsync = jest.fn();
const mockGetMessages = jest.fn();
const mockCheckHealth = jest.fn();
const mockStartServer = jest.fn();
const mockAbortSession = jest.fn();
const mockGetSessionStatus = jest.fn();
const mockGetChildren = jest.fn();

jest.mock('../src/opencode-client', () => ({
  createSession: mockCreateSession,
  sendPrompt: mockSendPromptAsync,
  sendPromptAsync: mockSendPromptAsync,
  getMessages: mockGetMessages,
  checkHealth: mockCheckHealth,
  startServer: mockStartServer,
  abortSession: mockAbortSession,
  getSessionStatus: mockGetSessionStatus,
  getChildren: mockGetChildren,
}));

const { runHeadless } = require('../src/headless');
const { finalizeHeadlessResult } = require('../src/sidecar/session-finalize');
const { writeLegPatch, buildRoutingFailureLeg } = require('../src/sidecar/fanout-leg');

const MODEL = 'openrouter/qwen/qwen3.7-max';
// Obviously fake: 'FAKE' plus 60 zeros, in the `/keys/<id>` shape the 2026-09-16
// incident carried (redact-provider-error.js :: KEY_PATH_ID, 32 or more id characters).
const FAKE_ID = `FAKE${'0'.repeat(60)}`;
// A bare vendor key rides in the same text (owner amendment, 2026-12-03). Assembled from
// pieces at runtime, the precedent in tests/scripts/check-secrets.test.js, so this source
// never carries one. Planted first, so a cut at 200 characters would land inside it.
const BARE_ID = `FAKEBARE${'0'.repeat(56)}`;
const BARE_KEY = ['sk', 'or', 'v1', BARE_ID].join('-');
const TAINT = `402 credit refused for ${BARE_KEY}, see `
  + `https://openrouter.ai/workspaces/default/keys/${FAKE_ID} for limits`;
const REDACTED = '/keys/<redacted>';
const FAR = () => Date.now() + 60 * 60 * 1000;

const OPTS = {
  pollIntervalMs: 5, stableIdlePolls: 3, stableFinishedPolls: 2,
  toolCallStallMs: 100000, usageSettlePolls: 1, usageSettleIntervalMs: 1,
};

let errSpy;
let stderrSpy;
let savedLevel;

beforeEach(() => {
  jest.clearAllMocks();
  savedLevel = process.env.LOG_LEVEL;
  delete process.env.LOG_LEVEL;
  errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
  stderrSpy = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
  mockCheckHealth.mockResolvedValue(true);
  mockCreateSession.mockResolvedValue('ses_parent');
  mockSendPromptAsync.mockResolvedValue(undefined);
  mockAbortSession.mockResolvedValue(undefined);
  mockGetChildren.mockResolvedValue([]);
  mockGetMessages.mockResolvedValue([]);
  mockGetSessionStatus.mockResolvedValue({ type: 'idle' });
  mockStartServer.mockResolvedValue({
    client: {}, server: { url: 'http://127.0.0.1:1', close: jest.fn() },
  });
});

afterEach(() => {
  errSpy.mockRestore();
  stderrSpy.mockRestore();
  if (savedLevel === undefined) { delete process.env.LOG_LEVEL; } else { process.env.LOG_LEVEL = savedLevel; }
});

/** Every stderr line this test captured, as text. */
function stderrLines() {
  return [...errSpy.mock.calls, ...stderrSpy.mock.calls].map((c) => c.map(String).join(' '));
}

/**
 * Persist the result through both real writers, then gather every place a reader
 * could find the id: the reason, each file write, stderr.
 */
function destinations(result) {
  finalizeHeadlessResult('/sess', result, '/proj', { status: 'running' });
  writeLegPatch('/leg', { status: 'error', reason: result.error || undefined });
  const written = [...fs.writeFileSync.mock.calls, ...fs.appendFileSync.mock.calls].map((c) => String(c[1]));
  return {
    error: String(result.error),
    reasons: written.filter((w) => w.includes('"reason"')),
    written,
    stderr: stderrLines(),
  };
}

/** The control fired at every destination, and the id reached none of them. */
function expectRedactedEverywhere(result) {
  const d = destinations(result);
  expect(d.error).toContain(REDACTED);
  expect(d.reasons.length).toBeGreaterThanOrEqual(2);
  for (const r of d.reasons) { expect(r).toContain(REDACTED); }
  expect(d.stderr.some((s) => s.includes(REDACTED))).toBe(true);
  expect([d.error, ...d.written, ...d.stderr].filter((s) => s.includes(FAKE_ID))).toEqual([]);
  expect(d.error).toContain('refused for <redacted>');
  expect([d.error, ...d.written, ...d.stderr].filter((s) => s.includes(BARE_ID))).toEqual([]);
}

describe('the fake id reaches no reader: each engine-authored input, by value', () => {
  test('T1 the assistant message\'s own error', async () => {
    mockGetMessages.mockResolvedValue([{
      info: {
        role: 'assistant', id: 'msg-err-1', time: { completed: Date.now() },
        error: { name: 'ProviderError', data: { message: TAINT } },
      },
      parts: [],
    }]);
    const result = await runHeadless(MODEL, 'sys', 'user', 'taint1', '/proj', 60000, 'build', { ...OPTS });
    expect(result.completed).toBe(false);
    expectRedactedEverywhere(result);
  }, 20000);

  test('T2 the pre-send backstop, a `retry` status carrying the message', async () => {
    mockSendPromptAsync.mockReturnValue(new Promise(() => {}));
    mockGetSessionStatus.mockResolvedValue({ type: 'retry', attempt: 2, message: TAINT, next: FAR() });
    const result = await runHeadless(MODEL, 'sys', 'user', 'taint2', '/proj', 60000, 'build',
      { ...OPTS, noOutputBackstopMs: 1000 });
    expect(String(result.error)).toMatch(/^NO_OUTPUT_BACKSTOP: /);
    expectRedactedEverywhere(result);
  }, 20000);

  test('T3 the pre-send backstop, a status probe that rejects with the message', async () => {
    mockSendPromptAsync.mockReturnValue(new Promise(() => {}));
    mockGetSessionStatus.mockRejectedValue(new Error(TAINT));
    const result = await runHeadless(MODEL, 'sys', 'user', 'taint3', '/proj', 60000, 'build',
      { ...OPTS, noOutputBackstopMs: 1000 });
    expect(String(result.error)).toMatch(/^NO_OUTPUT_BACKSTOP: /);
    expectRedactedEverywhere(result);
  }, 20000);

  test('T4 the poll-loop backstop, a `retry` status carrying the message', async () => {
    mockGetSessionStatus.mockResolvedValue({ type: 'retry', attempt: 2, message: TAINT, next: FAR() });
    const result = await runHeadless(MODEL, 'sys', 'user', 'taint4', '/proj', 60000, 'build',
      { ...OPTS, noOutputBackstopMs: 1000 });
    expect(String(result.error)).toMatch(/^NO_OUTPUT_BACKSTOP: /);
    expectRedactedEverywhere(result);
  }, 20000);

  test('T5 the poll-loop backstop, a status probe that rejects with the message', async () => {
    mockGetSessionStatus.mockRejectedValue(new Error(TAINT));
    const result = await runHeadless(MODEL, 'sys', 'user', 'taint5', '/proj', 60000, 'build',
      { ...OPTS, noOutputBackstopMs: 1000 });
    expect(String(result.error)).toMatch(/^NO_OUTPUT_BACKSTOP: /);
    expectRedactedEverywhere(result);
  }, 20000);

  test('T6 RETRY_BEYOND_DEADLINE, the engine\'s retry message in its session clause', async () => {
    mockGetMessages.mockResolvedValue([{
      info: { role: 'assistant', id: 'm1', time: {} },
      parts: [{ id: 'm1:t', type: 'text', text: 'Narration before the provider refused.' }],
    }]);
    mockGetSessionStatus.mockResolvedValue({ type: 'retry', attempt: 3, message: TAINT, next: FAR() });
    const result = await runHeadless(MODEL, 'sys', 'user', 'taint6', '/proj', 60000, 'build', { ...OPTS });
    expect(String(result.error)).toMatch(/^RETRY_BEYOND_DEADLINE: /);
    expectRedactedEverywhere(result);
  }, 20000);

  test('T7 the engine-log excerpt a backstop folds in', async () => {
    const realFs = jest.requireActual('fs');
    const os = require('os');
    const path = require('path');
    const dir = realFs.mkdtempSync(path.join(os.tmpdir(), 'amicus-taint-'));
    try {
      const logDir = path.join(dir, 'opencode', 'log');
      realFs.mkdirSync(logDir, { recursive: true });
      realFs.writeFileSync(path.join(logDir, '2026-12-03T000000.log'),
        'time=2026-12-03T00:00:00Z level=ERROR service=session session.id=ses_parent '
        + `error="credit refused for ${BARE_KEY}, see https://openrouter.ai/workspaces/default/keys/${FAKE_ID} for limits"\n`);
      const result = await runHeadless(MODEL, 'sys', 'user', 'taint7', '/proj', 60000, 'build',
        { ...OPTS, noOutputBackstopMs: 1000, _engineLog: { dataDir: dir, fs: realFs } });
      expect(String(result.error)).toContain(' — engine log: ');
      expectRedactedEverywhere(result);
    } finally {
      realFs.rmSync(dir, { recursive: true, force: true });
    }
  }, 20000);

  test('T7b the engine-log excerpt when the key id straddles its 200-character cut', async () => {
    const realFs = jest.requireActual('fs');
    const os = require('os');
    const path = require('path');
    const dir = realFs.mkdtempSync(path.join(os.tmpdir(), 'amicus-taint-'));
    try {
      const logDir = path.join(dir, 'opencode', 'log');
      realFs.mkdirSync(logDir, { recursive: true });
      realFs.writeFileSync(path.join(logDir, '2026-12-03T000000.log'),
        'time=2026-12-03T00:00:00Z level=ERROR service=session session.id=ses_parent '
        + `error="${'z'.repeat(150)} see https://openrouter.ai/keys/${FAKE_ID} for limits"\n`);
      const result = await runHeadless(MODEL, 'sys', 'user', 'taint7b', '/proj', 60000, 'build',
        { ...OPTS, noOutputBackstopMs: 1000, _engineLog: { dataDir: dir, fs: realFs } });
      const d = destinations(result);
      expect(d.error).toContain(REDACTED);
      // Not the whole id (the cut removes most of it either way): ANY fragment of it.
      expect([d.error, ...d.written, ...d.stderr].filter((s) => /keys\/FAKE/.test(s))).toEqual([]);
    } finally {
      realFs.rmSync(dir, { recursive: true, force: true });
    }
  }, 20000);

  test('T8 F4, a message poll that keeps failing with the message', async () => {
    mockGetMessages.mockRejectedValue(new Error(TAINT));
    const result = await runHeadless(MODEL, 'sys', 'user', 'taint8', '/proj', 60000, 'build',
      { ...OPTS, maxConsecutivePollFailures: 3 });
    expect(String(result.error)).toMatch(/^Polling failed 3 consecutive times: /);
    expectRedactedEverywhere(result);
  }, 20000);
});

describe('B-SEC-5: a routing failure redacts every RouteResult field it renders', () => {
  test.each([
    ['requested', { kind: 'error', requested: TAINT, reason: 'model_not_found', suggestions: [] }],
    ['an unknown reason', { kind: 'error', requested: 'm', reason: TAINT, suggestions: [] }],
    ['hint', { kind: 'error', requested: 'm', reason: 'local_endpoint_unreachable', suggestions: [], hint: TAINT }],
    ['a suggestion note', { kind: 'selection_required', requested: 'm',
      suggestions: [{ model: 'x', gateway: 'local', note: TAINT }] }],
    ['a suggestion model', { kind: 'selection_required', requested: 'm',
      suggestions: [{ model: TAINT, gateway: 'local' }] }],
  ])('R %s', (_field, routeResult) => {
    const doc = buildRoutingFailureLeg({
      leg: { modelInput: 'openrouter/a/b', routeResult }, legId: 'L1', waveId: 'W1', quiet: false,
    });
    expect(doc.error).toContain(REDACTED);
    expect(JSON.stringify(doc)).not.toContain(FAKE_ID);
    expect(JSON.stringify(doc)).not.toContain(BARE_ID);
    const stderr = stderrLines();
    expect(stderr.some((s) => s.includes('[fanout] leg L1'))).toBe(true);
    expect(stderr.filter((s) => s.includes(FAKE_ID) || s.includes(BARE_ID))).toEqual([]);
  });
});
