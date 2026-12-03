'use strict';

/**
 * N-01 (owner decision 2026-12-03) — utils/late-error.js: the `lateError` rider's stored form, its one
 * predicate and its one note.
 *
 * Named mutant (src/utils/late-error.js):
 *   RIDERCAPFIRST  replace `collapseExcerpt(redactProviderError(rawText(raw)), LATE_ERROR_MAX_CHARS)` with
 *                  `redactProviderError(collapseExcerpt(rawText(raw), LATE_ERROR_MAX_CHARS))`
 *                  -> reds 'redacts BEFORE the cap: a key straddling the 800th character leaves no fragment'
 *                     and 'an Error message is redacted and capped like any other text' (this file), and
 *                     'late-error.js redacts, then caps' (tests/utils/redaction-perimeter.test.js).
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

  test('a non-string error is serialized, an unserializable one is a placeholder, no error at all is nothing', () => {
    expect(lateErrorText({ code: 402, detail: 'no credit' })).toBe('{"code":402,"detail":"no credit"}');
    const circular = {}; circular.self = circular;
    expect(lateErrorText(circular)).toBe('[unserializable error]');
    for (const none of [null, undefined]) { expect(lateErrorText(none)).toBeNull(); }
  });

  test('the cap is the sibling death reasons\' cap', () => {
    expect(LATE_ERROR_MAX_CHARS).toBe(require('../../src/council/run-retry-notes').MAX_LEG_ERROR_CHARS);
  });
});

describe('lateErrorRider / isLateError / lateErrorNote', () => {
  test('the rider is emit-when-set', () => {
    expect(lateErrorRider(null)).toEqual({});
    expect(lateErrorRider(undefined)).toEqual({});
    expect(lateErrorRider('  ')).toEqual({ lateError: '(no message)' }); // an error with no text is still an error (fix round 1, M3)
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

/**
 * N-01 fix round 1 (review M3): an error that carries no usable text still leaves a rider saying one
 * occurred, and the shapes the engine and SDK produce store their text. The mirror
 * (conversation-mirror.js :: mirrorMessages) hands over `info.error.data.message` (a string per every SDK
 * error type in @opencode-ai/sdk types.gen.d.ts, but not enforced), else `info.error.name`, else
 * 'Unknown model error'; the #37 seed and the in-loop reasons are amicus-authored strings.
 * Named mutants (src/utils/late-error.js):
 *   NOMESSAGEDROPPED   return `out ? out : null` instead of the placeholder -> reds the five '…: the rider says an
 *                      error occurred' cases, 'an Error stores its message, …', 'the rider is emit-when-set' and
 *                      the e2e 'data.message whitespace only: …' (measured).
 *   ERRORSERIALIZED    drop the message pick for objects -> reds 'an Error stores its message, …', 'an object with a
 *                      nested message, …' and the e2e 'data.message an Error' / 'an object with a nested message'.
 */
describe('lateErrorText — shapes with no usable text, and object shapes (M3)', () => {
  const ESC2 = String.fromCharCode(27);
  test.each([
    ['an empty string', ''],
    ['whitespace and newlines', `   ${String.fromCharCode(10)} `],
    ['only an ANSI sequence', `${ESC2}[31m${ESC2}[0m`],
    ['an empty object', {}],
    ['an empty array', []],
  ])('%s: the rider says an error occurred', (_n, raw) => {
    expect(lateErrorText(raw)).toBe('(no message)');
    expect(lateErrorRider(raw)).toEqual({ lateError: '(no message)' });
  });
  test('an Error stores its message, and its name when the name adds information', () => {
    expect(lateErrorText(new Error('boom'))).toBe('boom');
    expect(lateErrorText(new TypeError('bad input'))).toBe('TypeError: bad input');
    expect(lateErrorText(new Error(''))).toBe('(no message)');
    const named = new Error('limit reached'); named.name = 'APIError';
    expect(lateErrorText(named)).toBe('APIError: limit reached');
  });
  test('an Error message is redacted and capped like any other text', () => {
    const out = lateErrorText(new Error(`${'y'.repeat(780)} ${FAKE_KEY} tail`));
    expect(out).not.toContain('sk-or-v1-');
    expect(out.length).toBeLessThanOrEqual(LATE_ERROR_MAX_CHARS);
  });
  test('an object with a nested message, error.message or data.message stores that text', () => {
    expect(lateErrorText({ message: 'top', code: 1 })).toBe('top');
    expect(lateErrorText({ error: { message: 'inner' } })).toBe('inner');
    expect(lateErrorText({ data: { message: 'from data' } })).toBe('from data');
    expect(lateErrorText({ message: '  ', data: { message: 'fallback' } })).toBe('fallback');
  });
});

/**
 * N-01 polish round (re-review N1): `rawText` reads properties of an arbitrary value on the leg's SUCCESS
 * return, so a throwing getter must never escape (a throw there turns a completed leg into an error leg).
 * Named mutant GETTERUNGUARDED: move the property reads out of the try in late-error.js :: rawText
 *   -> reds the four cases below and the circular-object case of 'a non-string error is serialized, …' (measured).
 */
describe('lateErrorText never throws on a hostile object (N1)', () => {
  const throwing = (path) => {
    const boom = () => { throw new Error('getter exploded'); };
    if (path === 'message') { return Object.defineProperty({}, 'message', { get: boom, enumerable: true }); }
    if (path === 'name') { return Object.defineProperty({ message: '  ' }, 'name', { get: boom, enumerable: true }); }
    if (path === 'error.message') { return { error: Object.defineProperty({}, 'message', { get: boom, enumerable: true }) }; }
    return { data: Object.defineProperty({}, 'message', { get: boom, enumerable: true }) };
  };
  test.each(['message', 'name', 'error.message', 'data.message'])('a throwing `%s` getter: the fixed placeholder, never a throw', (p) => {
    expect(() => lateErrorText(throwing(p))).not.toThrow();
    expect(lateErrorText(throwing(p))).toBe('[unserializable error]');
    expect(lateErrorRider(throwing(p))).toEqual({ lateError: '[unserializable error]' });
  });
});

/**
 * N-01 polish round (re-review N2): a blank message yields to the error's identifying fields — its
 * `name`, then a status code — before the placeholder. A non-blank message is stored as before (a name
 * is prepended only where it already was: an Error-like value whose name adds information).
 * Named mutants (measured): BLANKIGNORESNAME (rawText: drop the name/status line) reds the two 'blank message +
 * name' tests here; MIRRORBLANKMESSAGE (conversation-mirror.js: restore the bare `data.message ||`) reds the two
 * 'data.message whitespace only' cases in tests/late-error-e2e.test.js.
 */
describe('a blank message yields to the name and status code (N2)', () => {
  test('blank message + name: the name', () => {
    expect(lateErrorText({ message: '   ', name: 'APIError' })).toBe('APIError');
  });
  test('blank message + name + status code: both', () => {
    expect(lateErrorText({ name: 'APIError', data: { message: ' ', statusCode: 402 } })).toBe('APIError (status 402)');
    expect(lateErrorText({ data: { message: '', statusCode: 429 } })).toBe('status 429');
  });
  test('blank message and nothing identifying: the placeholder', () => {
    expect(lateErrorText({ message: '   ' })).toBe('(no message)');
  });
  test('a non-blank message is stored as before', () => {
    expect(lateErrorText({ message: 'limit reached', statusCode: 402 })).toBe('limit reached');
    expect(lateErrorText(new TypeError('bad input'))).toBe('TypeError: bad input');
  });
});
