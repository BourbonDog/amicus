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
    // Owner decision 2026-12-03 (fix round 2): four more shapes.
    'sk-svcacct-': ['sk', 'svcacct', `FAKE${Z(52)}`].join('-'),
    'sk-admin-': ['sk', 'admin', `FAKE${Z(52)}`].join('-'),
    'xai-': ['xai', `FAKE${Z(76)}`].join('-'),
    gsk_: ['gsk', `FAKE${Z(48)}`].join('_'),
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
 * Lane sec fix round 2 (re-review R1-I1): NO left edge. Round 1's left edge un-redacted every
 * key glued to a letter or digit (36 of 52 carriers leaked). Now the TIGHT shapes (legacy `sk-`,
 * `AKIA`, `ghp_`, `AIza`) match exactly as the scanner writes them, and the LOOSE prefix shapes
 * (`sk-or-`, `sk-ant-`, `sk-proj-`) are redacted only when the text after the prefix looks like
 * key material (redact-provider-error.js :: looksLikeKeyMaterial).
 * Every key-shaped string below is assembled at runtime: `~` stands for the two-letter key prefix
 * and its hyphen, so this file's source never carries a string the secret scanner would flag.
 */
describe('bare keys: no left edge, key material for the loose prefixes (re-review R1-I1)', () => {
  const P = (s) => s.replace(/~/g, ['s', 'k-'].join(''));
  const Z = (n) => '0'.repeat(n);
  const SHAPES = {
    'sk-or-': P(`~or-v1-FAKE${Z(60)}`),
    'legacy sk-': P(`~FAKE${Z(44)}`),
    'sk-ant-': P(`~ant-api03-FAKE${Z(60)}`),
    AKIA: ['AK', 'IA', 'FAKE', Z(12)].join(''),
  };
  // The reviewer's 13 carriers (review-sec/probe-leftedge.js): 4 separated, 9 glued.
  const CARRIERS = {
    'after a space': (k) => `auth failed for ${k}`,
    'after =': (k) => `?key=${k}&x=1`,
    'a %3D-encoded query': (k) => `redirect=https%3A%2F%2Fx.ai%2Fv%3Fkey%3D${k}`,
    'Bearer, glued': (k) => `Authorization: Bearer${k}`,
    'a header dump, glued': (k) => `x-api-key${k}`,
    'JSON \\u003d': (k) => `{"q":"key\\u003d${k}"}`,
    'a JSON \\n escape': (k) => `{"m":"line\\n${k}"}`,
    'ANSI colour': (k) => `\u001b[31m${k}\u001b[0m`,
    'a timestamp, abutting': (k) => `12:00:01${k} refused`,
    'a counter, abutting': (k) => `attempt3${k}`,
    'base64, abutting': (k) => `QUJD${k}`,
    'hex, abutting': (k) => `deadbeef${k}`,
    'quotes': (k) => `"${k}"`,
  };
  const ROWS = [];
  for (const [shape, key] of Object.entries(SHAPES)) {
    for (const [carrier, wrap] of Object.entries(CARRIERS)) { ROWS.push([shape, carrier, key, wrap(key)]); }
  }

  test.each(ROWS)('C1 a %s key in %s is redacted', (_shape, _carrier, key, text) => {
    const out = redactProviderError(text);
    expect(out).toContain('<redacted>');
    expect(out).not.toContain(key);
    expect(out).not.toMatch(/FAKE0/);
  });

  test('C2 the reviewer\'s 42-string corpus: the AWS doc example key is redacted, the other 41 are unchanged', () => {
    const aws = `${['AK', 'IA'].join('')}IOSFODNN7EXAMPLE is the AWS doc example`;
    expect(redactProviderError(aws)).toBe('<redacted> is the AWS doc example');
    const nonKeys = [
      'openrouter/anthropic/claude-sonnet-4.5', 'openrouter/qwen/qwen3.7-max', 'deepseek/deepseek-chat',
      'request id req_9f8e7d6c5b4a39281706f5e4d3c2b1a0', 'chatcmpl-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789',
      'gen-1733212345-AbCdEfGhIjKlMnOpQrSt', 'msg_01AbCdEfGhIjKlMnOpQrStUv', 'ses_2a3b4c5d6e7f8a9b0c1d2e3f4a',
      '309862bf0a1b2c3d4e5f60718293a4b5c6d7e8f9', `sha256:${'ab'.repeat(32)}`,
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0', 'f47ac10b-58cc-4372-a567-0e02b2c3d479',
      'C:\\Users\\x\\code\\amicus\\src\\utils\\redact-provider-error.js', '/home/u/.config/amicus/keys/openrouter.json',
      'https://openrouter.ai/settings/keys', 'https://openrouter.ai/docs/api-keys', 'see /keys/new to create one',
      P('Keys look like ~or-v1-<64 hex>'), P('Set OPENROUTER_API_KEY (~or-...)'), P('Anthropic keys start with ~ant-api03-'),
      P('ta~ant-review'), 'risk-orchestrator', P('de~or-chair'), P('di~ant-farm'), P('kio~ant-hill'), P('whi~or-whip'),
      P('ma~or-reveal'), P('ta~proj-planning-and-scoping-doc'), 'flask-projection-matrix-overall-x', P('hu~ant-v1'),
      P('~mini'), P('model ~1234 not found'),
      'Provider error: 502', 'Insufficient credits', 'connect ECONNREFUSED 127.0.0.1:4096',
      `base64 ${Buffer.from('x'.repeat(60)).toString('base64')}`,
      'AIzaSyFAKE is short', 'ghp_short', P('build_~proj-pipeline-ABCDEFGHIJKLMNOPQRSTUV'),
      'TASK-ANT-12345 ticket', P('du~or-dawn-and-more'),
    ];
    expect(nonKeys).toHaveLength(41);
    expect(nonKeys.filter((s) => redactProviderError(s) !== s)).toEqual([]);
  });

  test('C3 the reviewer\'s 6 stress words (hyphenated, with digits) are unchanged', () => {
    const stress = [P('de~or-chair-2024-edition-final'), P('ta~proj-q3-2025-planning-board'),
      P('ri~ant-colony-v2-simulation'), P('kio~or-tablet-model-x1000-series'),
      P('~or-v1 is the OpenRouter key prefix'), P('ma~or-unmask-step-12-of-40')];
    expect(stress.filter((s) => redactProviderError(s) !== s)).toEqual([]);
  });

  test('C4 key material is what decides a loose prefix: a run of 12+ letters/digits with a digit, or 20+ mixing digit, upper and lower', () => {
    expect(redactProviderError(P('x ~or-abcdef12345g y'))).toBe('x <redacted> y');
    expect(redactProviderError(P('x ~proj-Ab1-Cd2-Ef3-Gh4-Ij5-K y'))).toBe('x <redacted> y');
    expect(redactProviderError(P('x ~or-abcdefghijk1 y'))).toBe('x <redacted> y');
    expect(redactProviderError(P('x ~or-abcdefghij1 y'))).toBe(P('x ~or-abcdefghij1 y'));
    expect(redactProviderError(P('x ~proj-alpha-beta-gamma-delta-2 y'))).toBe(P('x ~proj-alpha-beta-gamma-delta-2 y'));
  });
});

/**
 * Owner decision 2026-12-03 (fix round 2): OpenAI service-account (`sk-svcacct-`) and admin
 * (`sk-admin-`) keys, xAI (`xai-`) and Groq (`gsk_`) keys join the ONE shared list. Their
 * lengths are conservative assumptions, not vendor-verified (src/utils/secret-patterns.js).
 * In the redactor they are LOOSE shapes: a tail of 40 or more `[A-Za-z0-9_-]` also fits long
 * kebab-case identifiers, so a match is redacted only when its tail is key material.
 * Every key below is assembled at runtime.
 */
describe('four more key shapes (owner decision, fix round 2)', () => {
  const Z = (n) => '0'.repeat(n);
  const NEW_KEYS = {
    'sk-svcacct-': ['sk', 'svcacct', `FAKE${Z(52)}`].join('-'),
    'sk-admin-': ['sk', 'admin', `FAKE${Z(52)}`].join('-'),
    'xai-': ['xai', `FAKE${Z(76)}`].join('-'),
    gsk_: ['gsk', `FAKE${Z(48)}`].join('_'),
  };
  const PLACES = {
    'at the start': (k) => `${k} was refused`,
    'in the middle': (k) => `auth failed for ${k}: check it`,
    'at the end': (k) => `auth failed for ${k}`,
    'glued to a word': (k) => `Bearer${k}`,
    'glued to a digit': (k) => `attempt3${k}`,
  };
  const ROWS = [];
  for (const [shape, key] of Object.entries(NEW_KEYS)) {
    for (const [place, wrap] of Object.entries(PLACES)) { ROWS.push([shape, place, key, wrap(key)]); }
  }

  test.each(ROWS)('S1 a %s key %s is redacted', (_shape, _place, key, text) => {
    const out = redactProviderError(text);
    expect(out).toContain('<redacted>');
    expect(out).not.toContain(key);
    expect(out).not.toMatch(/FAKE0/);
  });

  test('S2 near misses are untouched: short identifiers and words after the new prefixes', () => {
    const svc = ['sk', 'svcacct', ''].join('-');
    for (const raw of [
      'pip install xai-sdk', 'model xai-grok-4 is busy', 'see gsk_config and gsk_retry_policy',
      ['sk', 'admin', 'panel'].join('-'), `${svc}setup failed`, `${svc}rotation-runbook`,
      ['xai', 'integration-guide-for-the-developer-portal-onboarding-notes'].join('-'),
      ['gsk', 'build_matrix_for_the_release_pipeline_and_nightly_jobs'].join('_'),
      ['sk', 'admin', 'panel-settings-page-layout-and-navigation-for-ops'].join('-'),
    ]) {
      expect(redactProviderError(raw)).toBe(raw);
    }
  });
});

describe('redactErrorBody keeps an empty body as it was (lane sec close-out)', () => {
  const { redactErrorBody } = require('../../src/utils/redact-provider-error');

  test.each([
    ['undefined', undefined, undefined],
    ['null', null, null],
    ['an empty string', '', ''],
    ['an error that serializes to nothing (a function)', function notSerializable() {}, undefined],
  ])('E1 %s comes back as base logged it, never as the text "undefined"', (_kind, body, expected) => {
    expect(redactErrorBody(body)).toBe(expected);
  });

  test('E2 an object with no message is still serialized, then redacted', () => {
    expect(redactErrorBody({ code: 502 })).toBe('{"code":502}');
  });
});
