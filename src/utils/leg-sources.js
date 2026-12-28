/**
 * @module utils/leg-sources
 * Which web pages one leg opened, and which of the addresses it cites it really saw (issue 379). Pure.
 * Addresses only, with secret-looking values masked: no page text is kept. Every doubt is settled so that an honest citation is not called unseen.
 */
'use strict';

const { redactProviderError } = require('./redact-provider-error');

// The first that fits is the mark: "search" must mean that the seat saw the address nowhere else.
// Named mutant "SOURCESSEARCHFIRST": 'search' before 'elsewhere'; reddens tests/leg-sources.test.js "seen in a search only, and in both a search and a page".
const SEEN = ['opened', 'failed', 'elsewhere', 'search', 'none'];
const TRACKING = /^(utm_[^=]*|gclid|fbclid|mc_cid|mc_eid)(=|$)/i;
const MEDIA_TYPE = /^[\w.+-]+\/[\w.+-]+$/;
// Reserved for documents and local use, or an IPv4 address in a private, loopback or link-local range.
const IGNORED_HOST = /(^|\.)(example\.(com|org|net)|example|test|invalid|local|localhost)$|^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01]))\.[\d.]+$/;
// Ends at a space, markup, a long dash, East Asian punctuation, or a comma or semicolon with the next address straight after.
// An apostrophe or a zero-width joiner inside a word belongs to the address (/wiki/Murphy's_law).
const ADDRESS = /https?:\/\/(?:(?![,;]https?:\/\/)[^\s\p{C}<>"'`|*\\—→。，、；：（）「」『』【】《》]|'(?=\w)|[\u200c\u200d](?=\p{L})){1,2048}/giu;
// Punctuation, quotes, emphasis and footnote marks after an address. The lookbehinds here and below keep long runs fast.
const TRAILING = /(?<![.,;:!?…_~”’»¹²³⁰-⁹])(?:[.,;:!?…_~”’»¹²³⁰-⁹]|\[\^?\d{1,3}\])+$/;
const DOTS = /\.{3}|…/;
const DOTS_IN_BRACKETS_OR_PATH = /(?:\.{3}|…)[\])}/]/;
// A parameter's name and its equals sign, also in an address percent-encoded inside another one.
const PARAM = /(?:[?&;#]|%(?:3F|26|3B|23))((?:(?!%(?:3F|26|3B|23|3D))[^?=&;#])*)(=|%3D)/gi;
// Names that say the value is a secret or a session id, whole or after a separator (X-Amz-Signature, connect.sid).
const SECRET_NAME = /(?:^|[-_.])(?:(?:access|api|app|auth|client|id|refresh|secret|session|exaapi|tavilyapi)?(?:token|key|secret)|password|passwd|pwd|auth|sig|signature|credential|jwt|appid|(?:j|php)?sess(?:ion)?[-_]?id|sid|aspsessionid[a-z0-9]*)$/i;
// Escapes whose character would change what the address asks for. In a path & and + have no other meaning (/wiki/AT%26T).
const PATH_ESCAPES = /%(?=23|25|3F)/gi;
const QUERY_ESCAPES = /%(?=23|25|26|2B)/gi;
// Exa reports its errors as a finished call. Its wordings: github.com/exa-labs/exa-mcp-server at 54f2e2d, src/utils/errorHandler.ts :: formatToolError.
// Only `error (<code>):` was measured on the engine (1.19.6, with 401).
// Named mutant "EXAERRORANYWHERE": drop the `^`; reddens tests/leg-sources.test.js "a good result that quotes "web_search_exa error: timed out" further on is a good search".
const EXA_ERROR = /^(?:web_search_exa error(?: \(|:)|You've hit Exa's free MCP rate limit\.)/;
// A search refused for too many requests (issue 377): the engine's own error (measured on 1.19.6 with a local stand-in answering 429), or Exa's text, which names no code when there is no key.
// Not seen: a refusal sent as an ordinary result. The engine drops the result's `isError` (measured), so it counts as a good search.
// Named mutant "LIMITEDANYWHERE": `/429/`; reddens tests/leg-sources.test.js "429 elsewhere in an error is not one".
const TOO_MANY = /^(?:StatusCode: non 2xx status code \(429 POST https?:\/\/|web_search_exa error \(429\):|You've hit Exa's free MCP rate limit\.)/;

function parsed(url) {
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) { return null; }
  try { return new URL(url); } catch { return null; }
}

/** The address as written, or as `new URL` spells it when it holds a user name, a password, or space or control characters. */
function cleaned(url) {
  const u = parsed(url);
  // Named mutant "SOURCESRAWURL": `return u && url;`; reddens tests/leg-sources.test.js "an address with a line break or a password is stored without it".
  if (!u || !(u.username || u.password || /[\s\p{C}]/u.test(url))) { return u && url; }
  u.username = '';
  u.password = '';
  return u.href;
}

/** The part of `run` before the first closing bracket that nothing opened. */
function balanced(run) {
  const open = { ')': 0, ']': 0, '}': 0 };
  const closerOf = { '(': ')', '[': ']', '{': '}' };
  for (let i = 0; i < run.length; i += 1) {
    if (closerOf[run[i]]) { open[closerOf[run[i]]] += 1; }
    if (run[i] in open) {
      if (open[run[i]] === 0) { return run.slice(0, i); }
      open[run[i]] -= 1;
    }
  }
  return run;
}

/** Percent-escapes read, where they are valid. */
function unescaped(text) {
  return text.replace(/(?:%[0-9a-f]{2})+/gi, m => { try { return decodeURIComponent(m); } catch { return m; } });
}

/**
 * Percent-escapes read, but for those in `kept`; in small letters, because an honest citation differs in case more often than two pages do.
 * Named mutant "SOURCESALLESCAPES": drop `.replace(kept, '%25')`; reddens tests/leg-sources.test.js "an escaped character that would change the address stays escaped, in either case".
 * Named mutant "SOURCESCASE": drop `.toLowerCase()`; reddens tests/leg-sources.test.js "an address cited in another letter case is opened, and each keeps its own spelling".
 */
function plain(part, kept) {
  return unescaped(part.replace(/%(?![0-9a-f]{2})/gi, '%25').replace(kept, '%25')).toLowerCase();
}

/** Without the closing slashes and a possessive glued to it ("https://a.org/x's table"). */
function trimmed(part) {
  return part.replace(/(?<!\/)(?:\/+|\/*['’]s\/*)$/, '');
}

/**
 * One key for the spellings of one page.
 * @param {string} url
 * @returns {string|null} null when it is not an http or https address
 */
function addressKey(url) {
  const u = parsed(url);
  if (!u) { return null; }
  const port = ['', '80', '443'].includes(u.port) ? '' : `:${u.port}`;
  const query = u.search.slice(1).split('&').filter(p => p && !TRACKING.test(p)).join('&');
  return trimmed(u.hostname.replace(/^www\.|\.$/g, '') + port + trimmed(plain(u.pathname, PATH_ESCAPES)) + (query && `?${plain(query, QUERY_ESCAPES)}`));
}

/**
 * The http and https addresses in a text, without the punctuation, quotes and markup around them. Local and
 * documentation hosts are left out, and so is an address the text shortened with dots.
 * @param {*} text
 * @returns {string[]} in order, one per page
 */
function addressesIn(text) {
  if (typeof text !== 'string') { return []; }
  // JSON may escape any character, HTML quotes, brackets and `&`, and Markdown (the engine's own, for a page's links) `(`, `)` and `_`.
  // Named mutant "SOURCESESCAPED": `= text;`; reddens tests/leg-sources.test.js "brackets the engine escaped in a link".
  const src = text.replace(/\\{1,2}u([0-9a-f]{4})/gi, (_m, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\{1,2}([/_()])/g, '$1')
    .replace(/&(?:quot|lt|gt);/gi, ' ').replace(/&#(?:39|x27);/gi, '\'').replace(/&amp;/gi, '&');
  const found = new Map();
  const scan = new RegExp(ADDRESS);
  for (let m = scan.exec(src); m; m = scan.exec(src)) {
    const run = balanced(m[0]);
    // Named mutant "SOURCESNORESCAN": drop this line; reddens tests/leg-sources.test.js "an address that is its own link text".
    scan.lastIndex = m.index + run.length;
    const bare = run.replace(TRAILING, '');
    const shortened = DOTS.test(run.slice(bare.length)) || DOTS_IN_BRACKETS_OR_PATH.test(run);
    const url = shortened ? null : cleaned(bare);
    const host = url && new URL(url).hostname.replace(/\.$/, '');
    if (!host || !host.includes('.') || IGNORED_HOST.test(host)) { continue; }
    const key = addressKey(url);
    if (!found.has(key)) { found.set(key, url); }
  }
  return [...found.values()];
}

/**
 * The keys an address the seat fetched may be cited under: its own, and that of what addressesIn leaves of it in a
 * sentence (`/wiki/Apple_Inc.` loses its full stop). Never that of another address quoted inside it.
 * Named mutant "SOURCESONEKEY": `return [addressKey(url)];`; reddens tests/leg-sources.test.js "an opened address whose end a sentence hides is still opened".
 * Named mutant "SOURCESQUOTEDKEY": drop the slice and the filter; reddens tests/leg-sources.test.js "an address inside the one opened is elsewhere, never opened".
 */
function addressKeys(url) {
  const left = addressesIn(url).slice(0, 1).filter(a => parsed(a).host === parsed(url)?.host);
  return [...new Set([url, ...left].map(addressKey))];
}

/**
 * The keys of the addresses a text shows, also of one inside another: a reader (r.jina.ai/https://…), an archive, or a
 * search engine's redirect link (?uddg=https%3A%2F%2F…).
 * Named mutant "SOURCESNOINNER": `addressesIn(text)` for the last argument; reddens tests/leg-sources.test.js "an address inside another one, in the page or in the address opened".
 */
function keysIn(text) {
  if (typeof text !== 'string') { return []; }
  const encoded = (text.match(/https?%3A(?:%2F|\/){2}[^\s"'<>()&]+/gi) || [])
    .map(m => { try { return decodeURIComponent(m); } catch { return ''; } });
  const nested = text.match(/(?<=[/=])https?:\/\/[^\s"<>]+/gi) || [];
  const inner = [...encoded, ...nested].join(' ');
  return [...new Set(addressesIn(`${text} ${inner}`).map(addressKey))];
}

/**
 * What one finished tool part returned. The engine gives the address that was asked for, never where a redirect ended.
 * @param {object} part `{tool, state}` as the engine sends it
 * @returns {?{status: 'opened'|'failed', limited?: true, url?: string, chars?: number, truncated?: true, type?: string, code?: number,
 *   addresses: string[]}} null when unfinished. `addresses`: keys of the addresses in its output, and of one inside the address opened.
 *   `limited`: a search refused for too many requests. The rest is for webfetch.
 */
function callOutcome(part) {
  const state = part?.state;
  if (state?.status !== 'completed' && state?.status !== 'error') { return null; }
  const out = { status: state.status === 'completed' ? 'opened' : 'failed' };
  const url = part.tool === 'webfetch' ? cleaned(state.input?.url) : null;
  let output = state.status === 'completed' && typeof state.output === 'string' ? state.output : '';
  if (part.tool === 'websearch') {
    // Named mutant "EXAERROROK": `false` for the test; reddens tests/leg-sources.test.js "an Exa error text is a failed search, and shows no address".
    const refusal = EXA_ERROR.test(output) ? output : '';
    if (refusal) { out.status = 'failed'; output = ''; }
    if (out.status === 'failed' && TOO_MANY.test(refusal || state.error)) { out.limited = true; }
  }
  if (url) {
    out.url = url;
    if (out.status === 'failed') {
      const code = /\((\d{3}) [A-Z]+ /.exec(state.error);
      if (code) { out.code = Number(code[1]); }
    } else {
      // Truncated, the output may be only a notice; with an attachment (an image) it is a fixed line. Neither is the page's length.
      if (state.metadata?.truncated) { out.truncated = true; }
      else if (!state.attachments?.length) { out.chars = output.length; }
      const type = /\(([^()]*)\)$/.exec(state.title)?.[1].split(';')[0].trim().toLowerCase();
      if (MEDIA_TYPE.test(type)) { out.type = type; }
      // A page links to its own site without naming it.
      output = `${output.replace(/(\]\(|href=")(?=\/(?!\/))/g, `$1${new URL(url).origin}`)} ${url.replace(/^https?:\/\//i, '')}`;
    }
  }
  out.addresses = keysIn(output);
  return out;
}

/** A page's own fields, in one order, without the rest of the object. */
function pageOf({ url, status, chars, truncated, type, code }) {
  if (status === 'failed') { return { url, status, ...(code !== undefined && { code }) }; }
  return { url, status, ...(truncated ? { truncated: true } : chars !== undefined && { chars }), ...(type !== undefined && { type }) };
}

/** How much of a page a result holds: nothing when it failed, the most when it was too long to pass on whole. */
function fullness(page) {
  if (page.status === 'failed') { return -1; }
  return page.truncated ? Infinity : page.chars || 0;
}

/**
 * The address without its secrets, as it is stored: redactProviderError knows some keys by their shape, and the rest go by the
 * parameter's name. The mask is a plain word, so the result is still an address and safe in Markdown and HTML.
 * Named mutant "SOURCESRAWNAME": `name` for `unescaped(name)`; reddens tests/leg-sources.test.js "the value of %74oken is not stored".
 * Named mutant "SOURCESPATHVALUE": `false` for `inPath`; reddens tests/leg-sources.test.js "a session id after a semicolon, without the rest of the address".
 */
function masked(url) {
  const src = redactProviderError(url).replace(/<redacted>/g, 'REDACTED');
  const path = src.split(/[?#]/, 1)[0].length;
  let out = '';
  let done = 0;
  for (const { 0: param, 1: name, 2: equals, index } of src.matchAll(PARAM)) {
    if (index < done || !SECRET_NAME.test(unescaped(name))) { continue; }
    const from = index + param.length;
    const inPath = from <= path;
    // The value ends at the next parameter, encoded like this one; in a path also at the next part.
    const end = new RegExp(`[&;#${inPath ? '/?' : ''}]${equals === '=' ? '' : '|%(?:26|3B|23)'}|$`, 'i');
    const length = src.slice(from).search(end);
    out += src.slice(done, from) + (length ? 'REDACTED' : '');
    done = from + length;
  }
  return out + src.slice(done);
}

/**
 * The leg's `sources` record.
 * @param {{toolCalls?: Array<{name: string, outcome?: object}>, text?: string, briefing?: string}} leg `outcome` from callOutcome
 * @returns {{searches: {ok: number, failed: number, limited?: number}, pages: object[], cited: Array<{url: string, seen: string}>}}
 */
function summarizeSources({ toolCalls, text, briefing }) {
  const searches = { ok: 0, failed: 0 };
  const pages = new Map();
  const searched = new Set();
  const elsewhere = new Set(keysIn(briefing));
  for (const { name, outcome } of (toolCalls || []).filter(c => c?.outcome)) {
    if (name === 'websearch') { searches[outcome.status === 'opened' ? 'ok' : 'failed'] += 1; }
    if (outcome.limited) { searches.limited = (searches.limited || 0) + 1; } // still one of the failed
    // Named mutant "SOURCESSEARCHELSEWHERE": `elsewhere` for the whole choice; reddens tests/leg-sources.test.js "seen in a search only, and in both a search and a page".
    outcome.addresses.forEach(key => (name === 'websearch' ? searched : elsewhere).add(key));
    if (name !== 'webfetch' || !outcome.url) { continue; }
    const key = addressKey(outcome.url);
    const before = pages.get(key);
    // Named mutant "SOURCESLASTWINS": `if (true)`; reddens tests/leg-sources.test.js "a page that failed and then opened is one opened page, in its first place; not the other way round".
    if (!before || fullness(outcome) > fullness(before)) { pages.set(key, pageOf(outcome)); }
  }
  const keysWith = status => new Set([...pages.values()].filter(p => p.status === status).flatMap(p => addressKeys(p.url)));
  const sets = { opened: keysWith('opened'), failed: keysWith('failed'), search: searched, elsewhere };
  const cited = addressesIn(text).map(url => ({ url, seen: SEEN.find(s => sets[s]?.has(addressKey(url))) || 'none' }));
  // Only now: two addresses that differ in a secret are two addresses.
  // Named mutant "SOURCESUNMASKED": `return o;` in `safe`; reddens tests/leg-sources.test.js "the value of token is not stored".
  const safe = o => ({ ...o, url: masked(o.url) });
  return { searches, pages: [...pages.values()].map(safe), cited: cited.map(safe) };
}

/**
 * The record, when the leg made a web call or one of its other tools showed an address its text cites (a file it read);
 * else undefined, so that a leg with nothing of its own to say carries no key.
 * Named mutant "SOURCESWEBONLY": `return madeWebCall ? summarizeSources(leg) : undefined;`; reddens tests/leg-sources.test.js "no web call, but a file it read shows an address it cites".
 */
function legSources(leg) {
  const { toolCalls, text } = leg;
  const madeWebCall = (toolCalls || []).some(c => c?.name === 'webfetch' || c?.name === 'websearch');
  const shown = () => summarizeSources({ toolCalls, text }).cited.some(c => c.seen !== 'none'); // without the briefing: that is not the leg's own
  return madeWebCall || shown() ? summarizeSources(leg) : undefined;
}

/**
 * A checked copy of a `sources` record or a council row, for one read back from disk. Unknown keys are dropped.
 * @param {*} x
 * @returns {?object} null when any part of it is malformed
 */
function sanitizeSources(x) {
  const count = n => Number.isInteger(n) && n >= 0;
  const address = o => typeof o?.url === 'string' && cleaned(o.url) === o.url;
  const optional = (value, ok) => value === undefined || ok(value);
  if (!count(x?.searches?.ok) || !count(x.searches.failed) || !Array.isArray(x.pages) || !Array.isArray(x.cited)) { return null; }
  const pagesOk = x.pages.every(p => address(p) && ['opened', 'failed'].includes(p.status) && optional(p.chars, count)
    && optional(p.truncated, t => t === true) && optional(p.type, t => typeof t === 'string' && MEDIA_TYPE.test(t)) && optional(p.code, count));
  // One line, because a prompt and a report print it.
  const seat = typeof x.seat === 'string' ? x.seat.replace(/[\s\p{C}]+/gu, ' ').trim() : '';
  if (!pagesOk || !x.cited.every(c => address(c) && SEEN.includes(c.seen))) { return null; }
  const { ok, failed, limited } = x.searches;
  return {
    ...(seat && { seat }),
    // Named mutant "LIMITEDUNCHECKED": `limited !== undefined` for the test; reddens tests/leg-sources.test.js "a refused count of 4 among 3 failed: the key goes, the record stays".
    searches: { ok, failed, ...(Number.isInteger(limited) && limited >= 1 && limited <= failed && { limited }) },
    pages: x.pages.map(pageOf),
    cited: x.cited.map(({ url, seen }) => ({ url, seen })),
  };
}

module.exports = { addressesIn, addressKey, addressKeys, callOutcome, summarizeSources, legSources, sanitizeSources, IGNORED_HOST, cleaned, masked };
