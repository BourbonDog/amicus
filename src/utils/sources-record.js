/**
 * @module utils/sources-record
 * The shape of a `sources` record: its page rows, the page reader's marks (issue 377) and the check of one read back from
 * disk. leg-sources.js builds the record. Pure.
 */
'use strict';

// The first that fits is the mark: "search" must mean that the seat saw the address nowhere else.
// Named mutant "SOURCESSEARCHFIRST": 'search' before 'elsewhere'; reddens tests/leg-sources.test.js "seen in a search only, and in both a search and a page".
const SEEN = ['opened', 'failed', 'elsewhere', 'search', 'none'];
const MEDIA_TYPE = /^[\w.+-]+\/[\w.+-]+$/;
/** The outside page readers, and everything that can have read a page. */
const READERS = ['parallel', 'firecrawl'];
const READ_BY = ['webfetch', ...READERS];
// What the page reader adds to the engine's error on a failed page: these words are not the engine's.
const READER_WORDS = /; (?=page reader: |not sent to a page reader: )/;
const REFUSED = /(Parallel|Firecrawl): refused for too many requests/g;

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

/**
 * The page reader's marks on one finished `webfetch`: on `metadata` when the page came through, in the error's text when not.
 * @param {object} state the part's state
 * @returns {{errorText: string, by?: string, tried?: true, readerLimited?: string[]}} `errorText`: the engine's own words, '' without
 *   an error; `tried`: the page failed, and the reader was asked for it or refused to send it
 */
function readerMarks(state) {
  // Named mutant "READERCODEFROMREADER": `[String(state.error ?? '')]`; reddens tests/leg-sources.test.js "a failed page's code is the engine's, never the reader's".
  const [errorText, ...words] = String(state.error ?? '').split(READER_WORDS);
  const meta = (state.status === 'completed' && state.metadata) || {};
  const refused = Array.isArray(meta.readerLimited) ? meta.readerLimited
    : [...words.join('; ').matchAll(REFUSED)].map(m => m[1].toLowerCase());
  const limited = READERS.filter(id => refused.includes(id));
  return { errorText, ...(READ_BY.includes(meta.readBy) && { by: meta.readBy }), ...(words.length && { tried: true }), ...(limited.length && { readerLimited: limited }) };
}

/** A page's own fields, in one order, without the rest of the object. */
function pageOf({ url, status, chars, truncated, type, code, by, tried }) {
  if (status === 'failed') { return { url, status, ...(code !== undefined && { code }), ...(tried === true && { tried }) }; }
  return { url, status, ...(truncated ? { truncated: true } : chars !== undefined && { chars }), ...(type !== undefined && { type }),
    ...(READ_BY.includes(by) && { by }) };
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
  const refusals = READERS.filter(id => Number.isInteger(x.readerLimited?.[id]) && x.readerLimited[id] >= 1);
  return {
    ...(seat && { seat }),
    // Named mutant "LIMITEDUNCHECKED": `limited !== undefined` for the test; reddens tests/leg-sources.test.js "a refused count of 4 among 3 failed: the key goes, the record stays".
    searches: { ok, failed, ...(Number.isInteger(limited) && limited >= 1 && limited <= failed && { limited }) },
    pages: x.pages.map(pageOf),
    cited: x.cited.map(({ url, seen }) => ({ url, seen })),
    ...(refusals.length && { readerLimited: Object.fromEntries(refusals.map(id => [id, x.readerLimited[id]])) }),
  };
}

module.exports = { SEEN, MEDIA_TYPE, READERS, parsed, cleaned, readerMarks, pageOf, sanitizeSources };
