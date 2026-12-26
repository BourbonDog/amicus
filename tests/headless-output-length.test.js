// tests/headless-output-length.test.js
'use strict';

/**
 * #218 PR 3: a leg whose provider stopped at the max_tokens reservation. The
 * engine stamps `finish: 'length'` on the assistant message at finalization
 * (probe rows L1-L4); with no answer text that is a dead leg, and it used to
 * leave runHeadless as `completed` with an empty summary -- or, with visible
 * reasoning, with its THINKING promoted to the summary. These tests pin the
 * in-loop exit, the OUTPUT_LENGTH naming, and the new `finish` on the result.
 *
 * #257: the same promotion is now a FACT on the result. When the engine
 * finishes with no text part, conversation-mirror.js :: mirrorMessages puts the
 * accumulated reasoning into `output` and records the stand-in in
 * `promotedOutput`; src/headless.js :: runHeadless mints `promoted: true` at its
 * normal terminal return from that, emit-when-true (no key at all otherwise) and
 * never on the failed-with-no-usable-output return.
 *
 * Named mutants for that mint:
 *   PROMOTEDDROPPED  delete the `...(mirror.promotedOutput.length > 0 ...)` spread
 *                    -> reds "finish 'stop' with reasoning only".
 *   PROMOTEDONDEATH  copy the spread into the failed return above it
 *                    -> reds "an L2/L4 death ... dies WITHOUT a promoted key".
 *   PROMOTEDCOERCED  `promoted: !!mirror.promotedOutput` instead of the spread
 *                    (`promotedOutput` is a string, so this emits the literal
 *                    `promoted: false` on every leg that promoted nothing)
 *                    -> reds TWO tests, not one: "a leg with answer text carries
 *                    NO promoted key" and "finish 'stop' rides out as finish,
 *                    and a leg with no finish carries no key", whose two
 *                    `'promoted' in r` pins are the #257 additions to it.
 */

const mockCreateSession = jest.fn();
const mockSendPromptAsync = jest.fn();
const mockGetMessages = jest.fn();
const mockCheckHealth = jest.fn();
const mockStartServer = jest.fn();
const mockServerClose = jest.fn();
const mockAbortSession = jest.fn();
const mockGetSessionStatus = jest.fn();

jest.mock('../src/opencode-client', () => ({
  createSession: mockCreateSession,
  sendPromptAsync: mockSendPromptAsync,
  getMessages: mockGetMessages,
  checkHealth: mockCheckHealth,
  startServer: mockStartServer,
  abortSession: mockAbortSession,
  getSessionStatus: mockGetSessionStatus,
}));

jest.mock('fs', () => require('./helpers/fs-mock-complete').completeFsMock({
  existsSync: jest.fn(() => true),
  mkdirSync: jest.fn(),
  appendFileSync: jest.fn(),
  writeFileSync: jest.fn(),
  readFileSync: jest.fn(() => JSON.stringify({ status: 'running' })),
  unlinkSync: jest.fn(),
  // writeFileAtomic (progress.js's writer) tmp-writes then renames; both are
  // no-ops here, same as the other fs stubs above — this suite asserts on
  // headless's return value, not on-disk writes.
  renameSync: jest.fn(),
  rmSync: jest.fn(),
}));

jest.mock('../src/utils/logger', () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));

const { runHeadless } = require('../src/headless');
const { resolveTerminalState } = require('../src/sidecar/session-finalize');

const CACHE = { read: 0, write: 0 };
/** One assistant message finalized by the engine, the way probe rows L1–L4 recorded it. */
const finished = ({ parts = [], tokens = { input: 5, output: 0, reasoning: 32000, cache: CACHE }, finish = 'length', error } = {}) => [{
  info: { role: 'assistant', id: 'm1', time: { created: 1, completed: 2 }, finish, tokens, cost: 0.63, ...(error ? { error } : {}) },
  parts,
}];
/**
 * One assistant message in a MULTI-message leg, as a tool loop leaves them:
 * `m1` finalized earlier, `m2` last. Same finalized shape as `finished` above,
 * with the id and the token block per message so the leg's totals are the sum.
 */
const msg = (id, { parts = [], finish = 'stop', tokens = { input: 5, output: 1, reasoning: 0, cache: CACHE }, completed = true } = {}) => ({
  info: { role: 'assistant', id, time: completed ? { created: 1, completed: 2 } : { created: 1 }, finish, tokens, cost: 0.01 },
  parts,
});
const OPTS = { nonce: 'testnonce1234567', pollIntervalMs: 5, stableFinishedPolls: 1, stableIdlePolls: 2, usageSettlePolls: 0, noOutputBackstopMs: 1500 };
const run = (opts = {}) => runHeadless('openrouter/moonshotai/kimi-k3', 'sys', 'user', 'task1234', '/proj', 60000, 'build', { ...OPTS, ...opts });

/** #372: the credit refusal as the engine records it, on a message with no parts. */
const REFUSED_402 = 'This request would exceed your available credits given your current in-flight requests. '
  + 'Retry after in-flight requests settle, or add credits.';
const refused = () => {
  const m = msg('m2', { finish: undefined });
  m.info.error = { name: 'APIError', data: { message: REFUSED_402 } };
  return m;
};
const thought = (id) => msg(id, { parts: [{ id: `${id}:r`, type: 'reasoning', text: 'thinking…' }] });

describe('#218 PR 3 — a leg whose provider stopped for length', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockCheckHealth.mockResolvedValue(true);
    mockCreateSession.mockResolvedValue('session-1');
    mockSendPromptAsync.mockResolvedValue(undefined);
    mockGetSessionStatus.mockResolvedValue({ type: 'busy' });
    mockStartServer.mockResolvedValue({ client: {}, server: { url: 'http://127.0.0.1:1', close: mockServerClose } });
  });

  it('hidden reasoning, no answer text (L1): exits the loop on the finalized message and dies as OUTPUT_LENGTH — not the backstop', async () => {
    mockGetMessages.mockResolvedValue(finished());
    const t0 = Date.now();
    const r = await run();
    // Named mutant "NOEXIT": drop the in-loop `'length'` exit — the leg waits out the 1500 ms
    // backstop and its error starts NO_OUTPUT_BACKSTOP instead.
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(r.completed).toBe(false);
    expect(r.finish).toBe('length');
    expect(r.summary).toBe('');
    expect(r.error).toBe("OUTPUT_LENGTH: the provider stopped at the max_tokens reservation (finish 'length') and no answer text arrived — "
      + "32000 reasoning / 0 output tokens; outputBudget is unset — the engine's 32000 default reservation governs — "
      + 'raise outputBudget in config.json or lower the reasoning effort (docs/configuration.md, Output budget)');
  });

  it('visible reasoning promoted to output (L2/L4): still the death, and it says only reasoning was streamed', async () => {
    mockGetMessages.mockResolvedValue(finished({ parts: [{ id: 'm1:r', type: 'reasoning', text: 'thinking…' }] }));
    const r = await run();
    // Named mutant "DEATHNOTFORCED": drop `|| outputLengthDeath` from failedWithNoUsableOutput —
    // completed reads true and error is absent because mirror.output is non-empty.
    expect(r.completed).toBe(false);
    expect(r.error).toContain('and only reasoning was streamed, no answer text — 32000 reasoning / 0 output tokens;');
    expect(r.summary).toBe(''); // #372: a death's promoted stand-in is not its summary
    expect(r.finish).toBe('length');
  });

  it("a cut review WITH answer text (L3): completes, keeps the text, carries finish 'length', no error", async () => {
    mockGetMessages.mockResolvedValue(finished({ parts: [{ id: 'm1:t', type: 'text', text: 'Partial review' }], tokens: { input: 5, output: 8, reasoning: 32, cache: CACHE } }));
    const r = await run();
    expect(r.completed).toBe(true);
    expect(r.error).toBeUndefined();
    expect(r.summary).toBe('Partial review');
    expect(r.finish).toBe('length');
  });

  it("finish 'stop' rides out as finish, and a leg with no finish carries no key", async () => {
    mockGetMessages.mockResolvedValue(finished({ parts: [{ id: 'm1:t', type: 'text', text: 'OK' }], finish: 'stop', tokens: { input: 5, output: 1, reasoning: 0, cache: CACHE } }));
    const r1 = await run();
    expect(r1.completed).toBe(true);
    expect(r1.finish).toBe('stop');
    // #257: this answer arrived as a TEXT part, so nothing was promoted — emit-when-true
    // means the key is ABSENT, not false (mutant PROMOTEDCOERCED).
    expect('promoted' in r1).toBe(false);
    mockGetMessages.mockResolvedValue([{ info: { role: 'assistant', id: 'm1', time: { completed: 1 } }, parts: [{ id: 'm1:t', type: 'text', text: 'OK' }] }]);
    const r2 = await run();
    expect(r2.completed).toBe(true);
    expect('finish' in r2).toBe(false);
    expect('promoted' in r2).toBe(false);
  });

  it("finish 'stop' with reasoning only: completes, carries finish, and carries promoted: true (#257)", async () => {
    // The :114 harness with the answer arriving as REASONING instead of text: the
    // mirror's reasoning-only fallback promotes it into `output`, so the leg
    // completes on a stand-in rather than on an answer the model wrote as output.
    mockGetMessages.mockResolvedValue(finished({
      parts: [{ id: 'm1:r', type: 'reasoning', text: 'thinking…' }],
      finish: 'stop', tokens: { input: 5, output: 0, reasoning: 120, cache: CACHE },
    }));
    const r = await run();
    expect(r.completed).toBe(true);
    expect(r.finish).toBe('stop');
    expect(r.promoted).toBe(true);
    expect(r.summary.length).toBeGreaterThan(0); // the stand-in is still the output (solo keeps it)
  });

  it('a leg with answer text carries NO promoted key at all, even after an earlier promotion (#257)', async () => {
    // The multi-message shape below: m1's reasoning is promoted on the first poll,
    // then m2's text replaces the stand-in and clears `promotedOutput`. The leg
    // delivered an answer, so nothing about it is promoted.
    const m1 = msg('m1', { parts: [{ id: 'm1:r', type: 'reasoning', text: 'thinking…' }] });
    const m2 = msg('m2', {
      parts: [{ id: 'm2:t', type: 'text', text: 'Partial review' }],
      finish: 'length', tokens: { input: 5, output: 8, reasoning: 32, cache: CACHE },
    });
    mockGetMessages.mockResolvedValueOnce([m1]).mockResolvedValue([m1, m2]);
    const r = await run();
    // Guards the assertion below against passing vacuously on a leg that died:
    // a death returns through the OTHER return, which never carries the key.
    expect(r.completed).toBe(true);
    expect('promoted' in r).toBe(false);
  });

  it('an L2/L4 death (finish length, reasoning promoted) dies WITHOUT a promoted key — a death has no deliverable to classify (#257, spec R12)', async () => {
    mockGetMessages.mockResolvedValue(finished({ parts: [{ id: 'm1:r', type: 'reasoning', text: 'thinking…' }] }));
    const r = await run();
    expect(r.completed).toBe(false);
    expect(r.error).toMatch(/^OUTPUT_LENGTH:/);
    expect('promoted' in r).toBe(false);
  });

  it("an error the engine put on the message wins over this PR's name", async () => {
    mockGetMessages.mockResolvedValue(finished({ error: { name: 'MessageOutputLengthError', data: {} } }));
    const r = await run();
    // Named mutant "ENGINEERRORLOST": drop the `!sessionError` guard — the error is overwritten.
    expect(r.completed).toBe(false);
    expect(r.error).toBe('MessageOutputLengthError');
    expect(r.finish).toBe('length');
  });

  it('#256: a key-management URL in the engine\'s message error is redacted before it becomes the death reason', async () => {
    // MEASURED (run 35143585179, 2026-09-16): the r3 gpt retry was refused for
    // credit and the engine's message error embedded
    // https://openrouter.ai/workspaces/default/keys/<64 hex> — a key IDENTIFIER
    // inside the owner's account. It rode sessionError -> leg.error ->
    // metadata.reason -> run.json :: degrades[].data.reason into the uploaded
    // evidence artifact, unredacted. redactSecret only ever covered the
    // validation path, where the key is in hand; here it is not.
    const id = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
    const message = 'This request requires more credits, or fewer max_tokens. You requested up to '
      + `64000 tokens, but can only afford 56097. See https://openrouter.ai/workspaces/default/keys/${id}`;
    mockGetMessages.mockResolvedValue(finished({ error: { name: 'ProviderError', data: { message } } }));
    const r = await run();
    expect(r.completed).toBe(false);
    expect(r.error).not.toContain(id);
    expect(r.error).toContain('https://openrouter.ai/workspaces/default/keys/<redacted>');
    // The figures a reader needs are untouched — this is a redaction, not a scrub.
    expect(r.error).toContain('can only afford 56097');
  });

  it("a provider error after reasoning-only turns fails the leg with the provider's text (#372)", async () => {
    const m1 = msg('m1', { finish: 'tool-calls', parts: [
      { id: 'm1:r', type: 'reasoning', text: 'thinking…' },
      { id: 'm1:c', type: 'tool', tool: 'read', state: { status: 'completed', input: {} } },
    ] });
    mockGetMessages.mockResolvedValue([m1, refused()]);
    const r = await run();
    expect(r.completed).toBe(false);
    expect(r.error).toBe(REFUSED_402);
    expect(r.summary).toBe(''); // the thinking is not the answer: every reader hides the reason behind a summary
    expect('promoted' in r).toBe(false);
    expect('lateError' in r).toBe(false);
    const progress = require('fs').writeFileSync.mock.calls.map((c) => String(c[1])).filter((t) => t.includes('"type":"progress"'));
    expect(JSON.parse(progress.pop()).stage).toBe('error');
  });

  it('an error the leg recovered from leaves a reasoning-only answer complete and promoted (#372)', async () => {
    mockGetMessages.mockResolvedValue([refused(), thought('m3')]);
    const r = await run();
    expect(r.completed).toBe(true);
    expect(r.promoted).toBe(true);
    expect(r.error).toBeUndefined();
    expect('lateError' in r).toBe(false);
  });

  it('the error on the SAME message as the reasoning fails the leg too (#372: "at or after")', async () => {
    const [m] = [thought('m1')];
    m.info.error = { name: 'APIError', data: { message: REFUSED_402 } };
    mockGetMessages.mockResolvedValue([m]);
    const r = await run();
    expect(r.completed).toBe(false);
    expect(r.error).toBe(REFUSED_402);
    expect(r.summary).toBe('');
  });

  it('a timeout after the errored message keeps its own status (#372)', async () => {
    mockGetMessages.mockResolvedValue([thought('m1'), refused()]);
    const r = await runHeadless('openrouter/x/y', 'sys', 'user', 'task1234', '/proj', 150, 'build',
      { ...OPTS, stableFinishedPolls: 100000, stableIdlePolls: 100000 });
    expect(r.timedOut).toBe(true);
    expect(r.error).toBeUndefined();
    expect(resolveTerminalState(r).status).toBe('timed-out');
  });

  it('an external abort after the errored message keeps its own status (#372)', async () => {
    const spy = jest.spyOn(require('../src/utils/run-file-read'), 'readSessionFile');
    // The abort lands in metadata.json only once the errored message has been read.
    mockGetMessages.mockImplementation(async () => {
      spy.mockReturnValue(JSON.stringify({ status: 'aborted' }));
      return [thought('m1'), refused()];
    });
    try {
      const r = await run({ stableFinishedPolls: 100000, stableIdlePolls: 100000 });
      expect(r.aborted).toBe(true);
      expect(r.error).toBeUndefined();
      expect(resolveTerminalState(r).status).toBe('aborted');
    } finally { spy.mockRestore(); }
  });

  // A whitespace-only text part is no answer: beside reasoning and a tool call it used to hide both the
  // refusal (complete, empty, `lateError`) and the stand-in's `promoted` label.
  const BLANKS = [['a newline', '\n'], ['two newlines', '\n\n'], ['a space', ' ']];
  const blankTurn = (text) => msg('m1', { finish: 'tool-calls', parts: [
    { id: 'm1:r', type: 'reasoning', text: 'thinking…' },
    { id: 'm1:t', type: 'text', text },
    { id: 'm1:c', type: 'tool', tool: 'read', state: { status: 'completed', input: {} } },
  ] });

  it.each(BLANKS)('blank text (%s) then a refusal: an error leg with no summary (#372)', async (_n, text) => {
    mockGetMessages.mockResolvedValue([blankTurn(text), refused()]);
    const r = await run();
    expect(r.completed).toBe(false);
    expect(r.error).toBe(REFUSED_402);
    expect(r.summary).toBe('');
    expect('lateError' in r).toBe(false);
    expect('promoted' in r).toBe(false);
  });

  it('blank text and a refusal with no reasoning at all is an error leg too (#372)', async () => {
    mockGetMessages.mockResolvedValue([msg('m1', { parts: [{ id: 'm1:t', type: 'text', text: '\n' }] }), refused()]);
    const r = await run();
    expect(r.completed).toBe(false);
    expect(r.error).toBe(REFUSED_402);
    expect(r.summary).toBe('');
    expect('lateError' in r).toBe(false);
  });

  it.each(BLANKS)('blank text (%s) beside reasoning, no error: the reasoning is promoted and labelled', async (_n, text) => {
    mockGetMessages.mockResolvedValue([blankTurn(text)]);
    const r = await run();
    expect(r.completed).toBe(true);
    expect(r.promoted).toBe(true);
    expect(r.summary).toBe('thinking…');
  });

  it('blank text, then an error, then real reasoning: the leg recovered, complete and promoted (#372)', async () => {
    mockGetMessages.mockResolvedValue([blankTurn('\n'), refused(), thought('m3')]);
    const r = await run();
    expect(r.completed).toBe(true);
    expect(r.promoted).toBe(true);
    expect(r.error).toBeUndefined();
    expect('lateError' in r).toBe(false);
  });

  it('real text after a blank start is an ordinary answer, nothing promoted', async () => {
    const at = (text, completed) => [msg('m1', { completed, parts: [
      { id: 'm1:r', type: 'reasoning', text: 'thinking…' }, { id: 'm1:t', type: 'text', text },
    ] })];
    mockGetMessages.mockResolvedValueOnce(at('\n', false)).mockResolvedValue(at('\nThe answer.', true));
    const r = await run();
    expect(r.completed).toBe(true);
    expect(r.summary).toBe('The answer.');
    expect('promoted' in r).toBe(false);
  });

  it('blank text then a refusal, timed out: still timed out (#372)', async () => {
    mockGetMessages.mockResolvedValue([blankTurn('\n'), refused()]);
    const r = await runHeadless('openrouter/x/y', 'sys', 'user', 'task1234', '/proj', 150, 'build',
      { ...OPTS, stableFinishedPolls: 100000, stableIdlePolls: 100000 });
    expect(r.timedOut).toBe(true);
    expect(r.error).toBeUndefined();
    expect(resolveTerminalState(r).status).toBe('timed-out');
  });

  it('blank text then a refusal, aborted: still aborted (#372)', async () => {
    const spy = jest.spyOn(require('../src/utils/run-file-read'), 'readSessionFile');
    mockGetMessages.mockImplementation(async () => {
      spy.mockReturnValue(JSON.stringify({ status: 'aborted' }));
      return [blankTurn('\n'), refused()];
    });
    try {
      const r = await run({ stableFinishedPolls: 100000, stableIdlePolls: 100000 });
      expect(r.aborted).toBe(true);
      expect(r.error).toBeUndefined();
      expect(resolveTerminalState(r).status).toBe('aborted');
    } finally { spy.mockRestore(); }
  });

  // Blank output that nothing was promoted over, with a next message already under way: an abort or a timeout
  // that follows keeps its own status, like the promoted stand-in's arm.
  const UNFINISHED = [
    ['reasoning, blank text, an error, then a next message under way',
      () => [blankTurn('\n'), refused(), msg('m3', { completed: false, finish: undefined })]],
    ['a finished blank-only message with no reasoning, then an error',
      () => [msg('m1', { parts: [{ id: 'm1:t', type: 'text', text: '\n' }] }), refused()]],
  ];

  it.each(UNFINISHED)('%s: a timeout keeps its own status (#372)', async (_n, messages) => {
    mockGetMessages.mockResolvedValue(messages());
    const r = await runHeadless('openrouter/x/y', 'sys', 'user', 'task1234', '/proj', 150, 'build',
      { ...OPTS, stableFinishedPolls: 100000, stableIdlePolls: 100000 });
    expect(r.timedOut).toBe(true);
    expect(r.error).toBeUndefined();
    expect(resolveTerminalState(r).status).toBe('timed-out');
  });

  it.each(UNFINISHED)('%s: an abort keeps its own status (#372)', async (_n, messages) => {
    const spy = jest.spyOn(require('../src/utils/run-file-read'), 'readSessionFile');
    mockGetMessages.mockImplementation(async () => {
      spy.mockReturnValue(JSON.stringify({ status: 'aborted' }));
      return messages();
    });
    try {
      const r = await run({ stableFinishedPolls: 100000, stableIdlePolls: 100000 });
      expect(r.aborted).toBe(true);
      expect(r.error).toBeUndefined();
      expect(resolveTerminalState(r).status).toBe('aborted');
    } finally { spy.mockRestore(); }
  });

  it('the configured budget is named in the reason (seam: options._readOutputBudget)', async () => {
    mockGetMessages.mockResolvedValue(finished());
    const r = await run({ _readOutputBudget: () => 8000 });
    expect(r.error).toContain('; outputBudget is 8000 — raise');
    const r2 = await run({ _readOutputBudget: () => { throw new Error('config unreadable'); } });
    expect(r2.error).toContain('; outputBudget could not be read — raise');
  });

  it('an earlier reasoning-only message that was promoted does not condemn a later length-stopped message WITH answer text (council #232 r1 B2/D1)', async () => {
    const m1 = msg('m1', { parts: [{ id: 'm1:r', type: 'reasoning', text: 'thinking…' }] });
    const m2 = msg('m2', {
      parts: [{ id: 'm2:t', type: 'text', text: 'Partial review' }],
      finish: 'length', tokens: { input: 5, output: 8, reasoning: 32, cache: CACHE },
    });
    mockGetMessages.mockResolvedValueOnce([m1]).mockResolvedValue([m1, m2]);
    const r = await run();
    // Named mutant "STICKYPROMOTION": decide on the session-wide promotion flag
    // (`hasText: !!mirror.output && !mirror.promotedReasoning`) — m1's reasoning was
    // promoted on the first poll, so the death is named on a message that answered
    // and this reads completed:false.
    expect(r.completed).toBe(true);
    expect(r.error).toBeUndefined();
    expect(r.finish).toBe('length');
    // the promoted thinking is NOT in the review (council #232 r1 breakage; mutant KEEPPROMOTED)
    expect(r.summary).toBe('Partial review');
  });

  it('an earlier message with text does not hide a final length stop with none: the death is named (council #232 r1 B2)', async () => {
    const m1 = msg('m1', { parts: [{ id: 'm1:t', type: 'text', text: 'Let me look at the file.' }] });
    const m2 = msg('m2', { finish: 'length', tokens: { input: 5, output: 0, reasoning: 32000, cache: CACHE } });
    mockGetMessages.mockResolvedValue([m1, m2]);
    const r = await run();
    // Named mutant "SESSIONWIDE": test `!mirror.output` instead of the message flag —
    // m1's text is in `output`, so the leg completes and this reads completed:true.
    expect(r.completed).toBe(false);
    expect(r.error.startsWith('OUTPUT_LENGTH:')).toBe(true);
    // The counts are the leg's totals, summed per message: m1 spent 1 output token
    // on its text, m2 spent 32000 reasoning tokens and produced none.
    expect(r.error).toContain('no answer text arrived — 32000 reasoning / 1 output tokens');
    expect(r.finish).toBe('length');
  });

  it('reasoning on the last message and no text says only reasoning was streamed; text on it never does', async () => {
    mockGetMessages.mockResolvedValue([msg('m1', {
      parts: [{ id: 'm1:r', type: 'reasoning', text: 'thinking…' }],
      finish: 'length', tokens: { input: 5, output: 0, reasoning: 32000, cache: CACHE },
    })]);
    const r1 = await run();
    expect(r1.completed).toBe(false);
    expect(r1.error).toContain('only reasoning was streamed');
    mockGetMessages.mockResolvedValue([msg('m2', {
      parts: [{ id: 'm2:r', type: 'reasoning', text: 'thinking…' }, { id: 'm2:t', type: 'text', text: 'Partial review' }],
      finish: 'length', tokens: { input: 5, output: 8, reasoning: 32, cache: CACHE },
    })]);
    const r2 = await run();
    expect(r2.completed).toBe(true);
    expect(r2.error).toBeUndefined();
  });

  it('the reason names the budget the server was SPAWNED with, not config at death (council #232 r1 B3)', async () => {
    mockGetMessages.mockResolvedValue(finished());
    mockStartServer.mockResolvedValue({ client: {}, server: { url: 'http://127.0.0.1:1', close: mockServerClose, outputBudget: 12000 } });
    // Named mutant "CONFIGATDEATH": drop the handle branch from readOutputBudgetSafe —
    // the seam's 8000 is named instead of the 12000 the engine reserved.
    const r = await run({ _readOutputBudget: () => 8000 });
    expect(r.error).toContain('; outputBudget is 12000 — raise');
    mockStartServer.mockResolvedValue({ client: {}, server: { url: 'http://127.0.0.1:1', close: mockServerClose, outputBudget: null } });
    const r2 = await run({ _readOutputBudget: () => 8000 });
    expect(r2.error).toContain('outputBudget is unset');
  });

  it('with no budget, the reason names the ambient flag the server was started with (council #232 r3 B1)', async () => {
    mockGetMessages.mockResolvedValue(finished());
    mockStartServer.mockResolvedValue({
      client: {},
      server: {
        url: 'http://127.0.0.1:1', close: mockServerClose, outputBudget: null, ambientOutputTokenFlag: '64000',
      },
    });
    // Named mutant "AMBIENTNOTREAD": drop the `ambientFlag:` property at the
    // formatOutputLengthReason call site — the default clause is read instead.
    const r = await run();
    expect(r.error).toContain('the ambient OPENCODE_EXPERIMENTAL_OUTPUT_TOKEN_MAX=64000 the engine was started with governs');
  });

  it('finish and tokens that land only on the usage-settle re-poll still name the death', async () => {
    // The loop exits on a finalized message that has not yet been stamped (time.completed set,
    // no finish, no tokens) via the stable-finished heuristic on promoted reasoning; the settle
    // re-poll then sees the stamped message. Both passes must record finish (mirror test NOFINISH).
    const unstamped = [{ info: { role: 'assistant', id: 'm1', time: { completed: 1 } }, parts: [{ id: 'm1:r', type: 'reasoning', text: 'thinking…' }] }];
    const stamped = finished({ parts: [{ id: 'm1:r', type: 'reasoning', text: 'thinking…' }] });
    mockGetMessages.mockResolvedValueOnce(unstamped).mockResolvedValueOnce(unstamped).mockResolvedValue(stamped);
    const r = await run({ usageSettlePolls: 2, usageSettleIntervalMs: 1 });
    expect(r.completed).toBe(false);
    expect(r.error).toMatch(/^OUTPUT_LENGTH: .*only reasoning was streamed.*32000 reasoning \/ 0 output tokens;/);
  });
});
