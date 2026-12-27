/**
 * API Key Validation — test API keys against provider endpoints.
 * Extracted from api-key-store.js to keep modules under 300 lines.
 */
const https = require('https');
const { isMalformedKey, invalidKey, malformedKey, isGoogleKeyInvalid } = require('./api-key-rejection');

/**
 * Validation endpoints per provider. Every one MUST require auth, or the probe
 * vouches for nothing: openrouter's public /api/v1/models answered 200 and
 * anthropic's /v1/messages answered 405 (before auth) to ANY key, so both
 * passed fake keys. The two below answer 200 to a real key and 401 to a fake
 * one (measured 2026-10-14).
 */
const VALIDATION_ENDPOINTS = {
  openrouter: {
    url: 'https://openrouter.ai/api/v1/key',
    authHeader: (key) => ({ 'Authorization': `Bearer ${key}` })
  },
  openai: {
    url: 'https://api.openai.com/v1/models',
    authHeader: (key) => ({ 'Authorization': `Bearer ${key}` })
  },
  anthropic: {
    url: 'https://api.anthropic.com/v1/models',
    authHeader: (key) => ({
      'x-api-key': key,
      'anthropic-version': '2023-06-01'
    })
  },
  google: {
    url: 'https://generativelanguage.googleapis.com/v1beta/models',
    authHeader: () => ({})
  },
  deepseek: {
    url: 'https://api.deepseek.com/models',
    authHeader: (key) => ({ 'Authorization': `Bearer ${key}` })
  }
};

/**
 * A printable message from any throwable — Error, string, or object (#224).
 *
 * ⚠️ EVERY step is inside the try, including reading `.message`. `String(x)`
 * THROWS for a null-prototype object ("Cannot convert object to primitive
 * value") and for one whose toString throws, and a `message` getter can throw
 * too. This runs synchronously inside the res.on('error') listener added for
 * #224, so a throw here escapes the promise as an uncaught async exception —
 * trading the crash that issue removed for a narrower one. Caught in the
 * council review of PR 225; measured, not hypothesised.
 *
 * (A Symbol is NOT among the hazards: String(Symbol()) is well-defined. Only
 * `'' + sym` throws, and this never does that.)
 */
function messageOf(err) {
  try {
    if (err === null || err === undefined) { return ''; }
    const m = err.message;
    if (typeof m === 'string' && m.length > 0) { return m; }
    return String(err);
  } catch (_e) {
    return '(unprintable error)';
  }
}

const FORBIDDEN_MESSAGE =
  'Forbidden (403) — the request was rejected, but this may be a disabled API, '
  + 'a quota, or a region/bot block rather than the key';

/**
 * Strip every spelling of a secret out of a message before it can escape.
 *
 * The Google probe embeds the key in the URL as `?key=...`, so ANY error text
 * that quotes the request URL quotes the key with it — Node's ERR_INVALID_URL
 * and several socket errors do exactly that. Redacting here, at the source,
 * is what protects the callers that never look: electron/ipc-keys.js returns
 * `err.message` straight to the renderer AND logs it, and src/cli-handlers.js
 * awaits this function with no try/catch at all. (Council finding 3, PR 221.)
 *
 * Two passes, in this order:
 *   1. Mask `key=` / `api_key=` / `access_token=` query parameters
 *      structurally. This is what actually protects the Google probe, and it
 *      works for a key of ANY length.
 *   2. Remove the key's own spellings — raw, percent-encoded, and the
 *      form-encoded `+`-for-space variant — but only when the key is at least
 *      8 characters. Blind substring replacement of a 1-2 character key
 *      rewrote unrelated diagnostics (every "a" in a DNS error became ***)
 *      while protecting nothing real. Council review of PR 222.
 */
function redactSecret(text, key) {
  // Coerce, don't discard. This returned '' for anything that was not a
  // string, so a thrown string or a non-Error object (`throw 'boom'`) turned
  // a diagnostic into a blank message — the caller then reported a failure it
  // could not describe. Issue #224.
  // Same hazard as messageOf: this is exported and callers may hand it
  // anything, so the coercion cannot be allowed to throw (council review of
  // PR 225).
  let raw;
  if (typeof text === 'string') {
    raw = text;
  } else if (text === null || text === undefined) {
    raw = '';
  } else {
    try { raw = String(text); } catch (_e) { raw = '(unprintable error)'; }
  }
  if (raw.length === 0) { return ''; }
  if (!key) { return raw; }
  const text_ = raw;

  // 1. Mask the query parameter STRUCTURALLY, before touching the key at all.
  //    This is what actually protects the Google probe (`?key=...`) and it
  //    works for a key of any length, including ones too short to substring-
  //    match safely.
  let out = text_.replace(/([?&](?:key|api_key|access_token)=)[^&\s"')]+/gi, '$1***');

  // 2. Then remove the key itself — but only when it is long enough that a
  //    substring match means something. Blind replacement of a 1-2 character
  //    key rewrote unrelated text ("a" -> "***" across a whole DNS error),
  //    which corrupts diagnostics without protecting anything real. Council
  //    review of PR 222.
  const MIN_SUBSTRING_LEN = 8;
  if (key.length >= MIN_SUBSTRING_LEN) {
    const spellings = new Set([key]);
    try {
      const encoded = encodeURIComponent(key);
      spellings.add(encoded);
      // application/x-www-form-urlencoded spells a space '+', not '%20'.
      spellings.add(encoded.replace(/%20/g, '+'));
    } catch (_e) { /* un-encodable key: the raw spelling below still runs */ }
    for (const s of spellings) {
      if (s) { out = out.split(s).join('***'); }
    }
  }
  return out;
}

/**
 * Validate an API key by making a test request to the provider's API.
 *
 * ALWAYS RESOLVES — never rejects, even on a synchronous throw from https.get
 * (see redactSecret). Two of the three call sites have no catch.
 *
 * @returns {Promise<{valid: boolean, status: number|null, keyRejected?: true, error?: string}>}
 *   `status` is the HTTP status, or null when no response was received. It is
 *   returned as DATA so callers never have to recover it by parsing `error`
 *   (council finding 2): that coupled control flow to message wording, and a
 *   reword that dropped the parentheses would have silently degraded detection
 *   to a permanent "unverified" with nothing failing to announce it.
 *   `keyRejected` is the same kind of data for the definitive verdict — see
 *   api-key-rejection.js.
 */
function validateApiKey(provider, key) {
  if (!key || key.trim().length === 0) {
    return Promise.resolve({ valid: false, status: null, error: 'API key is required' });
  }

  const endpoint = VALIDATION_ENDPOINTS[provider];
  if (!endpoint) {
    return Promise.resolve({ valid: false, status: null, error: `Unknown provider: ${provider}` });
  }
  return probeEndpoint(endpoint, key.trim(), provider);
}

/**
 * The request behind validateApiKey and service-keys.js :: validateServiceKey; both contracts above hold.
 * @param {{url: string, authHeader: function(string): object, body?: string}} endpoint with a `body` it is a POST
 */
function probeEndpoint(endpoint, trimmedKey, provider) {
  if (isMalformedKey(trimmedKey)) {
    return Promise.resolve(malformedKey());
  }

  // Google uses query param auth, not header
  let url = endpoint.url;
  if (provider === 'google') {
    url = `${endpoint.url}?key=${trimmedKey}`;
  }

  const headers = endpoint.authHeader(trimmedKey);

  return new Promise((settle) => {
    let req;
    // One limit for the whole test: req.setTimeout counts silence, so headers that drip in would never end it.
    const timer = setTimeout(() => { resolve({ valid: false, status: null, error: 'Request timed out' }); req.destroy(); }, 10000);
    const resolve = (result) => { clearTimeout(timer); settle(result); };
    try {
      req = (endpoint.body ? https.request : https.get)(url, { method: endpoint.body ? 'POST' : 'GET', headers }, (res) => {
        const code = res.statusCode;
        // ⚠️ req.on('error') below covers the CONNECTION phase only. An error
        // once `res` exists — a socket reset mid-body, a TLS failure after
        // headers — is an 'error' event on this emitter, and an unhandled one
        // is a THROW, not a rejection: the promise never settles and the
        // process dies. Two of the three callers have no protection against
        // that (src/cli-handlers.js has no try/catch; electron/ipc-keys.js
        // has one, but the throw lands on a later tick outside it). Issue #224.
        res.on('error', (err) => {
          resolve({ valid: false, status: null, error: redactSecret(messageOf(err), trimmedKey) });
        });
        // Only google's 400 is read, for its reason; never echoed. The cap is
        // in BYTES and exact (a check-then-append let one chunk sail past it),
        // and the bytes are decoded once, so a character split across chunks
        // survives. A larger body is not google's ~400-byte key error: it is
        // cut short, fails to parse, and lands on the non-blocking side.
        const BODY_CAP = 16384;
        const chunks = [];
        let size = 0;
        const wantBody = provider === 'google' && code === 400;
        res.on('data', (chunk) => {
          if (!wantBody || size >= BODY_CAP) { return; }
          const b = Buffer.from(chunk).subarray(0, BODY_CAP - size);
          chunks.push(b);
          size += b.length;
        });
        const answered = () => {
          const body = wantBody ? Buffer.concat(chunks).toString('utf8') : '';
          // Anthropic: 200 is the ONLY pass. The probe used to be a GET against
          // /v1/messages, and 400/404/405 were on the success allowlist because
          // a working key answered with a method complaint — but that endpoint
          // answers 405 BEFORE auth, so a fake key passed too. /v1/models
          // checks the key first (see VALIDATION_ENDPOINTS).
          //
          // ⚠️ This used to be `else { valid: true }` — every code that was not
          // 401/429/5xx passed, INCLUDING 403. A region block or WAF therefore
          // reported the key as good: a false GREEN, inside the very function
          // rewritten to stop treating 403 as a verdict, and the exact failure
          // class #210 exists to kill. Council review of PR 222 caught it.
          // Success is an ALLOWLIST now; anything unlisted is not-valid.
          if (provider === 'anthropic') {
            if (code === 401) {
              resolve(invalidKey(code, '401'));
            } else if (code === 403) {
              resolve({ valid: false, status: code, error: FORBIDDEN_MESSAGE });
            } else if (code >= 500 || code === 429) {
              resolve({ valid: false, status: code, error: `Server error (${code})` });
            } else if (code === 200) {
              resolve({ valid: true, status: code });
            } else {
              resolve({ valid: false, status: code, error: `Unexpected response (${code})` });
            }
            return;
          }

          if (code === 200) {
            resolve({ valid: true, status: code });
          } else if (code === 401) {
            resolve(invalidKey(code, '401'));
          } else if (wantBody && isGoogleKeyInvalid(body)) {
            resolve(invalidKey(code, '400 API_KEY_INVALID'));
          } else if (code === 403) {
            // NOT stated as a bad key (council finding 1). Google returns 403
            // for "API not enabled" and for quota; a WAF returns it for bot
            // protection. Calling that an invalid credential sends someone off
            // to re-enter a key that works — the false-ALARM twin of the
            // false-GREEN this endpoint exists to catch. Callers decide.
            resolve({ valid: false, status: code, error: FORBIDDEN_MESSAGE });
          } else {
            resolve({ valid: false, status: code, error: `Unexpected response (${code})` });
          }
        };
        // A POST may be answered with a stream that stays open: the status is the whole verdict.
        if (endpoint.body) { answered(); res.destroy(); } else { res.on('end', answered); }
      });
    } catch (err) {
      // Synchronous throw (ERR_INVALID_URL and friends). Its message quotes the
      // request URL — key included for Google. Redact, resolve, never reject.
      resolve({ valid: false, status: null, error: redactSecret(messageOf(err), trimmedKey) });
      return;
    }
    if (endpoint.body) { req.end(endpoint.body); }
    // A 101 with an upgrade never reaches the callback above.
    req.on('upgrade', (res, socket) => { socket.destroy(); resolve({ valid: false, status: res.statusCode, error: `Unexpected response (${res.statusCode})` }); });
    req.on('error', (err) => {
      resolve({ valid: false, status: null, error: redactSecret(messageOf(err), trimmedKey) });
    });
  });
}

// The OpenRouter credit probe lives in utils/openrouter-credit.js (same
// size-gate split rationale as this file's own header). Re-exported below so
// existing call sites are unaffected.
const {
  checkOpenRouterCredit, OPENROUTER_NO_CREDIT_WARNING, OPENROUTER_FREE_TIER_WARNING,
} = require('./openrouter-credit');

// Backwards compat alias
const validateOpenRouterKey = validateApiKey;

module.exports = {
  validateApiKey,
  redactSecret,
  validateOpenRouterKey,
  checkOpenRouterCredit,
  OPENROUTER_NO_CREDIT_WARNING,
  OPENROUTER_FREE_TIER_WARNING,
  VALIDATION_ENDPOINTS,
  probeEndpoint,
};
