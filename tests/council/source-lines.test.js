// tests/council/source-lines.test.js
'use strict';
// Issue 379: the one wording of a seat's sources, shared by the judges, the chair and the report.
// Mutants: src/council/source-lines.js names its own.
const { SOURCES_NOTE, describeSources } = require('../../src/council/source-lines');
const { summarizeSources } = require('../../src/utils/leg-sources');

const sources = (over = {}) => ({ searches: { ok: 0, failed: 0 }, pages: [], cited: [], ...over });
const opened = (n, more) => ({ url: `https://a.org/${n}`, status: 'opened', chars: 5200, ...more });
const cited = (seen, n = 1) => Array.from({ length: n }, (_, i) => ({ url: `https://${seen}.org/${i}`, seen }));
const headline = (over) => describeSources(sources(over)).headline;
const list = (over, key) => describeSources(sources(over)).lists.find(l => l.key === key);

describe('the headline', () => {
  test('the full form', () => {
    expect(headline({ searches: { ok: 3, failed: 1 }, pages: [...[1, 2, 3, 4, 5, 6].map(n => opened(n)),
      { url: 'https://a.org/gone', status: 'failed', code: 404 }],
    cited: [...cited('opened', 6), ...cited('search', 2), ...cited('none')] }))
      .toBe('4 searches (1 failed), 6 pages opened, 1 could not be opened; '
        + 'cites 9 addresses: 6 opened, 2 seen only in search results, 1 not seen');
  });
  test('searches refused for too many requests, inside the failed ones', () => {
    expect(headline({ searches: { ok: 3, failed: 2, limited: 1 } }))
      .toBe('5 searches (2 failed, 1 of them refused for too many requests), no pages opened; cites no addresses');
  });
  test('nothing at all', () => {
    expect(headline()).toBe('no searches, no pages opened; cites no addresses');
  });
  test('every large number is grouped alike', () => {
    expect(headline({ searches: { ok: 200, failed: 1000 }, pages: Array(1000).fill({ url: 'https://a.org/x', status: 'failed' }), cited: cited('none', 1200) }))
      .toBe('1,200 searches (1,000 failed), no pages opened, 1,000 could not be opened; cites 1,200 addresses: 1,200 not seen');
  });
  test('one of each', () => {
    expect(headline({ searches: { ok: 1, failed: 0 }, pages: [opened(1)], cited: cited('opened') }))
      .toBe('1 search, 1 page opened; cites 1 address: 1 opened');
  });
  test('every mark, in order', () => {
    expect(headline({ cited: ['none', 'elsewhere', 'search', 'failed', 'opened'].flatMap(s => cited(s)) }))
      .toBe('no searches, no pages opened; cites 5 addresses: 1 opened, 1 could not be opened, '
        + '1 seen only in search results, 1 seen elsewhere, 1 not seen');
  });
});

describe('the lists', () => {
  test('labels and order; empty lists are left out', () => {
    const all = sources({ pages: [opened(1), opened(2, { chars: 0 }), { url: 'https://a.org/gone', status: 'failed' }],
      cited: ['none', 'elsewhere', 'search'].flatMap(s => cited(s)) });
    expect(describeSources(all).lists.map(l => [l.key, l.label])).toEqual([
      ['opened', 'Opened'],
      ['weak', 'Opened, but little or nothing readable'],
      ['failed', 'Could not be opened'],
      ['search', 'Cited, seen only in search results'],
      ['elsewhere', 'Cited, seen in the briefing or in another page or file, not opened'],
      ['none', 'Cited, with no record that the seat saw it'],
    ]);
    expect(describeSources(sources()).lists).toEqual([]);
    expect(list({ cited: cited('none') }, 'none').items).toEqual(['https://none.org/0']);
  });
  test('an opened page: its length, or that it was cut short, or neither', () => {
    expect(list({ pages: [opened(1), { url: 'https://a.org/big', status: 'opened', truncated: true },
      { url: 'https://a.org/i.png', status: 'opened', type: 'image/png' }] }, 'opened').items)
      .toEqual(['https://a.org/1 (5,200 characters)', 'https://a.org/big (long page, cut short)', 'https://a.org/i.png']);
  });
  test('nearly empty: under 500 characters, in both lists', () => {
    const pages = [opened(1, { chars: 120 }), opened(2, { chars: 499 }), opened(3, { chars: 500 }), opened(4, { chars: 1 })];
    const weak = ['https://a.org/1 (nearly empty, 120 characters)', 'https://a.org/2 (nearly empty, 499 characters)',
      'https://a.org/4 (nearly empty, 1 character)'];
    expect(list({ pages }, 'weak').items).toEqual(weak);
    expect(list({ pages }, 'opened').items).toEqual([weak[0], weak[1], 'https://a.org/3 (500 characters)', weak[2]]);
  });
  test('a PDF is weak whatever its length', () => {
    const pages = [opened(1, { type: 'application/pdf' })];
    const words = ['https://a.org/1 (PDF, may not have been readable)'];
    expect(list({ pages }, 'weak').items).toEqual(words);
    expect(list({ pages }, 'opened').items).toEqual(words);
  });
  test('a long page is never called nearly empty, even with a length beside it', () => {
    expect(list({ pages: [opened(1, { truncated: true, chars: 28 })] }, 'weak')).toBeUndefined();
  });
  test('an opened page the seat cites says so, in both lists', () => {
    const pages = [opened(1), { url: 'https://a.org/2.', status: 'opened', truncated: true }, opened(3, { chars: 120 }),
      opened(4, { type: 'application/pdf' }), { url: 'https://a.org/5', status: 'opened' }, opened(6)];
    const over = { pages, cited: [1, 2, 3, 4, 5].map(n => ({ url: `http://www.a.org/${n}/`, seen: 'opened' })) };
    const weak = ['https://a.org/3 (nearly empty, 120 characters, cited)', 'https://a.org/4 (PDF, may not have been readable, cited)'];
    expect(list(over, 'opened').items).toEqual(['https://a.org/1 (5,200 characters, cited)', 'https://a.org/2. (long page, cut short, cited)',
      ...weak, 'https://a.org/5 (cited)', 'https://a.org/6 (5,200 characters)']);
    expect(list(over, 'weak').items).toEqual(weak);
  });
  test('failed: the code, and whether the seat cites it', () => {
    const failed = (n, code) => ({ url: `https://a.org/${n}`, status: 'failed', ...(code && { code }) });
    expect(list({ pages: [failed('1', 404), failed('2.', 404), failed('3'), failed('4')],
      cited: [{ url: 'http://www.a.org/2', seen: 'failed' }, { url: 'https://a.org/3', seen: 'failed' }] }, 'failed').items)
      .toEqual(['https://a.org/1 (404)', 'https://a.org/2. (404, cited)', 'https://a.org/3 (cited)', 'https://a.org/4']);
  });
  test('an address is cut at 300 characters', () => {
    const url = `https://a.org/${'x'.repeat(286)}`;
    expect(list({ cited: [{ url, seen: 'none' }, { url: `${url}y`, seen: 'none' }] }, 'none').items).toEqual([url, `${url}…`]);
  });
  test('the cut never leaves half of a surrogate pair', () => {
    const url = `https://a.org/${'x'.repeat(285)}`;
    expect(list({ cited: [{ url: `${url}😀y`, seen: 'none' }] }, 'none').items).toEqual([`${url}…`]);
  });
  test('a masked address is still found among the cited ones', () => {
    const url = 'https://a.org/f?token=abc';
    const outcome = { status: 'failed', url, code: 404, addresses: [] };
    const record = summarizeSources({ toolCalls: [{ name: 'webfetch', outcome }], text: `See ${url}.` });
    expect(describeSources(record).lists).toEqual([{ key: 'failed', label: 'Could not be opened',
      items: ['https://a.org/f?token=REDACTED (404, cited)'] }]);
  });
});

// Issue 377. A rescued page says who read it, before the length; a page the engine read says nothing new.
test('the page reader in a page\'s words', () => {
  const pages = [opened(1, { by: 'firecrawl' }), opened(2, { by: 'parallel', chars: 120 }), opened(3, { by: 'webfetch' }), opened(4),
    { url: 'https://a.org/l', status: 'opened', truncated: true, by: 'parallel' }];
  expect(list({ pages, cited: [{ url: 'https://a.org/1', seen: 'opened' }] }, 'opened').items).toEqual([
    'https://a.org/1 (read through Firecrawl, 5,200 characters, cited)', 'https://a.org/2 (read through Parallel, nearly empty, 120 characters)',
    'https://a.org/3 (5,200 characters)', 'https://a.org/4 (5,200 characters)', 'https://a.org/l (read through Parallel, long page, cut short)']);
});

test('the note', () => {
  expect(SOURCES_NOTE).toBe('Recorded by amicus from each seat\'s own web calls, not by the seat. It shows which addresses were opened, not whether a claim is right: a source seen only in search results can still be correct, and an address can look unseen because the site redirected it or the page has more than one address.');
});
