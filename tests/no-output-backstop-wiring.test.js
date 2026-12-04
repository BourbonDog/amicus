'use strict';

/**
 * v4.6.2 PR2 Task 2 — wire the no-output backstop (Task 1's
 * src/utils/no-output-backstop.js state machine) into runHeadless's poll
 * loop, so a leg whose model produces ZERO output/reasoning/tool calls fails
 * fast with a named reason instead of burning the full --timeout.
 *
 * Harness modeled on tests/observe/premature-completion.test.js — the
 * nearest headless polling test that mocks src/opencode-client + fs +
 * logger and drives runHeadless end-to-end (a `grep -rln
 * "_createOpencodeServer" tests/` turns up only tests/server-start-
 * duration-log.test.js, which exercises startServer() directly, not
 * runHeadless — premature-completion.test.js is the real nearest match, and
 * the task brief names it explicitly). Same mock shape, same fs-default
 * reset discipline — no new mocking style invented.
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
  // v4.4.1 CA-1's child-session walk destructures this at module load — stub
  // so the walk runs (returning "no children") instead of throwing.
  getChildren: mockGetChildren,
}));

const mockLogger = { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() };
jest.mock('../src/utils/logger', () => ({ logger: mockLogger }));

const { runHeadless, formatNoOutputBackstopReason, sessionStatusSafe } = require('../src/headless');
const { statusFromResult } = require('../src/utils/result-schema');

const MODEL = 'openrouter/qwen/qwen3.7-max';

/** Same suite-level fs-default reset discipline as premature-completion.test.js
 * (X2): jest.clearAllMocks() clears calls but not mockImplementation()s set by
 * an earlier test, so every fs member is restored to its default before each
 * test rather than relying on resetAllMocks() (which would also blow away the
 * opencode-client/logger stubs re-armed below). */
const FS_DEFAULTS = {
  existsSync: () => true,
  readFileSync: () => JSON.stringify({ status: 'running' }),
  writeFileSync: () => {},
  appendFileSync: () => {},
  mkdirSync: () => {},
  unlinkSync: () => {},
  renameSync: () => {},
  rmSync: () => {},
};

beforeEach(() => {
  jest.clearAllMocks();
  for (const [name, impl] of Object.entries(FS_DEFAULTS)) { fs[name].mockImplementation(impl); }
  mockCheckHealth.mockResolvedValue(true);
  mockCreateSession.mockResolvedValue('ses_parent');
  mockSendPromptAsync.mockResolvedValue(undefined);
  mockAbortSession.mockResolvedValue(undefined);
  mockGetChildren.mockResolvedValue([]);
  mockGetSessionStatus.mockResolvedValue({ type: 'idle' });
  mockStartServer.mockResolvedValue({
    client: {}, server: { url: 'http://127.0.0.1:1', close: jest.fn() },
  });
});

// Poll fast (real wall-clock, no fake timers — same style as the rest of the
// headless family) so every test here finishes in well under a second.
// #202: every runHeadless death in this file now also carries the session clause.
// #251 item 1: the suite-level default mock answers `{type:'idle'}` — a kill
// decision that never extends (spec 2026-09-18 §3), so every death here still
// carries a clause and still dies at its window; the busy/retry/unknown decisions
// have their own `describe` below. These pins keep asserting the WHOLE composed
// string, so they also guard the clause ORDER: engine log -> engine skew ->
// session.
const IDLE_SUFFIX = ' (session: idle)';

const OPTS = {
  pollIntervalMs: 5, stableIdlePolls: 3, stableFinishedPolls: 2,
  toolCallStallMs: 100000, usageSettlePolls: 1, usageSettleIntervalMs: 1,
};

describe('runHeadless no-output backstop wiring', () => {
  test('a session that never produces anything fails at the backstop window, not the timeout', async () => {
    // No output, no reasoning, no tool calls — ever.
    mockGetMessages.mockResolvedValue([]);
    const started = Date.now();

    // overall --timeout is a huge 60s; the backstop (200ms, via the direct
    // options seam) must be what actually ends this leg.
    const result = await runHeadless(MODEL, 'sys', 'user', 'nooutput1', '/proj', 60000, 'build',
      { ...OPTS, noOutputBackstopMs: 200 });

    // Fired at the backstop, nowhere near the 60s --timeout.
    expect(Date.now() - started).toBeLessThan(10000);
    expect(result.completed).toBe(false);
    expect(String(result.error)).toMatch(/^NO_OUTPUT_BACKSTOP:/);
    expect(String(result.error)).toMatch(/no output, reasoning, or tool calls/);
    // Task 6 review (Minor 2): prove the caller-set phrasing through the REAL
    // runHeadless wiring, not just the pure helper — this leg's `ms` arrived
    // as the direct `noOutputBackstopMs: 200` option above, so it must never
    // claim to BE the live env window. Would break if the pre-send/per-poll
    // firing sites stopped forwarding `backstopFromEnv` correctly, or if
    // formatNoOutputBackstopReason's caller-set branch regressed to claiming
    // direct governance ("(0 disables)" / "the AMICUS_NO_OUTPUT_BACKSTOP_MS
    // window").
    expect(String(result.error)).toMatch(/a caller-set window overriding the AMICUS_NO_OUTPUT_BACKSTOP_MS default/);
    expect(String(result.error)).not.toMatch(/\(0 disables\)/);
    // The session must have been aborted, mirroring the timeout path (LC-2 style).
    expect(mockAbortSession).toHaveBeenCalledTimes(1);
    expect(mockAbortSession.mock.calls[0][1]).toBe('ses_parent');
  }, 20000);

  test('one reasoning delta disarms it — the leg then runs to the normal timeout path', async () => {
    // A single assistant message that never finalizes (no info.time.completed),
    // carrying a reasoning part whose text grows ONCE (poll 1: 0 -> 8 chars)
    // then stays flat — exactly one progressed tick, then silence.
    mockGetMessages.mockResolvedValue([{
      info: { role: 'assistant', id: 'm1', time: { created: 1 } },
      parts: [{ id: 'r1', type: 'reasoning', text: 'thinking' }],
    }]);

    const result = await runHeadless(MODEL, 'sys', 'user', 'onedelta1', '/proj', 1500, 'build',
      { ...OPTS, noOutputBackstopMs: 200 });

    expect(String(result.error || '')).not.toMatch(/NO_OUTPUT_BACKSTOP/);
    // It reached the ordinary timeout machinery instead of the backstop.
    expect(result.timedOut).toBe(true);
    expect(result.completed).toBe(false);
  }, 20000);

  test('AMICUS_NO_OUTPUT_BACKSTOP_MS=0 disables — silent leg runs to the timeout', async () => {
    mockGetMessages.mockResolvedValue([]);

    // Routed through the env-resolution seam (options._env), not the direct
    // option, so this exercises resolveNoOutputBackstopMs's explicit-0 path too.
    const result = await runHeadless(MODEL, 'sys', 'user', 'disabled1', '/proj', 300, 'build',
      { ...OPTS, _env: { AMICUS_NO_OUTPUT_BACKSTOP_MS: '0' } });

    expect(String(result.error || '')).not.toMatch(/NO_OUTPUT_BACKSTOP/);
    expect(result.timedOut).toBe(true);
    expect(result.completed).toBe(false);
  }, 20000);
});

/**
 * Fix wave — review finding (Important), CLOSED by the same commit that
 * raised it (46d5251cc). The `--timeout` block and the backstop block WERE
 * independent `if`s, both gated only on `!completed && !aborted`, so with
 * noOutputBackstopMs and timeoutMs configured close together the post-break
 * poll tail could consume the remaining margin and BOTH would fire for one
 * leg: a double abortSession(), and result.timedOut === true riding
 * alongside result.error = 'NO_OUTPUT_BACKSTOP: ...'. That mattered because
 * result-schema.js :: statusFromResult checks `timedOut` BEFORE `error`,
 * so a backstop-killed leg read as an ordinary 'timeout'.
 * NO LONGER REACHABLE: in `headless.js :: runHeadless`, the post-loop
 * `--timeout` gate now also requires `!backstopFired` and the backstop-abort
 * gate requires `backstopFired`, so the two guards are mutually exclusive by
 * construction — the comment above the `--timeout` gate records the race they
 * close. The test below pins it: exactly one abort, never both.
 *
 * ⚠️ These citations were NUMBERS until #251 item 1 (2026-09-18) and had
 * rotted a FOURTH time — 1522/1540/1508-1521 were 33 lines off before this
 * change even began, and the busy-aware firing site then moved the two `if`s
 * another 77. Each earlier re-derivation (1147/1165/1139-1146 into an
 * unrelated TTFT comment; 993/1011/985-992 into the stable-idle gate; W13's
 * values landing inside the explanatory comment) was re-read against the tree
 * and rotted anyway, so the fifth fix is to stop citing line numbers here:
 * check-citations.js only proves NNN is IN RANGE, and every stale value was.
 * The guards are named by what they test instead, which cannot shift.
 */
describe('fix wave: the backstop and the ordinary --timeout must not both fire for one leg', () => {
  test('thresholds set close together: only the backstop fires, never both', async () => {
    // A single poll-interval sleep (100ms) deterministically overshoots BOTH
    // the 50ms backstop deadline and the 60ms overall timeout deadline in one
    // hop, on the very first iteration — this reproduces the collision
    // regardless of machine speed/jitter, unlike relying on a tight real-time
    // race between two close-together thresholds polled at a fast interval.
    mockGetMessages.mockResolvedValue([]);

    const result = await runHeadless(MODEL, 'sys', 'user', 'collide1', '/proj', 60, 'build',
      { ...OPTS, pollIntervalMs: 100, noOutputBackstopMs: 50 });

    // The backstop must be the ONE terminal-timing signal for this leg — the
    // ordinary --timeout block has to yield once backstopFired is true.
    expect(result.timedOut).toBeFalsy();
    expect(result.error).toMatch(/^NO_OUTPUT_BACKSTOP:/);
    // The downstream truth: statusFromResult must read this as 'error', not
    // 'timeout' — this is the actual consequence the review flagged.
    expect(statusFromResult(result)).toBe('error');
    // Exactly one abort — not one from each independent block.
    expect(mockAbortSession).toHaveBeenCalledTimes(1);
  }, 20000);
});

/**
 * Amendment wave — controller live-smoke finding. Field evidence: with an
 * accepting-but-silent endpoint, the leg hung 6+ minutes at the prompt-send
 * step, 0 messages, backstop never fired. Root cause: `await sendPromptAsync`
 * (before this amendment) was awaited BEFORE the backstop was even created —
 * OpenCode's own prompt handler can block on the upstream provider call
 * before ever returning, so a silently-accepting endpoint hangs THIS await,
 * upstream of every mechanism (including the backstop) that was supposed to
 * catch it. The fix arms the backstop before the send and races the send
 * itself against the same deadline.
 */
describe('amendment: the backstop is armed before the prompt send, not after', () => {
  test('a prompt-send call that never resolves (silent-endpoint shape) fails within the backstop window, not the timeout', async () => {
    // The exact field-observed shape: OpenCode's own prompt-send handler
    // blocks on the upstream provider call before ever returning, so
    // sendPromptAsync itself never resolves OR rejects.
    mockSendPromptAsync.mockImplementation(() => new Promise(() => {}));
    mockGetMessages.mockResolvedValue([]);
    const started = Date.now();

    const result = await runHeadless(MODEL, 'sys', 'user', 'silentsend1', '/proj', 60000, 'build',
      { ...OPTS, noOutputBackstopMs: 200 });

    // Fired at the backstop, nowhere near the 60s --timeout, and fast enough
    // that this is obviously NOT jest's own test-timeout catching a hang.
    expect(Date.now() - started).toBeLessThan(5000);
    expect(result.completed).toBe(false);
    expect(result.timedOut).toBeFalsy();
    expect(result.error).toMatch(/^NO_OUTPUT_BACKSTOP:/);
    expect(statusFromResult(result)).toBe('error');
    expect(mockAbortSession).toHaveBeenCalledTimes(1);
    expect(mockAbortSession.mock.calls[0][1]).toBe('ses_parent');
    // The poll loop must never have run at all — the leg died before it
    // started polling (point 4 of the amendment: "the loop may be skipped").
    expect(mockGetMessages).not.toHaveBeenCalled();
  }, 20000);
});

/**
 * Amendment wave 2 — controller live-smoke finding, root-caused with debug
 * logs (LOG_LEVEL=debug, silent-sink run): pollCount climbed 13->21,
 * messageCount:2, hasAssistantMsg:true, outputLength:0 for 42+ seconds,
 * backstop=10s never fired. OpenCode creates an EMPTY assistant-message
 * placeholder on prompt ACCEPTANCE (see the pre-existing comment a few lines
 * above the `progressed` computation: "the SDK creates an empty
 * assistant-message placeholder on promptAsync that is NOT a finished
 * response"). The original wiring ticked the backstop with `progressed`,
 * which includes messageActivity/newAssistant — both fire once for that
 * placeholder, permanently disarming the backstop on the exact bookkeeping
 * artifact of the accepted-but-not-serving shape it exists to catch. Spec §5
 * says "disarms permanently on first token/reasoning/tool_use" — the plan
 * reused `progressed` wholesale, which is the drift this wave corrects.
 */
describe('amendment 2: the backstop disarms only on SUBSTANTIVE activity, not the empty assistant placeholder', () => {
  test('an empty assistant-message placeholder (message/newAssistant activity, zero output/reasoning/tool parts) does NOT disarm the backstop', async () => {
    // Constant across every poll: OpenCode's placeholder appears once (message
    // count 0->1, assistant id null->'placeholder1' on poll 1) and then NEVER
    // changes again — no text, no reasoning, no tool parts, ever.
    mockGetMessages.mockResolvedValue([{
      info: { role: 'assistant', id: 'placeholder1', time: { created: 1 } },
      parts: [],
    }]);
    const started = Date.now();

    const result = await runHeadless(MODEL, 'sys', 'user', 'placeholder1', '/proj', 60000, 'build',
      { ...OPTS, noOutputBackstopMs: 200 });

    // Fired at the backstop, not the 60s --timeout — proves messageActivity/
    // newAssistant no longer disarm it.
    expect(Date.now() - started).toBeLessThan(10000);
    expect(result.completed).toBe(false);
    expect(result.timedOut).toBeFalsy();
    expect(result.error).toMatch(/^NO_OUTPUT_BACKSTOP:/);
    expect(result.error).toMatch(/no output, reasoning, or tool calls/);
    expect(statusFromResult(result)).toBe('error');
    expect(mockAbortSession).toHaveBeenCalledTimes(1);
  }, 20000);

  test('real reasoning growth on a LATER poll (isolated from the placeholder\'s one-time message/newAssistant blip) still disarms it', async () => {
    // Poll 1: the empty placeholder appears (message/newAssistant activity,
    // no reasoning). Poll 2+: reasoning starts streaming into that SAME
    // message — messageCount and the assistant id are now stable (both
    // false), so ONLY reasoningActivity is true. This isolates
    // substantiveActivity's reasoning branch from messageActivity/
    // newAssistant, proving the fix disarms on the intended signal rather
    // than by accident from the placeholder blip (which the OTHER amendment-2
    // test above proves, on its own, no longer disarms anything).
    let poll = 0;
    mockGetMessages.mockImplementation(() => {
      poll += 1;
      const parts = poll === 1 ? [] : [{ id: 'r1', type: 'reasoning', text: 'thinking' }];
      return Promise.resolve([{
        info: { role: 'assistant', id: 'm1', time: { created: 1 } },
        parts,
      }]);
    });

    const result = await runHeadless(MODEL, 'sys', 'user', 'isolatedreasoning1', '/proj', 1500, 'build',
      { ...OPTS, noOutputBackstopMs: 200 });

    expect(String(result.error || '')).not.toMatch(/NO_OUTPUT_BACKSTOP/);
    // It reached the ordinary timeout machinery — proving the backstop really
    // did disarm (permanently) rather than just not having fired yet.
    expect(result.timedOut).toBe(true);
    expect(result.completed).toBe(false);
    expect(poll).toBeGreaterThan(1); // the isolated poll-2+ reasoning growth actually ran
  }, 20000);
});

/**
 * v4.6.2 PR3 Task 1 — the recorded PR2 carry: `options.noOutputBackstopMs`
 * used a bare `!== undefined` check, which lets a NON-NUMBER value (e.g. a
 * string arriving from a CLI/JSON boundary) through unguarded. Downstream,
 * `createNoOutputBackstop`'s `startedAt + ms` does string CONCATENATION
 * instead of addition when `ms` is a string, producing a deadline so large
 * `nowMs >= deadline` can never go true — the backstop silently never fires.
 * The fix narrows the direct-value branch to `Number.isFinite(...)`, so any
 * non-finite input (string, NaN, null-as-object, etc.) falls through to the
 * existing env-resolution seam instead of reaching the arithmetic unguarded.
 * Finite zero is unaffected: `Number.isFinite(0) === true`, same as the old
 * `0 !== undefined`, so the documented explicit-disable escape hatch survives
 * the narrowing untouched.
 */
describe('v4.6.2 PR3 Task 1: the noOutputBackstopMs coercion guard', () => {
  test('a STRING noOutputBackstopMs (non-finite) falls through to env resolution instead of doing string arithmetic', async () => {
    // No output, no reasoning, no tool calls — ever.
    mockGetMessages.mockResolvedValue([]);
    const started = Date.now();

    // '200' must be REJECTED by the guard (Number.isFinite('200') === false)
    // and fall through to the env seam (50ms) — if the guard instead let the
    // string through raw, `startedAt + '200'` string-concatenates into an
    // unreachable deadline and this leg would run to the full 60s --timeout
    // instead of firing the backstop.
    const result = await runHeadless(MODEL, 'sys', 'user', 'stringcoerce1', '/proj', 60000, 'build',
      { ...OPTS, noOutputBackstopMs: '200', _env: { AMICUS_NO_OUTPUT_BACKSTOP_MS: '50' } });

    // Fired at the env-resolved ~50ms window, nowhere near the 60s --timeout.
    expect(Date.now() - started).toBeLessThan(10000);
    expect(result.completed).toBe(false);
    expect(String(result.error)).toMatch(/^NO_OUTPUT_BACKSTOP:/);
    // Task 6 review (Minor 2): prove the env-resolved phrasing through the
    // REAL runHeadless wiring — this leg's `ms` reached the deadline
    // arithmetic ONLY via the env-resolution fallthrough (the direct '200'
    // was rejected by Number.isFinite), so `backstopFromEnv` must have been
    // true and the message must claim direct governance. Would break if the
    // fallthrough stopped setting `backstopFromEnv`, or if the fromEnv
    // branch's wording regressed (dropped the var name or "(0 disables)").
    expect(String(result.error)).toMatch(/the AMICUS_NO_OUTPUT_BACKSTOP_MS window \(0 disables\)/);
    expect(mockAbortSession).toHaveBeenCalledTimes(1);
  }, 20000);

  test('a direct noOutputBackstopMs: 0 (finite zero, explicit) still disables — silent leg runs to the timeout', async () => {
    mockGetMessages.mockResolvedValue([]);

    // Routed through the DIRECT option seam this time (not options._env) —
    // finite zero must survive the Number.isFinite narrowing exactly like it
    // survived the old `!== undefined` check: it is a legal explicit value,
    // not an absent one.
    const result = await runHeadless(MODEL, 'sys', 'user', 'directzero1', '/proj', 300, 'build',
      { ...OPTS, noOutputBackstopMs: 0 });

    expect(String(result.error || '')).not.toMatch(/NO_OUTPUT_BACKSTOP/);
    expect(result.timedOut).toBe(true);
    expect(result.completed).toBe(false);
  }, 20000);
});

/**
 * Task 6 (#129, #133): the reason string reports only what the deadline
 * mechanism actually observed — a deadline passed with no substantive
 * activity — never a cause. The removed guess ("likely a listed-but-not-
 * serving model or a dead endpoint") sent 30 minutes of #133's debugging at
 * model ids and API keys while the real cause (an opencode engine version
 * skew) sat in the engine's own log the whole time. (v4.9 W10: that log is
 * now read and quoted — see the last describe in this file. The single
 * `opencode/log/opencode.log` path this comment used to name was already
 * stale; src/utils/engine-log.js records the measured scheme.)
 *
 * Task 6 REVIEW (Important finding, superseding this suite's original
 * contract): `fromEnv` answers "did `ms` arrive as a direct numeric option",
 * not "does AMICUS_NO_OUTPUT_BACKSTOP_MS influence this window" — those
 * diverge on a Stage-1 retry (`run-retry.js :: retryStage1Losses`'s `escalatedBackstopMs`
 * doubles the resolved/direct value, and its `common` forwards it as a direct option), so a
 * retry-fired 600s backstop (the 300s default, doubled) is `fromEnv: false` while still genuinely
 * governed by the env var. The original version of these tests asserted the
 * ABSENCE of the variable NAME on the caller-set branch; the real
 * requirement was always the absence of a FALSE CLAIM that the window IS the
 * live env value. The tests below assert that instead: the caller-set branch
 * may (now does) name the var, but must never pair it with "(0 disables)" or
 * say "the AMICUS_NO_OUTPUT_BACKSTOP_MS window" — both of which mean "this
 * value tracks the env var live," true only on the fromEnv branch.
 *
 * These tests exercise `formatNoOutputBackstopReason` directly — a pure,
 * module-scope helper lifted out of the `noOutputBackstopReason` closure so
 * the string can be asserted on without driving the whole runHeadless poll
 * loop. The two firing sites (pre-send and per-poll) both still call the
 * original in-closure wrapper, which just forwards to this helper with the
 * window IN FORCE — the per-run `noOutputBackstopMs`, or
 * `extension.extendedToMs` after the one extension (#251 item 1, spec §5.1) —
 * plus the `backstopFromEnv` value, so proving the
 * helper's output also proves what those sites will emit. (The wiring itself
 * — that a real runHeadless call actually reaches each branch — is proven
 * separately below, by extending two of the existing end-to-end tests.)
 */
describe('formatNoOutputBackstopReason: reports only what the deadline observed, never a cause', () => {
  test('states only what was observed, with no cause claim — proof: fails if the removed guess ("likely"/"dead endpoint"/"not serving"/"accepted") is ever reintroduced, or if the required prefix/phrase is dropped', () => {
    const msg = formatNoOutputBackstopReason({ ms: 120000, fromEnv: true });
    expect(msg.startsWith('NO_OUTPUT_BACKSTOP:')).toBe(true); // models-probe.js:39 anchors on this exact prefix
    expect(msg).toMatch(/no output, reasoning, or tool calls/); // this file's own :115/:265 assert this phrase
    expect(msg).not.toMatch(/likely|dead endpoint|not serving|accepted/i);
  });

  test('fromEnv=true claims direct governance: names the var AND pairs it with "(0 disables)" — proof: fails if the from-env branch stops naming AMICUS_NO_OUTPUT_BACKSTOP_MS or drops the "(0 disables)" qualifier that marks this window as the live env value, breaking the documented remedy in troubleshooting.md', () => {
    const msg = formatNoOutputBackstopReason({ ms: 120000, fromEnv: true });
    expect(msg).toMatch(/AMICUS_NO_OUTPUT_BACKSTOP_MS/);
    expect(msg).toMatch(/\(0 disables\)/);
  });

  // ⚠️ NAME KEPT SHORT ON PURPOSE (PR #191 council A2). The narrative below used to
  // live IN the test name: ~1065 characters of mutant names, red-set counts and
  // review-round citations that ship in the npm tarball and print on every runner
  // line. A test name is user-facing output; this is not. Same rule the v4.8.0
  // changelog cut applied to maintainer prose — applied here to our own test.
  //
  // WHAT THIS ASSERTS: on a CALLER-SET window (`fromEnv: false`) the message still
  // names AMICUS_NO_OUTPUT_BACKSTOP_MS, but never phrases it as though the window
  // tracks the env var live. Driven here on the probe's fixed 30s.
  // WHY IT MATTERS: a Stage-1 retry's window IS derived from the env default
  // (doubled), so a message that stayed silent about the var on a caller-set window
  // would hide the one remedy that applies to a retry. That derivation is asserted
  // in tests/council/run-retry.test.js, NOT here.
  // ALSO GUARDS a regression to the literal "the AMICUS_NO_OUTPUT_BACKSTOP_MS
  // window" phrasing, or a reintroduced "(0 disables)" — either would falsely claim
  // this caller-set window tracks the env var live.
  test('fromEnv=false names the env var without claiming it governs a caller-set window', () => {
    const msg = formatNoOutputBackstopReason({ ms: 30000, fromEnv: false });
    expect(msg).toMatch(/AMICUS_NO_OUTPUT_BACKSTOP_MS/);
    expect(msg).not.toMatch(/\(0 disables\)/);
    expect(msg).not.toMatch(/the AMICUS_NO_OUTPUT_BACKSTOP_MS window/);
    expect(msg).toMatch(/30s/);
  });

  test('the seconds count derives from ms, not a hardcoded 120 — proof: fails if a future edit hardcodes "120s" instead of deriving from the ms argument, which would silently mis-report Task 5\'s doubled retry window (the real one is now 300s -> 600s since #135 C0 raised the default; the 240000 fixture below is illustrative and deliberately NOT the live default, which is what keeps this pin independent of it)', () => {
    const msg = formatNoOutputBackstopReason({ ms: 240000, fromEnv: true });
    expect(msg).toMatch(/240s/);
    expect(msg).not.toMatch(/\b120s\b/);
  });
});

/**
 * v4.9 W10 Task A (#133 piece 2) — the death report now QUOTES the engine.
 *
 * Task 6 stopped the message from guessing a cause. It did not make the
 * message say the true one, which was on disk the whole time: in #133 the
 * engine logged its real failure at the exact timestamp of every dead MCP
 * session, and nothing read it. Reporting silence while the cause sits
 * unread is a correct-but-SILENT degrade — the product principle rates that
 * as bad as a crash. src/utils/engine-log.js reads it; both firing sites
 * append it.
 *
 * TWO INVARIANTS, pinned here as a matched pair:
 *  1. ENRICHED — the excerpt lands AFTER the byte-stable `NO_OUTPUT_BACKSTOP:`
 *     prefix and after the whole of today's sentence, so
 *     src/sidecar/models-probe.js's prefix classification is untouched. These
 *     assert the FULL string equals today's + the suffix, not just a substring.
 *  2. CONTROL — on every miss path the message is BYTE-IDENTICAL to today's.
 *
 * The resolver's own rules (formats, bounds, correlation) are pinned in
 * tests/engine-log.test.js. These drive the REAL resolver through the REAL
 * runHeadless wiring over a synthetic fixture tree — this suite mocks `fs`, so
 * the fixture is built and read with `jest.requireActual('fs')`, injected via
 * the `_engineLog` seam (same shape of test-only option as `_env` above).
 * FIXTURES ARE SYNTHETIC: no line here came from any machine's engine log.
 */
describe('v4.9 W10 Task A: the NO_OUTPUT_BACKSTOP reason carries the engine\'s own error line', () => {
  const realFs = jest.requireActual('fs');
  const os = require('os');
  const path = require('path');
  const MADE = [];

  const ERROR_LINE = 'time=2026-08-25T18:55:32Z level=ERROR service=session '
    + 'session.id=ses_parent error="SQLiteError: no such column: fixture_seq"';
  const EXPECTED_EXCERPT = 'SQLiteError: no such column: fixture_seq';

  /** A synthetic data dir holding `opencode/log/<one file>`. */
  function fixtureDataDir(lines) {
    const dir = realFs.mkdtempSync(path.join(os.tmpdir(), 'amicus-w10-wiring-'));
    MADE.push(dir);
    const logDir = path.join(dir, 'opencode', 'log');
    realFs.mkdirSync(logDir, { recursive: true });
    realFs.writeFileSync(path.join(logDir, '2026-08-25T185532.log'), `${lines.join('\n')}\n`);
    return dir;
  }

  const engineLogOpts = (dataDir) => ({ dataDir, fs: realFs });

  afterAll(() => {
    for (const dir of MADE) {
      try { realFs.rmSync(dir, { recursive: true, force: true }); } catch (_e) { /* best effort */ }
    }
  });

  test('poll-loop firing site: the excerpt is appended after the whole of today\'s message', async () => {
    mockGetMessages.mockResolvedValue([]);
    const dataDir = fixtureDataDir([ERROR_LINE]);

    const result = await runHeadless(MODEL, 'sys', 'user', 'englogpoll1', '/proj', 60000, 'build',
      { ...OPTS, noOutputBackstopMs: 200, _engineLog: engineLogOpts(dataDir) });

    expect(result.error).toBe(
      `${formatNoOutputBackstopReason({ ms: 200, fromEnv: false })} — engine log: ${EXPECTED_EXCERPT}${IDLE_SUFFIX}`);
    // The prefix models-probe.js classifies on is still the first bytes.
    expect(result.error).toMatch(/^NO_OUTPUT_BACKSTOP:/);
    expect(statusFromResult(result)).toBe('error');
  }, 20000);

  test('#256: a key-management URL in the engine log excerpt is redacted before it reaches the death reason', async () => {
    // The engine log is the SECOND source of provider prose in a death reason
    // (the first is the assistant message's own error, redacted at its own seam
    // in headless.js). Run 35143585179 put an
    // openrouter.ai/workspaces/default/keys/<64 hex> URL — a key identifier
    // inside the owner's account — into a refusal message that reached an
    // uploaded run.json. FIXTURE IS SYNTHETIC: this id came from nowhere real.
    const id = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
    const dataDir = fixtureDataDir(['time=2026-08-25T18:55:32Z level=ERROR service=session '
      + `session.id=ses_parent error="402 insufficient credits, see https://openrouter.ai/workspaces/default/keys/${id}"`]);
    mockGetMessages.mockResolvedValue([]);

    const result = await runHeadless(MODEL, 'sys', 'user', 'englogredact1', '/proj', 60000, 'build',
      { ...OPTS, noOutputBackstopMs: 200, _engineLog: engineLogOpts(dataDir) });

    expect(result.error).not.toContain(id);
    expect(result.error).toContain('https://openrouter.ai/workspaces/default/keys/<redacted>');
    // Still the same reason, and still classified by its prefix.
    expect(result.error).toContain('402 insufficient credits');
    expect(result.error).toMatch(/^NO_OUTPUT_BACKSTOP:/);
  }, 20000);

  test('pre-send firing site: a prompt send that never resolves also carries the excerpt', async () => {
    // The #133 shape: the leg dies upstream of the poll loop entirely.
    mockSendPromptAsync.mockImplementation(() => new Promise(() => {}));
    mockGetMessages.mockResolvedValue([]);
    const dataDir = fixtureDataDir([ERROR_LINE]);

    const result = await runHeadless(MODEL, 'sys', 'user', 'englogsend1', '/proj', 60000, 'build',
      { ...OPTS, noOutputBackstopMs: 200, _engineLog: engineLogOpts(dataDir) });

    expect(mockGetMessages).not.toHaveBeenCalled(); // proves it was the pre-send site
    expect(result.error).toBe(
      `${formatNoOutputBackstopReason({ ms: 200, fromEnv: false })} — engine log: ${EXPECTED_EXCERPT}${IDLE_SUFFIX}`);
  }, 20000);

  test('control — no engine log dir: the message is byte-identical to today\'s', async () => {
    mockGetMessages.mockResolvedValue([]);
    const absent = path.join(os.tmpdir(), `amicus-w10-absent-${Date.now()}`);

    const result = await runHeadless(MODEL, 'sys', 'user', 'englogmiss1', '/proj', 60000, 'build',
      { ...OPTS, noOutputBackstopMs: 200, _engineLog: engineLogOpts(absent) });

    expect(result.error).toBe(`${formatNoOutputBackstopReason({ ms: 200, fromEnv: false })}${IDLE_SUFFIX}`);
    expect(result.error).not.toMatch(/engine log/);
  }, 20000);

  test('control — a log with no ERROR line for this session: byte-identical to today\'s', async () => {
    mockGetMessages.mockResolvedValue([]);
    const dataDir = fixtureDataDir([
      'time=2026-08-25T18:55:30Z level=INFO service=session session.id=ses_parent message="created"',
      'time=2026-08-25T18:55:32Z level=ERROR service=session session.id=ses_other error="not ours"',
    ]);

    const result = await runHeadless(MODEL, 'sys', 'user', 'englogmiss2', '/proj', 60000, 'build',
      { ...OPTS, noOutputBackstopMs: 200, _engineLog: engineLogOpts(dataDir) });

    expect(result.error).toBe(`${formatNoOutputBackstopReason({ ms: 200, fromEnv: false })}${IDLE_SUFFIX}`);
  }, 20000);

  test('a resolver that throws cannot break the death report — the leg still dies with today\'s message', async () => {
    mockGetMessages.mockResolvedValue([]);
    const boom = () => { throw new Error('fixture fs is down'); };

    const result = await runHeadless(MODEL, 'sys', 'user', 'englogboom1', '/proj', 60000, 'build',
      { ...OPTS,
        noOutputBackstopMs: 200,
        _engineLog: { dataDir: '/nope', fs: { existsSync: boom, readdirSync: boom, statSync: boom } } });

    expect(result.error).toBe(`${formatNoOutputBackstopReason({ ms: 200, fromEnv: false })}${IDLE_SUFFIX}`);
    expect(result.completed).toBe(false);
    expect(mockAbortSession).toHaveBeenCalledTimes(1);
  }, 20000);

  test('formatNoOutputBackstopReason without an excerpt is unchanged; with one, it appends', () => {
    const base = formatNoOutputBackstopReason({ ms: 200, fromEnv: true });
    expect(formatNoOutputBackstopReason({ ms: 200, fromEnv: true, engineLogExcerpt: null })).toBe(base);
    expect(formatNoOutputBackstopReason({ ms: 200, fromEnv: true, engineLogExcerpt: '' })).toBe(base);
    expect(formatNoOutputBackstopReason({ ms: 200, fromEnv: true, engineLogExcerpt: 'boom' }))
      .toBe(`${base} — engine log: boom`);
  });
});

/**
 * v4.9 W10 Task B (#133 piece 3) — the death report also names an ENGINE
 * VERSION SKEW when one was detected at session-create time.
 *
 * This is the #133 outage's literal shape: every MCP leg died behind one engine
 * version serving the server while a different one sat installed. Piece 2 makes
 * the leg quote the engine; piece 3 makes it say WHICH engines, at the failure
 * site, without the user running anything.
 *
 * The skew record is real module state — it lives in
 * src/utils/engine-skew-records.js since the round-2 extraction — driven here
 * through src/utils/engine-skew.js's public entry point (`noteSessionVersion`)
 * with the installed-version reader and the notice sink injected, so these pins
 * exercise the production path from "the server reported a version" all the way
 * to the rendered leg error, with no seam invented for the test. Reset before
 * AND after every case so no skew leaks into another suite's controls.
 *
 * SHAPES, pinned as a set:
 *  1. skew + excerpt  — the composite #133 message (both clauses, in order).
 *  2. skew, no excerpt — the skew clause is NOT gated on the log read
 *     succeeding (see the deviation note in the test).
 *  3. no skew         — byte-identical to Task A's output, enriched or not.
 *  4. ATTRIBUTION (round-1 review A3+B3) — the clause belongs to THIS leg's own
 *     server, now: another server's skew never rides along, a retracted one
 *     stops appearing, and this leg's own still lands.
 *
 * Named mutants, both measured against this suite:
 *  · SKEWBLIND — `noteSessionVersion`'s mismatch branch returns null. The full
 *    measured red set is recorded in tests/utils/engine-skew.test.js.
 *  · STICKYSKEW — the record degrades to ONE process-wide slot, written once
 *    and never retracted (the pre-round-1 behaviour): reds the two attribution
 *    tests here — "a skew observed on ANOTHER server is not stamped on this
 *    leg" and "a skew RETRACTED by a later matching session is not reported" —
 *    plus 22 in tests/utils/engine-skew.test.js (re-measured 2026-08-26 after
 *    the round-3 tests landed; the record read 5, then 20).
 *  · SDKSHAPE — round-3 review C1b: `serverKeyForClient` reads a renamed private
 *    SDK handle, so no client can be named. Reds ONE test here — "a skew
 *    observed on ANOTHER server is not stamped on this leg" — plus 16 in
 *    tests/utils/engine-skew.test.js. The retraction test survives because a
 *    retraction under one shared bucket still clears the record it reads.
 * The two no-skew controls stay GREEN under all of these by design: that is what
 * makes them controls.
 */
describe('v4.9 W10 Task B: the NO_OUTPUT_BACKSTOP reason names an engine version skew', () => {
  const realFs = jest.requireActual('fs');
  const os = require('os');
  const path = require('path');
  const skewMod = require('../src/utils/engine-skew');
  const MADE = [];

  const ERROR_LINE = 'time=2026-08-25T18:55:32Z level=ERROR service=session '
    + 'session.id=ses_parent error="SQLiteError: no such column: fixture_seq"';
  const EXPECTED_EXCERPT = 'SQLiteError: no such column: fixture_seq';
  const SKEW_SUFFIX = ' (engine skew: server 1.17.3 ≠ installed 1.18.15)';

  /** A synthetic data dir holding `opencode/log/<one file>`. FIXTURE ONLY. */
  function fixtureDataDir(lines) {
    const dir = realFs.mkdtempSync(path.join(os.tmpdir(), 'amicus-w10b-'));
    MADE.push(dir);
    const logDir = path.join(dir, 'opencode', 'log');
    realFs.mkdirSync(logDir, { recursive: true });
    realFs.writeFileSync(path.join(logDir, '2026-08-25T185532.log'), `${lines.join('\n')}\n`);
    return dir;
  }

  const engineLogOpts = (dataDir) => ({ dataDir, fs: realFs });

  /**
   * Put a real skew on the record, exactly as a skewed create would.
   *
   * `client` defaults to undefined — the same identity the leg's own client has
   * here, since `mockStartServer` hands runHeadless a bare `{}` with no SDK
   * transport on it. Pass a client to arm a DIFFERENT server's record.
   */
  function armSkew(client) {
    skewMod.noteSessionVersion('1.17.3', {
      readInstalledVersion: () => '1.18.15',
      client,
      notify: () => {}, // the notice itself is pinned in tests/utils/engine-skew.test.js
    });
  }

  /** A client that names its server, matching the measured SDK shape. */
  const clientAt = (baseUrl) => ({ _client: { getConfig: () => ({ baseUrl }) } });

  beforeEach(() => { skewMod._resetEngineSkew(); });
  afterEach(() => { skewMod._resetEngineSkew(); });

  afterAll(() => {
    for (const dir of MADE) {
      try { realFs.rmSync(dir, { recursive: true, force: true }); } catch (_e) { /* best effort */ }
    }
  });

  test('the #133 composite: the engine\'s line AND the two engine versions, in that order', async () => {
    mockGetMessages.mockResolvedValue([]);
    armSkew();
    const dataDir = fixtureDataDir([ERROR_LINE]);

    const result = await runHeadless(MODEL, 'sys', 'user', 'skewcomp1', '/proj', 60000, 'build',
      { ...OPTS, noOutputBackstopMs: 200, _engineLog: engineLogOpts(dataDir) });

    expect(result.error).toBe(
      `${formatNoOutputBackstopReason({ ms: 200, fromEnv: false })}`
      + ` — engine log: ${EXPECTED_EXCERPT}${SKEW_SUFFIX}${IDLE_SUFFIX}`);
    expect(result.error).toMatch(/^NO_OUTPUT_BACKSTOP:/); // models-probe.js's prefix is still first
    expect(statusFromResult(result)).toBe('error');
  }, 20000);

  test('a skew is reported even when the log read finds nothing', async () => {
    // DELIBERATE, and a deviation from the plan bullet's literal "when Piece 2's
    // backstop enrichment fires AND skew was detected": gating the skew clause
    // on a successful log read would make the RELIABLE signal (two version
    // strings both sides already published) depend on the UNRELIABLE one (a log
    // file that may be absent, rotated, or unreadable). In #133 the skew WAS the
    // answer; a user whose log dir is missing would get silence.
    mockGetMessages.mockResolvedValue([]);
    armSkew();
    const absent = path.join(os.tmpdir(), `amicus-w10b-absent-${Date.now()}`);

    const result = await runHeadless(MODEL, 'sys', 'user', 'skewnolog1', '/proj', 60000, 'build',
      { ...OPTS, noOutputBackstopMs: 200, _engineLog: engineLogOpts(absent) });

    expect(result.error).toBe(
      `${formatNoOutputBackstopReason({ ms: 200, fromEnv: false })}${SKEW_SUFFIX}${IDLE_SUFFIX}`);
    expect(result.error).not.toMatch(/engine log:/);
  }, 20000);

  test('pre-send firing site: the skew clause reaches the site that dies upstream of the poll loop', async () => {
    mockSendPromptAsync.mockImplementation(() => new Promise(() => {}));
    mockGetMessages.mockResolvedValue([]);
    armSkew();
    const dataDir = fixtureDataDir([ERROR_LINE]);

    const result = await runHeadless(MODEL, 'sys', 'user', 'skewsend1', '/proj', 60000, 'build',
      { ...OPTS, noOutputBackstopMs: 200, _engineLog: engineLogOpts(dataDir) });

    expect(mockGetMessages).not.toHaveBeenCalled(); // proves it was the pre-send site
    expect(result.error).toBe(
      `${formatNoOutputBackstopReason({ ms: 200, fromEnv: false })}`
      + ` — engine log: ${EXPECTED_EXCERPT}${SKEW_SUFFIX}${IDLE_SUFFIX}`);
  }, 20000);

  test('control — no skew on the record: the enriched message is byte-identical to Task A\'s', async () => {
    mockGetMessages.mockResolvedValue([]);
    const dataDir = fixtureDataDir([ERROR_LINE]);

    const result = await runHeadless(MODEL, 'sys', 'user', 'skewnone1', '/proj', 60000, 'build',
      { ...OPTS, noOutputBackstopMs: 200, _engineLog: engineLogOpts(dataDir) });

    expect(result.error).toBe(
      `${formatNoOutputBackstopReason({ ms: 200, fromEnv: false })} — engine log: ${EXPECTED_EXCERPT}${IDLE_SUFFIX}`);
    expect(result.error).not.toMatch(/engine skew/);
  }, 20000);

  test('control — a session whose server version MATCHES arms nothing', async () => {
    mockGetMessages.mockResolvedValue([]);
    skewMod.noteSessionVersion('1.18.15', {
      readInstalledVersion: () => '1.18.15', notify: () => {},
    });
    const absent = path.join(os.tmpdir(), `amicus-w10b-match-${Date.now()}`);

    const result = await runHeadless(MODEL, 'sys', 'user', 'skewmatch1', '/proj', 60000, 'build',
      { ...OPTS, noOutputBackstopMs: 200, _engineLog: engineLogOpts(absent) });

    expect(result.error).toBe(`${formatNoOutputBackstopReason({ ms: 200, fromEnv: false })}${IDLE_SUFFIX}`);
  }, 20000);

  /**
   * W10 round-1 review A3+B3 — the clause names THIS leg's server, now.
   *
   * The record used to be one process-wide slot written once, so the first skew
   * anyone observed was stamped on every later death report: another server's
   * legs wore it, and so did legs that died after the skew was fixed. A death
   * report that names the wrong cause is the guess this whole piece replaced.
   */
  test('a skew observed on ANOTHER server is not stamped on this leg', async () => {
    mockGetMessages.mockResolvedValue([]);
    armSkew(clientAt('http://127.0.0.1:9999')); // some other server, in this process
    const absent = path.join(os.tmpdir(), `amicus-w10b-other-${Date.now()}`);

    const result = await runHeadless(MODEL, 'sys', 'user', 'skewother1', '/proj', 60000, 'build',
      { ...OPTS, noOutputBackstopMs: 200, _engineLog: engineLogOpts(absent) });

    expect(result.error).toBe(`${formatNoOutputBackstopReason({ ms: 200, fromEnv: false })}${IDLE_SUFFIX}`);
    expect(result.error).not.toMatch(/engine skew/);
  }, 20000);

  test('THIS leg\'s own server\'s skew still reaches the report', async () => {
    // The positive twin of the test above: same mechanism, same run shape, only
    // the server identity differs — so the pair pins attribution, not silence.
    mockGetMessages.mockResolvedValue([]);
    const client = clientAt('http://127.0.0.1:9999');
    mockStartServer.mockResolvedValue({
      client, server: { url: 'http://127.0.0.1:9999', close: jest.fn() },
    });
    armSkew(client);
    const absent = path.join(os.tmpdir(), `amicus-w10b-own-${Date.now()}`);

    const result = await runHeadless(MODEL, 'sys', 'user', 'skewown1', '/proj', 60000, 'build',
      { ...OPTS, noOutputBackstopMs: 200, _engineLog: engineLogOpts(absent) });

    expect(result.error).toBe(
      `${formatNoOutputBackstopReason({ ms: 200, fromEnv: false })}${SKEW_SUFFIX}${IDLE_SUFFIX}`);
  }, 20000);

  test('a skew RETRACTED by a later matching session is not reported', async () => {
    mockGetMessages.mockResolvedValue([]);
    armSkew();
    skewMod.noteSessionVersion('1.18.15', { // the operator fixed it mid-process
      readInstalledVersion: () => '1.18.15', notify: () => {},
    });
    const absent = path.join(os.tmpdir(), `amicus-w10b-fixed-${Date.now()}`);

    const result = await runHeadless(MODEL, 'sys', 'user', 'skewfixed1', '/proj', 60000, 'build',
      { ...OPTS, noOutputBackstopMs: 200, _engineLog: engineLogOpts(absent) });

    expect(result.error).toBe(`${formatNoOutputBackstopReason({ ms: 200, fromEnv: false })}${IDLE_SUFFIX}`);
  }, 20000);

  test('formatNoOutputBackstopReason composes the two clauses independently', () => {
    const base = formatNoOutputBackstopReason({ ms: 200, fromEnv: true });
    const skew = { server: '1.17.3', installed: '1.18.15' };
    expect(formatNoOutputBackstopReason({ ms: 200, fromEnv: true, engineSkew: null })).toBe(base);
    expect(formatNoOutputBackstopReason({ ms: 200, fromEnv: true, engineSkew: skew }))
      .toBe(`${base}${SKEW_SUFFIX}`);
    expect(formatNoOutputBackstopReason({
      ms: 200, fromEnv: true, engineLogExcerpt: 'boom', engineSkew: skew,
    })).toBe(`${base} — engine log: boom${SKEW_SUFFIX}`);
  });
});

/**
 * v4.9 W13 Task A — the TTFT probe (spec: phasing memo §3 C2 / v4.8 spec §8-C;
 * ruling R12 "probe first, derive later").
 *
 * runHeadless records `ttftMs` = milliseconds from the leg ASKING for output to
 * the first poll where the backstop's own predicate is true. Two properties are
 * pinned here, and they are the whole design:
 *
 *  1. ONE DEFINITION, NOT A TWIN. The probe reads the very same
 *     `substantiveActivity` const that `noOutputBackstop.tick()` is called with
 *     on the next line — not `progressed`, which is the broader stall/idle
 *     predicate and INCLUDES messageActivity/newAssistant. The placeholder case
 *     below is the discriminator: OpenCode mints an empty assistant message on
 *     prompt ACCEPTANCE, so `progressed` goes true there while nothing was
 *     served. A probe keyed on `progressed` would report a time-to-first-token
 *     for a leg that never produced a token — precisely the accepted-but-not-
 *     serving lie the amendment-2 narrowing of `substantiveActivity` removed
 *     from the backstop itself (the "amendment 2:" describe block in this file).
 *     ⚠️ PR #207 round 5 (B3) read this as a rotted direction word and asked for
 *     a re-anchor. MEASURED at the reviewed commit: the direction was already
 *     right — the amendment-2 block sits above this one, and the placeholder
 *     DISCRIMINATOR it forward-references sits below. Re-anchored by NAME
 *     anyway, here and at the stamp in headless.js, because a positional
 *     pointer is the one thing in this comment that a later hoist can falsify.
 *
 *  2. EMIT-WHEN-SET. No measurement ⇒ no key. Never 0, never null. `0` is a
 *     legitimate measurement (first substantive tick inside the first poll), so
 *     the absence had to be spelled as a missing key rather than a falsy value.
 *
 * The clock ORIGIN is shared with the backstop by construction — both read the
 * one `outputClockStartedAt` captured immediately before the prompt send — so
 * the two can never disagree about when the leg's wait began.
 *
 * ⚠️ PROBE ONLY. Nothing derives from this number: no backstop change, no
 * threshold, no per-model window. That is R12, and it is stated in the module
 * comment beside the measure.
 *
 * ⚠️ RESIDUAL CENSORING, recorded so any derivation, if ever built, does not read
 * the data wrong. The four completion gates (`fold-marker`,
 * boundary-provider-error, error-with-no-output, `sdk-idle`) used to `break`
 * EARLIER in the poll body than the activity block, so a leg whose first output
 * and whose completion landed in the same poll carried no ttft — the fast legs,
 * i.e. a LEFT-truncated sample, not a random one. PR #203 round 1 (A1+B1) closed
 * that by hoisting the whole activity block above the gates; the two pins live
 * in "the TTFT probe survives a terminal first poll" below.
 *
 * What remains unmeasurable, and therefore what an absent `ttftMs` can still
 * mean besides "this leg served nothing": an externally ABORTED leg (the
 * metadata check breaks above `getMessages`), a POLL-FAILURE bail, `--timeout`
 * expiry during the final sleep, and the pre-send backstop path that skips the
 * poll loop entirely. Every one of those ends the leg without a poll observing
 * what may already have been served. Absence is therefore still not a
 * silent-seat signal. And every recorded value is QUANTIZED UPWARD — stamped at
 * poll time, not token time — so it is an upper bound carrying up to one
 * `pollIntervalMs` of slack.
 *
 * FIVE named mutants. All red sets below were RE-MEASURED 2026-08-26 against the
 * PR #207 round-4 tree at ONE shared focused scope — 8 suites / 330 tests: this
 * file plus tests/alias-shadow.test.js, tests/sidecar/fanout.test.js,
 * tests/council/run-stats-entry.test.js,
 * tests/council/runstats-byte-order.test.js,
 * tests/scripts/council-review-workflow.test.js,
 * tests/sidecar/models-command.test.js, tests/cli-council-run.test.js.
 * (The scope was 7 suites / 273 tests before round 3 and 8 / 323 at round 3;
 * round 4 grew it to 330 with alias-shadow fixtures only. The TOTALS are not
 * comparable; every per-mutant set below is, each is marked, and all five were
 * re-run at 330 — every one UNCHANGED.)
 *
 * TTFTDROP — comment out the measure line in src/headless.js's poll loop
 *   (`if (ttftMs === null && substantiveActivity) { ... }`) so the probe never
 *   records. RED: 5 tests / 1 suite, all in this file — "records the elapsed
 *   time to the FIRST substantive tick, not the leg's duration" · "reasoning
 *   alone is a first token…" · "a leg that measured a first token and THEN
 *   exploded keeps the measurement" · both "…survives a terminal first poll"
 *   pins. (It was 2 before round 1 added the A1/A2 pins; RE-MEASURED at round 3:
 *   unchanged.)
 *   The four absence tests stay GREEN under it BY DESIGN: absence is what the
 *   mutant produces everywhere, so they are controls, not pins. Round 3's CLOCK
 *   SKEW pin joins them for the same reason — it too asserts absence. The carry
 *   pins in tests/sidecar/fanout.test.js and tests/council/run-stats-entry.test.js
 *   stay green too — they take a leg document as input and never run headless.
 *   Do not "fix" any of them to red.
 *
 * PROGRESSEDTWIN — swap the measure's predicate from `substantiveActivity` to
 *   `progressed`, i.e. the twin this design exists to avoid. RED: 1 test /
 *   1 suite:
 *     tests/no-output-backstop-wiring.test.js — "DISCRIMINATOR: the empty
 *       assistant placeholder moves `progressed` but stamps no ttft"
 *   ONE test carries that whole property. It is the only fixture in the repo
 *   where the two predicates disagree, so do not thin it.
 *
 * GATECENSOR (PR #203 A1/B1) — move the measure line back BELOW the four
 *   completion gates, to its pre-round-1 home just above the backstop tick.
 *   RED: 2 tests / 1 suite, both in "…survives a terminal first poll" —
 *   "sdk-idle in the very poll that first sees output still stamps ttftMs" ·
 *   "a fold marker in the very poll that first sees output still stamps
 *   ttftMs". The absence control in that same describe stays green in BOTH
 *   directions, which is what proves the hoist did not start inventing values.
 *   RE-MEASURED at round 3: unchanged — the CLOCK SKEW pin does not join it,
 *   because the mutant also produces absence for that fixture.
 *
 * TTFTSCOPE (PR #203 A2) — delete the emit-when-set spread from runHeadless's
 *   catch-all return, the observable half of declaring `ttftMs` inside the try.
 *   RED: 1 test / 1 suite (RE-MEASURED at round 3: unchanged) — "a leg that
 *   measured a first token and THEN exploded keeps the measurement". Its sibling
 *   "the outer-exception return carries no ttftMs key either" stays green: that
 *   is the control saying the fix did not turn absence into a fabricated 0.
 *
 * GATESPLIT:headless (PR #207 round 3, B3) — revert all three of runHeadless's
 *   emit gates from the shared `isMeasuredTtft` to a bare type test. RED: 2
 *   tests / 2 suites — "CLOCK SKEW: a backward jump measures a negative delta,
 *   which is DROPPED, not clamped" (this file) and "the four importable gates
 *   import it" (tests/council/run-stats-entry.test.js, which owns the
 *   cross-surface roster). The other three GATESPLIT variants, one per remaining
 *   gate, are recorded in that same file.
 */
describe('v4.9 W13 Task A: the TTFT probe', () => {
  test('records the elapsed time to the FIRST substantive tick, not the leg\'s duration', async () => {
    // Nothing for the first 150 ms of polling, then text — so any honest
    // measurement is >= 150 ms, while a measurement taken at leg END would be
    // ~2000 ms (the --timeout). `stableIdlePolls` is set absurdly high so the
    // leg cannot complete early and collapse that gap.
    const DELAY_MS = 150;
    // #251 item 1: this leg must reach its --timeout, so the session must NOT be
    // idle — the SDK idle gate completes a leg the instant it has output, and the
    // suite default flipped to `idle` when the backstop decision arrived. Nothing
    // about the backstop is exercised here (its window is 60 s, the leg 2 s), so
    // `busy` restores exactly the pre-#251 fixture: a leg that runs to its cap.
    mockGetSessionStatus.mockResolvedValue({ type: 'busy' });
    let firstPollAt = null;
    mockGetMessages.mockImplementation(async () => {
      if (firstPollAt === null) { firstPollAt = Date.now(); }
      if (Date.now() - firstPollAt < DELAY_MS) { return []; }
      return [{
        info: { role: 'assistant', id: 'm1', time: { created: 1 } },
        parts: [{ id: 't1', type: 'text', text: 'hello' }],
      }];
    });

    const result = await runHeadless(MODEL, 'sys', 'user', 'ttftmeasure1', '/proj', 2000, 'build',
      { ...OPTS, stableIdlePolls: 1000000, noOutputBackstopMs: 60000 });

    expect(result.timedOut).toBe(true); // the leg really did run to its --timeout
    expect(typeof result.ttftMs).toBe('number');
    expect(result.ttftMs).toBeGreaterThanOrEqual(DELAY_MS);
    expect(result.ttftMs).toBeLessThan(900); // nowhere near the 2000 ms leg duration
  }, 20000);

  test('reasoning alone is a first token — the probe tracks the whole substantive predicate, not just text growth', async () => {
    // Same fixture as "one reasoning delta disarms it" above: reasoning growth
    // is substantive activity, so it both disarms the backstop AND stamps ttft.
    mockGetMessages.mockResolvedValue([{
      info: { role: 'assistant', id: 'm1', time: { created: 1 } },
      parts: [{ id: 'r1', type: 'reasoning', text: 'thinking' }],
    }]);

    const result = await runHeadless(MODEL, 'sys', 'user', 'ttftreason1', '/proj', 1500, 'build',
      { ...OPTS, noOutputBackstopMs: 200 });

    expect(String(result.error || '')).not.toMatch(/NO_OUTPUT_BACKSTOP/);
    expect(typeof result.ttftMs).toBe('number');
    expect(result.ttftMs).toBeGreaterThanOrEqual(0);
  }, 20000);

  test('ABSENCE: a leg that never produces anything carries NO ttftMs key', async () => {
    mockGetMessages.mockResolvedValue([]);

    const result = await runHeadless(MODEL, 'sys', 'user', 'ttftnone1', '/proj', 60000, 'build',
      { ...OPTS, noOutputBackstopMs: 200 });

    expect(result.error).toMatch(/^NO_OUTPUT_BACKSTOP:/);
    expect('ttftMs' in result).toBe(false);
  }, 20000);

  test('DISCRIMINATOR: the empty assistant placeholder moves `progressed` but stamps no ttft', async () => {
    // messageActivity + newAssistant fire once for OpenCode's acceptance
    // placeholder; outputGrew/toolActivity/resultActivity/reasoningActivity/
    // settleActivity never do. A probe keyed on `progressed` goes GREEN-and-
    // WRONG here by reporting a first-token time for a leg served nothing.
    mockGetMessages.mockResolvedValue([{
      info: { role: 'assistant', id: 'placeholder1', time: { created: 1 } },
      parts: [],
    }]);

    const result = await runHeadless(MODEL, 'sys', 'user', 'ttftplaceholder1', '/proj', 60000, 'build',
      { ...OPTS, noOutputBackstopMs: 200 });

    expect(result.error).toMatch(/^NO_OUTPUT_BACKSTOP:/);
    expect('ttftMs' in result).toBe(false);
  }, 20000);

  test('ABSENCE: the outer-exception return carries no ttftMs key either', async () => {
    // An exception BEFORE any poll ran leaves the probe unset, so the catch-all
    // return omits the key — emit-when-set, exactly like every other hop.
    // (Contrast `opencodeSessionId`, which run.schema.json REQUIRES to be
    // present as string|null and is therefore coerced there — see #133 P1.)
    mockSendPromptAsync.mockRejectedValue(new Error('Network error'));

    const result = await runHeadless(MODEL, 'sys', 'user', 'ttftboom1', '/proj', 2000, 'build',
      { ...OPTS, noOutputBackstopMs: 60000 });

    expect(String(result.error)).toContain('Network error');
    expect('ttftMs' in result).toBe(false);
  }, 20000);

  /**
   * PR #203 council round 1, finding A2 — the measurement must SURVIVE an
   * exception taken after it was made.
   *
   * `ttftMs` used to be declared inside runHeadless's inner try, so it was not
   * even in scope at the catch-all return: a leg that streamed real output and
   * then exploded threw its own measurement away. The declaration now sits
   * beside `sessionId`/`watchdog`, outside that try, and the catch-all return
   * carries it emit-when-set like the two sibling returns.
   *
   * The throw seam is the post-loop 'Tool calls summary' log (the post-loop
   * server.close() used to be the seam until the audit-hangs fix guarded it, so
   * a close failure no longer discards the result): the leg polls, streams
   * 'hello' plus one settled tool call, its message finalizes so it completes on
   * the stable-finished path, and only then does the log throw into the outer
   * catch.
   */
  test('a leg that measured a first token and THEN exploded keeps the measurement', async () => {
    mockGetMessages.mockResolvedValue([{
      info: { role: 'assistant', id: 'm1', time: { created: 1, completed: 2 } },
      parts: [
        { id: 't1', type: 'text', text: 'hello' },
        { id: 'tc1', type: 'tool', tool: 'read', state: { status: 'completed', input: {} } },
      ],
    }]);
    mockLogger.info.mockImplementation((msg) => {
      if (msg === 'Tool calls summary') { throw new Error('summary exploded'); }
    });

    let result;
    try {
      result = await runHeadless(MODEL, 'sys', 'user', 'ttftboom2', '/proj', 2000, 'build',
        { ...OPTS, noOutputBackstopMs: 60000 });
    } finally { mockLogger.info.mockImplementation(() => {}); }

    expect(String(result.error)).toContain('summary exploded'); // the catch-all return, not a sibling
    expect(typeof result.ttftMs).toBe('number');
    expect(result.ttftMs).toBeGreaterThanOrEqual(0);
    expect(result.ttftMs).toBeLessThan(2000);
  }, 20000);
});

/**
 * PR #203 council round 1, findings A1 + B1 — THE LEFT-CENSORING PAIR.
 *
 * The probe used to live in the middle of the poll body, BELOW four completion
 * gates that `break`. A leg whose first substantive output and whose completion
 * landed in the SAME poll therefore carried no measurement at all — and those
 * are exactly the fast legs a time-to-first-token distribution is most sensitive
 * to, so the censoring was not random: it truncated the LEFT tail, biasing any
 * estimate drawn from that distribution upward.
 *
 * The fix is structural rather than a second probe site: the whole per-poll
 * activity block (the five deltas, `progressed`, `substantiveActivity` and the
 * one-shot stamp) is hoisted ABOVE the gates. Every gate that can end a poll now
 * runs after the poll's activity has been read, so there is still exactly ONE
 * definition of the predicate and exactly ONE stamp site — a second probe
 * beside each gate is precisely the twin the design forbids.
 *
 * Both fixtures below are the terminal-poll shape: the FIRST poll that returns
 * any output is also the poll that completes the leg.
 */
describe('v4.9 W13 Task A: the TTFT probe survives a terminal first poll (PR #203 A1/B1)', () => {
  test('sdk-idle in the very poll that first sees output still stamps ttftMs', async () => {
    // The SDK idle gate (headless.js, "Authoritative idle signal") is reached
    // only once `mirror.output.length > 0` — i.e. the first poll carrying
    // output can be the poll that ends the leg, and it breaks before the
    // activity block used to run.
    mockGetSessionStatus.mockResolvedValue({ type: 'idle' });
    mockGetMessages.mockResolvedValue([{
      info: { role: 'assistant', id: 'm1', time: { created: 1 } },
      parts: [{ id: 't1', type: 'text', text: 'the whole answer, first poll' }],
    }]);

    const result = await runHeadless(MODEL, 'sys', 'user', 'ttftidle1', '/proj', 5000, 'build',
      { ...OPTS, noOutputBackstopMs: 60000 });

    expect(result.completed).toBe(true);
    expect(typeof result.ttftMs).toBe('number');
    expect(result.ttftMs).toBeGreaterThanOrEqual(0);
    expect(result.ttftMs).toBeLessThan(5000);
  }, 20000);

  test('a fold marker in the very poll that first sees output still stamps ttftMs', async () => {
    // The fold-marker gate is the FIRST gate in the poll body — the earliest
    // possible break, and the one a well-behaved fast model actually takes.
    const NONCE = 'ttftfold9';
    mockGetMessages.mockResolvedValue([{
      info: { role: 'assistant', id: 'm1', time: { created: 1 } },
      parts: [{ id: 't1', type: 'text', text: `done\n[SIDECAR_FOLD:${NONCE}]` }],
    }]);

    const result = await runHeadless(MODEL, 'sys', 'user', 'ttftfold1', '/proj', 5000, 'build',
      { ...OPTS, nonce: NONCE, noOutputBackstopMs: 60000 });

    expect(result.completed).toBe(true);
    expect(typeof result.ttftMs).toBe('number');
    expect(result.ttftMs).toBeGreaterThanOrEqual(0);
    expect(result.ttftMs).toBeLessThan(5000);
  }, 20000);

  /**
   * PR #207 council round 3, B3 — THE PROBE SIDE OF THE HONESTY PREDICATE.
   *
   * The measurement is `Date.now() - outputClockStartedAt`, so it is only as
   * monotonic as the wall clock. A backward jump between the clock origin and
   * the first substantive poll — NTP correction, a VM resuming from suspend,
   * a manual clock set — measures a NEGATIVE time to first token.
   *
   * RULING (recorded at the probe in src/headless.js): DROP, do not clamp. The
   * schema says `minimum 0`, and clamping a −5 s artifact to `0` would publish
   * "first token inside the first poll" — the single most consequential value in
   * the TTFT distribution — for a leg that measured
   * nothing of the kind. Emit-when-VALID is the same discipline as
   * emit-when-set: absence already means "no honest measurement", and a skewed
   * delta is exactly that.
   *
   * The stamp itself is deliberately left one-shot and unguarded: re-arming
   * after a skewed reading would let a LATER poll stamp a delta against the same
   * displaced origin — a bigger number, equally wrong, and no longer even the
   * first token. One decision point (the gate) beats two.
   *
   * CONTROL: the fixture is the fold-marker fixture from the pin directly above,
   * which stamps a real number under an undisturbed clock. The only difference
   * here is the skew.
   */
  test('CLOCK SKEW: a backward jump measures a negative delta, which is DROPPED, not clamped', async () => {
    const NONCE = 'ttftskew9';
    const realNow = Date.now;
    let skewMs = 0;
    const nowSpy = jest.spyOn(Date, 'now').mockImplementation(() => realNow.call(Date) + skewMs);
    try {
      mockGetMessages.mockImplementation(async () => {
        skewMs = -5000; // the wall clock jumps back BEFORE this poll's activity is read
        return [{
          info: { role: 'assistant', id: 'm1', time: { created: 1 } },
          parts: [{ id: 't1', type: 'text', text: `done\n[SIDECAR_FOLD:${NONCE}]` }],
        }];
      });

      const result = await runHeadless(MODEL, 'sys', 'user', 'ttftskew1', '/proj', 60000, 'build',
        { ...OPTS, nonce: NONCE, noOutputBackstopMs: 60000 });

      expect(result.completed).toBe(true); // the leg itself is unharmed
      expect('ttftMs' in result).toBe(false);
    } finally { nowSpy.mockRestore(); }
  }, 20000);

  // The absence contract is UNCHANGED by the hoist: a gate that breaks with no
  // substantive activity must still leave the key off. Without this control the
  // hoist could have been "fixed" by stamping unconditionally at each gate.
  test('ABSENCE CONTROL: a gate that breaks with nothing served still stamps nothing', async () => {
    // The boundary-provider-error gate: it fires with `!mirror.output`, so no
    // substantive tick ever happened and no measurement may be invented.
    mockSendPromptAsync.mockResolvedValue({ providerError: 'HTTP 402 no credits' });
    mockGetMessages.mockResolvedValue([]);

    const result = await runHeadless(MODEL, 'sys', 'user', 'ttftboundary1', '/proj', 5000, 'build',
      { ...OPTS, noOutputBackstopMs: 60000 });

    expect(String(result.error)).toContain('402');
    expect('ttftMs' in result).toBe(false);
  }, 20000);
});

/**
 * #202 — the SESSION-STATUS clause. `headless.js` asks the engine for status only
 * inside `if (mirror.output.length > 0)`, so the leg that most needs diagnosing —
 * the one that produced nothing — is the only one that never asks. These pins
 * drive the real poll loop with `getMessages` returning `[]` forever, which is
 * exactly that leg.
 */
describe('#202 — a zero-output death names the engine session status', () => {
  const base = (ms = 200) => formatNoOutputBackstopReason({ ms, fromEnv: false });
  // #251 item 1: `timeoutMs` is a PARAMETER now, defaulted to the value every test
  // here already used, so only the pin that needs the at-cap geometry (S-W2) moves.
  const run = (taskId, opts = {}, timeoutMs = 60000) => runHeadless(
    MODEL, 'sys', 'user', taskId, '/proj', timeoutMs, 'build',
    { ...OPTS, noOutputBackstopMs: 200, statusProbeMs: 50, ...opts });

  test('S-W1 the leg that never satisfies the output gate STILL asks', async () => {
    mockGetMessages.mockResolvedValue([]);
    const result = await run('sstatus1');
    expect(mockGetSessionStatus).toHaveBeenCalled();
    // #251 item 1: the suite default is `idle` — the status this pin is about is
    // whichever one the leg ASKED for and reported, not `busy` in particular.
    expect(result.error).toBe(`${base()} (session: idle)`);
  }, 20000);

  test('S-W2 a retry status carries the upstream cause into the death report', async () => {
    // #251 item 1: the SUBJECT here is the upstream cause a `retry` carries into the
    // report, so the fixture must stay `retry` — and a retry is one of the two arms
    // that now buy a leg another window. The at-cap geometry (window 950 ms against a
    // 1 s leg cap) keeps this a KILL at its own window, which is what this pin has
    // always measured; the fourth clause then says why it was not extended.
    mockGetMessages.mockResolvedValue([]);
    mockGetSessionStatus.mockResolvedValue({
      type: 'retry', attempt: 2, message: 'Provider returned error 429' });
    const result = await run('sstatus2', { noOutputBackstopMs: 950 }, 1000);
    expect(result.error).toBe(`${base(950)} (session: retry attempt 2 — Provider returned error 429)`
      + ' — not extended: the window is already at its clamp below the leg cap');
  }, 20000);

  test('S-W3 idle-with-nothing-produced is reported — the engine-side signature', async () => {
    mockGetMessages.mockResolvedValue([]);
    mockGetSessionStatus.mockResolvedValue({ type: 'idle' });
    const result = await run('sstatus3');
    expect(result.error).toBe(`${base()} (session: idle)`);
  }, 20000);

  test('S-W4 a REJECTING status probe cannot replace the failure reason with a stack', async () => {
    mockGetMessages.mockResolvedValue([]);
    mockGetSessionStatus.mockRejectedValue(new Error('connection refused'));
    const result = await run('sstatus4');
    // #251 item 3: the reason is still the mechanism's own, with the probe's
    // failure APPENDED — not a stack, and not silence.
    expect(result.error).toBe(`${base()} (session: unknown — probe failed: connection refused)`);
    expect(result.error).toMatch(/^NO_OUTPUT_BACKSTOP:/);
  }, 20000);

  test('S-W5 a HANGING status probe cannot hang the death report', async () => {
    mockGetMessages.mockResolvedValue([]);
    mockGetSessionStatus.mockImplementation(() => new Promise(() => {}));
    const result = await run('sstatus5');
    // Bounded, and the bound is NAMED: the 50 ms here is the injected
    // statusProbeMs, STATUS_PROBE_MS (5000) in the field. #251 item 3 — a
    // timeout is the single most likely of the three and used to be invisible.
    expect(result.error).toBe(`${base()} (session: unknown — probe failed: `
      + 'getSessionStatus(death-report) timed out after 50ms)');
  }, 20000);

  test('S-W9 statusProbeMs 0 DISABLES the probe (#219 r2, deepseek)', async () => {
    // `options.statusProbeMs || STATUS_PROBE_MS` meant a caller could not pass 0,
    // inconsistent with this codebase's documented 0-disables convention
    // (usageSettlePolls, AMICUS_NO_OUTPUT_BACKSTOP_MS). And 0 could not simply be
    // forwarded: withTimeout treats `ms <= 0` as NO timeout, so an honest-looking
    // 0 would have made the probe UNBOUNDED on a leg already known to be dying —
    // the opposite of disabling it. 0 therefore skips the probe outright.
    mockGetMessages.mockResolvedValue([]);
    mockGetSessionStatus.mockClear();
    const result = await run('sstatus9', { statusProbeMs: 0 });
    expect(mockGetSessionStatus).not.toHaveBeenCalled();
    // #251 item 3: still no call — but the report now says the probe was
    // SKIPPED rather than leaving a reader to guess between "disabled" and
    // "asked and heard nothing".
    expect(result.error).toBe(`${base()} (session: unknown — probe skipped: no window)`);
  }, 20000);

  test('S-W8 a probe that fails LEAVES A TRACE — silence is not the same as no status', async () => {
    // deepseek (minor) on PR #219: a probe that times out or errors returns null,
    // which renders '' — byte-identical to a leg whose engine reported nothing.
    // That is correct for the death REPORT (absence keeps its one meaning) but it
    // means the probe can silently revert to pre-#202 behaviour on a loaded
    // engine with nothing anywhere saying so. The engine log is where that
    // belongs: it costs the report nothing and makes the degradation diagnosable.
    mockGetMessages.mockResolvedValue([]);
    mockGetSessionStatus.mockRejectedValue(new Error('connection refused'));
    const result = await run('sstatus8');
    // #251 item 3 keeps the debug line AND puts the same fact in the artifact:
    // ten kills on PR #254 proved the log alone is not a witness CI ever reads.
    expect(result.error).toContain('probe failed: connection refused');
    const logged = [...mockLogger.debug.mock.calls, ...mockLogger.warn.mock.calls]
      .some((c) => JSON.stringify(c).includes('connection refused'));
    expect(logged).toBe(true);
  }, 20000);

  test('S-W10 an engine that answers with NO status is not reported as a failed probe', async () => {
    // `getSessionStatus` returns `result.data || {}` (opencode-client.js) — so
    // `{}` is a real wire shape, and it is a DIFFERENT fact from a probe that
    // threw. Both used to render as the same silence.
    mockGetMessages.mockResolvedValue([]);
    mockGetSessionStatus.mockResolvedValue({});
    const result = await run('sstatus10');
    expect(result.error).toBe(
      `${base()} (session: unknown — probe no-status: the engine returned an empty status)`);
  }, 20000);

  /**
   * Council #263 round 1, B2 [major] + D2 [minor] + A2 [minor] — the residual
   * silences and the one fixed detail.
   *
   * B2: a `type` that IS a string but renders to nothing ('', whitespace, a
   * control char) passed every guard and then rendered '' — the exact silence
   * this PR exists to remove, reachable again through a different door.
   * D2: the unwrap took the top level whenever `raw.type` was ANY string, where
   * the poll loop takes it only on a TRUTHY `.type`. So a real keyed answer
   * hiding behind an empty top-level `type` was dropped on the floor.
   * A2: "the engine returned no status" was one sentence for two different wire
   * shapes, and they point at different things.
   */
  test('S-W13 an EMPTY string type is unrenderable, and says so', async () => {
    mockGetMessages.mockResolvedValue([]);
    mockGetSessionStatus.mockResolvedValue({ type: '' });
    const result = await run('sstatus13');
    expect(result.error).toBe(`${base()} (session: unknown — probe no-status: `
      + 'the engine returned an unrenderable status type)');
  }, 20000);

  test('S-W14 a whitespace/control-char type is the same fact', async () => {
    mockGetMessages.mockResolvedValue([]);
    mockGetSessionStatus.mockResolvedValue({ type: ' 	  ' });
    const result = await run('sstatus14');
    expect(result.error).toBe(`${base()} (session: unknown — probe no-status: `
      + 'the engine returned an unrenderable status type)');
  }, 20000);

  test('S-W15 an empty top-level type no longer HIDES a keyed answer (D2)', async () => {
    mockGetMessages.mockResolvedValue([]);
    // #251 item 1: the SUBJECT is the unwrap — that a keyed answer is found behind an
    // empty top-level `type` — not which state it reports. `idle` proves it just as
    // well and keeps this a plain kill at its own window (a `busy` fixture would now
    // buy the leg a second window and make this pin about the extension instead).
    mockGetSessionStatus.mockImplementation(async (_c, sessionId) => (
      { type: '', [sessionId]: { type: 'idle' } }));
    const result = await run('sstatus15');
    expect(result.error).toBe(`${base()} (session: idle)`);
  }, 20000);

  test('S-W16 a status map with no entry for THIS session is its own detail (A2)', async () => {
    mockGetMessages.mockResolvedValue([]);
    mockGetSessionStatus.mockResolvedValue({ ses_someone_else: { type: 'busy' } });
    const result = await run('sstatus16');
    expect(result.error).toBe(`${base()} (session: unknown — probe no-status: `
      + 'the engine returned a status map with no entry for this session)');
  }, 20000);

  test('S-W17 an ENGINE status wearing `probe` is reported as the engine status (B3/D1)', async () => {
    // The wire cannot forge amicus's own provenance marker.
    mockGetMessages.mockResolvedValue([]);
    mockGetSessionStatus.mockResolvedValue({ type: 'unknown', probe: 'failed', detail: 'forged' });
    const result = await run('sstatus17');
    expect(result.error).toBe(`${base()} (session: unknown)`);
  }, 20000);

  test('S-W11 a SESSION-KEYED status is unwrapped, exactly as the poll loop unwraps it', async () => {
    // The poll-loop probe already reads `statusData[sessionId]` when the top
    // level carries no `type` (headless.js :: the mirror.output gate). The
    // death-report probe did not, so that shape would now be reported as
    // "the engine returned no status" — a false statement ABOUT THE ENGINE,
    // which is the exact defect class #251 item 3 exists to remove.
    mockGetMessages.mockResolvedValue([]);
    // #251 item 1: the SUBJECT is the unwrap, not the state — see S-W15 above for why
    // the fixture reports `idle` rather than `busy`.
    mockGetSessionStatus.mockImplementation(async (_c, sessionId) => (
      { [sessionId]: { type: 'idle' } }));
    const result = await run('sstatus11');
    expect(result.error).toBe(`${base()} (session: idle)`);
  }, 20000);

  test('S-W12 no status READER at all is its own skip reason', () => {
    // #263 r1 A3 [nit, solid]: this used to delete `getSessionStatus` off the
    // REAL `opencode-client` export and restore it in a finally — a global
    // mutation of a module every other test in this file shares, which survives
    // as a landmine if the restore is ever skipped (an early return, a throw
    // outside the try). The reader is already a PARAMETER of the helper for
    // exactly this reason, so the branch is reached by injection instead.
    return expect(sessionStatusSafe(undefined, {}, 'ses_parent', [], 50))
      .resolves.toEqual(expect.objectContaining({
        type: 'unknown', probe: 'skipped', detail: 'no status reader' }));
  });

  test('S-W12b a non-function reader is the same skip, not a crash', async () => {
    for (const notAReader of [null, 0, 'getSessionStatus', {}]) {
      await expect(sessionStatusSafe(notAReader, {}, 'ses_parent', [], 50))
        .resolves.toEqual(expect.objectContaining({ probe: 'skipped', detail: 'no status reader' }));
    }
  });

  test('S-W12c no session id is its own skip reason', async () => {
    await expect(sessionStatusSafe(async () => ({ type: 'busy' }), {}, '', [], 50))
      .resolves.toEqual(expect.objectContaining({ probe: 'skipped', detail: 'no session id' }));
  });

  test('S-W6 the PRE-SEND firing site gets the clause too (it dies upstream of the poll loop)', async () => {
    mockSendPromptAsync.mockImplementation(() => new Promise(() => {}));
    mockGetMessages.mockResolvedValue([]);
    mockGetSessionStatus.mockResolvedValue({ type: 'retry', attempt: 1, message: 'upstream 503' });
    const result = await run('sstatus6');
    expect(result.error).toBe(`${base()} (session: retry attempt 1 — upstream 503)`);
  }, 20000);

  test('S-W7 models-probe\'s classification prefix survives the new clause', async () => {
    mockGetMessages.mockResolvedValue([]);
    const result = await run('sstatus7');
    expect(/^NO_OUTPUT_BACKSTOP:/.test(result.error)).toBe(true);
  }, 20000);
});

describe('#251 item 1: the backstop consults the session before the kill', () => {
  // Geometry (plan R-P6): window 1000 ms, leg cap 60 s → extendWindowMs = 2000 ms.
  const GEO = { ...OPTS, noOutputBackstopMs: 1000 };
  const run = (taskId, opts = {}, timeoutMs = 60000) =>
    runHeadless(MODEL, 'sys', 'user', taskId, '/proj', timeoutMs, 'build', { ...GEO, ...opts });

  test('W1 busy at the deadline: the leg gets one more window, then dies at the EXTENDED deadline with the clause and the record', async () => {
    // Named mutant "REFUSEDEXTENDPUBLISHED": in headless.js, drop the record rewrite on a
    // refused extend() — unobservable through W1 (extend() cannot refuse at the first firing
    // without a stalled loop); the guarantee is the unit pin E6 plus this rewrite; see
    // council #269 r1 D1. The end-to-end half lives in
    // tests/headless-backstop-extend-refused.test.js, which injects the refusal at the seam.
    mockGetMessages.mockResolvedValue([]);
    mockGetSessionStatus.mockResolvedValue({ type: 'busy' });
    const started = Date.now();
    const result = await run('ext1');
    const elapsed = Date.now() - started;
    expect(elapsed).toBeGreaterThanOrEqual(1900); // not the 1 s window
    expect(elapsed).toBeLessThan(10000);           // not the 60 s cap
    expect(result.completed).toBe(false);
    expect(result.timedOut).toBeFalsy();
    // #269 r1 (D5): the head reports the window IN FORCE (2 s) and the window phrase names
    // the BASE it was extended from (1 s), so no reader attributes 2 s to the env var.
    expect(String(result.error)).toMatch(/^NO_OUTPUT_BACKSTOP: no output, reasoning, or tool calls in 2s — a caller-set window of 1s overriding the AMICUS_NO_OUTPUT_BACKSTOP_MS default, extended once/);
    expect(String(result.error)).toMatch(/ \(session: busy\) — window extended once from 1s to 2s at 1s on session busy$/);
    expect(result.backstop).toEqual({ windowMs: 1000, firedAtMs: expect.any(Number), status: 'busy', extended: true, extendedToMs: 2000 });
    expect(result.backstop.firedAtMs).toBeGreaterThanOrEqual(1000);
    expect(mockAbortSession).toHaveBeenCalledTimes(1);
    // Two status reads: one for the decision at 1 s, one for the report at 2 s.
    expect(mockGetSessionStatus).toHaveBeenCalledTimes(2);
  }, 20000);

  test('W2 busy at the deadline, then the model speaks inside the extension: the leg completes, keeps its ttftMs and carries the record (the lever\'s purpose)', async () => {
    const started = Date.now();
    // Silence for the first window; from 1.3 s on, a finished assistant message with text.
    mockGetMessages.mockImplementation(async () => (Date.now() - started < 1300 ? [] : [{
      info: { role: 'assistant', id: 'm1', time: { created: 1, completed: 2 } },
      parts: [{ id: 't1', type: 'text', text: 'the answer' }],
    }]));
    mockGetSessionStatus.mockImplementation(async () => ({ type: Date.now() - started < 1300 ? 'busy' : 'idle' }));
    const result = await run('saved1');
    expect(result.completed).toBe(true);
    expect(result.error).toBeUndefined();
    expect(result.summary).toContain('the answer');
    expect(result.ttftMs).toBeGreaterThanOrEqual(1000);
    expect(result.backstop).toEqual({ windowMs: 1000, firedAtMs: expect.any(Number), status: 'busy', extended: true, extendedToMs: 2000 });
    expect(mockAbortSession).not.toHaveBeenCalled();
  }, 20000);

  test('W3 idle at the deadline: kill at the ORIGINAL window, string byte-identical to 4.12.0, record says idle / not extended', async () => {
    // Preservation pin, GREEN at HEAD by construction. Named mutant "IDLEEXTENDS": in
    // decideBackstopExtension change `status.type !== 'busy' && status.type !== 'retry'` to
    // `status.type !== 'busy' && status.type !== 'retry' && status.type !== 'idle'` — W3 reddens (dies at 2 s).
    mockGetMessages.mockResolvedValue([]);
    const started = Date.now();
    const result = await run('idle1');
    expect(Date.now() - started).toBeLessThan(1900);
    expect(String(result.error)).toBe(
      'NO_OUTPUT_BACKSTOP: no output, reasoning, or tool calls in 1s — a caller-set window overriding the AMICUS_NO_OUTPUT_BACKSTOP_MS default (session: idle)');
    expect(result.backstop).toEqual({ windowMs: 1000, firedAtMs: expect.any(Number), status: 'idle', extended: false });
  }, 20000);

  test('W4 a probe that answers nothing NEVER extends: failed / no-status / skipped all kill at the original window', async () => {
    // Named mutant "UNKNOWNEXTENDS": drop `&& !isProbeOutcome(status)` from `isEngine` in decideBackstopExtension — the
    // forged-type case below (`{type:'busy'}` keyed under ANOTHER session, which unwraps to no-status) would then... stay
    // a kill; the mutant is caught by D6 in the unit file. Here the observable is the kill time and the clause.
    // Fix round 1, F4: the `skipped` arm the title claims is now actually exercised —
    // `statusProbeMs: 0` is the documented disable, and sessionStatusSafe answers
    // `probeUnknown('skipped', 'no window')` without calling the engine at all. Each arm
    // may therefore carry its own run options (the fourth tuple element).
    mockGetMessages.mockResolvedValue([]);
    for (const [name, arm, detail, opts] of [
      ['failed', () => mockGetSessionStatus.mockRejectedValue(new Error('ECONNRESET')), /probe failed: ECONNRESET/, {}],
      ['no-status', () => mockGetSessionStatus.mockResolvedValue({}), /probe no-status: /, {}],
      ['keyed under another session', () => mockGetSessionStatus.mockResolvedValue({ ses_someone_else: { type: 'busy' } }), /probe no-status: /, {}],
      ['skipped', () => {}, /probe skipped: no window/, { statusProbeMs: 0 }],
    ]) {
      jest.clearAllMocks();
      mockGetMessages.mockResolvedValue([]);
      arm();
      const started = Date.now();
      const result = await run(`unk-${name.replace(/\W/g, '')}`, opts);
      expect(Date.now() - started).toBeLessThan(1900);
      expect(String(result.error)).toMatch(/^NO_OUTPUT_BACKSTOP: no output, reasoning, or tool calls in 1s/);
      expect(String(result.error)).toMatch(/\(session: unknown — probe /);
      expect(String(result.error)).toMatch(detail);
      expect(String(result.error)).not.toMatch(/extended/);
      expect(result.backstop).toEqual({ windowMs: 1000, firedAtMs: expect.any(Number), status: 'unknown', extended: false });
    }
    // The skipped arm must have reached the engine ZERO times — that is what "skipped" means.
    expect(mockGetSessionStatus).not.toHaveBeenCalled();
  }, 30000);

  test('W5a retry whose next attempt falls inside the extended window extends; W5b one scheduled past it kills now with the named clause', async () => {
    mockGetMessages.mockResolvedValue([]);
    const inside = Date.now() + 1500;
    mockGetSessionStatus.mockResolvedValue({ type: 'retry', attempt: 2, message: '429 rate limited', next: inside });
    let started = Date.now();
    let result = await run('retryin1');
    expect(Date.now() - started).toBeGreaterThanOrEqual(1900);
    expect(result.backstop.extended).toBe(true);
    expect(result.backstop.status).toBe('retry');
    expect(String(result.error)).toMatch(/ — window extended once from 1s to 2s at 1s on session retry$/);

    jest.clearAllMocks();
    mockGetMessages.mockResolvedValue([]);
    const beyond = Date.now() + 60 * 60 * 1000;
    mockGetSessionStatus.mockResolvedValue({ type: 'retry', attempt: 3, message: '503 upstream', next: beyond });
    started = Date.now();
    result = await run('retryout1');
    expect(Date.now() - started).toBeLessThan(1900);
    expect(String(result.error)).toMatch(/ \(session: retry attempt 3 — 503 upstream\) — not extended: the engine schedules its next attempt at \d{4}-\d{2}-\d{2}T[\d:.]+Z, past the extended window$/);
    expect(result.backstop).toEqual({ windowMs: 1000, firedAtMs: expect.any(Number), status: 'retry', extended: false, why: 'retry-beyond-window', retryNextIso: new Date(beyond).toISOString() });
  }, 30000);

  test('W6 once means once: busy at both deadlines dies at the extended deadline, never a third window', async () => {
    // ⚠️ MEASURED 2026-09-18 (#251 item 1): the named mutant "TWICE" — in
    // no-output-backstop.js extend(), drop `|| extended` — does NOT redden W6. This file
    // stays 68/68 under it. It is caught by tests/no-output-backstop.test.js :: E2, which
    // owns extend()'s once-only guard, and that is the right place for a helper's mutant.
    // A second extension is unreachable THREE ways over here: the poll loop decides only
    // when `!backstopRecord`; extend() refuses once `extended`; and a re-decision derives
    // its deadline from the ORIGINAL window, so the new deadline is never strictly later.
    // Dropping the first two TOGETHER (`|| extended` plus `if (!backstopRecord)`) reddens
    // W1 and W5a — the record is re-decided at the second firing and reports "at 2s"
    // instead of "at 1s" — and still not W6, because the third mechanism holds alone.
    // So W6 pins the OBSERVABLE the three produce (the leg dies at the extended deadline,
    // never a third window) and is green by construction; W1 is the pin that owns the
    // decide-once gate.
    mockGetMessages.mockResolvedValue([]);
    mockGetSessionStatus.mockResolvedValue({ type: 'busy' });
    const started = Date.now();
    const result = await run('twice1', {}, 8000);
    const elapsed = Date.now() - started;
    expect(elapsed).toBeGreaterThanOrEqual(1900);
    expect(elapsed).toBeLessThan(4000);
    expect(result.timedOut).toBeFalsy();
    // #269 r1 (D5): the extended head names the base window once, and the fourth clause
    // says the same thing a second way — there is exactly ONE extension in either place.
    expect(String(result.error)).toMatch(/^NO_OUTPUT_BACKSTOP: no output, reasoning, or tool calls in 2s — a caller-set window of 1s overriding the AMICUS_NO_OUTPUT_BACKSTOP_MS default, extended once/);
    expect(String(result.error)).toMatch(/ — window extended once from 1s to 2s at 1s on session busy$/);
  }, 20000);

  test('W7 at the cap: a window already at the clamp is not extended (the CI retry leg\'s shape), and the clause says so', async () => {
    mockGetMessages.mockResolvedValue([]);
    mockGetSessionStatus.mockResolvedValue({ type: 'busy' });
    const started = Date.now();
    // Geometry (whole-branch review F14): `extendWindowMs(2850, 3000) = min(5700, 2850) = 2850`,
    // so the window is still AT the clamp and still cannot be extended — the same row of spec §3,
    // with 150 ms between the backstop and the leg cap instead of the 50 ms this pin used to run
    // on (window 950 under a 1000 ms cap, measured at 966 ms). `timedOut` falsy is the assertion
    // a stalled runner could flip, so the wall-clock bound is deliberately no tighter than it.
    const result = await run('atcap1', { noOutputBackstopMs: 2850 }, 3000);
    expect(Date.now() - started).toBeLessThan(3000);
    expect(result.timedOut).toBeFalsy(); // the backstop, not the 3 s leg cap, ended it — the named diagnosis survives
    expect(String(result.error)).toMatch(/ \(session: busy\) — not extended: the window is already at its clamp below the leg cap$/);
    expect(result.backstop).toEqual({ windowMs: 2850, firedAtMs: expect.any(Number), status: 'busy', extended: false, why: 'at-cap' });
  }, 20000);

  test('W8 the pre-send site never extends: a prompt send that never resolves dies at the window with the byte-identical string, record why pre-send', async () => {
    // Preservation pin. Named mutant "PRESENDEXTENDS" (MEASURED 2026-09-18: RED on W8 and on
    // S-W6, 2 failed / 68): in headless.js's pre-send catch, delete the two lines that
    // neutralise the decision — `backstopRecord = { ...backstopRecord, extended: false, why:
    // 'pre-send' };` and the `delete` beside it — so the site publishes the decision's own
    // record. The report then claims a 2 s window and an extension that never happened, which
    // is exactly the byte-identity this pin holds. (The catch calls decideBackstopExtension
    // for the RECORD only; the temptation the mutant models is letting that decision govern
    // this site, which never observed a provider stream at all.)
    mockSendPromptAsync.mockImplementation(() => new Promise(() => {}));
    mockGetSessionStatus.mockResolvedValue({ type: 'busy' });
    const started = Date.now();
    const result = await run('presend1');
    expect(Date.now() - started).toBeLessThan(1900);
    expect(String(result.error)).toBe(
      'NO_OUTPUT_BACKSTOP: no output, reasoning, or tool calls in 1s — a caller-set window overriding the AMICUS_NO_OUTPUT_BACKSTOP_MS default (session: busy)');
    expect(result.backstop).toEqual({ windowMs: 1000, firedAtMs: expect.any(Number), status: 'busy', extended: false, why: 'pre-send' });
  }, 20000);

  test('W9 a leg the backstop never fires for carries NO backstop key (byte-identical documents)', async () => {
    mockGetMessages.mockResolvedValue([{
      info: { role: 'assistant', id: 'm1', time: { created: 1, completed: 2 } },
      parts: [{ id: 't1', type: 'text', text: 'quick answer' }],
    }]);
    const result = await run('quick1');
    expect(result.completed).toBe(true);
    expect('backstop' in result).toBe(false);
  }, 20000);

  test('W10 formatNoOutputBackstopReason without `extension` is byte-identical; an extension changes the window phrase AND appends the clause LAST', () => {
    const base = { ms: 480000, fromEnv: true, engineLogExcerpt: 'ERROR x', engineSkew: { server: '1.18.15', installed: '1.18.14' }, sessionStatus: { type: 'busy' } };
    const before = formatNoOutputBackstopReason(base);
    // Byte-identity, the fence this whole design stands on: a record with nothing to say
    // leaves BOTH the head and the clause list exactly where 4.12.0 left them.
    expect(formatNoOutputBackstopReason({ ...base, extension: undefined })).toBe(before);
    expect(formatNoOutputBackstopReason({ ...base, extension: { windowMs: 480000, firedAtMs: 480722, status: 'idle', extended: false } })).toBe(before);
    expect(formatNoOutputBackstopReason({ ...base, extension: { windowMs: 480000, firedAtMs: 480722, status: 'busy', extended: false, why: 'at-cap' } }))
      .toBe(`${before} — not extended: the window is already at its clamp below the leg cap`);
    // #269 r1 (D5): the CI composition, whole. `ms` is the window IN FORCE at the kill
    // (912 s), and the phrase names the 480 s the env var actually holds — the two numbers
    // are different facts and the sentence now says which is which.
    expect(formatNoOutputBackstopReason({
      ...base, ms: 912000,
      extension: { windowMs: 480000, firedAtMs: 480722, status: 'busy', extended: true, extendedToMs: 912000 },
    })).toBe('NO_OUTPUT_BACKSTOP: no output, reasoning, or tool calls in 912s — the AMICUS_NO_OUTPUT_BACKSTOP_MS window (0 disables) of 480s, extended once'
      + ' — engine log: ERROR x (engine skew: server 1.18.15 ≠ installed 1.18.14) (session: busy)'
      + ' — window extended once from 480s to 912s at 481s on session busy');
    // The caller-set arm of the same fact (a Stage-1 retry or the live probe).
    expect(formatNoOutputBackstopReason({
      ms: 60000, fromEnv: false, sessionStatus: { type: 'busy' },
      extension: { windowMs: 30000, firedAtMs: 30011, status: 'busy', extended: true, extendedToMs: 60000 },
    })).toBe('NO_OUTPUT_BACKSTOP: no output, reasoning, or tool calls in 60s — a caller-set window of 30s overriding the AMICUS_NO_OUTPUT_BACKSTOP_MS default, extended once'
      + ' (session: busy) — window extended once from 30s to 60s at 30s on session busy');
  });

  test('W11 a retry `next` outside the Date range still dies NAMED, never as `Invalid time value` (fix round 1, F3)', async () => {
    // The end-to-end half of D11. `status.next` is engine-supplied: a upstream unit bug
    // (µs/ns for ms) puts |next| > 8.64e15 on the wire, and the decision used to format it
    // with `new Date(next).toISOString()` — which THROWS on the kill path. The leg then
    // returned through runHeadless's outer catch as `error: 'Invalid time value'`, losing
    // both the prefix models-probe.js classifies on and the record. RED before the fix with
    // exactly that string.
    mockGetMessages.mockResolvedValue([]);
    const beyond = 8.64e15 + 1;
    mockGetSessionStatus.mockResolvedValue({ type: 'retry', attempt: 1, message: 'x', next: beyond });
    const started = Date.now();
    const result = await run('retryhuge1');
    expect(Date.now() - started).toBeLessThan(1900); // the original window: never extended
    expect(String(result.error)).toMatch(/^NO_OUTPUT_BACKSTOP:/);
    expect(String(result.error)).toMatch(/ — not extended: the engine schedules its next attempt at 8640000000000001, past the extended window$/);
    expect(result.backstop.why).toBe('retry-beyond-window');
    expect(result.backstop.retryNextIso).toBe(String(beyond));
  }, 20000);

  test('W12 the SHAPE CI actually produces: a session-keyed busy unwraps and buys the leg its one window (fix round 1, F5)', async () => {
    // S-W11/S-W15 pin the unwrap on a KILL (their fixtures report `idle`, ruling 5(a)), so
    // nothing pinned unwrap-then-EXTEND — which is the live shape: the engine answers a map
    // keyed by session id, and the session inside it is busy. Named mutant
    // "KEYEDUNWRAPDROPPED": in headless.js :: sessionStatusSafe replace `(raw && raw[sessionId])`
    // with `null` — this leg then dies at 1 s with `probe no-status` instead of extending.
    mockGetMessages.mockResolvedValue([]);
    mockGetSessionStatus.mockResolvedValue({ ses_parent: { type: 'busy' } });
    const started = Date.now();
    const result = await run('keyedbusy1');
    expect(Date.now() - started).toBeGreaterThanOrEqual(1900);
    expect(String(result.error)).toMatch(/ \(session: busy\) — window extended once from 1s to 2s at 1s on session busy$/);
    expect(result.backstop).toEqual({ windowMs: 1000, firedAtMs: expect.any(Number), status: 'busy', extended: true, extendedToMs: 2000 });
  }, 20000);

  test('W13 the DECISION probe is bounded by the leg time left, so a slow engine cannot push the kill past the leg cap (council #269 r2, C1)', async () => {
    // Geometry: the at-cap shape (window 2850 ms under a 3 000 ms cap), so ~150 ms of leg
    // time remains when the backstop fires — and a status read that takes 2 s is far slower
    // than that. MEASURED RED at a5a8d74a (with a 400 ms read): the probe ran its full 400 ms
    // PAST the cap and the leg died at 3 273 ms carrying the engine's late `busy` — the right
    // NAME on the wrong clock; a 2 s read makes the RED ~4.85 s against a GREEN bound of 3.5 s,
    // so a loaded runner cannot flip the verdict (controller, after the r2 fix re-review).
    // The decision read now gets `min(statusProbeMs, deadline - Date.now())`, and
    // `sessionStatusSafe` skips a non-positive window, so a firing with no leg time left kills
    // at once under its own name. Named mutant "PROBEUNBOUNDED": in headless.js pass
    // `statusProbeMs` back to the decision read instead of `probeBudgetMs`.
    mockGetMessages.mockResolvedValue([]);
    mockGetSessionStatus.mockImplementation(() => new Promise(r => setTimeout(() => r({ type: 'busy' }), 2000)));
    const started = Date.now();
    const result = await run('probebound1', { noOutputBackstopMs: 2850 }, 3000);
    expect(Date.now() - started).toBeLessThan(3500);
    expect(result.timedOut).toBeFalsy(); // the backstop, not the 3 s leg cap, ended it
    expect(String(result.error)).toMatch(/^NO_OUTPUT_BACKSTOP:/);
    // Either arm is a correct kill under this name — the bounded read gave up, or there was
    // no window left to give it. What must NOT reach the report is the engine's late `busy`.
    expect(String(result.error)).toMatch(/\(session: unknown — probe (failed|skipped)/);
    expect(result.backstop).toEqual({ windowMs: 2850, firedAtMs: expect.any(Number), status: 'unknown', extended: false });
  }, 20000);
});
