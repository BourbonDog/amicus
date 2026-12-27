// tests/council/run-chair.test.js
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const { runCouncil, pickFallbackChair } = require('../../src/council/run');
const runState = require('../../src/council/run-state');
const { scriptedLaunchers, happyScript, baseOptions, mkLeg, okWave } =
  require('./helpers/fake-launchers');
const { codeOnly } = require('../helpers/code-only');
// #257 R-X22: the attempt classifier is a walk-internal taxonomy that run.js
// deliberately does NOT re-export (pinned in tests/council/chair-fallback.test.js),
// so the unit pins below read it from the module that owns it.
const { classifyChairAttempt } = require('../../src/council/chair-fallback');
// Council r2: the chair reason's token parenthetical has ONE home — promoted.js
// — and the identity pin below reads it from there rather than re-spelling it.
const { promotedFacts, tokenSplit } = require('../../src/council/promoted');

let tmp;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'council-chair-')); });
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

const noSignals = () => () => {};
const readVerdict = () => JSON.parse(
  fs.readFileSync(path.join(tmp, 'council-abc123', 'verdict.json'), 'utf-8'));

describe('pickFallbackChair (highest peers-only street-cred = LOWEST mean rank)', () => {
  const rows = [
    { model: 'mistral', avgStreetCredPeersOnly: 2.4 },
    { model: 'grok', avgStreetCredPeersOnly: 1.2 },
    { model: 'gemini', avgStreetCredPeersOnly: 1.0 },   // bench → excluded
    { model: 'deepseek', avgStreetCredPeersOnly: 1.1 }, // failed chair → excluded
    { model: 'unjudged', avgStreetCredPeersOnly: null }, // never judged → excluded
  ];
  test('picks the best non-bench, non-failed-chair model', () => {
    expect(pickFallbackChair(rows, ['gemini', 'gpt', 'qwen'], 'deepseek')).toBe('grok');
  });
  test('returns null when no candidate exists', () => {
    expect(pickFallbackChair([], ['gemini'], 'deepseek')).toBeNull();
    expect(pickFallbackChair(rows.slice(2), ['gemini', 'unjudged'], 'deepseek')).toBeNull();
  });
});

describe('pickFallbackChair under resolved-id keys (v4.7 GOA-7 D11)', () => {
  const agg = (model, cred, aliases) => ({ model, avgStreetCredPeersOnly: cred,
    ...(aliases ? { aliases } : {}) });

  test('a bench seat is excluded even when its group is keyed by executable id', () => {
    const rows = [agg('google/gemini-3.5-pro', 1.0, ['gemini']), agg('grok', 2.0, ['grok'])];
    // 'gemini' is on the bench — its resolved-keyed group must NOT be promoted.
    expect(pickFallbackChair(rows, ['gemini', 'gpt'], 'deepseek')).toBe('grok');
  });

  test('the just-failed chair is excluded via aliases[] too', () => {
    const rows = [agg('deepseek/deepseek-v4', 1.0, ['deepseek']), agg('grok', 2.0, ['grok'])];
    expect(pickFallbackChair(rows, ['gemini'], 'deepseek')).toBe('grok');
  });

  test('the promoted name is the most-recent ALIAS (aliases[0]), never the raw key', () => {
    const rows = [agg('openai/gpt-5.2', 1.0, ['gpt4', 'gpt'])];
    expect(pickFallbackChair(rows, ['gemini'], 'deepseek')).toBe('gpt4');
  });

  test('rows without aliases (pre-D10 shape) fall back to the key — old fixtures stay valid', () => {
    const rows = [agg('grok', 1.5)];
    expect(pickFallbackChair(rows, ['gemini'], 'deepseek')).toBe('grok');
  });

  test("a group with 'claude' anywhere in its name set is never promoted (paranoia pin)", () => {
    const rows = [agg('some/exec-id', 0.5, ['claude']), agg('grok', 2.0, ['grok'])];
    expect(pickFallbackChair(rows, ['gemini'], 'deepseek')).toBe('grok');
  });
});

// v4.8 PR4a — the full rationale for run-chair.js's tie-break (kept here because
// src/ is size-gated at 300 lines and tests/ is not).
//
// THE DEFECT. `pickFallbackChair` sorted on `avgStreetCredPeersOnly` alone over
// a STABLE Array#sort, so an exact tie resolved by input array order. That order
// is `deriveReliability`'s Map insertion order, which is council-ledger.jsonl
// ROW ORDER — so which model the engine PROMOTED AND LAUNCHED as fallback chair
// depended on the layout of an append-only file, with nothing pinning it.
//
// WHY TIES ARE ORDINARY, NOT EXOTIC. On a two-seat bench `peersOnly` is a mean
// over ranks drawn from {1,2} — `street-cred.js :: computeStreetCred` excludes
// the judge's own SEAT where both sides carry one and its alias otherwise
// (v4.8 T3.3; before that it was always the alias, and the function lived in
// tally.js, which still re-exports it) — so equal means are a common
// arithmetic outcome. (Note the tying groups reach
// this function via a PAST run's ledger: `excluded()` already filters every
// alias on the CURRENT bench.)
//
// WHY `runs` IS ONLY A TIE-BREAK. `runs` is the group's TOTAL ledger row count
// (`ledger-stats.js :: countRuns`) and includes `judged:false` runs that wrote no street cred.
// A model with 10 runs of which 2 were judged therefore outranks one with 5 all
// judged, on a tie — so `runs` proxies operational history, NOT the sample
// behind the mean, and must never be read as a ranking signal. The model-id term
// is what actually guarantees a total order.
//
// This changes which model is promoted on a tie. No existing fixture ties.
describe('pickFallbackChair tie-break is explicit and order-independent (v4.8 PR4a)', () => {
  const agg = (model, cred, runs) => ({ model, aliases: [model],
    avgStreetCredPeersOnly: cred, runs });

  test('an exact street-cred tie does not resolve by input order', () => {
    const a = agg('alpha', 2, 1);
    const b = agg('beta', 2, 5);
    const forward = pickFallbackChair([a, b], ['zz'], 'zzchair');
    const reversed = pickFallbackChair([b, a], ['zz'], 'zzchair');
    expect(forward).toBe(reversed);
  });

  // `runs` is total ledger appearances (ledger-stats.js :: countRuns), including judged:false
  // runs that contributed no street cred — a tie-break, not a ranking signal.
  test('on a tie the group with more council appearances wins', () => {
    const a = agg('alpha', 2, 1);
    const b = agg('beta', 2, 5);
    expect(pickFallbackChair([a, b], ['zz'], 'zzchair')).toBe('beta');
    expect(pickFallbackChair([b, a], ['zz'], 'zzchair')).toBe('beta');
  });

  test('when street cred AND runs tie, the model id breaks it deterministically', () => {
    const a = agg('alpha', 2, 3);
    const z = agg('zeta', 2, 3);
    expect(pickFallbackChair([a, z], ['zz'], 'zzchair')).toBe('alpha');
    expect(pickFallbackChair([z, a], ['zz'], 'zzchair')).toBe('alpha');
  });

  test('a missing runs count never beats a real one, and stays order-independent', () => {
    const noRuns = { model: 'alpha', aliases: ['alpha'], avgStreetCredPeersOnly: 2 };
    const withRuns = agg('beta', 2, 4);
    expect(pickFallbackChair([noRuns, withRuns], ['zz'], 'zzchair')).toBe('beta');
    expect(pickFallbackChair([withRuns, noRuns], ['zz'], 'zzchair')).toBe('beta');
  });

  test('street cred still dominates both tie-breaks', () => {
    const best = agg('alpha', 1.0, 1);      // lower mean rank = better
    const worse = agg('beta', 2.0, 99);
    expect(pickFallbackChair([worse, best], ['zz'], 'zzchair')).toBe('alpha');
  });
});

// v4.3 Task 3 (spec §7.2 named defect): "council chair spend is invisible"
// without this — a chair solo's launch options must carry councilRunId/
// councilName end-to-end (run.js's o.runId/o.councilName -> run-chair.js's
// attemptChair -> launchers.launchSolo), threaded through the REAL runCouncil
// driver rather than a hand-built ctx.
describe('chair solo attribution (spec §7.2)', () => {
  test('the chair launch carries councilRunId + the requested councilName', async () => {
    const script = happyScript();
    const launchers = scriptedLaunchers(script);
    const { exitCode } = await runCouncil(baseOptions(tmp, { councilName: 'nightly-council', tag: 'sprint42' }), {
      launchers, appendRunFn: jest.fn(), statsFn: () => [], installSignalAbortFn: noSignals,
    });
    expect(exitCode).toBe(0);
    const ch1 = launchers.calls.find(c => c.waveId === 'abc123-ch1');
    // v4.7 F8 D16 (T7 review): tag rides the SAME forward as councilRunId/
    // councilName — deleting `tag: o.tag` from run-chair.js's attemptChair
    // launch restores the silent degrade this pins against.
    expect(ch1).toMatchObject({ councilRunId: 'abc123', councilName: 'nightly-council', tag: 'sprint42' });
  });

  test('--models with no preset leaves councilName null on the chair launch (spec §7.1: never fabricated)', async () => {
    const script = happyScript();
    const launchers = scriptedLaunchers(script);
    await runCouncil(baseOptions(tmp), { // no councilName override -> defaults null
      launchers, appendRunFn: jest.fn(), statsFn: () => [], installSignalAbortFn: noSignals,
    });
    const ch1 = launchers.calls.find(c => c.waveId === 'abc123-ch1');
    expect(ch1.councilRunId).toBe('abc123');
    expect(ch1.councilName).toBeNull();
  });
});

describe('chair retry + fallback promotion', () => {
  test('transient failure: retry same chair once succeeds → exit 0', async () => {
    const script = happyScript();
    script['abc123-ch1'] = () => okWave([mkLeg('deepseek', '', 'error')], 1, 'error');
    script['abc123-ch2'] = () => okWave([mkLeg('deepseek', 'Synthesis.\nVERDICT: Ship it', 'complete', 0.03)]);
    const launchers = scriptedLaunchers(script);
    const { exitCode } = await runCouncil(baseOptions(tmp), {
      launchers, appendRunFn: jest.fn(), statsFn: () => [], installSignalAbortFn: noSignals,
    });
    expect(exitCode).toBe(0);
    expect(readVerdict().overallVerdict).toBe('Ship it');
  });

  test('both chair attempts die → ledger fallback promoted; meta.chair = actual chair', async () => {
    const script = happyScript();
    script['abc123-ch1'] = () => okWave([mkLeg('deepseek', '', 'error')], 1, 'error');
    script['abc123-ch2'] = () => okWave([mkLeg('deepseek', '', 'timeout')], 1, 'error');
    script['abc123-ch3'] = (opts) => {
      expect(opts.model).toBe('grok');
      return okWave([mkLeg('grok', 'Fallback synthesis.\nVERDICT: Fix these first', 'complete', 0.02)]);
    };
    const statsFn = () => [
      { model: 'grok', avgStreetCredPeersOnly: 1.2 },
      { model: 'gemini', avgStreetCredPeersOnly: 1.0 },
    ];
    const { exitCode } = await runCouncil(baseOptions(tmp), {
      launchers: scriptedLaunchers(script), appendRunFn: jest.fn(), statsFn,
      installSignalAbortFn: noSignals,
    });
    expect(exitCode).toBe(0);
    const verdict = readVerdict();
    expect(verdict.overallVerdict).toBe('Fix these first');
    expect(verdict.chair).toBe('grok');   // final tally meta.chair = actual chair
    const input = JSON.parse(fs.readFileSync(path.join(tmp, 'council-abc123', 'tally-input.json'), 'utf-8'));
    expect(input.runStats.find(r => r.wasChair).model).toBe('grok');
    // run.json must also reflect the promoted chair — status/report/`--json`
    // consumers all read run.json.chair, not just the tally artifacts.
    expect(runState.readRun(path.join(tmp, 'council-abc123')).chair).toBe('grok');
  });

  test('give up: no fallback candidate → overallVerdict null, exit 2', async () => {
    const script = happyScript();
    script['abc123-ch1'] = () => okWave([mkLeg('deepseek', '', 'error')], 1, 'error');
    script['abc123-ch2'] = () => okWave([mkLeg('deepseek', '', 'error')], 1, 'error');
    const { exitCode, run } = await runCouncil(baseOptions(tmp), {
      launchers: scriptedLaunchers(script), appendRunFn: jest.fn(), statsFn: () => [],
      installSignalAbortFn: noSignals,
    });
    expect(exitCode).toBe(2);
    expect(run.status).toBe('partial');
    expect(readVerdict().overallVerdict).toBeNull();
  });
});

describe('chairAttempts[] recording (LC-5)', () => {
  test('happy path: ch1 completes → run.json checkpoint carries one chairAttempts entry', async () => {
    const launchers = scriptedLaunchers(happyScript());
    const { exitCode, run } = await runCouncil(baseOptions(tmp), {
      launchers, appendRunFn: jest.fn(), statsFn: () => [], installSignalAbortFn: noSignals,
    });
    expect(exitCode).toBe(0);
    expect(run.chairAttempts).toEqual([
      { waveId: 'abc123-ch1', model: 'deepseek', outcome: 'completed', reason: null },
    ]);
  });

  test('N-attempt walk: three entries in order with reasons carried; chair-failed why cites each cause', async () => {
    const script = happyScript();
    // ch1: a pre-flight refusal — no wave at all, so the leg is null and the
    // classifier must read the reason off errorDoc.
    script['abc123-ch1'] = () => ({ wave: null, exitCode: 1, errorDoc: { message: 'OpenRouter spend limit' } });
    // ch2: the chair "completes" but with no output — classifies as 'no-output'.
    script['abc123-ch2'] = () => okWave([mkLeg('deepseek', '', 'complete')]);
    // ch3: the ledger-promoted fallback times out.
    script['abc123-ch3'] = (opts) => {
      expect(opts.model).toBe('grok');
      return okWave([mkLeg('grok', '', 'timeout')]);
    };
    const statsFn = () => [
      { model: 'grok', avgStreetCredPeersOnly: 1.2 },
      { model: 'gemini', avgStreetCredPeersOnly: 1.0 },
    ];
    const { exitCode, run } = await runCouncil(baseOptions(tmp), {
      launchers: scriptedLaunchers(script), appendRunFn: jest.fn(), statsFn,
      installSignalAbortFn: noSignals,
    });
    expect(exitCode).toBe(2);
    expect(run.chairAttempts).toEqual([
      { waveId: 'abc123-ch1', model: 'deepseek', outcome: 'error', reason: 'OpenRouter spend limit' },
      { waveId: 'abc123-ch2', model: 'deepseek', outcome: 'no-output', reason: null },
      { waveId: 'abc123-ch3', model: 'grok', outcome: 'timeout', reason: null },
    ]);
    const chairFailed = (run.degrades || []).find(d => d.channel === 'chair-failed');
    expect(chairFailed).toBeDefined();
    expect(chairFailed.why).toContain('ch1 deepseek: OpenRouter spend limit · ch2');
  });

  test('chairless (over budget from the start): chairAttempts is never checkpointed', async () => {
    const launchers = scriptedLaunchers(happyScript());
    const { exitCode, run } = await runCouncil(baseOptions(tmp, { maxCost: 0.05 }), {
      launchers, appendRunFn: jest.fn(), statsFn: () => [], installSignalAbortFn: noSignals,
    });
    expect(exitCode).toBe(2);
    expect(launchers.calls.some(c => c.waveId === 'abc123-ch1')).toBe(false);
    expect(run.chairAttempts).toBeUndefined();
  });

  test('kill-mid-walk: the ch1 attempt is already checkpointed before the ch2 abort bails the walk', async () => {
    const script = happyScript();
    script['abc123-ch1'] = () => okWave([mkLeg('deepseek', '', 'error')], 1, 'error');
    // A real signal-killed solo still produces ONE leg at status 'aborted'
    // (src/utils/result-schema.js's statusFromResult) — not an empty legs
    // array. Using the production shape here (rather than legs:[]) is what
    // makes ch2's own attempt classifiable, which is what lets this test
    // actually pin the record-before-bail ordering below: recordAttempt(ch2)
    // can only have run if it executes BEFORE the isAbortExit bail returns.
    script['abc123-ch2'] = () => okWave([mkLeg('deepseek', '', 'aborted')], 130, 'aborted');
    const { exitCode, run } = await runCouncil(baseOptions(tmp), {
      launchers: scriptedLaunchers(script), appendRunFn: jest.fn(), statsFn: () => [],
      installSignalAbortFn: noSignals,
    });
    expect(exitCode).toBe(130);
    expect(run.status).toBe('aborted');
    // The mid-walk kill must not lose the checkpoint already written for ch1,
    // AND ch2's own (aborted) attempt must itself be recorded — proof the
    // record call sits BEFORE the isAbortExit check at this site, not after
    // it (a record-after-bail regression would leave this at length 1).
    expect(run.chairAttempts).toHaveLength(2);
    expect(run.chairAttempts[0]).toEqual(
      { waveId: 'abc123-ch1', model: 'deepseek', outcome: 'error', reason: 'error' });
    expect(run.chairAttempts[1]).toEqual(
      { waveId: 'abc123-ch2', model: 'deepseek', outcome: 'error', reason: 'aborted' });
  });
});

/**
 * #257 R-X22. A chair leg that answered only in its reasoning channel arrives
 * `complete` with a non-blank `summary`, so at HEAD `attemptChair`'s `ok` was
 * TRUE and the chair's DELIBERATION was written into verdict.json as the
 * council's synthesis. It is no synthesis: the leg is nulled and the walk
 * continues — ch2 (same chair), ch3 (the ledger-promoted fallback), give up —
 * exactly as for a chair that produced no output at all.
 *
 * The cause rides `chairAttempts[].reason`, not a new outcome: `outcome` is a
 * CLOSED enum (schemas/council-run.schema.json) and the `chair-failed` `why`
 * already renders `a.reason || a.outcome`, so the walk prints the cause with
 * zero template edits. Without it the walk would read "ch1 deepseek: no-output"
 * — true and useless, the exact defect class #257 keeps re-finding.
 */
describe('#257: a promoted chair leg is no synthesis (R-X22)', () => {
  const REASONING_TEXT = 'Let me carefully analyze the bench before I answer.';
  const PROMOTED_REASON = 'answered only in its reasoning channel '
    + "(40332 reasoning / 1 output tokens, finish 'stop'); no synthesis to read";
  // A real promoted chair leg document: `complete`, carrying its deliberation
  // as `summary`, with no `error` at all — which is why `ok` was true at HEAD.
  const promotedChairLeg = (model, { cost = 0.03, reasoning = 40332, output = 1, finish = 'stop' } = {}) => ({
    ...mkLeg(model, REASONING_TEXT, 'complete', cost),
    promoted: true,
    ...(finish ? { finish } : {}),
    usage: { tokens: { reasoning, output }, cost: { amount: cost, source: 'reported' } },
  });

  test('a promoted ch1 chair is no synthesis: ch2 (same chair) is tried and, when it answers, exit is unaffected; chairAttempts[0] records no-output with the reasoning-channel reason (#257 R-X22)', async () => {
    const script = happyScript();
    script['abc123-ch1'] = () => okWave([promotedChairLeg('deepseek')]);
    script['abc123-ch2'] = () => okWave([mkLeg('deepseek', 'Synthesis.\nVERDICT: Ship it', 'complete', 0.03)]);
    const { exitCode, run } = await runCouncil(baseOptions(tmp), {
      launchers: scriptedLaunchers(script), appendRunFn: jest.fn(), statsFn: () => [],
      installSignalAbortFn: noSignals,
    });
    expect(exitCode).toBe(0);
    expect(readVerdict().overallVerdict).toBe('Ship it');
    // TWO entries, not one: recordAttempt records every RESOLVED attempt, the
    // succeeding one included (pinned by the happy-path test above, where a
    // clean ch1 is itself recorded 'completed'). The promoted ch1 is the first.
    expect(run.chairAttempts).toEqual([
      { waveId: 'abc123-ch1', model: 'deepseek', outcome: 'no-output', reason: PROMOTED_REASON },
      { waveId: 'abc123-ch2', model: 'deepseek', outcome: 'completed', reason: null },
    ]);
    // The attempt was PAID for, so it keeps its chair-attempt row. The row is
    // minted by buildRunStatsEntry from the raw leg, so `promoted: true` rides
    // it straight off the leg document — never stamped by hand here.
    const input = JSON.parse(fs.readFileSync(path.join(tmp, 'council-abc123', 'tally-input.json'), 'utf-8'));
    const attemptRows = input.runStats.filter(r => r.role === 'chair-attempt');
    expect(attemptRows).toHaveLength(1);
    expect(attemptRows[0]).toMatchObject({
      model: 'deepseek', wasChair: false, status: 'complete', waveId: 'abc123-ch1', promoted: true,
    });
  });

  test('three promoted chair legs give up: chair-failed names the reason for every attempt, overallVerdict is null, exit 2', async () => {
    const script = happyScript();
    script['abc123-ch1'] = () => okWave([promotedChairLeg('deepseek')]);
    script['abc123-ch2'] = () => okWave([promotedChairLeg('deepseek')]);
    // ch3 is the ledger-promoted fallback, and its facts are its OWN: no
    // `finish` at all, so the optional finish segment is absent from its reason.
    script['abc123-ch3'] = (opts) => {
      expect(opts.model).toBe('grok');
      return okWave([promotedChairLeg('grok', { cost: 0.02, reasoning: 12000, output: 0, finish: null })]);
    };
    const statsFn = () => [
      { model: 'grok', avgStreetCredPeersOnly: 1.2 },
      { model: 'gemini', avgStreetCredPeersOnly: 1.0 },
    ];
    const { exitCode, run } = await runCouncil(baseOptions(tmp), {
      launchers: scriptedLaunchers(script), appendRunFn: jest.fn(), statsFn,
      installSignalAbortFn: noSignals,
    });
    expect(exitCode).toBe(2);
    expect(readVerdict().overallVerdict).toBeNull();
    const chairFailed = (run.degrades || []).find(d => d.channel === 'chair-failed');
    expect(chairFailed).toBeDefined();
    expect(chairFailed.why).toContain(`ch1 deepseek: ${PROMOTED_REASON}`);
    expect(chairFailed.why).toContain(`ch2 deepseek: ${PROMOTED_REASON}`);
    expect(chairFailed.why).toContain('ch3 grok: answered only in its reasoning channel '
      + '(12000 reasoning / 0 output tokens); no synthesis to read');
    // Once per attempt — each names its own cause, never one cause for all three.
    expect(chairFailed.why.match(/answered only in its reasoning channel/g)).toHaveLength(3);
  });

  test('classifyChairAttempt: a promoted complete leg is no-output carrying the cause in `reason`; a non-promoted one is byte-identical', () => {
    expect(classifyChairAttempt({
      status: 'complete', summary: REASONING_TEXT, promoted: true, finish: 'stop',
      usage: { tokens: { reasoning: 40332, output: 1 } },
    })).toEqual({ outcome: 'no-output', reason: PROMOTED_REASON });
    // No usage and no finish: promotedFacts reports neither counter (R-X44 — null,
    // never a fabricated 0) and the finish segment is dropped entirely.
    expect(classifyChairAttempt({ status: 'complete', summary: REASONING_TEXT, promoted: true }))
      .toEqual({ outcome: 'no-output', reason: 'answered only in its reasoning channel '
        + '(token usage not reported); no synthesis to read' });
    // The control: a leg that is not promoted classifies exactly as it always has.
    expect(classifyChairAttempt({ status: 'complete', summary: 'Synthesis.' }))
      .toEqual({ outcome: 'completed', reason: null });
  });

  /**
   * Council r2: the `(<r> reasoning / <o> output tokens[, finish '<f>'])`
   * parenthetical was hand-written TWICE — once in promoted.js's Stage-1 clause,
   * once here — so the chair walk and the retry notes could drift apart without
   * a single test noticing. It has one home now, and this is an IDENTITY pin:
   * the expectation is BUILT from `tokenSplit`, so a second hand-composed copy
   * in chair-fallback.js fails here even while it still reads correctly today.
   * The byte-for-byte wording stays pinned by PROMOTED_REASON above.
   * Named mutant SPLITFORKED: chair-fallback.js composes the fragment itself
   * again with one character changed. Red set: this test.
   */
  test('the chair reason is COMPOSED from promoted.js :: tokenSplit — one fragment, two callers (council r2)', () => {
    const legs = [
      { status: 'complete', summary: REASONING_TEXT, promoted: true, finish: 'stop',
        usage: { tokens: { reasoning: 40332, output: 1 } } },
      // The fallback chair's own facts: no `finish`, so the optional segment is absent.
      { status: 'complete', summary: REASONING_TEXT, promoted: true,
        usage: { tokens: { reasoning: 12000, output: 0 } } },
    ];
    for (const leg of legs) {
      expect(classifyChairAttempt(leg).reason).toBe(
        `answered only in its reasoning channel (${tokenSplit(promotedFacts(leg))}); no synthesis to read`);
    }
    // The fragment really is the Stage-1 one: the two announcements differ only
    // in the sentence they are quoted into, never in the numbers or the finish.
    expect(tokenSplit(promotedFacts(legs[0]))).toBe("40332 reasoning / 1 output tokens, finish 'stop'");
  });

  /**
   * The identity pin above compares STRINGS, so a hand-written fork that is
   * byte-identical today would still pass it — it only catches a fork once it
   * has already drifted, which is one regression too late. This reads the
   * SOURCE, the same move tests/council/promoted.test.js's LEAF pin makes: the
   * chair reason must be COMPOSED from the shared fragment, and the fragment's
   * own text must not appear in this file at all.
   * Named mutant SPLITINLINED: paste the fragment back inline, unchanged. Red
   * set: this test (and this test only — that is the whole point of it).
   *
   * #257 R-X41 (B1): the ' reasoning / ' fragment is message PROSE (part of
   * tokenSplit's composed text, promoted.js:152), not a code token — a design
   * comment could legitimately quote it while explaining what tokenSplit
   * produces. codeOnly() strips comments first so only an actual inline
   * re-spelling (real code) fails this; the SPLITINLINED mutant below is
   * still real code, so it still reds.
   */
  test('chair-fallback.js CALLS tokenSplit and does not re-spell the fragment (council r2)', () => {
    const src = fs.readFileSync(
      path.join(__dirname, '../../src/council/chair-fallback.js'), 'utf8');
    expect(src).toContain('tokenSplit(');
    // The fragment's own text. Present here = a second home for it, whatever it
    // currently reads, and the two announcements are free to drift again.
    expect(codeOnly(src)).not.toContain(' reasoning / ');
  });
});

// v4.7 D2: chair-class rows beyond the primary — a chair-attempt row per
// FAILED attempt that produced a wave (spend is attributable), a repair row
// for a launched ch4 VERDICT re-prompt, and a give-up error row when the
// whole walk dies. The successful attempt's leg is never duplicated here —
// it becomes the primary 'chair' row (wasChair:true) via chairStats in run.js.
describe('chair-class runStats rows (v4.7 D2)', () => {
  test('a failed ch1 followed by a successful ch2 yields one chair-attempt row carrying ch1 usage', async () => {
    const script = happyScript();
    script['abc123-ch1'] = () => okWave([mkLeg('deepseek', '', 'error', 0.02, 'abc123-ch1')], 1, 'error');
    script['abc123-ch2'] = () => okWave([mkLeg('deepseek', 'Synthesis.\nVERDICT: Ship it', 'complete', 0.03, 'abc123-ch2')]);
    const { exitCode } = await runCouncil(baseOptions(tmp), {
      launchers: scriptedLaunchers(script), appendRunFn: jest.fn(), statsFn: () => [], installSignalAbortFn: noSignals,
    });
    expect(exitCode).toBe(0);
    const input = JSON.parse(fs.readFileSync(path.join(tmp, 'council-abc123', 'tally-input.json'), 'utf-8'));
    const attemptRows = input.runStats.filter(r => r.role === 'chair-attempt');
    expect(attemptRows).toHaveLength(1);
    expect(attemptRows[0]).toMatchObject({
      model: 'deepseek', wasChair: false, status: 'error', waveId: 'abc123-ch1',
    });
    expect(attemptRows[0].usage.cost.amount).toBeCloseTo(0.02);
    // The successful ch2 leg becomes the primary chair row, not a second chair-attempt row.
    expect(input.runStats.find(r => r.wasChair))
      .toMatchObject({ model: 'deepseek', role: 'chair', waveId: 'abc123-ch2' });
  });

  test('a launched ch4 repair yields a repair row; an unlaunched one yields none', async () => {
    // Scenario A: no VERDICT on the first pass -> ch4 launches and produces a
    // leg -> a role:'repair' row is added.
    const script = happyScript();
    script['abc123-ch1'] = () => okWave([mkLeg('deepseek', 'Prose only, no verdict.', 'complete', 0.03, 'abc123-ch1')]);
    script['abc123-ch4'] = () => okWave([mkLeg('deepseek', 'VERDICT: Ship it', 'complete', 0.01, 'abc123-ch4')]);
    const { exitCode } = await runCouncil(baseOptions(tmp), {
      launchers: scriptedLaunchers(script), appendRunFn: jest.fn(), statsFn: () => [], installSignalAbortFn: noSignals,
    });
    expect(exitCode).toBe(0);
    const input = JSON.parse(fs.readFileSync(path.join(tmp, 'council-abc123', 'tally-input.json'), 'utf-8'));
    const repairRows = input.runStats.filter(r => r.role === 'repair');
    expect(repairRows).toHaveLength(1);
    // PR 199 D1: the row carries the ch4 leg's own measured outcome — its
    // output DID parse a VERDICT, so 'clean' (stamped, not the row default).
    expect(repairRows[0]).toMatchObject({ model: 'deepseek', wasChair: false, waveId: 'abc123-ch4',
      conformance: 'clean' });

    // Scenario B: a VERDICT line lands on the first attempt -> ch4 never
    // launches -> no repair row at all.
    const tmp2 = fs.mkdtempSync(path.join(os.tmpdir(), 'council-chair-repair2-'));
    try {
      const script2 = happyScript();
      script2['abc123-ch1'] = () =>
        okWave([mkLeg('deepseek', 'Synthesis.\nVERDICT: Ship it', 'complete', 0.03, 'abc123-ch1')]);
      const { exitCode: exit2 } = await runCouncil(baseOptions(tmp2), {
        launchers: scriptedLaunchers(script2), appendRunFn: jest.fn(), statsFn: () => [], installSignalAbortFn: noSignals,
      });
      expect(exit2).toBe(0);
      const input2 = JSON.parse(fs.readFileSync(path.join(tmp2, 'council-abc123', 'tally-input.json'), 'utf-8'));
      expect(input2.runStats.filter(r => r.role === 'repair')).toHaveLength(0);
    } finally {
      fs.rmSync(tmp2, { recursive: true, force: true });
    }
  });

  test("a FAILED ch4 repair's row reads 'unstructured' — the measured re-parse, never the row default (PR 199 D1)", async () => {
    // ch4 launches, its leg completes, but the output still carries no VERDICT
    // line: the repair leg's OWN outcome is unstructured. Before PR 199 D1 the
    // push ran before parseChairVerdict and stamped nothing, so this row read
    // 'clean' off buildRunStatsEntry's default — a false receipt for a repair
    // that failed.
    const script = happyScript();
    script['abc123-ch1'] = () => okWave([mkLeg('deepseek', 'Prose only, no verdict.', 'complete', 0.03, 'abc123-ch1')]);
    script['abc123-ch4'] = () => okWave([mkLeg('deepseek', 'Still prose, still no verdict.', 'complete', 0.01, 'abc123-ch4')]);
    const { exitCode } = await runCouncil(baseOptions(tmp), {
      launchers: scriptedLaunchers(script), appendRunFn: jest.fn(), statsFn: () => [], installSignalAbortFn: noSignals,
    });
    expect(exitCode).toBe(2);                                   // no verdict -> degraded
    const input = JSON.parse(fs.readFileSync(path.join(tmp, 'council-abc123', 'tally-input.json'), 'utf-8'));
    const repairRows = input.runStats.filter(r => r.role === 'repair');
    expect(repairRows).toHaveLength(1);
    expect(repairRows[0]).toMatchObject({ model: 'deepseek', wasChair: false, waveId: 'abc123-ch4',
      conformance: 'unstructured' });
  });

  test('give-up after a walk: chairRows carry every failed attempt; no row has wasChair true', async () => {
    const script = happyScript();
    script['abc123-ch1'] = () => okWave([mkLeg('deepseek', '', 'error', 0.02, 'abc123-ch1')], 1, 'error');
    script['abc123-ch2'] = () => okWave([mkLeg('deepseek', '', 'timeout', 0.01, 'abc123-ch2')], 1, 'error');
    const { exitCode } = await runCouncil(baseOptions(tmp), {
      launchers: scriptedLaunchers(script), appendRunFn: jest.fn(), statsFn: () => [], installSignalAbortFn: noSignals,
    });
    expect(exitCode).toBe(2);
    const input = JSON.parse(fs.readFileSync(path.join(tmp, 'council-abc123', 'tally-input.json'), 'utf-8'));
    expect(input.runStats.some(r => r.wasChair === true)).toBe(false);
    const attemptRows = input.runStats.filter(r => r.role === 'chair-attempt');
    expect(attemptRows.map(r => r.waveId)).toEqual(['abc123-ch1', 'abc123-ch2']);
    // #244 residue: a failed attempt was never checked, so it is not `clean`.
    expect(attemptRows.map(r => r.conformance)).toEqual(['none', 'none']);
    const giveUpRows = input.runStats.filter(r => r.role === 'chair' && r.status === 'error');
    expect(giveUpRows).toHaveLength(1);
    expect(giveUpRows[0]).toMatchObject({ model: 'deepseek', wasChair: false, usage: null });
    expect('waveId' in giveUpRows[0]).toBe(false);
    // #244 residue: the give-up row has no leg at all, so nothing was checked.
    expect(giveUpRows[0].conformance).toBe('none');
  });

  // v4.7 D2 review fix (errata E3): both attempts die PRE-WAVE — no leg
  // document at all (a pre-flight refusal, the errorDoc path classifyChairAttempt
  // already models; scriptedLaunchers surfaces this as {wave: null, ...}, which
  // launchSolo collapses to leg:null, so attemptChair's rawLeg is null too — no
  // money spent, no chair-attempt row). chairAttempts still records both
  // outcomes. This pins the give-up row to chairAttempts.length, NOT
  // chairRows.length: keying on chairRows would wrongly suppress the give-up
  // row here since chairRows is empty.
  test('give-up when both attempts die pre-wave: zero chair-attempt rows, chairAttempts still length 2, one give-up row', async () => {
    const script = happyScript();
    script['abc123-ch1'] = () => ({ wave: null, exitCode: 1, errorDoc: { message: 'OpenRouter spend limit' } });
    script['abc123-ch2'] = () => ({ wave: null, exitCode: 1, errorDoc: { message: 'OpenRouter spend limit' } });
    const { exitCode, run } = await runCouncil(baseOptions(tmp), {
      launchers: scriptedLaunchers(script), appendRunFn: jest.fn(), statsFn: () => [], installSignalAbortFn: noSignals,
    });
    expect(exitCode).toBe(2);
    expect(run.chairAttempts).toHaveLength(2);
    const input = JSON.parse(fs.readFileSync(path.join(tmp, 'council-abc123', 'tally-input.json'), 'utf-8'));
    expect(input.runStats.filter(r => r.role === 'chair-attempt')).toHaveLength(0);
    const giveUpRows = input.runStats.filter(r => r.role === 'chair');
    expect(giveUpRows).toHaveLength(1);
    expect(giveUpRows[0]).toMatchObject({
      model: 'deepseek', status: 'error', wasChair: false, usage: null,
    });
  });
});

// v4.9 W5.4 (V5): a task run that reaches the ledger-promotion step announces —
// once, kind:'info', channel 'ledger-skipped' — that the ledger it is about to
// draw on is fed by review runs only (task runs write no rows, gate 1). The
// note is speech, not loss: on an otherwise-clean walk (fallback succeeds) the
// run still exits 0 with degraded.value false — the T5.5-shaped end-to-end pin
// (tests/council/run-finalize.test.js) driven through the real driver here.
describe("task-mode promotion announcement (v4.9 W5.4 — 'ledger-skipped')", () => {
  // ⚠️ v4.9 W7: the promoted chair's terminal line is INTENT-SPECIFIC — a task
  // run's chair answers (`ANSWER:`), a review run's verdicts (`VERDICT:`), and
  // the wrong one leaves the run with nothing parseable and buys an unscripted
  // ch4 repair. The parameter is what keeps the review control below a genuine
  // control rather than a second task fixture.
  const promotionScript = (terminal) => {
    const script = happyScript();
    script['abc123-ch1'] = () => okWave([mkLeg('deepseek', '', 'error')], 1, 'error');
    script['abc123-ch2'] = () => okWave([mkLeg('deepseek', '', 'timeout')], 1, 'error');
    script['abc123-ch3'] = () => okWave([mkLeg('grok', `Fallback synthesis.\n${terminal}`, 'complete', 0.02)]);
    return script;
  };
  const taskHappy = () => {
    const script = happyScript();
    script['abc123-ch1'] = () =>
      okWave([mkLeg('deepseek', 'Synthesis.\n\nANSWER: Converged', 'complete', 0.03)]);
    return script;
  };
  const statsFn = () => [
    { model: 'grok', avgStreetCredPeersOnly: 1.2 },
    { model: 'gemini', avgStreetCredPeersOnly: 1.0 },
  ];

  test('task run reaching the promotion step emits EXACTLY ONE info note — and still exits 0 clean', async () => {
    const { exitCode, run } = await runCouncil(baseOptions(tmp, { intent: 'task' }), {
      launchers: scriptedLaunchers(promotionScript('ANSWER: Converged')),
      appendRunFn: jest.fn(), statsFn, installSignalAbortFn: noSignals,
    });
    // degraded.value stayed false: a degraded run can never exit 0
    // (resolveTerminalExit turns 0 into 2 off that flag).
    expect(exitCode).toBe(0);
    expect(run.status).toBe('complete');
    const notes = (run.degrades || []).filter(d => d.channel === 'ledger-skipped');
    expect(notes).toHaveLength(1);
    expect(notes[0]).toEqual({
      kind: 'info', channel: 'ledger-skipped',
      what: 'task runs write no reliability rows',
      why: 'ledger-driven chair promotion draws only on review-run history — task rankings measure concurrence, never defect confirmation',
      effect: 'fallback candidates come from review runs only; a task-only install has none',
    });
    // toEqual above already excludes a data key; make the absence explicit.
    expect('data' in notes[0]).toBe(false);
  });

  /**
   * PR #200 round-3 finding A2, MEASURED and refuted. The finding read the note
   * as firing once per FAILED CHAIR ATTEMPT and called the "announced once"
   * comment false. It is not: the note sits in the else-arm of the whole
   * fallback walk (ch1 and ch2 have already resolved by then), so it is reached
   * at most once per runChair — and runChair is called exactly once per run.
   *
   * The pin above already covered TWO failed attempts. This one drives the
   * longest walk there is — ch1, ch2 AND the promoted ch3 all failing, so the
   * run gives up with no chair at all — because that is the walk a
   * once-per-attempt defect would show up in most loudly. Still exactly one
   * note. (No flag was added; a flag could only make a once-reached branch fire
   * less than once.)
   */
  test('the LONGEST walk — ch1, ch2 and ch3 all failing — still emits exactly ONE info note', async () => {
    const script = promotionScript('ANSWER: Converged');
    script['abc123-ch3'] = () => okWave([mkLeg('grok', '', 'error')], 1, 'error');
    const { exitCode, run } = await runCouncil(baseOptions(tmp, { intent: 'task' }), {
      launchers: scriptedLaunchers(script), appendRunFn: jest.fn(), statsFn,
      installSignalAbortFn: noSignals,
    });
    expect(exitCode).toBe(2);                                  // gave up: no chair synthesis
    expect(run.chairAttempts).toHaveLength(3);                 // the walk really did run three times
    expect((run.degrades || []).filter(d => d.channel === 'ledger-skipped')).toHaveLength(1);
  });

  test('review-run control: the same promotion walk WITHOUT intent emits no such note', async () => {
    const { exitCode, run } = await runCouncil(baseOptions(tmp), {
      launchers: scriptedLaunchers(promotionScript('VERDICT: Ship it')),
      appendRunFn: jest.fn(), statsFn, installSignalAbortFn: noSignals,
    });
    expect(exitCode).toBe(0);
    expect((run.degrades || []).filter(d => d.channel === 'ledger-skipped')).toEqual([]);
  });

  test('a task run whose chair succeeds first try never reaches the step — no note', async () => {
    const { exitCode, run } = await runCouncil(baseOptions(tmp, { intent: 'task' }), {
      launchers: scriptedLaunchers(taskHappy()), appendRunFn: jest.fn(), statsFn: () => [],
      installSignalAbortFn: noSignals,
    });
    expect(exitCode).toBe(0);
    expect((run.degrades || []).filter(d => d.channel === 'ledger-skipped')).toEqual([]);
  });
});

// v4.9 W7 T-A (#146): a task run's chair synthesizes an ANSWER — the packet
// asks for one, the parser reads one, and verdict.json carries it. Driven
// through the REAL runCouncil so every hop of the fork is exercised: run.js →
// chair-packet-file.js :: buildChairPacketFile (intent off the record's meta) →
// briefings-chair.js :: buildChairPacket → run-chair.js's parse + repair.
describe('v4.9 W7 (#146): the TASK chair answers instead of verdicting', () => {
  const chairTask = require('../../src/council/briefings-chair-task');
  const taskScript = (chairText) => {
    const script = happyScript();
    script['abc123-ch1'] = () => okWave([mkLeg('deepseek', chairText, 'complete', 0.03)]);
    return script;
  };
  const deps = (launchers) => ({
    launchers, appendRunFn: jest.fn(), statsFn: () => [], installSignalAbortFn: noSignals,
  });
  const readInput = () => JSON.parse(
    fs.readFileSync(path.join(tmp, 'council-abc123', 'tally-input.json'), 'utf-8'));
  const readPacket = () =>
    fs.readFileSync(path.join(tmp, 'council-abc123', 'chair-packet.md'), 'utf-8');

  test("task run: the chair's ANSWER: Converged becomes overallVerdict, clean", async () => {
    const launchers = scriptedLaunchers(
      taskScript('Synthesis.\n\nRESIDUAL RISK\nNone.\n\nANSWER: Converged'));
    const { exitCode } = await runCouncil(baseOptions(tmp, { intent: 'task' }), deps(launchers));
    expect(exitCode).toBe(0);
    expect(readVerdict().overallVerdict).toBe('Converged');
    expect(readVerdict().intent).toBe('task');
    expect(readInput().runStats.find(r => r.wasChair).conformance).toBe('clean');
    // No repair: the terminal line parsed on the first pass.
    expect(launchers.calls.some(c => c.waveId === 'abc123-ch4')).toBe(false);
  });

  test('the packet a task chair is paid to read carries the ANSWER scale and the caveat', async () => {
    const launchers = scriptedLaunchers(taskScript('S.\n\nANSWER: Split'));
    await runCouncil(baseOptions(tmp, { intent: 'task' }), deps(launchers));
    const packet = readPacket();
    expect(launchers.calls.find(c => c.waveId === 'abc123-ch1').prompt).toBe(packet);
    expect(packet).toContain('begin immediately with the answer.');
    expect(packet).toContain(chairTask.TASK_CHAIR_SYNTHESIS);
    expect(packet).toContain(chairTask.TASK_CONCURRENCE_CAVEAT);
    expect(packet).toContain(chairTask.ANSWER_SCALE_ADDENDUM);
    expect(packet).not.toContain('VERDICT');
    expect(readVerdict().overallVerdict).toBe('Split');
  });

  test('review control: the same run WITHOUT intent gets the byte-identical VERDICT packet', async () => {
    const launchers = scriptedLaunchers(happyScript());
    await runCouncil(baseOptions(tmp), deps(launchers));
    const packet = readPacket();
    expect(packet).toContain('begin immediately with the verdict.');
    expect(packet).toContain('VERDICT: Ship it');
    expect(packet).not.toContain('ANSWER');
    expect(packet).not.toContain(chairTask.TASK_CONCURRENCE_CAVEAT);
  });

  test('task run missing the line: the ch4 repair asks for the ANSWER phrases, carrying the synthesis', async () => {
    const script = taskScript('Prose only, no answer line.');
    script['abc123-ch4'] = () => okWave([mkLeg('deepseek', 'ANSWER: Split')]);
    const launchers = scriptedLaunchers(script);
    const { exitCode } = await runCouncil(baseOptions(tmp, { intent: 'task' }), deps(launchers));
    expect(exitCode).toBe(0);
    const ch4 = launchers.calls.find(c => c.waveId === 'abc123-ch4');
    expect(ch4.prompt).toContain('ANSWER: Converged');
    expect(ch4.prompt).toContain('ANSWER: Split');
    expect(ch4.prompt).toContain('ANSWER: Insufficient');
    expect(ch4.prompt).not.toContain('VERDICT');
    expect(ch4.prompt).toContain('Prose only, no answer line.');   // LC-12 carries
    expect(readVerdict().overallVerdict).toBe('Split');
    expect(readInput().runStats.find(r => r.wasChair).conformance).toBe('repaired');
  });

  test("task run with no parseable line at all: the chair-failed why names ANSWER", async () => {
    const script = taskScript('Prose only, forever.');
    script['abc123-ch4'] = () => okWave([mkLeg('deepseek', 'still no terminal line')]);
    const { exitCode, run } = await runCouncil(baseOptions(tmp, { intent: 'task' }),
      deps(scriptedLaunchers(script)));
    expect(exitCode).toBe(2);
    expect(readVerdict().overallVerdict).toBeNull();
    expect((run.degrades || []).find(d => d.channel === 'chair-failed').why)
      .toBe('the chair ran but its output carried no parseable ANSWER: line');
  });

  test('review control: the same failure names VERDICT', async () => {
    const script = happyScript();
    script['abc123-ch1'] = () => okWave([mkLeg('deepseek', 'Prose only, forever.', 'complete', 0.03)]);
    script['abc123-ch4'] = () => okWave([mkLeg('deepseek', 'still no terminal line')]);
    const { exitCode, run } = await runCouncil(baseOptions(tmp), deps(scriptedLaunchers(script)));
    expect(exitCode).toBe(2);
    expect((run.degrades || []).find(d => d.channel === 'chair-failed').why)
      .toBe('the chair ran but its output carried no parseable VERDICT: line');
  });

  // ── PR #200 tail C4 — the EFFECT line forks its noun too ───────────────────
  //
  // The `why` immediately above has forked on intent since W7; the `effect`
  // beside it did not, so a task run whose chair failed was told "the verdict is
  // written with overallVerdict null" — the one scale W7 exists to keep off a
  // task run, in the very note explaining the loss. MEASURED 2026-08-26: `what`
  // ("the council has no chair synthesis") needs no fork — "chair synthesis" is
  // the same noun on both scales — and the `overallVerdict` KEY is genuinely
  // scale-independent (src/council/verdict.js :: buildVerdict emits it whatever
  // the intent), so only the leading noun moves.
  //
  // ── NAMED MUTANT "EFFECTNOUNFLAT" ─────────────────────────────────────────
  // MUTATION: in src/council/run-chair.js, collapse the effect ternary back to
  // the flat literal `'the verdict is written with overallVerdict null; will
  // exit degraded (2)'`.
  // MEASURED 2026-08-26, RED SET 1 of 45, applied and reverted BY HAND (restore
  // verified: 45 passed, the pre-mutant baseline). Scope — `npx jest
  // tests/council/run-chair.test.js --maxWorkers=2` = 1 suite / 45 tests:
  //   run-chair 1 — "task run: the chair-failed EFFECT names the answer".
  // ⚠️ The review control below survives it honestly: the review branch of the
  // ternary IS that literal, byte for byte, which is the pin's whole claim.
  // ⚠️ RE-RUN, NEVER RENUMBER (house rule, tests/council/chair-packet-seat-mutants.js).
  test('task run: the chair-failed EFFECT names the answer, not the verdict', async () => {
    const script = taskScript('Prose only, forever.');
    script['abc123-ch4'] = () => okWave([mkLeg('deepseek', 'still no terminal line')]);
    const { exitCode, run } = await runCouncil(baseOptions(tmp, { intent: 'task' }),
      deps(scriptedLaunchers(script)));
    expect(exitCode).toBe(2);
    const d = (run.degrades || []).find(x => x.channel === 'chair-failed');
    expect(d.effect).toBe('the answer is written with overallVerdict null; will exit degraded (2)');
    // `what` is intent-neutral and stays one text on both scales.
    expect(d.what).toBe('the council has no chair synthesis');
  });

  test('review control: the EFFECT is byte-identical to its pre-fork self', async () => {
    const script = happyScript();
    script['abc123-ch1'] = () => okWave([mkLeg('deepseek', 'Prose only, forever.', 'complete', 0.03)]);
    script['abc123-ch4'] = () => okWave([mkLeg('deepseek', 'still no terminal line')]);
    const { exitCode, run } = await runCouncil(baseOptions(tmp), deps(scriptedLaunchers(script)));
    expect(exitCode).toBe(2);
    const d = (run.degrades || []).find(x => x.channel === 'chair-failed');
    expect(d.effect).toBe('the verdict is written with overallVerdict null; will exit degraded (2)');
    expect(d.what).toBe('the council has no chair synthesis');
  });

  // The scales are disjoint END TO END, not just in the parser: a REVIEW run
  // whose chair emits an ANSWER line has produced NO verdict, and the run must
  // spend its one repair rather than silently scoring the wrong scale.
  test('a review run never reads an ANSWER line: ch4 fires and supplies the VERDICT', async () => {
    const script = happyScript();
    script['abc123-ch1'] = () => okWave([mkLeg('deepseek', 'S.\n\nANSWER: Converged', 'complete', 0.03)]);
    script['abc123-ch4'] = () => okWave([mkLeg('deepseek', 'VERDICT: Ship it')]);
    const launchers = scriptedLaunchers(script);
    const { exitCode } = await runCouncil(baseOptions(tmp), deps(launchers));
    expect(exitCode).toBe(0);
    expect(launchers.calls.find(c => c.waveId === 'abc123-ch4').prompt)
      .toContain('VERDICT: Fundamental rethink');
    expect(readVerdict().overallVerdict).toBe('Ship it');
    expect(readInput().runStats.find(r => r.wasChair).conformance).toBe('repaired');
  });
});

describe('chair VERDICT-line repair (one re-prompt)', () => {
  // v4.3 Task 3 (spec §7.2): the ch4 VERDICT-repair launch is a SEPARATE call
  // site from the ch1/ch2/ch3 chain (attemptChair) — its own attribution wiring.
  test('the VERDICT-repair (-ch4) launch also carries council attribution', async () => {
    const script = happyScript();
    script['abc123-ch1'] = () => okWave([mkLeg('deepseek', 'Great synthesis, no verdict line.', 'complete', 0.03)]);
    script['abc123-ch4'] = () => okWave([mkLeg('deepseek', 'VERDICT: Fundamental rethink')]);
    const launchers = scriptedLaunchers(script);
    await runCouncil(baseOptions(tmp, { councilName: 'nightly-council', tag: 'sprint42' }), {
      launchers, appendRunFn: jest.fn(), statsFn: () => [], installSignalAbortFn: noSignals,
    });
    const ch4 = launchers.calls.find(c => c.waveId === 'abc123-ch4');
    // v4.7 F8 D16 (T7 review): the -ch4 repair is its OWN launch site, distinct
    // from ch1/ch2/ch3 — pinned separately so a fix to one can't hide a
    // regression in the other.
    expect(ch4).toMatchObject({ councilRunId: 'abc123', councilName: 'nightly-council', tag: 'sprint42' });
  });

  test('LC-12: the -ch4 repair carries the synthesis it must verdict on', async () => {
    // buildChairRepairPrompt took NO arguments at all, so a fresh repair session
    // was asked to pick a verdict on a synthesis it had never read. The chair leg
    // SUCCEEDED here — only the VERDICT line is missing.
    const synthesis = 'The bench converged on three blockers in the migration plan.';
    const script = happyScript();
    script['abc123-ch1'] = () => okWave([mkLeg('deepseek', synthesis, 'complete', 0.03)]);
    script['abc123-ch4'] = () => okWave([mkLeg('deepseek', 'VERDICT: Fix these first')]);
    const launchers = scriptedLaunchers(script);
    await runCouncil(baseOptions(tmp), {
      launchers, appendRunFn: jest.fn(), statsFn: () => [], installSignalAbortFn: noSignals,
    });
    const ch4 = launchers.calls.find(c => c.waveId === 'abc123-ch4');
    expect(ch4.prompt).toContain(synthesis);
    expect(ch4.prompt).toContain('YOUR SYNTHESIS');
    expect(ch4.prompt).toContain('VERDICT: Ship it');   // the three-way choice survives
  });

  test('missing VERDICT → repair -ch4 supplies it → exit 0', async () => {
    const script = happyScript();
    script['abc123-ch1'] = () => okWave([mkLeg('deepseek', 'Great synthesis, no verdict line.', 'complete', 0.03)]);
    script['abc123-ch4'] = () => okWave([mkLeg('deepseek', 'VERDICT: Fundamental rethink')]);
    const { exitCode } = await runCouncil(baseOptions(tmp), {
      launchers: scriptedLaunchers(script), appendRunFn: jest.fn(), statsFn: () => [],
      installSignalAbortFn: noSignals,
    });
    expect(exitCode).toBe(0);
    expect(readVerdict().overallVerdict).toBe('Fundamental rethink');
  });

  test('still missing after the one repair → keep prose, overallVerdict null, exit 2', async () => {
    const script = happyScript();
    script['abc123-ch1'] = () => okWave([mkLeg('deepseek', 'Prose only, forever.', 'complete', 0.03)]);
    script['abc123-ch4'] = () => okWave([mkLeg('deepseek', 'still no verdict line')]);
    const { exitCode } = await runCouncil(baseOptions(tmp), {
      launchers: scriptedLaunchers(script), appendRunFn: jest.fn(), statsFn: () => [],
      installSignalAbortFn: noSignals,
    });
    expect(exitCode).toBe(2);
    expect(readVerdict().overallVerdict).toBeNull();
    // chair prose is kept (spec: "keep chair prose")
    expect(fs.readFileSync(path.join(tmp, 'council-abc123', 'chair-output.md'), 'utf-8'))
      .toContain('Prose only, forever.');
  });

  // Item 10, final-review consolidated wave: mirrors the "still missing after
  // the one repair" test above, but for a ch4 that LAUNCHED and then FAILED
  // outright (status 'error', no summary at all) rather than one that
  // completed with prose simply lacking a VERDICT line. run-chair.js's
  // `if (repair.leg)` guard (item 3's comment fix) pushes a repair row for
  // ANY launched ch4 leg regardless of its status — repair.leg is the raw,
  // un-nulled leg — so this pins that the row still appears (carrying the
  // leg's own error status) and that chairConformance still resolves to
  // 'unstructured' off the empty/failed repair summary.
  test('ch4 launches but its own leg FAILS (status error, no VERDICT): the repair row still appears with an error status; chairConformance is unstructured', async () => {
    const script = happyScript();
    script['abc123-ch1'] = () => okWave([mkLeg('deepseek', 'Prose only, forever.', 'complete', 0.03)]);
    script['abc123-ch4'] = () => okWave([mkLeg('deepseek', '', 'error', 0.01, 'abc123-ch4')], 1, 'error');
    const { exitCode } = await runCouncil(baseOptions(tmp), {
      launchers: scriptedLaunchers(script), appendRunFn: jest.fn(), statsFn: () => [],
      installSignalAbortFn: noSignals,
    });
    expect(exitCode).toBe(2);
    expect(readVerdict().overallVerdict).toBeNull();
    const input = JSON.parse(fs.readFileSync(path.join(tmp, 'council-abc123', 'tally-input.json'), 'utf-8'));
    const repairRows = input.runStats.filter(r => r.role === 'repair');
    expect(repairRows).toHaveLength(1);
    expect(repairRows[0]).toMatchObject({ model: 'deepseek', wasChair: false, status: 'error', waveId: 'abc123-ch4' });
    expect(input.runStats.find(r => r.wasChair).conformance).toBe('unstructured');
  });

  test('chair completes verdict-less but its cost trips --max-cost: repair skipped, conformance unstructured, exit 2', async () => {
    const script = happyScript();
    script['abc123-ch1'] = () => okWave([mkLeg('deepseek', 'Prose but no verdict line at all.', 'complete', 0.03)]);
    const launchers = scriptedLaunchers(script);
    const { exitCode } = await runCouncil(baseOptions(tmp, { maxCost: 0.08 }), {
      launchers, appendRunFn: jest.fn(), statsFn: () => [], installSignalAbortFn: noSignals,
    });
    expect(exitCode).toBe(2);
    expect(launchers.calls.some(c => c.waveId === 'abc123-ch4')).toBe(false); // repair skipped by budget
    const input = JSON.parse(fs.readFileSync(path.join(tmp, 'council-abc123', 'tally-input.json'), 'utf-8'));
    expect(input.runStats.find(r => r.wasChair).conformance).toBe('unstructured');
    expect(readVerdict().overallVerdict).toBeNull();
  });

  /**
   * #257 R-X27 — the ninth reader, on this surface. `parseChairTerminal`
   * (parse-stage2.js :: parseTerminalLine) scans EVERY line and keeps the LAST
   * match, so a ch4 repair leg that answered only in its reasoning channel
   * hands the council a verdict out of its own deliberation: `overallVerdict`
   * is set and `chairConformance` reads 'repaired'. It is no repair. The
   * summary is stood down at the parse, and the EXISTING no-parseable-line arm
   * of chair-failed fires — the same outcome as a repair that simply never
   * produced a line (the test two above this one).
   */
  const REASONING_TEXT = 'Let me carefully analyze the bench before I answer.';
  // A ch4 repair leg carrying a VERDICT line inside its deliberation. `promoted`
  // is the ONLY difference between the two tests below.
  const ch4Leg = (promoted) => ({
    ...mkLeg('deepseek', `${REASONING_TEXT}\nVERDICT: Ship it`, 'complete', 0.01, 'abc123-ch4'),
    ...(promoted ? { promoted: true, finish: 'stop',
      usage: { tokens: { reasoning: 40332, output: 1 }, cost: { amount: 0.01, source: 'reported' } } } : {}),
  });
  const ch4Script = (promoted) => {
    const script = happyScript();
    script['abc123-ch1'] = () => okWave([mkLeg('deepseek', 'Great synthesis, no verdict line.', 'complete', 0.03)]);
    script['abc123-ch4'] = () => okWave([ch4Leg(promoted)]);
    return script;
  };

  test('a PROMOTED ch4 repair supplies no VERDICT line even though its reasoning contains one: overallVerdict null, the no-parseable-line chair-failed arm, exit 2 (#257 R-X27)', async () => {
    const { exitCode, run } = await runCouncil(baseOptions(tmp), {
      launchers: scriptedLaunchers(ch4Script(true)), appendRunFn: jest.fn(), statsFn: () => [],
      installSignalAbortFn: noSignals,
    });
    expect(exitCode).toBe(2);
    expect(readVerdict().overallVerdict).toBeNull();
    // The EXISTING arm, verbatim — R-X27 adds no wording (run-chair.js:221).
    const chairFailed = (run.degrades || []).find(d => d.channel === 'chair-failed');
    expect(chairFailed).toBeDefined();
    expect(chairFailed.why).toBe('the chair ran but its output carried no parseable VERDICT: line');
    const input = JSON.parse(fs.readFileSync(path.join(tmp, 'council-abc123', 'tally-input.json'), 'utf-8'));
    expect(input.runStats.find(r => r.wasChair).conformance).toBe('unstructured');
    // The repair LAUNCHED and was paid for, so its row stands — minted by
    // buildRunStatsEntry from repair.leg, so `promoted: true` rides it unchanged.
    const repairRows = input.runStats.filter(r => r.role === 'repair');
    expect(repairRows).toHaveLength(1);
    expect(repairRows[0]).toMatchObject({ model: 'deepseek', wasChair: false, status: 'complete',
      waveId: 'abc123-ch4', conformance: 'unstructured', promoted: true });
  });

  test('positive control: the SAME ch4 summary on a NON-promoted leg still repairs — overallVerdict Ship it, conformance repaired, exit 0', async () => {
    const { exitCode } = await runCouncil(baseOptions(tmp), {
      launchers: scriptedLaunchers(ch4Script(false)), appendRunFn: jest.fn(), statsFn: () => [],
      installSignalAbortFn: noSignals,
    });
    expect(exitCode).toBe(0);
    expect(readVerdict().overallVerdict).toBe('Ship it');
    const input = JSON.parse(fs.readFileSync(path.join(tmp, 'council-abc123', 'tally-input.json'), 'utf-8'));
    expect(input.runStats.find(r => r.wasChair).conformance).toBe('repaired');
    expect(input.runStats.find(r => r.role === 'repair').conformance).toBe('clean');
  });
});
