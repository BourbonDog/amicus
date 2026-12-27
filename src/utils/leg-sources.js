/**
 * @module utils/leg-sources
 * Which web pages one leg opened, and which of the addresses it cites it really saw (issue 379). Pure.
 * Addresses only, with secret-looking values masked: no page text is kept. Every doubt is settled so that an honest citation is not called unseen.
 */
'use strict';

const { redactProviderError } = require('./redact-provider-error');

const SEEN = ['opened', 'failed', 'search', 'elsewhere', 'none'];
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
// A query or fragment value whose name says it is a secret, also in an address percent-encoded inside another one.
// redactProviderError covers keys known by their shape.
const SECRET_PARAM = /((?:[?&;#]|%(?:3F|26|3B|23))(?:[^?=&;#%]*[-_.])?(?:(?:access|api|app|auth|client|id|refresh|secret|session)?(?:token|key|secret)|password|passwd|pwd|auth|sig|signature|credential|jwt|appid)(?:=|%3D))(?:(?<==)[^&;#]+|(?<=%3D)(?:(?!%(?:26|3B|23))[^&;#])+)/gi;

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

/**
 * Percent-escapes read, where they are valid; in small letters, because an honest citation differs in case more often than two
 * pages do; then without the closing slashes and a possessive glued to it ("https://a.org/x's table").
 * Named mutant "SOURCESCASE": drop `.toLowerCase()`; reddens tests/leg-sources.test.js "an address cited in another letter case is opened, and each keeps its own spelling".
 */
function plain(part) {
  return part.replace(/(?:%[0-9a-f]{2})+/gi, m => { try { return decodeURIComponent(m); } catch { return m; } }).toLowerCase()
    .replace(/(?<!\/)(?:\/+|\/*['’]s\/*)$/, '');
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
  return plain(u.hostname.replace(/^www\.|\.$/g, '') + port + plain(u.pathname) + (query && `?${query}`));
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
 * @returns {?{status: 'opened'|'failed', url?: string, chars?: number, truncated?: true, type?: string, code?: number,
 *   addresses: string[]}} null when unfinished. `addresses`: keys of the addresses in its output, and of one inside the address opened.
 *   The rest is for webfetch.
 */
function callOutcome(part) {
  const state = part?.state;
  if (state?.status !== 'completed' && state?.status !== 'error') { return null; }
  const out = { status: state.status === 'completed' ? 'opened' : 'failed' };
  const url = part.tool === 'webfetch' ? cleaned(state.input?.url) : null;
  let output = state.status === 'completed' && typeof state.output === 'string' ? state.output : '';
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
      output = `${output.replace(/(\]\(|href=")(?=\/(?!\/))/g, `$1${new URL(url).origin}`)} ${url.slice(8)}`;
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
 * The address without its secrets, as it is stored. The mask is a plain word, so the result is still an address and safe in
 * Markdown and HTML.
 */
function masked(url) {
  return redactProviderError(url).replace(/<redacted>/g, 'REDACTED').replace(SECRET_PARAM, '$1REDACTED');
}

/**
 * The leg's `sources` record.
 * @param {{toolCalls?: Array<{name: string, outcome?: object}>, text?: string, briefing?: string}} leg `outcome` from callOutcome
 * @returns {{searches: {ok: number, failed: number}, pages: object[], cited: Array<{url: string, seen: string}>}}
 */
function summarizeSources({ toolCalls, text, briefing }) {
  const searches = { ok: 0, failed: 0 };
  const pages = new Map();
  const searched = new Set();
  const elsewhere = new Set(keysIn(briefing));
  for (const { name, outcome } of (toolCalls || []).filter(c => c?.outcome)) {
    if (name === 'websearch') { searches[outcome.status === 'opened' ? 'ok' : 'failed'] += 1; }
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

function madeWebCall(toolCalls) {
  return (toolCalls || []).some(c => c?.name === 'webfetch' || c?.name === 'websearch');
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
  return {
    ...(seat && { seat }),
    searches: { ok: x.searches.ok, failed: x.searches.failed },
    pages: x.pages.map(pageOf),
    cited: x.cited.map(({ url, seen }) => ({ url, seen })),
  };
}

module.exports = { addressesIn, addressKey, addressKeys, callOutcome, summarizeSources, madeWebCall, sanitizeSources };
