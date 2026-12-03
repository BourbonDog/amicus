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
 * that, and only on the validation path, where the key is in hand. Here there is
 * no key to match against: the identifier must be recognised by its SHAPE.
 *
 * Deliberately narrow. This runs on every provider error that reaches a death
 * reason, and an over-eager rule would eat the figures a reader needs ("can only
 * afford 56097") or the doc links that make an error actionable. It replaces the
 * id in a `/keys/<id>` path segment or a key-ish query parameter, and, since the
 * owner's amendment of 2026-12-03, a bare vendor KEY in one of the shapes the
 * repo's own secret scanner refuses (`utils/secret-patterns.js`, `kind: 'key'`):
 * `sk-or-`, `sk-ant-`, `sk-proj-`, legacy `sk-` with 32 or more alphanumerics,
 * `AKIA`, `ghp_` and `AIza`, when not glued to a preceding ASCII letter or digit
 * (`KEY_LEFT_EDGE`: a hyphenated word that merely contains a key prefix stays a
 * word). Nothing looser: those are the shapes the commit gate already treats as
 * secrets, so ordinary error text is not mangled. Other key formats (OpenAI
 * service-account or admin keys, say) are not matched. The reason for the
 * narrowness stands for everything else: no bare hex, no generic token rule.
 */

'use strict';

const { SECRET_PATTERNS } = require('./secret-patterns');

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
 * Bare vendor keys (the owner's amendment of 2026-12-03). ONE home for the shapes,
 * `utils/secret-patterns.js`, which `scripts/check-secrets.js` reads too, so the
 * redactor and the commit gate cannot drift apart. `kind: 'key'` entries only: the
 * private-key entry matches a `-----BEGIN … PRIVATE KEY-----` HEADER line, and
 * masking a header while the key material after it stays would protect nothing.
 * Own RegExp instances, built once, because the shared entries are `g`-flagged
 * objects another module also holds. Each match is replaced whole by `<redacted>`.
 * ⚠️ The shapes are the scanner's, so the `sk-or-` and `sk-ant-` rules need only 3
 * key characters: a prose mention of a prefix such as `sk-or-v1` is masked too.
 * Lane sec fix round 1 (review M2): unlike the scanner, a match here needs a LEFT
 * EDGE, `KEY_LEFT_EDGE`: the key must not be glued to a preceding ASCII letter or
 * digit, so a hyphenated word holding a key prefix (`de` + `sk-or-…`) stays a
 * word. A letter that is the second half of a JSON escape (`\n`, `\t`) is not
 * glue, so a key in stringified error text is still redacted. The cost, disclosed
 * and pinned: a key glued to a preceding letter or digit (`xsk-or-…`) is left alone.
 */
const KEY_LEFT_EDGE = '(?<!(?<!\\\\)[A-Za-z0-9])';
const BARE_KEYS = SECRET_PATTERNS.filter((p) => p.kind === 'key')
  .map((p) => new RegExp(KEY_LEFT_EDGE + p.regex.source, 'g'));

/**
 * Redact key-management identifiers and bare vendor keys from provider error text.
 *
 * Non-strings (null, undefined, an Error object, a number) pass straight
 * through: the one call site guards on truthiness and hands this whatever the
 * engine put on the message, so the function must never change a caller's type
 * or throw.
 *
 * @param {*} text the provider's error text
 * @returns {*} the same value, with any `/keys/<id>` or key-query id, and any bare
 *   vendor key, replaced by `<redacted>`
 */
function redactProviderError(text) {
  if (typeof text !== 'string' || text.length === 0) { return text; }
  const ids = text.replace(KEY_PATH_ID, '$1<redacted>').replace(KEY_QUERY_ID, '$1<redacted>');
  return BARE_KEYS.reduce((acc, re) => acc.replace(re, '<redacted>'), ids);
}

module.exports = { redactProviderError };
