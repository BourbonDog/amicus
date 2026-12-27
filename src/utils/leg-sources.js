/**
 * @module utils/leg-sources
 * Which web pages one leg opened, and which of the addresses it cites it really saw (issue 379). Pure; requires nothing.
 * Addresses only: no page text is kept. Every doubt is settled so that an honest citation is not called unseen.
 */
'use strict';

const SEEN = ['opened', 'failed', 'search', 'elsewhere', 'none'];
const TRACKING = /^(utm_[^=]*|gclid|fbclid|mc_cid|mc_eid)(=|$)/i;
const MEDIA_TYPE = /^[\w.+-]+\/[\w.+-]+$/;
// Reserved for documents and local use, or an IPv4 address in a private, loopback or link-local range.
const IGNORED_HOST = /(^|\.)(example\.(com|org|net)|example|test|invalid|local|localhost)$|^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01]))\.[\d.]+$/;
// An apostrophe inside a word belongs to the address (/wiki/Murphy's_law); any other one is a closing quote.
const ADDRESS = /https?:\/\/(?:[^\s\p{C}<>"'`|*\\]|'(?=\w)){1,2048}/giu;
const TRAILING = /[.,;:!?…_~”’»]+$/;
const SHORTENED = /(?:\.{3}|…)(?:\/|[\])}.,;:!?…_~”’»]*$)/;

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
 * One key for the spellings of one page.
 * @param {string} url
 * @returns {string|null} null when it is not an http or https address
 */
function addressKey(url) {
  const u = parsed(url);
  if (!u) { return null; }
  const port = ['', '80', '443'].includes(u.port) ? '' : `:${u.port}`;
  const query = u.search.slice(1).split('&').filter(p => p && !TRACKING.test(p)).join('&');
  const key = u.hostname.replace(/^www\.|\.$/g, '') + port + u.pathname.replace(/\/+$/, '') + (query && `?${query}`);
  return key.replace(/(?:%[0-9a-f]{2})+/gi, m => { try { return decodeURIComponent(m); } catch { return m; } });
}

/**
 * The http and https addresses in a text, without the punctuation, quotes and markup around them. Local and
 * documentation hosts are left out, and so is an address the text shortened with dots.
 * @param {*} text
 * @returns {string[]} in order, one per page
 */
function addressesIn(text) {
  if (typeof text !== 'string') { return []; }
  // JSON may escape `/` and `&`, HTML `&`, and Markdown (the engine's own, for a page's links) `(`, `)` and `_`.
  // Named mutant "SOURCESESCAPED": drop both replaces; reddens tests/leg-sources.test.js "brackets the engine escaped in a link".
  const src = text.replace(/\\{1,2}([/_()])/g, '$1').replace(/\\u0026|&amp;/gi, '&');
  const found = new Map();
  const scan = new RegExp(ADDRESS);
  for (let m = scan.exec(src); m; m = scan.exec(src)) {
    const run = balanced(m[0]);
    // Named mutant "SOURCESNORESCAN": drop this line; reddens tests/leg-sources.test.js "an address that is its own link text".
    scan.lastIndex = m.index + run.length;
    const url = SHORTENED.test(run) ? null : cleaned(run.replace(TRAILING, ''));
    const host = url && new URL(url).hostname.replace(/\.$/, '');
    if (!host || !host.includes('.') || IGNORED_HOST.test(host)) { continue; }
    const key = addressKey(url);
    if (!found.has(key)) { found.set(key, url); }
  }
  return [...found.values()];
}

/**
 * The keys an address the seat fetched may be cited under: its own, and that of what addressesIn leaves of it in a
 * sentence (`/wiki/Apple_Inc.` loses its full stop).
 * Named mutant "SOURCESONEKEY": `return [addressKey(url)];`; reddens tests/leg-sources.test.js "an opened address whose end a sentence hides is still opened".
 */
function addressKeys(url) {
  return [...new Set([url, ...addressesIn(url)].map(addressKey))];
}

/**
 * What one finished tool part returned. The engine gives the address that was asked for, never where a redirect ended.
 * @param {object} part `{tool, state}` as the engine sends it
 * @returns {?{status: 'opened'|'failed', url?: string, chars?: number, truncated?: true, type?: string, code?: number,
 *   addresses: string[]}} null when unfinished. `addresses`: keys of the addresses in its output. The rest is for webfetch.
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
      output = output.replace(/(\]\(|href=")(?=\/(?!\/))/g, `$1${new URL(url).origin}`);
    }
  }
  out.addresses = addressesIn(output).map(addressKey);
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
 * The leg's `sources` record.
 * @param {{toolCalls?: Array<{name: string, outcome?: object}>, text?: string, briefing?: string}} leg `outcome` from callOutcome
 * @returns {{searches: {ok: number, failed: number}, pages: object[], cited: Array<{url: string, seen: string}>}}
 */
function summarizeSources({ toolCalls, text, briefing }) {
  const searches = { ok: 0, failed: 0 };
  const pages = new Map();
  const searched = new Set();
  const elsewhere = new Set(addressesIn(briefing).map(addressKey));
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
  return { searches, pages: [...pages.values()], cited };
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
  if (!pagesOk || !x.cited.every(c => address(c) && SEEN.includes(c.seen))) { return null; }
  return {
    ...(typeof x.seat === 'string' && x.seat && { seat: x.seat }),
    searches: { ok: x.searches.ok, failed: x.searches.failed },
    pages: x.pages.map(pageOf),
    cited: x.cited.map(({ url, seen }) => ({ url, seen })),
  };
}

module.exports = { addressesIn, addressKey, addressKeys, callOutcome, summarizeSources, madeWebCall, sanitizeSources };
