// tests/sidecar/fanout-output.test.js
'use strict';

const { formatWaveHuman, fmtDuration } = require('../../src/sidecar/fanout-output');

describe('formatWaveHuman', () => {
  const wave = {
    waveId: 'deadbeef',
    status: 'partial',
    counts: { total: 2, complete: 1, error: 0, timeout: 1, aborted: 0 },
    durationMs: 65000,
    legs: [
      { taskId: 'deadbeef-1', modelInput: 'gemini', model: 'openrouter/google/gemini-3.5', status: 'complete', durationMs: 60000, summary: 'Gemini summary text', error: null },
      { taskId: 'deadbeef-2', modelInput: 'gpt', model: 'openrouter/openai/gpt-6', status: 'timeout', durationMs: 65000, summary: null, error: null },
    ],
  };

  it('renders one section per leg in order, plus a status footer', () => {
    const out = formatWaveHuman(wave);
    const gemIdx = out.indexOf('gemini');
    const gptIdx = out.indexOf('gpt');
    expect(gemIdx).toBeGreaterThan(-1);
    expect(gptIdx).toBeGreaterThan(gemIdx);
    expect(out).toContain('Gemini summary text');
    expect(out).toContain('deadbeef');
    expect(out).toContain('partial');
    expect(out).toContain('timeout');
  });

  it('shows a placeholder for legs without a summary', () => {
    const out = formatWaveHuman(wave);
    expect(out).toContain('(no output)');
  });

  it('renders a top-level wave error when present', () => {
    const out = formatWaveHuman({ ...wave, error: 'Error: --models requires a comma-separated list' });
    expect(out).toContain('Error: --models requires');
  });
});

describe('fmtDuration', () => {
  const { fmtDuration } = require('../../src/sidecar/fanout-output');
  it('formats null, zero, seconds and minutes', () => {
    expect(fmtDuration(null)).toBe('-');
    expect(fmtDuration(undefined)).toBe('-');
    expect(fmtDuration(0)).toBe('0s');
    expect(fmtDuration(42000)).toBe('42s');
    expect(fmtDuration(65000)).toBe('1m5s');
  });
});

describe('formatWaveHuman cost', () => {
  const { formatWaveHuman } = require('../../src/sidecar/fanout-output');
  const wave = {
    waveId: 'wv1', status: 'complete', counts: { total: 2, complete: 2 }, durationMs: 12000,
    legs: [
      { taskId: 'wv1-1', modelInput: 'gemini', model: 'g', status: 'complete', durationMs: 6000, summary: 'ok',
        usage: { cost: { amount: 0.0123, source: 'reported' } } },
      { taskId: 'wv1-2', modelInput: 'deepseek', model: 'd', status: 'complete', durationMs: 6000, summary: 'ok',
        usage: { cost: { amount: 0.002, source: 'estimated' } } },
    ],
    usage: { cost: { amount: 0.0143, source: 'mixed' } },
  };
  test('shows a per-leg cost cell with source markers', () => {
    const out = formatWaveHuman(wave);
    expect(out).toContain('$0.0123');   // reported
    expect(out).toContain('~$0.0020');  // estimated
  });
  test('shows a wave total cost line', () => {
    expect(formatWaveHuman(wave)).toMatch(/Wave cost: ~\$0\.0143/);
  });
  test('a leg with no usage renders an em dash, not a crash', () => {
    const noUsage = { ...wave, legs: [{ taskId: 'x', modelInput: 'm', model: 'm', status: 'error', durationMs: 1 }],
      usage: undefined };
    expect(() => formatWaveHuman(noUsage)).not.toThrow();
    expect(formatWaveHuman(noUsage)).toContain('—');
  });
});

/**
 * #257 R1 (owner decision 2026-12-03): fanout marks a promoted leg inside its own section, which
 * also covers `fanout --retry-failed` and `amicus read <waveId>` (both render through
 * formatWaveHuman). Named mutants: FANOUTNOTEDROPPED — delete `if (note) { lines.push(note); }`
 * → "the note follows the reasoning …", "exactly one note …", "unreported usage …" and HOSTILE go red;
 * FANOUTFINISHRAW — in formatWaveHuman replace `reasoningOnlyAnswerNote(promotedFacts(leg))` with
 * `reasoningOnlyAnswerNote(promotedFacts(leg) && { ...promotedFacts(leg), finish: leg.finish })`
 * → measured red: HOSTILE only (the `&&` guard keeps non-promoted legs unchanged).
 */
describe('#257 R1 — a promoted leg is marked inside its own section', () => {
  const NOTE = "Note: the text shown is the model's reasoning — it answered only in its reasoning channel (4000 reasoning / 1 output tokens, finish 'stop').";
  const promotedLeg = { taskId: 'w1-1', modelInput: 'qwen', model: 'q', status: 'complete', promoted: true, finish: 'stop',
    summary: 'Let me think...', durationMs: 1000,
    usage: { tokens: { input: 10, output: 1, reasoning: 4000, cacheRead: 0, cacheWrite: 0 }, cost: null } };
  const plainLeg = { taskId: 'w1-2', modelInput: 'glm', model: 'g', status: 'complete', summary: 'Real answer', durationMs: 1000, usage: null };
  const waveOf = (legs) => ({ waveId: 'w1', status: 'complete', counts: { complete: legs.length, total: legs.length },
    durationMs: 1000, legs, usage: { cost: null } });

  test('the note follows the reasoning, inside that leg section, before the next banner', () => {
    const lines = formatWaveHuman(waveOf([promotedLeg, plainLeg])).split('\n');
    expect(lines.slice(0, 5)).toEqual([
      '──────── qwen (w1-1) ────────', 'Let me think...', NOTE, '', '──────── glm (w1-2) ────────',
    ]);
  });

  test('exactly one note: the plain leg and the footer carry none', () => {
    const out = formatWaveHuman(waveOf([promotedLeg, plainLeg]));
    expect(out.split('\n').filter(l => l.includes('reasoning channel'))).toEqual([NOTE]);
  });

  // GREEN at base (preservation pin), proved by mutant NOTEGUARDDROPPED in tests/council/promoted.test.js.
  test('a leg document written before the field existed, or not promoted, prints no note', () => {
    const old = { ...promotedLeg, promoted: undefined };
    const out = formatWaveHuman(waveOf([old, { ...promotedLeg, promoted: 'true' }, plainLeg]));
    expect(out).not.toContain('reasoning channel');
  });

  test('unreported usage says "token usage not reported"', () => {
    const out = formatWaveHuman(waveOf([{ ...promotedLeg, usage: null, finish: undefined }]));
    expect(out.split('\n')[2]).toBe("Note: the text shown is the model's reasoning — it answered only in its reasoning channel (token usage not reported).");
  });

  test('HOSTILE: a provider-chosen finish reaches the section only as identifier characters', () => {
    const out = formatWaveHuman(waveOf([{ ...promotedLeg, finish: '[click](http://x) @someone' }]));
    expect(out.split('\n')[2]).toBe("Note: the text shown is the model's reasoning — it answered only in its reasoning channel (4000 reasoning / 1 output tokens, finish 'clickhttp:xsomeone').");
  });
});

describe('a failed leg that left text says why, inside its own section (#372)', () => {
  const wave = (leg) => ({ waveId: 'w1', status: 'error', counts: { complete: 0, total: 1 }, durationMs: 1000, usage: { cost: null },
    legs: [{ taskId: 'w1-1', modelInput: 'glm', model: 'g', status: 'error', summary: 'Half an answer', durationMs: 1000, usage: null, ...leg }] });
  const section = (leg) => { const lines = formatWaveHuman(wave(leg)).split('\n'); return lines.slice(1, lines.indexOf('')); };

  test.each(['error', 'crashed'])('%s: the status and the reason, then the text', (status) => {
    expect(section({ status, error: 'Key limit exceeded (monthly limit)' })).toEqual([`[${status}: Key limit exceeded (monthly limit)]`, 'Half an answer']);
  });

  test('the reason is redacted and one line; without one it reads Unknown error', () => {
    const key = `sk-${'or-v1-'}${'0123456789abcdef'.repeat(4)}`;
    expect(section({ error: `bad key ${key}\nsecond${String.fromCharCode(27)}[31m line` })).toEqual(['[error: bad key <redacted> second line]', 'Half an answer']);
    expect(section({ error: null })).toEqual(['[error: Unknown error]', 'Half an answer']);
  });

  // Named mutant EVERYLEG: the line printed whatever the leg's status.
  test('a leg of any other status, and a failed one with no text, print what they did', () => {
    for (const status of ['complete', 'timeout', 'aborted']) {
      expect(section({ status, error: 'why' })).toEqual(['Half an answer']);
    }
    expect(section({ summary: null, error: 'why' })).toEqual(['(no output) [error: why]']);
  });
});
