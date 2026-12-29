/**
 * @module council/source-lines
 * The one wording of a seat's sources (issue 379): the judges, the chair and both reports use it. Pure.
 */
'use strict';

const { addressKey, addressKeys } = require('../utils/leg-sources');

const SOURCES_NOTE = 'Recorded by amicus from each seat\'s own web calls, not by the seat. It shows which addresses were '
  + 'opened, not whether a claim is right: a source seen only in search results can still be correct, and an address can '
  + 'look unseen because the site redirected it or the page has more than one address.';

const NEARLY_EMPTY_CHARS = 500;
const SHOWN_ADDRESS_CHARS = 300;

const MARKS = {
  opened: 'opened', failed: 'could not be opened', search: 'seen only in search results',
  elsewhere: 'seen elsewhere', none: 'not seen',
};
const LABELS = {
  opened: 'Opened',
  weak: 'Opened, but little or nothing readable',
  failed: 'Could not be opened',
  search: 'Cited, seen only in search results',
  elsewhere: 'Cited, seen in the briefing or in another page or file, not opened',
  none: 'Cited, with no record that the seat saw it',
};

const READERS = { parallel: 'Parallel', firecrawl: 'Firecrawl' };

const grouped = n => n.toLocaleString('en-US');
const plural = (n, one, many) => `${grouped(n)} ${n === 1 ? one : many}`;

/** The address, cut when very long, never through a surrogate pair. */
function shown(url) {
  return url.length > SHOWN_ADDRESS_CHARS ? `${url.slice(0, SHOWN_ADDRESS_CHARS).replace(/[\uD800-\uDBFF]$/, '')}…` : url;
}

/** Why an opened page may have told the seat nothing, or ''. */
function weakness(page) {
  if (page.type === 'application/pdf') { return 'PDF, may not have been readable'; }
  // Named mutant "SOURCESLONGWEAK": drop `!page.truncated &&`; reddens tests/council/source-lines.test.js "a long page is never called nearly empty, even with a length beside it".
  const nearlyEmpty = !page.truncated && page.chars < NEARLY_EMPTY_CHARS;
  return nearlyEmpty ? `nearly empty, ${plural(page.chars, 'character', 'characters')}` : '';
}

/** What is known of one page: how it opened, or the code it failed with. */
function pageWords(page) {
  if (page.status === 'failed') { return page.code; }
  const length = page.chars === undefined ? '' : plural(page.chars, 'character', 'characters');
  const reader = READERS[page.by] && `read through ${READERS[page.by]}`; // the engine's own reading needs no words
  return [reader, weakness(page) || (page.truncated ? 'long page, cut short' : length)].filter(Boolean).join(', ');
}

/**
 * @param {{searches: {ok: number, failed: number, limited?: number}, pages: object[], cited: Array<{url: string, seen: string}>}} sources
 *   from leg-sources.js :: summarizeSources, or sanitizeSources when it was read from disk
 * @returns {{headline: string, lists: Array<{key: string, label: string, items: string[]}>}} empty lists left out
 */
function describeSources({ searches, pages, cited }) {
  const opened = pages.filter(p => p.status === 'opened');
  const failed = pages.filter(p => p.status === 'failed');
  const citedAs = seen => cited.filter(c => c.seen === seen);
  const count = (n, one, many) => (n === 0 ? `no ${many}` : plural(n, one, many));

  const limited = searches.limited ? `, ${grouped(searches.limited)} of them refused for too many requests` : '';
  const calls = [
    count(searches.ok + searches.failed, 'search', 'searches') + (searches.failed ? ` (${grouped(searches.failed)} failed${limited})` : ''),
    count(opened.length, 'page opened', 'pages opened'),
    ...(failed.length ? [`${grouped(failed.length)} could not be opened`] : []),
  ].join(', ');
  const marks = Object.keys(MARKS).filter(s => citedAs(s).length).map(s => `${grouped(citedAs(s).length)} ${MARKS[s]}`).join(', ');

  const citedKeys = { opened: new Set(citedAs('opened').map(c => addressKey(c.url))), failed: new Set(citedAs('failed').map(c => addressKey(c.url))) };
  const pageItem = page => {
    // Named mutant "SOURCESCITEDEXACT": `[addressKey(page.url)]` for `addressKeys(page.url)`; reddens tests/council/source-lines.test.js "failed: the code, and whether the seat cites it".
    const isCited = addressKeys(page.url).some(k => citedKeys[page.status].has(k));
    const words = [pageWords(page), isCited && 'cited'].filter(Boolean).join(', ');
    return words ? `${shown(page.url)} (${words})` : shown(page.url);
  };
  const items = {
    opened: opened.map(pageItem),
    weak: opened.filter(weakness).map(pageItem),
    failed: failed.map(pageItem),
    ...Object.fromEntries(['search', 'elsewhere', 'none'].map(s => [s, citedAs(s).map(c => shown(c.url))])),
  };
  return {
    headline: `${calls}; cites ${count(cited.length, 'address', 'addresses')}${marks && `: ${marks}`}`,
    lists: Object.keys(LABELS).filter(key => items[key].length).map(key => ({ key, label: LABELS[key], items: items[key] })),
  };
}

module.exports = { SOURCES_NOTE, READERS, describeSources, plural };
