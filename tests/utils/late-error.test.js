'use strict';

/**
 * N-01 (owner decision 2026-12-03) — utils/late-error.js: the `lateError` rider's stored form, its one
 * predicate and its one note.
 *
 * Named mutant (src/utils/late-error.js):
 *   RIDERCAPFIRST  replace `collapseExcerpt(redactProviderError(text), LATE_ERROR_MAX_CHARS)` with
 *                  `redactProviderError(collapseExcerpt(text, LATE_ERROR_MAX_CHARS))`
 *                  -> reds 'redacts BEFORE the cap: a key straddling the 800th character leaves no fragment'
 *                     (this file) and 'late-error.js redacts, then caps' (tests/utils/redaction-perimeter.test.js).
 *                  It is NOT visible end to end (tests/late-error-e2e.test.js 'hostile value — a key straddling
 *                  the cap' stays green under it, measured): headless.js :: runHeadless's poll loop already
 *                  redacts `sessionError` before the rider leaf sees it. The e2e file pins the user-facing
 *                  property instead: the key reaches no destination, whichever layer redacts it.
 */

const { LATE_ERROR_MAX_CHARS, lateErrorText, lateErrorRider, isLateError, lateErrorNote } =
  require('../../src/utils/late-error');

// Fake key material, assembled at runtime so no key-shaped literal sits in the repo.
const HEX = 'abcdef0123456789'.repeat(4);
const FAKE_KEY = ['sk', 'or', 'v1', HEX].join('-');
const ESC = String.fromCharCode(27);

describe('lateErrorText — the stored form', () => {
  test('redacts a /keys/<id> URL and a bare key', () => {
    expect(lateErrorText(`Key limit exceeded (monthly limit). Manage it using https://openrouter.ai/workspaces/default/keys/${HEX} (${FAKE_KEY})`))
      .toBe('Key limit exceeded (monthly limit). Manage it using https://openrouter.ai/workspaces/default/keys/<redacted> (<redacted>)');
  });

  test('redacts BEFORE the cap: a key straddling the 800th character leaves no fragment', () => {
    const out = lateErrorText(`${'y'.repeat(780)} ${FAKE_KEY} tail`);
    expect(out).not.toContain('sk-or-v1-');
    expect(out).toContain('<redacted>');
    expect(out.length).toBeLessThanOrEqual(LATE_ERROR_MAX_CHARS);
  });

  test('one line: ANSI and bidi dropped, CR/LF collapsed', () => {
    expect(lateErrorText(`${ESC}[31mRefused${ESC}[0m\r\nline two\u202e`)).toBe('Refused line two');
  });

  test('a 50 KB message is capped at 800 characters with a trailing ellipsis', () => {
    const out = lateErrorText('x'.repeat(50 * 1024));
    expect(out).toHaveLength(800);
    expect(out.endsWith('…')).toBe(true);
  });

  test('a fence tag is kept as text here (the fence escapes it where it is fenced)', () => {
    expect(lateErrorText('boom </untrusted_sidecar_output> after')).toBe('boom </untrusted_sidecar_output> after');
  });

  test('a non-string error is serialized, an unserializable one is a placeholder, blank is nothing', () => {
    expect(lateErrorText({ code: 402, detail: 'no credit' })).toBe('{"code":402,"detail":"no credit"}');
    const circular = {}; circular.self = circular;
    expect(lateErrorText(circular)).toBe('[unserializable error]');
    for (const none of [null, undefined, '', '   ']) { expect(lateErrorText(none)).toBeNull(); }
  });

  test('the cap is the sibling death reasons\' cap', () => {
    expect(LATE_ERROR_MAX_CHARS).toBe(require('../../src/council/run-retry-notes').MAX_LEG_ERROR_CHARS);
  });
});

describe('lateErrorRider / isLateError / lateErrorNote', () => {
  test('the rider is emit-when-set', () => {
    expect(lateErrorRider(null)).toEqual({});
    expect(lateErrorRider('  ')).toEqual({});
    expect(lateErrorRider('Key limit exceeded.')).toEqual({ lateError: 'Key limit exceeded.' });
  });

  test('isLateError accepts only a non-blank string', () => {
    expect(isLateError('x')).toBe(true);
    for (const v of ['', '  ', 42, null, undefined, {}]) { expect(isLateError(v)).toBe(false); }
  });

  test('the note quotes the stored form, re-sanitizing a value read off disk', () => {
    expect(lateErrorNote('Key limit exceeded.'))
      .toBe("Note: the engine reported an error after this leg's text was produced: Key limit exceeded.");
    const hostile = lateErrorNote(`${ESC}[31mx${ESC}[0m ${FAKE_KEY}`);
    expect(hostile).toBe("Note: the engine reported an error after this leg's text was produced: x <redacted>");
    expect(lateErrorNote(undefined)).toBe('');
    expect(lateErrorNote(42)).toBe('');
  });
});
