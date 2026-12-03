// tests/utils/redact-provider-error.test.js
'use strict';

/**
 * #256 item 4 — a provider error must not carry a key IDENTIFIER into an
 * uploaded artifact.
 *
 * MEASURED (run 35143585179, 2026-09-16): the r3 gpt retry was refused, and the
 * engine's message error embedded
 * `https://openrouter.ai/workspaces/default/keys/<64 hex>`. That text rode
 * `sessionError` -> `leg.error` -> `metadata.reason` -> `run.json ::
 * degrades[].data.reason` into the run-directory artifact the workflow uploads.
 * It is not the key, but it names the key inside the owner's account, and
 * `redactSecret` (api-key-validation.js) only ever covered the validation path.
 */

const { redactProviderError } = require('../../src/utils/redact-provider-error');

const HEX64 = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';

describe('#256 redactProviderError', () => {
  test('the r3 shape: the key id inside a /keys/ URL is replaced, the rest is intact', () => {
    const raw = 'This request requires more credits, or fewer max_tokens. You requested up to '
      + `64000 tokens, but can only afford 56097. See https://openrouter.ai/workspaces/default/keys/${HEX64} for more.`;
    const out = redactProviderError(raw);
    expect(out).not.toContain(HEX64);
    expect(out).toContain('https://openrouter.ai/workspaces/default/keys/<redacted>');
    // Everything a reader needs is still there — the figures especially.
    expect(out).toContain('can only afford 56097');
    expect(out).toContain(' for more.');
  });

  test('a trailing path segment, query and fragment survive the redaction', () => {
    expect(redactProviderError(`https://openrouter.ai/keys/${HEX64}/settings?tab=limits#x`))
      .toBe('https://openrouter.ai/keys/<redacted>/settings?tab=limits#x');
  });

  test('every occurrence is redacted, not just the first', () => {
    const out = redactProviderError(`a /keys/${HEX64} b /keys/${HEX64.replace(/a/g, 'b')} c`);
    expect(out).toBe('a /keys/<redacted> b /keys/<redacted> c');
  });

  test('an id with dashes and underscores is still an id', () => {
    const id = 'sk_live-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
    expect(id.length).toBeGreaterThanOrEqual(32);
    expect(redactProviderError(`/keys/${id}`)).toBe('/keys/<redacted>');
  });

  /**
   * Council #264 r2 / A3 + D3. The two rules disagreed with each other inside
   * one module: the query rule was case-insensitive and the path rule was not,
   * so `/Keys/<id>` escaped — and neither admitted a percent-encoded id, which a
   * provider is free to emit for the same identifier.
   */
  describe('the two rules agree on case and on the id alphabet', () => {
    test('a case-variant /Keys/ path is redacted like /keys/', () => {
      for (const seg of ['keys', 'Keys', 'KEYS', 'kEyS']) {
        expect(redactProviderError(`https://openrouter.ai/${seg}/${HEX64}`))
          .toBe(`https://openrouter.ai/${seg}/<redacted>`);
      }
    });

    test('a percent-encoded id is still an id, in both rules', () => {
      const pct = `${HEX64.slice(0, 30)}%2F%2Babc`;
      expect(pct.length).toBeGreaterThanOrEqual(32);
      expect(redactProviderError(`/keys/${pct}`)).toBe('/keys/<redacted>');
      expect(redactProviderError(`?api_key=${pct}`)).toBe('?api_key=<redacted>');
    });

    test('a short percent-encoded segment is still not an identifier', () => {
      expect(redactProviderError('/keys/%2Fabc')).toBe('/keys/%2Fabc');
    });

    /**
     * Council #264 r3 / C3. The alphabet omitted `.`, so a dotted key id escaped
     * both rules — an oversight, not a decision: the id alphabet was copied from
     * the hex shape the incident happened to carry. A dot may appear INSIDE an
     * id but never as its last character, so a sentence's trailing period is not
     * swallowed along with the id.
     */
    test('a DOTTED id is redacted, in both rules', () => {
      const dotted = 'sk.live.AAAAAAAAAAAAAAAAAAAAAAAAAAAA.99';
      expect(dotted.length).toBeGreaterThanOrEqual(32);
      expect(redactProviderError(`/keys/${dotted}`)).toBe('/keys/<redacted>');
      expect(redactProviderError(`?api_key=${dotted}`)).toBe('?api_key=<redacted>');
    });

    test('a trailing period belongs to the SENTENCE, not to the id', () => {
      expect(redactProviderError(`See https://openrouter.ai/keys/${HEX64}.`))
        .toBe('See https://openrouter.ai/keys/<redacted>.');
      expect(redactProviderError(`Use ?token=${HEX64}. Then retry.`))
        .toBe('Use ?token=<redacted>. Then retry.');
    });
  });

  test('a URL without /keys/ is untouched', () => {
    const raw = `https://openrouter.ai/workspaces/default/models/${HEX64}`;
    expect(redactProviderError(raw)).toBe(raw);
  });

  test('a SHORT /keys/ segment is not an identifier and is left alone', () => {
    // Doc and UI paths look like this; redacting them would destroy a useful
    // pointer without protecting anything.
    for (const raw of ['https://openrouter.ai/keys', 'https://openrouter.ai/keys/',
      'see https://openrouter.ai/docs/keys/overview']) {
      expect(redactProviderError(raw)).toBe(raw);
    }
  });

  /**
   * Council #264 r1 / C3 + D1: a key identifier can arrive in a URL shape other
   * than a `/keys/` path segment. The query-parameter family is the one that
   * actually carries credentials and ids in provider URLs, and it is the same
   * family `api-key-validation.js :: redactSecret` masks on the validation path.
   */
  describe('query-parameter key ids (council #264 r1 / C3 + D1)', () => {
    for (const param of ['key', 'keys', 'api_key', 'apikey', 'token', 'access_token']) {
      test(`?${param}=<id> is redacted, and so is &${param}=<id>`, () => {
        expect(redactProviderError(`https://x.test/a?${param}=${HEX64}`))
          .toBe(`https://x.test/a?${param}=<redacted>`);
        expect(redactProviderError(`https://x.test/a?b=1&${param}=${HEX64}&c=2`))
          .toBe(`https://x.test/a?b=1&${param}=<redacted>&c=2`);
      });
    }

    test('the parameter name is matched case-insensitively', () => {
      expect(redactProviderError(`https://x.test/a?API_KEY=${HEX64}`))
        .toBe('https://x.test/a?API_KEY=<redacted>');
    });

    test('a SHORT parameter value is not an identifier and survives', () => {
      expect(redactProviderError('https://x.test/a?key=abc123')).toBe('https://x.test/a?key=abc123');
    });

    test('an unrelated parameter with a long value is untouched', () => {
      const raw = `https://x.test/a?model=${HEX64}`;
      expect(redactProviderError(raw)).toBe(raw);
    });

    test('a path id and a query id in one string are both redacted', () => {
      expect(redactProviderError(`/keys/${HEX64} and ?token=${HEX64}`))
        .toBe('/keys/<redacted> and ?token=<redacted>');
    });
  });

  /**
   * Council #264 r1 / D1 asked about "bare hex in prose" too. Deliberately NOT
   * redacted — see the module header for the full reasoning.
   */
  test('bare hex in prose is NOT redacted — run ids and shas are the forensics', () => {
    const raw = `run 35143585179 at ${HEX64} reproduced it`;
    expect(redactProviderError(raw)).toBe(raw);
  });

  test('plain error text with no URL at all is byte-identical', () => {
    const raw = 'This request would exceed your available credits given your current in-flight '
      + 'requests. Retry after in-flight requests settle, or add credits.';
    expect(redactProviderError(raw)).toBe(raw);
  });

  test('null, undefined and non-strings are safe and pass through unchanged', () => {
    expect(redactProviderError(null)).toBe(null);
    expect(redactProviderError(undefined)).toBe(undefined);
    expect(redactProviderError('')).toBe('');
    const obj = { a: 1 };
    expect(redactProviderError(obj)).toBe(obj);
    expect(redactProviderError(42)).toBe(42);
  });
});

const { SECRET_PATTERNS } = require('../../src/utils/secret-patterns');

/**
 * The owner's amendment of 2026-12-03: bare vendor keys, in the shapes the repo's own
 * secret scanner refuses (src/utils/secret-patterns.js, kind 'key'), and nothing looser.
 * Every fake key is assembled at runtime from pieces, the precedent set by
 * tests/scripts/check-secrets.test.js, so this file's source never carries one.
 */
describe('bare vendor keys (owner amendment, 2026-12-03)', () => {
  const Z = (n) => '0'.repeat(n);
  const FAKE_KEYS = {
    'sk-or-': ['sk', 'or', 'v1', `FAKE${Z(60)}`].join('-'),
    'sk-ant-': ['sk', 'ant', 'api03', `FAKE${Z(60)}`].join('-'),
    AKIA: ['AK', 'IA', 'FAKE', Z(12)].join(''),
    ghp_: ['ghp', '_', 'FAKE', Z(32)].join(''),
    AIza: ['AI', 'za', 'FAKE', Z(31)].join(''),
    'sk-proj-': ['sk', 'proj', `FAKE${Z(40)}`].join('-'),
    'sk-': ['sk', `FAKE${Z(44)}`].join('-'),
  };
  const HEX = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';

  test('K1 the fixtures are exactly the scanner\'s key shapes, one fake per shape', () => {
    const keyShapes = SECRET_PATTERNS.filter((p) => p.kind === 'key');
    expect(keyShapes.map((p) => p.name).sort()).toEqual(Object.keys(FAKE_KEYS).sort());
    for (const p of keyShapes) {
      expect(new RegExp(p.regex.source).test(FAKE_KEYS[p.name])).toBe(true);
    }
  });

  test.each(Object.entries(FAKE_KEYS))('K2 a bare %s key is replaced whole, and the text around it is intact', (_name, key) => {
    expect(redactProviderError(`auth failed for ${key}: check the key`)).toBe('auth failed for <redacted>: check the key');
  });

  test('K3 measured refusal texts come out byte-identical, apart from the /keys/ id the old rule takes', () => {
    // T1-T4 of the 2026-09-27 refusal survey (refusal-signatures.md), with the key id as HEX.
    const T1 = 'This request requires more credits, or fewer max_tokens. You requested up to 32000 tokens, '
      + `but can only afford 4428. To increase, visit https://openrouter.ai/workspaces/default/keys/${HEX} `
      + 'and adjust the key\'s monthly limit';
    const T3 = `Key limit exceeded (monthly limit). Manage it using https://openrouter.ai/workspaces/default/keys/${HEX}`;
    expect(redactProviderError(T1)).toBe(T1.replace(HEX, '<redacted>'));
    expect(redactProviderError(T3)).toBe(T3.replace(HEX, '<redacted>'));
    for (const raw of [
      'This request would exceed your available credits given your current in-flight requests. '
        + 'Retry after in-flight requests settle, or add credits.',
      'Insufficient credits. Add more using https://openrouter.ai/settings/credits',
      'Insufficient credits', 'Provider error: 502', 'API key invalid', '429 rate limited',
      'stream error providerID=openrouter modelID=z-ai/glm-5.2 error.error.code=502 '
        + 'error.error.metadata.error_type=provider_unavailable',
      'SQLiteError: no such column: fixture_seq', 'connect ECONNREFUSED 127.0.0.1:4096',
    ]) {
      expect(redactProviderError(raw)).toBe(raw);
    }
  });

  test('K4 near misses are NOT keys: a short model id, a request id, a git sha, a base64 blob', () => {
    for (const raw of [
      'model sk-mini is not available; try sk-1234',
      'request id req_9f8e7d6c5b4a39281706f5e4d3c2b1a0 (chatcmpl-9f8e7d6c5b4a39281706f5e4d3c2b1a0)',
      'reproduced at 309862bf0a1b2c3d4e5f60718293a4b5c6d7e8f9 on main',
      'payload eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0 was rejected',
    ]) {
      expect(redactProviderError(raw)).toBe(raw);
    }
  });

  test('K5 the private-key HEADER is not masked: it marks a block, it is not the secret', () => {
    const header = ['-----BEGIN', 'RSA', 'PRIVATE', 'KEY-----'].join(' ');
    expect(redactProviderError(`bad pem: ${header}`)).toBe(`bad pem: ${header}`);
  });

  test('K6 a bare key and a /keys/ id in one string are both redacted', () => {
    expect(redactProviderError(`${FAKE_KEYS['sk-or-']} at /keys/${HEX}`)).toBe('<redacted> at /keys/<redacted>');
  });
});

/**
 * Lane sec fix round 1, review M2: the scanner's shapes have no left edge, so the bare-key
 * rule masked the tail of ordinary hyphenated words ("desk-or-chair" read "de<redacted>").
 * The redactor's DERIVED patterns now refuse a match glued to a preceding ASCII letter or
 * digit (unless that letter is the second half of a JSON escape such as `\n`); the scanner
 * and src/utils/secret-patterns.js are unchanged.
 */
describe('bare keys have a left edge (review M2)', () => {
  const sk = (...rest) => ['sk', ...rest].join('-');
  const ORKEY = sk('or', 'v1', `FAKE${'0'.repeat(60)}`);
  const LEGACY = sk(`FAKE${'0'.repeat(44)}`);

  test('M2a the reviewer\'s ordinary words glued to a key prefix come out unchanged', () => {
    for (const raw of ['desk-or-chair', 'disk-ant-farm', 'kiosk-ant-hill', 'whisk-or-whip', 'mask-or-reveal',
      'task-proj-planning-and-scoping-doc', 'dusk-or-dawn-and-more']) {
      expect(redactProviderError(raw)).toBe(raw);
    }
  });

  test.each([
    ['a space', ' '], ['a double quote', '"'], ['a single quote', '\''], ['an equals sign', '='],
    ['a colon', ':'], ['a slash', '/'], ['a newline', '\n'], ['an underscore (build_<key>)', 'build_'],
    ['a JSON-escaped newline (the two characters \\ and n)', '\\n'],
  ])('M2b a key preceded by %s is still redacted', (_name, before) => {
    expect(redactProviderError(`x${before}${ORKEY} y`)).toBe(`x${before}<redacted> y`);
    expect(redactProviderError(`x${before}${LEGACY} y`)).toBe(`x${before}<redacted> y`);
  });

  test('M2c a key at the start of the string is redacted', () => {
    expect(redactProviderError(`${ORKEY} was refused`)).toBe('<redacted> was refused');
  });

  test('M2d DISCLOSED: a key glued to a preceding letter or digit is left alone, like any word', () => {
    // The cost of the left edge, stated and pinned: `xsk-or-…` reads as one word.
    expect(redactProviderError(`x${ORKEY}`)).toBe(`x${ORKEY}`);
    expect(redactProviderError(`9${LEGACY}`)).toBe(`9${LEGACY}`);
  });

  test('M2e the accepted disclosure stands: a doc-style key-shaped mention is masked', () => {
    expect(redactProviderError(`Keys look like ${sk('or', 'v1')}-<64 hex>`)).toBe('Keys look like <redacted><64 hex>');
    expect(redactProviderError(`Anthropic keys start with ${sk('ant', 'api03')}-`))
      .toBe('Anthropic keys start with <redacted>');
    expect(redactProviderError(`task-${sk('ant', 'review')}`)).toBe('task-<redacted>');
  });
});
