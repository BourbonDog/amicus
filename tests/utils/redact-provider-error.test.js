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
    // Owner decision 2026-12-27 (issue 377): the search services' two.
    'tvly-': ['tvly', 'dev', `FAKE${Z(28)}`].join('-'),
    'fc-': ['fc', `FAKE${Z(28)}`].join('-'),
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

/**
 * Issue 377, owner decision 2026-12-27: the shapes a search or page-reader key arrives in. Made-up keys only,
 * put together at runtime like the ones above.
 */
describe('search and page-reader keys (issue 377)', () => {
  const HEX32 = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
  const FC = ['fc', HEX32].join('-');
  const TVLY = ['tvly', 'dev', 'Ab12Cd34Ef56Gh78Ij90Kl12Mn34Op56'].join('-');
  const PLAIN = 'Zq9madeUp4search7Key2value'; // no vendor prefix: only what stands before it says it is a key

  test.each([
    ['the measured Exa text', `Transport error (POST https://mcp.exa.ai/mcp?exaApiKey=${PLAIN})`, 'Transport error (POST https://mcp.exa.ai/mcp?exaApiKey=<redacted>)'],
    ['exaApiKey, short, more after it', 'GET /mcp?exaApiKey=ab1&tools=x failed.', 'GET /mcp?exaApiKey=<redacted>&tools=x failed.'],
    ['tavilyApiKey, end of a sentence', `at https://mcp.tavily.com/mcp/?tavilyApiKey=${TVLY}.`, 'at https://mcp.tavily.com/mcp/?tavilyApiKey=<redacted>.'],
    ['exaApiKey, percent-encoded', `?u=https%3A%2F%2Fmcp.exa.ai%2Fmcp%3FexaApiKey%3D${PLAIN} x`, '?u=https%3A%2F%2Fmcp.exa.ai%2Fmcp%3FexaApiKey%3D<redacted> x'],
    ['a bearer header', `Authorization: Bearer ${PLAIN}`, 'Authorization: Bearer <redacted>'],
    ['a bearer header in JSON', JSON.stringify({ authorization: `bearer ${PLAIN}`, n: 1 }), '{"authorization":"bearer <redacted>","n":1}'],
    ['a bearer token with dots and padding', `Bearer eyJhbGciOi.${PLAIN}/x+y==, then`, 'Bearer <redacted>, then'],
    ['a bearer token percent-encoded', `h=Bearer%20${PLAIN}%2Bab%3D&x=1`, 'h=Bearer%20<redacted>&x=1'],
    ['x-api-key', `x-api-key: ${PLAIN}`, 'x-api-key: <redacted>'],
    ['x-api-key in JSON', JSON.stringify({ 'X-Api-Key': PLAIN }), '{"X-Api-Key":"<redacted>"}'],
    ['x-api-key in JSON inside JSON', JSON.stringify(JSON.stringify({ 'x-api-key': PLAIN })), JSON.stringify(JSON.stringify({ 'x-api-key': '<redacted>' }))],
    ['an assignment', `PARALLEL_API_KEY=${PLAIN} amicus`, 'PARALLEL_API_KEY=<redacted> amicus'],
    ['a quoted assignment', `$env:EXA_API_KEY="${PLAIN}"; x`, '$env:EXA_API_KEY="<redacted>"; x'],
    ['a bare Firecrawl key', `Unauthorized: ${FC}.`, 'Unauthorized: <redacted>.'],
    ['a Firecrawl key after a percent escape', `q%3d${FC} %20${FC} %253d${FC}`, 'q%3d<redacted> %20<redacted> %253d<redacted>'],
    ['a Firecrawl key after a colour code', `\u001b[31m${FC}\u001b[0m`, '\u001b[31m<redacted>\u001b[0m'],
    ['a Firecrawl key after a short and a long colour code', `\u001b[m${FC} \u001b[38;2;1;2;3m${FC}`, '\u001b[m<redacted> \u001b[38;2;1;2;3m<redacted>'],
    ['a bare Tavily key', `Unauthorized: ${TVLY}.`, 'Unauthorized: <redacted>.'],
  ])('W1 %s', (_name, raw, want) => {
    expect(redactProviderError(raw)).toBe(want);
    expect(redactProviderError(want)).toBe(want); // a masked text is left as it is
  });

  test('W2 ordinary text is unchanged', () => {
    const plain = [
      'Bearer token is required', 'Authorization: Bearer <key>', 'WWW-Authenticate: Bearer realm="https://a.org", error="invalid_token"',
      'Bearer authentication-scheme-is-not-supported', 'the x-api-key header is missing', 'x-api-key: required', 'x-api-key: <your key>',
      'StatusCode: non 2xx status code (401 POST https://search.parallel.ai/mcp)', 'Transport error (POST https://search.parallel.ai/mcp)',
      'set PARALLEL_API_KEY=<key>', 'PARALLEL_API_KEY is not set', 'EXA_API_KEY=undefined', 'export EXA_API_KEY=${EXA_API_KEY}',
      'Invalid OPENAI_API_KEY: authentication failed', '?exaApiKey=<key>', 'pass exaApiKey in the address',
      'rfc-2119-and-friends', 'kfc-restaurant-reviews-2026-edition', 'fc-0', 'tvly-python 0.7.1', 'tvly-search-integration-notes-2026-edition-v2',
      '3f2a1bfc-58cc-4372-a567-0e02b2c3d479', 'f47ac10b-58cc-43fc-a567-0e02b2c3d479', // a UUID with "fc-" in it
      '00-4bf92f3577b34da6a3ce929d0e0e47fc-00f067aa0ba902b7-01',                       // a trace header with "fc-" in it
      `rfc-${HEX32}a1b2c3d4`, `Root=1-678912fc-${HEX32.slice(0, 24)}`, `C:/w/rfc-${HEX32}a1b2c3d4/src`, // ids and a folder that end in "fc"
      `C:\\w\\rfc-${HEX32}\\src`, JSON.stringify(`C:\\w\\rfc-${HEX32} C:\\w\\nfc-${HEX32}`),            // where the backslash is no escape
      '82befb58c0d1e2f30415263748596a7b8c9d0e1f', 'ses_2a3b4c5d6e7f8a9b0c1d2e3f4a', 'council-20261227-1530-ab12', 'can only afford 56097',
      'https://docs.parallel.ai/search/search-quickstart', 'https://docs.firecrawl.dev/api-reference/authentication',
    ];
    expect(plain.filter((s) => redactProviderError(s) !== s)).toEqual([]);
  });

  test('W3 key material decides a bearer and an x-api-key value, from 16 characters up', () => {
    expect(redactProviderError('Bearer abcdefghijklmn12')).toBe('Bearer <redacted>');
    expect(redactProviderError('Bearer abcdefghijklm12')).toBe('Bearer abcdefghijklm12');
    expect(redactProviderError('x-api-key: abcdefghijklmnopqrst')).toBe('x-api-key: abcdefghijklmnopqrst');
  });
});

/** By value: a key this process holds is masked whatever it looks like and wherever it stands. */
describe('the keys this process holds (issue 377)', () => {
  const { holdKeyName, holdReleasedKey } = require('../../src/utils/redact-provider-error');
  const { PROVIDER_ENV_MAP, LEGACY_KEY_NAMES } = require('../../src/utils/provider-registry');
  const NAMES = [...Object.values(PROVIDER_ENV_MAP), ...Object.keys(LEGACY_KEY_NAMES),
    'PARALLEL_API_KEY', 'EXA_API_KEY', 'TAVILY_API_KEY', 'FIRECRAWL_API_KEY'];
  const WORDS = 'only-letters-so-no-shape-fits';
  const saved = {};
  beforeEach(() => { for (const n of [...NAMES, 'MADEUP_LAB_BEARER']) { saved[n] = process.env[n]; delete process.env[n]; } });
  afterEach(() => {
    for (const [n, v] of Object.entries(saved)) { if (v === undefined) { delete process.env[n]; } else { process.env[n] = v; } }
  });

  test('H0 a control: with no key held the text is unchanged', () => {
    expect(redactProviderError(`bad key ${WORDS}`)).toBe(`bad key ${WORDS}`);
  });

  test.each(NAMES)('H1 the value of %s is masked wherever it stands', (name) => {
    process.env[name] = WORDS;
    expect(redactProviderError(`bad key ${WORDS}, x${WORDS}y`)).toBe('bad key <redacted>, x<redacted>y');
  });

  test('H2 read at call time: a replaced key is masked at once; the old one, and one that is gone, once they are released', () => {
    const [first, second] = ['released-key-one-of-letters', 'released-key-two-of-letters'];
    process.env.PARALLEL_API_KEY = first;
    redactProviderError('warm');
    process.env.PARALLEL_API_KEY = second;
    expect(redactProviderError(`${first} ${second}`)).toBe(`${first} <redacted>`); // the control: nothing released it yet
    holdReleasedKey(first);
    expect(redactProviderError(`${first} ${second}`)).toBe('<redacted> <redacted>');
    delete process.env.PARALLEL_API_KEY;
    holdReleasedKey(second);
    expect(redactProviderError(`${first} ${second}`)).toBe('<redacted> <redacted>');
    holdReleasedKey('eleven-char');
    holdReleasedKey(undefined);
    expect(redactProviderError('eleven-char undefined')).toBe('eleven-char undefined');
  });

  test('H3 a key inside another key: the longer one goes whole, in either order', () => {
    for (const [a, b] of [['EXA_API_KEY', 'OPENAI_API_KEY'], ['OPENAI_API_KEY', 'EXA_API_KEY']]) {
      process.env[a] = 'inner-key-letters';
      process.env[b] = 'inner-key-letters-and-the-rest';
      expect(redactProviderError('x inner-key-letters-and-the-rest y inner-key-letters z')).toBe('x <redacted> y <redacted> z');
    }
  });

  test('H4 percent-encoded, once or twice, in either case, and special characters taken literally', () => {
    const key = 'letters+with/marks=(and).*$';
    process.env.EXA_API_KEY = key;
    const once = encodeURIComponent(key);
    for (const spelled of [key, once, once.toLowerCase(), encodeURIComponent(once), 'letters%2Bwith/marks%3D(and).*$']) {
      expect(redactProviderError(`?k=${spelled}&x`)).toBe('?k=<redacted>&x');
    }
    expect(redactProviderError('letters+with/marks=(and)xx$')).toBe('letters+with/marks=(and)xx$');
  });

  // Named mutant "ESCAPEDINSIDE". The logger masks finished JSON, and an error can quote JSON inside JSON.
  test.each(['made"up-key-letters', 'made\\up-key-letters', 'made\\"up-key-letters', 'made\\\\up/key"letters', '/made-up\\-key"x'])('H4b %j is masked as it is, and escaped inside JSON, once or twice', (key) => {
    process.env.EXA_API_KEY = key;
    const text = `a ${key} b`;
    expect(redactProviderError(text)).toBe('a <redacted> b');
    expect(redactProviderError(`a ${encodeURIComponent(key)} b`)).toBe('a <redacted> b');
    const once = redactProviderError(JSON.stringify({ msg: text, next: 1 }));
    expect(JSON.parse(once)).toEqual({ msg: 'a <redacted> b', next: 1 });
    const twice = redactProviderError(JSON.stringify({ body: JSON.stringify({ msg: text }) }));
    expect(JSON.parse(JSON.parse(twice).body)).toEqual({ msg: 'a <redacted> b' });
    expect(redactProviderError('made up key letters')).toBe('made up key letters');
  });

  test('H4c a key full of backslashes and quotes stays fast on hostile text', () => {
    process.env.EXA_API_KEY = `a${'\\"'.repeat(20)}${'\\\\/'.repeat(20)}z`;
    const start = Date.now();
    for (const run of ['\\', '\\"', 'a\\"', '\\\\/', 'a\\']) { redactProviderError(`a${run.repeat(300 * 1024 / run.length)}`); }
    expect(Date.now() - start).toBeLessThan(6000);
  });

  test('H5 short and placeholder values are not masked; spaces around a value are not part of it', () => {
    process.env.EXA_API_KEY = 'not-needed1'; // 11
    process.env.OPENAI_API_KEY = '   ';
    process.env.TAVILY_API_KEY = '';
    expect(redactProviderError('not-needed1 is here')).toBe('not-needed1 is here');
    process.env.EXA_API_KEY = ' twelve-chars ';
    expect(redactProviderError('a twelve-chars b')).toBe('a <redacted> b');
  });

  test.each(['"made-up-edge-key"', '\'made-up-edge-key\'', 'made-up-edge-key\\', '\\made-up-edge-key"', ' "made-up-edge-key" '])('H5b quotes and backslashes at the edge of %j are not part of the key', (value) => {
    process.env.EXA_API_KEY = value;
    expect(redactProviderError('bad key made-up-edge-key.')).toBe('bad key <redacted>.');
    for (const text of [`set to ${value}`, `${value}\nnext`, `"${value}"`]) {
      const { error } = JSON.parse(redactProviderError(JSON.stringify({ error: text })));
      expect(error).toBe(text.replace('made-up-edge-key', '<redacted>'));
    }
    process.env.EXA_API_KEY = '"not-needed1"'; // 11 without the quotes
    expect(redactProviderError('not-needed1 "not-needed1"')).toBe('not-needed1 "not-needed1"');
  });

  test('H6 a held key goes whole although a shape would take only a part of it', () => {
    const key = `pre.${['fc', 'a1b2c3d4e5f60718293a4b5c6d7e8f90'].join('-')}.tail`;
    process.env.FIRECRAWL_API_KEY = key;
    expect(redactProviderError(`k ${key} k`)).toBe('k <redacted> k');
  });

  test('H7 a local provider\'s key, once its variable is named', () => {
    process.env.MADEUP_LAB_BEARER = WORDS;
    expect(redactProviderError(WORDS)).toBe(WORDS);
    holdKeyName('MADEUP_LAB_BEARER');
    expect(redactProviderError(WORDS)).toBe('<redacted>');
  });

  test('H8 never throws and never changes a non-string, whatever a key holds', () => {
    process.env.EXA_API_KEY = '\\u([{lone\ud800half^|?';
    const obj = {};
    for (const v of [null, undefined, 42, obj, '']) { expect(redactProviderError(v)).toBe(v); }
    expect(redactProviderError('ordinary')).toBe('ordinary');
  });

  test('H9 300 KB of hostile text stays fast', () => {
    NAMES.forEach((n, i) => { process.env[n] = `${'aB'.repeat(60)}${i}`; });
    const N = 300 * 1024;
    const runs = ['aB', 'a', '.', ' ', '%', '%25', '\\', '_API_KEY=', '_API_KEY=x.', 'exaApiKey=', 'exaApiKey=.', 'exaApiKey%3D', 'Bearer ', 'Bearer%20', 'Bearer a1.',
      'x-api-key:', 'x-api-key=', 'x-api-key ', 'x-api-key: \\', 'x-api-key:\\n', 'Bearer \\n', '\\u00', '[0;', 'fc-', 'tvly-', 'tvly-a1', 'fc-a1b2c3d4e5f6g7h8i9j0k1'];
    const start = Date.now();
    for (const run of runs) {
      redactProviderError(run.repeat(N / run.length));
      redactProviderError(`Bearer ${run.repeat(N / run.length)}!`);
      redactProviderError(`exaApiKey=${run.repeat(N / run.length)}!`);
    }
    expect(Date.now() - start).toBeLessThan(6000);
  });
});

/**
 * The logger masks a finished JSON line, where a line break is a backslash and an "n". Every rule, with every escape on
 * both sides of the key: the line still parses, the key is gone and the text around it is whole.
 */
describe('inside JSON, no rule takes a part of an escape', () => {
  const HEX = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
  const VALUE = 'Zq9madeUp4search7Key2value';
  const HELD = ['tab-first-key-of-letters', 'new-line-key-of-letters', 'form-feed-key-of-letters', 'back-key-of-letters', 'return-key-of-letters', '001b-key-of-letters', 'u001-key-of-letters'];
  const EDGES = { 'a line break': '\n', 'a tab': '\t', 'an escape character': '\u001b', 'a quote': '"', 'a backslash': '\\', 'two line breaks': '\n\n', 'a form feed': '\f' };
  const RULES = {
    'a path id': [`/keys/${HEX}`, HEX],
    'a query id': [`?api_key=${HEX}`, HEX],
    'exaApiKey': [`?exaApiKey=${VALUE}`, VALUE],
    'tavilyApiKey': [`tavilyApiKey=${VALUE}`, VALUE],
    'an assignment': [`EXA_API_KEY=${VALUE}`, VALUE],
    'a quoted assignment': [`EXA_API_KEY="${VALUE}"`, VALUE],
    'Bearer': [`Bearer ${VALUE}`, VALUE],
    'Bearer, on the next line': [`Bearer \n${VALUE}`, VALUE],
    'x-api-key': [`x-api-key: ${VALUE}`, VALUE],
    'x-api-key, quoted': [`"x-api-key": "${VALUE}"`, VALUE],
    'x-api-key, on the next line': [`x-api-key:\n${VALUE}`, VALUE],
    'x-api-key, after a tab': [`x-api-key: \t${VALUE}`, VALUE],
    'a Firecrawl key': [['fc', HEX].join('-'), HEX],
    'a Tavily key': [['tvly', 'dev', HEX].join('-'), HEX],
    'an OpenRouter key': [['sk', 'or', 'v1', HEX].join('-'), HEX],
    'a GitHub key': [['ghp', HEX].join('_'), HEX],
    ...Object.fromEntries(HELD.map((k) => [`the held key ${k}`, [k, k.slice(1)]])),
  };
  const NAMES = ['OPENROUTER_API_KEY', 'GOOGLE_GENERATIVE_AI_API_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'DEEPSEEK_API_KEY', 'PARALLEL_API_KEY', 'TAVILY_API_KEY'];
  const saved = {};
  beforeAll(() => { NAMES.forEach((n, i) => { saved[n] = process.env[n]; process.env[n] = HELD[i]; }); });
  afterAll(() => { for (const n of NAMES) { if (saved[n] === undefined) { delete process.env[n]; } else { process.env[n] = saved[n]; } } });

  test.each(Object.keys(RULES))('J1 %s', (rule) => {
    const [text, secret] = RULES[rule];
    for (const [edge, e] of Object.entries(EDGES)) {
      const line = redactProviderError(JSON.stringify({ error: `start${e}${text}${e}end` }));
      let shown;
      try { ({ error: shown } = JSON.parse(line)); } catch { shown = `NOT JSON: ${line}`; }
      expect([edge, shown.includes(secret), shown.includes('<redacted>'), shown.startsWith(`start${e}`), shown.endsWith(`${e}end`)])
        .toEqual([edge, false, true, true, true]);
    }
  });

  test.each([
    ['empty assignments, one under the other', 'missing keys:\nOPENAI_API_KEY=\nANTHROPIC_API_KEY=\nGOOGLE=1'],
    ['a header with ordinary words on the next line', 'x-api-key:\nsomething ordinary follows'],
    ['a header with ordinary words after a tab', 'x-api-key: \tsomething-ordinary-follows'],
    ['a colour code before a word', 'OPENAI_API_KEY=\u001b[31mundefined-value'],
    ['an escape character before the value: not seen as a header value, in the text or in the line', `x-api-key: \u001b${VALUE}`],
    ['a form feed before what then looks like a prefix', `x\fc-${'a-b'.repeat(9)}`],
  ])('J2 no key, no change: %s', (_name, text) => {
    expect(JSON.parse(redactProviderError(JSON.stringify({ error: text })))).toEqual({ error: text });
  });

  test('J3 a form feed or a tab whose letter completes a prefix keeps its letter', () => {
    for (const text of [`x\fc-${HEX}`, `x\tvly-dev-${HEX}`]) {
      expect(JSON.parse(redactProviderError(JSON.stringify({ error: text }))).error).toBe(`${text.slice(0, 2)}<redacted>`);
    }
  });

  test('J4 a header name that is an object key', () => {
    expect(redactProviderError(JSON.stringify({ headers: { 'x-api-key': VALUE, Authorization: `Bearer ${VALUE}` } })))
      .toBe('{"headers":{"x-api-key":"<redacted>","Authorization":"Bearer <redacted>"}}');
  });
});
