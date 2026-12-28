/**
 * @module utils/redact-provider-error
 *
 * #256 item 4: strip key IDENTIFIERS out of a provider's error text before it
 * becomes a leg's death reason.
 *
 * MEASURED (run 35143585179, 2026-09-16): the r3 gpt retry was refused for
 * credit, and the engine's message error embedded
 * `https://openrouter.ai/workspaces/default/keys/<64 hex>` — a key-management
 * URL naming one key inside the owner's account. That text travelled the
 * ordinary death channel (`headless.js` sessionError -> `leg.error` ->
 * `metadata.reason` -> `run.json :: degrades[].data.reason`) and was published
 * inside the workflow's evidence artifact, unredacted.
 *
 * It is NOT the secret — `redactSecret` (utils/api-key-validation.js) handles
 * that, and only on the validation path, where the key is in hand. Here the
 * identifier must be recognised by its SHAPE.
 *
 * Since the owner's decision of 2026-12-27 (issue 377) it also masks
 *   - BY VALUE, every key this process holds or a refresh released (`heldKeys`), whatever it looks like;
 *   - `tvly-` and `fc-` keys, loose like `sk-or-`;
 *   - what follows `Bearer ` or `x-api-key:`, when it is key material of 16 or more characters;
 *   - the value of `exaApiKey` and `tavilyApiKey` at any length, and of `<NAME>_API_KEY=` from `MIN_KEY` characters up.
 *
 * Deliberately narrow. This runs on every provider error that reaches a death
 * reason, and an over-eager rule would eat the figures a reader needs ("can only
 * afford 56097") or the doc links that make an error actionable. It replaces the
 * id in a `/keys/<id>` path segment or a key-ish query parameter, and, since the
 * owner's amendment of 2026-12-03, a bare vendor KEY in one of the shapes the
 * repo's own secret scanner refuses (`utils/secret-patterns.js`, `kind: 'key'`):
 * `sk-or-`, `sk-ant-`, `sk-proj-`, legacy `sk-` with 32 or more alphanumerics,
 * `AKIA`, `ghp_`, `AIza`, and (owner decision, 2026-12-03) OpenAI service-account
 * `sk-svcacct-` and admin `sk-admin-` keys, xAI `xai-` and Groq `gsk_` keys, wherever
 * it sits in the text. The LOOSE prefixes (`sk-or-`, `sk-ant-`, `sk-proj-` and the four
 * added ones) are redacted only when the text after the prefix is key material
 * (`looksLikeKeyMaterial`), so a hyphenated word that merely contains a prefix stays a
 * word. Nothing looser: those are the shapes the commit gate already treats as
 * secrets, so ordinary error text is not mangled. The four added formats are
 * assumptions, not vendor-verified: a key of one of them with fewer than 40 characters
 * after its prefix is NOT matched, here or by the scanner. Also NOT matched: GitHub tokens other
 * than `ghp_` (`github_pat_`, `gho_`), other vendors' formats, a `/keys/<id>` that is
 * JSON-escaped or percent-encoded, ids of 31 characters or fewer, and a key written out in a
 * config file (`"apiKey": "…"`) that has no known shape and is not one this process holds. The reason for
 * the narrowness stands for everything else: no bare hex, no generic token rule.
 */

'use strict';

const { SECRET_PATTERNS } = require('./secret-patterns');
const { PROVIDER_ENV_MAP, LEGACY_KEY_NAMES } = require('./provider-registry');

/** Under this a value is a placeholder ("not-needed", "undefined") or too common a word to blank out of a text. */
const MIN_KEY = 12;

/** The variables that hold a key: providers, the search and page-reader services, and local providers as they are loaded. */
const HELD_KEY_NAMES = new Set([...Object.values(PROVIDER_ENV_MAP), ...Object.keys(LEGACY_KEY_NAMES),
  'PARALLEL_API_KEY', 'EXA_API_KEY', 'TAVILY_API_KEY', 'FIRECRAWL_API_KEY']);

/** Name one more variable that holds a key (utils/env-loader.js, for a local provider's `apiKeyEnv`). */
function holdKeyName(name) { HELD_KEY_NAMES.add(name); }

/** The keys a refresh replaced or removed, in memory for the life of the process: the engine they were given to can still run. */
const RELEASED_KEYS = new Set();

/** Keep masking a key that has left the environment (utils/env-loader.js :: refreshCredentials). */
function holdReleasedKey(value) { RELEASED_KEYS.add(value); }

/** What a shell can leave around a key (`set X="…"`). It is not part of the key, and in a log line it is half of an escape. */
const EDGES = /^[\s"'\\]+|[\s"'\\]+$/g;

/**
 * A key as a pattern: every character that is not a letter or digit also percent-encoded, once or more often, or with the
 * backslashes JSON puts before it (a log line is masked as finished JSON). A run of backslashes is one part of the pattern,
 * so that two neighbours never compete for the same ones.
 * Named mutant "ESCAPEDINSIDE": drop both backslash parts; reddens tests/utils/redact-provider-error.test.js "H4b ...".
 */
function spellings(key) {
  return key.replace(/\\+|[^A-Za-z0-9\\]/gu, (c, offset) => {
    if (c[0] === '\\') { return '(?:\\\\|%(?:25)*5c)+'; }
    const encoded = [...Buffer.from(c)].map((byte) => `%(?:25)*${byte.toString(16).padStart(2, '0')}`).join('');
    const escapes = offset && key[offset - 1] !== '\\' ? '\\\\*' : '';
    return `(?:${escapes}${c.replace(/[\\^$.*+?()[\]{}|/-]/, '\\$&')}|${encoded})`;
  });
}

/**
 * The keys this process holds now and the released ones, as one pattern, or null. Read on every call: a refresh can
 * replace or remove a key (issue 374). The longest first, so that a key inside another one does not leave the rest of it behind.
 * Named mutant "HELDSHORTFIRST": sort the other way; reddens tests/utils/redact-provider-error.test.js "H3 ...".
 * @returns {?RegExp}
 */
function heldKeys() {
  const keys = [...[...HELD_KEY_NAMES].map((name) => process.env[name]), ...RELEASED_KEYS]
    .map((key) => (key || '').replace(EDGES, '')).filter((key) => key.length >= MIN_KEY);
  return keys.length ? new RegExp(keys.sort((a, b) => b.length - a.length).map(spellings).join('|'), 'gi') : null;
}

/**
 * A `/keys/` path segment followed by an identifier: at least 32 characters of
 * the URL-safe id alphabet, where a percent-escape (`%2F`) counts as one
 * character because that is what it encodes. A dot may appear INSIDE an id but
 * never as its last character (council #264 r3 / C3 — the alphabet had been
 * copied from the hex shape the incident happened to carry, so a dotted id
 * escaped): that is what stops a sentence's trailing period being swallowed
 * along with the id, which is why the quantifier is `{31,}` plus one non-dot
 * unit rather than `{32,}`. Case-insensitive, like the query
 * rule below: the two used to disagree inside this one module, so `/Keys/<id>`
 * escaped redaction while `?KEY=<id>` did not (council #264 r2, A3 + D3).
 * The floor is what separates an identifier from a UI
 * or doc path (`/keys`, `/docs/keys/overview`) — those must survive, because
 * redacting them would destroy a useful pointer while protecting nothing.
 */
const KEY_PATH_ID = /(\/keys\/)((?:[A-Za-z0-9_.-]|%[0-9A-Fa-f]{2}){31,}(?:[A-Za-z0-9_-]|%[0-9A-Fa-f]{2}))/gi;

/**
 * The other shape a key identifier actually arrives in: a query parameter
 * (council #264 r1, findings C3 and D1). Same ≥32-character floor.
 *
 * The two modules' families OVERLAP but are not identical, and saying so is the
 * point: `api-key-validation.js :: redactSecret` masks `key`, `api_key` and
 * `access_token` on the VALIDATION path, where the key is in hand and the name
 * set only has to cover the endpoints amicus itself calls. This module runs on
 * text a PROVIDER wrote, so it also covers the spellings a provider might use —
 * `keys`, `apikey`, bare `token` — and matches case-insensitively.
 *
 * ⚠️ NOT EXTENDED TO BARE HEX IN PROSE, which D1 also raised. Deliberate: the
 * forensic record of this very incident is bare hex — run 35143585179, base sha
 * 309862bf, the leg/session ids in every degrade note, and content hashes. A
 * bare-hex rule would eat all of them on every death reason, destroying the
 * evidence these artifacts exist to carry, while protecting nothing: an
 * identifier that is dangerous is dangerous because a URL says what it names,
 * and both URL shapes that do so are covered here. If a provider is later seen
 * emitting a key id with no surrounding URL, that is a new measured shape and
 * gets its own rule — not a guess applied to every hex string.
 */
const KEY_QUERY_ID = /([?&](?:keys?|api_key|apikey|(?:access_)?token)=)((?:[A-Za-z0-9_.-]|%[0-9A-Fa-f]{2}){31,}(?:[A-Za-z0-9_-]|%[0-9A-Fa-f]{2}))/gi;

/**
 * A key by the words before it (issue 377). A header's value is masked only when it is key material, so "Bearer token is
 * required" stays; the quotes and backslashes are those of JSON, where a line break is `\n`: a backslash is taken only
 * with what it escapes. Named mutant "LONEBACKSLASH": `\\*["']?` for `(?:\\*["'])?`; reddens
 * tests/utils/redact-provider-error.test.js "J2 ...". The parameters are the search services' own, so any value
 * is a key; their sentence's closing bracket or full stop is not part of it. `$`, `{` and `<` start a placeholder.
 */
const HEADER_KEY = /(Bearer(?:\s|\\[nrt]|%20)+|x-api-key(?:\\*["'])?(?:\s|\\[nrt])*[:=](?:\s|\\[nrt])*(?:\\*["'])?)((?:[\w.~+/-]|%(?:2B|2F|3D)){15,}(?:[\w~+/-]|%(?:2B|2F|3D))=*)/gi;
const SERVICE_QUERY_KEY = /((?:exa|tavily)ApiKey(?:=|%3D))[^\s&#"'<>()\\,;]*[^\s&#"'<>()\\,;.]/gi;
const ASSIGNED_KEY = new RegExp(`(_API_KEY=(?:\\\\*["'])?)[^\\s&"'<>(){}$\\\\,;]{${MIN_KEY - 1},}[^\\s&"'<>(){}$\\\\,;.]`, 'g');

/**
 * Bare vendor keys (the owner's amendment of 2026-12-03). ONE home for the shapes,
 * `utils/secret-patterns.js`, which `scripts/check-secrets.js` reads too, so the
 * redactor and the commit gate cannot drift apart. `kind: 'key'` entries only: the
 * private-key entry matches a `-----BEGIN … PRIVATE KEY-----` HEADER line, and
 * masking a header while the key material after it stays would protect nothing.
 * Own RegExp instances, built once, because the shared entries are `g`-flagged
 * objects another module also holds. Each accepted match is replaced whole by
 * `<redacted>`, whatever precedes it (`Bearer<key>`, `%3D<key>`, an ANSI colour
 * code, a timestamp: lane sec fix round 2, re-review R1-I1).
 */
const BARE_KEYS = SECRET_PATTERNS.filter((p) => p.kind === 'key')
  .map((p) => ({ name: p.name, re: new RegExp(p.regex.source, 'g') }));

/**
 * The LOOSE prefix shapes: the scanner's `sk-or-` and `sk-ant-` need only 3 tail
 * characters and `sk-proj-` 20 of a hyphen-friendly alphabet, so their raw matches
 * include ordinary hyphenated words (`de` + `sk-or-` + `chair`). For these alone a match
 * is redacted only when its tail (the text after the prefix) is key material, by
 * `looksLikeKeyMaterial`. The four shapes added on 2026-12-03 (`sk-svcacct-`,
 * `sk-admin-`, `xai-`, `gsk_`) are LOOSE too: their 40-character tail of `[A-Za-z0-9_-]`
 * also fits a long kebab-case identifier (probe: 253 such identifiers matched raw, 0
 * after the key-material test). Every other shape is TIGHT (a fixed or long tail of a key
 * alphabet that words do not reach) and is redacted exactly as the scanner matches.
 */
const LOOSE_PREFIXES = new Set(['sk-or-', 'sk-ant-', 'sk-proj-', 'sk-svcacct-', 'sk-admin-', 'xai-', 'gsk_', 'tvly-', 'fc-']);

/**
 * Key material (re-review R1-I1, rule (c), the reviewer's predicate verbatim): an
 * unbroken run of 12 or more ASCII letters or digits that holds a digit, OR a tail of
 * 20 or more characters that mixes a digit, an uppercase and a lowercase letter.
 * Measured on the reviewer's corpora: 52 of 52 key carriers redacted, 0 of 41 corpus
 * non-keys and 0 of 6 stress words altered. Residual, measured on random tails: a
 * 48-character `sk-proj-` tail fails both clauses about 3 times in 10,000 (all real
 * `sk-or-`, `sk-ant-` and 156-character `sk-proj-` tails pass).
 * @param {string} tail
 * @returns {boolean}
 */
function looksLikeKeyMaterial(tail) {
  return (tail.match(/[A-Za-z0-9]{12,}/g) || []).some((run) => /[0-9]/.test(run))
    || (tail.length >= 20 && /[0-9]/.test(tail) && /[A-Z]/.test(tail) && /[a-z]/.test(tail));
}

/**
 * The mask for a whole match, without the end of a JSON escape it began in: in a log line `\fc-…` is a form feed and
 * "c-…". Named mutant "ESCAPETAKEN": return the mask alone; reddens tests/utils/redact-provider-error.test.js "J3 ...".
 */
function mask(match, offset, text) {
  const start = /\\(?:u[0-9a-f]{0,3})?$/i.exec(text.slice(Math.max(0, offset - 5), offset));
  const escape = start && /^\\(?:u[0-9A-Fa-f]{4}|[bfnrt])/.exec(start[0] + match);
  return (escape ? escape[0].slice(start[0].length) : '') + '<redacted>';
}

/**
 * Redact key-management identifiers, bare vendor keys and the keys this process holds from provider error text.
 *
 * Non-strings (null, undefined, an Error object, a number) pass straight
 * through: the one call site guards on truthiness and hands this whatever the
 * engine put on the message, so the function must never change a caller's type
 * or throw.
 *
 * @param {*} text the provider's error text
 * @returns {*} the same value, with every id and key replaced by `<redacted>`
 */
function redactProviderError(text) {
  if (typeof text !== 'string' || text.length === 0) { return text; }
  // Whole keys first: a shape can cover only a part of one.
  // Named mutant "HELDLAST": mask the held keys after the shapes; reddens tests/utils/redact-provider-error.test.js "H6 ...".
  const held = heldKeys();
  const ids = (held ? text.replace(held, mask) : text)
    .replace(KEY_PATH_ID, '$1<redacted>').replace(KEY_QUERY_ID, '$1<redacted>')
    .replace(SERVICE_QUERY_KEY, '$1<redacted>').replace(ASSIGNED_KEY, '$1<redacted>')
    .replace(HEADER_KEY, (m, before, value) => (looksLikeKeyMaterial(value) ? `${before}<redacted>` : m));
  return BARE_KEYS.reduce((acc, { name, re }) => acc.replace(re, (m, offset, whole) => (
    !LOOSE_PREFIXES.has(name) || looksLikeKeyMaterial(m.slice(name.length)) ? mask(m, offset, whole) : m)), ids);
}

/**
 * An engine/SDK error body as ONE redacted string, for a log line (lane sec rounds 2 and
 * final): the message when it is a non-empty string, otherwise the whole error serialized,
 * and that final string redacted. Total: a body that cannot be serialized (a circular
 * object, a getter that throws) yields a fixed placeholder, never a throw, because the
 * callers (`opencode-client.js :: sendPrompt`, `getMessages`) sit on the launch path.
 * @param {*} error the SDK's `result.error`
 * @returns {string}
 */
function redactErrorBody(error) {
  // An empty body (undefined, null, '') comes back as it is, and one that serializes to
  // nothing stays undefined: exactly what the sinks logged before this lane, never the
  // text "undefined". `redactProviderError` passes non-strings through.
  if (!error) { return error; }
  let text;
  try {
    const { message } = error;
    text = typeof message === 'string' && message ? message : JSON.stringify(error);
  } catch (_e) {
    text = '[unserializable error]';
  }
  return redactProviderError(text);
}

module.exports = { redactProviderError, redactErrorBody, holdKeyName, holdReleasedKey };
