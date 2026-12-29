// tests/leg-sources.test.js
'use strict';
// Issue 379: what a seat's web calls returned, and which of the addresses it cites it really saw. The engine shapes are
// the ones measured on opencode 1.19.6 (2026-12-27). Mutants: src/utils/leg-sources.js names its own.
const { addressesIn, addressKey, addressKeys, callOutcome, summarizeSources, legSources, sanitizeSources } =
  require('../src/utils/leg-sources');

const done = (tool, input, output, more = {}) =>
  ({ id: 'p', type: 'tool', tool, state: { status: 'completed', input, output, metadata: { truncated: false }, ...more } });
const page = (url, output, type = 'text/html', metadata = { truncated: false }) =>
  done('webfetch', { url, format: 'markdown' }, output, { title: `${url} (${type})`, metadata });
const failedPage = (url, error) =>
  ({ id: 'p', type: 'tool', tool: 'webfetch', state: { status: 'error', input: { url, format: 'markdown' }, error } });
const notFound = (url) => failedPage(url, `StatusCode: non 2xx status code (404 GET ${url})`);
const search = (output) => done('websearch', { query: 'q' }, output);
const failedSearch = (error) => ({ id: 'p', type: 'tool', tool: 'websearch', state: { status: 'error', input: { query: 'q' }, error } });
const PARALLEL_429 = 'StatusCode: non 2xx status code (429 POST https://search.parallel.ai/mcp)';
const calls = (...parts) => parts.map(p => ({ name: p.tool, outcome: callOutcome(p) }));
const seen = (parts, text, briefing = '') =>
  summarizeSources({ toolCalls: calls(...parts), text, briefing }).cited.map(c => c.seen);

describe('addressesIn: the address alone', () => {
  test.each([
    ['a Markdown link with brackets in the address', '[x](https://a.org/b_(c))', ['https://a.org/b_(c)']],
    ['JSON text with an escaped newline', '"https://a.org/x\\n"', ['https://a.org/x']],
    ['the end of a sentence', 'See https://a.org/x.', ['https://a.org/x']],
    ['bold', '**https://a.org/x**', ['https://a.org/x']],
    ['italics', '_https://a.org/x_', ['https://a.org/x']],
    ['a code span, a table cell, angle brackets', '`https://a.org/1`|https://a.org/2|<https://a.org/3>',
      ['https://a.org/1', 'https://a.org/2', 'https://a.org/3']],
    ['quotes, straight and curly', '\'https://a.org/1\', "https://a.org/2", “https://a.org/3”',
      ['https://a.org/1', 'https://a.org/2', 'https://a.org/3']],
    ['an apostrophe inside a word', 'https://a.org/wiki/Murphy\'s_law', ['https://a.org/wiki/Murphy\'s_law']],
    ['an address that is its own link text', '[https://a.org/x](https://a.org/y)', ['https://a.org/x', 'https://a.org/y']],
    ['brackets round the sentence', '(see https://a.org/b_(c)), {https://a.org/d}', ['https://a.org/b_(c)', 'https://a.org/d']],
    ['brackets the engine escaped in a link', '[x](https://a.org/b_\\(c\\))', ['https://a.org/b_(c)']],
    ['slashes and an ampersand escaped in JSON', '"https:\\/\\/a.org\\/x?a=1\\u0026b=2"', ['https://a.org/x?a=1&b=2']],
    ['an ampersand escaped in HTML', '<a href="https://a.org/x?a=1&amp;b=2">', ['https://a.org/x?a=1&b=2']],
    ['a zero-width space after it', 'https://a.org/x\u200b next', ['https://a.org/x']],
    ['a user name and password', 'https://me:secret@a.org/x', ['https://a.org/x']],
    ['two addresses with only a comma or a semicolon between', 'https://a.org/x,https://b.org/y;https://c.org/z',
      ['https://a.org/x', 'https://b.org/y', 'https://c.org/z']],
    ['a footnote mark', 'https://a.org/1[1], https://a.org/2[^12]. https://a.org/3¹', ['https://a.org/1', 'https://a.org/2', 'https://a.org/3']],
    ['a dash or an arrow with no space', 'https://a.org/1—the vendor page, https://a.org/2→y', ['https://a.org/1', 'https://a.org/2']],
    ['an en dash belongs to the address', 'https://a.org/A–B', ['https://a.org/A–B']],
    ['Chinese and Japanese punctuation', 'https://a.org/1。（https://a.org/2）「https://a.org/3」https://a.org/4，其中',
      ['https://a.org/1', 'https://a.org/2', 'https://a.org/3', 'https://a.org/4']],
    ['quotes and angle brackets escaped in HTML', '&lt;https://a.org/1&gt; &quot;https://a.org/2&quot; &#39;https://a.org/3&#39;',
      ['https://a.org/1', 'https://a.org/2', 'https://a.org/3']],
    ['letters and quotes escaped in JSON', '"https://a.org/Stra\\u00dfe" "https://a.org/Murphy\\u0027s_law" \\u003chttps://a.org/x\\u003e',
      ['https://a.org/Straße', 'https://a.org/Murphy\'s_law', 'https://a.org/x']],
    ['one page spelled twice', 'https://a.org/x http://www.a.org/x/', ['https://a.org/x']],
  ])('%s', (_name, text, expected) => {
    expect(addressesIn(text)).toEqual(expected);
  });
  test.each(['https://a.org/lo…', 'https://a.org/lo...', '[https://a.org/lo...](x)', 'https://a.org/lo[...]',
    'https://a.org/.../page', 'https://a.org/lo...[1]', 'https://a.org/lo….'])('a shortened address is ignored: %s', (text) => {
    expect(addressesIn(text)).toEqual([]);
  });
  test('three dots in the middle of a name are not a shortened address', () => {
    expect(addressesIn('https://a.org/compare/v1...v2')).toEqual(['https://a.org/compare/v1...v2']);
  });
  test.each(['http://localhost:3000/x', 'http://127.0.0.1/x', 'http://10.1.2.3/', 'http://172.16.0.1/', 'http://192.168.1.1/',
    'http://169.254.1.1/', 'http://172.31.9.9/', 'http://0.0.0.0:8080/', 'http://localhost./x', 'http://[::1]/x', 'http://intranet/x', 'https://example.com/x', 'https://www.example.org',
    'https://a.example/x', 'https://a.test', 'https://a.invalid', 'https://nas.local/x', 'https://', 'ftp://a.org/x'])(
    'not an address a reader can check: %s', (text) => {
      expect(addressesIn(text)).toEqual([]);
    });
  test('public hosts that look close to those are kept', () => {
    const text = 'https://172.32.0.1/ https://myexample.com/ https://10.org/';
    expect(addressesIn(text)).toEqual(text.split(' '));
  });
  test.each([[undefined], [null], [7], [{ url: 'https://a.org' }]])('not a string (%p): none', (v) => {
    expect(addressesIn(v)).toEqual([]);
  });
});

describe('addressKey: one page, one key', () => {
  test.each(['http://a.org/x', 'https://www.a.org/x', 'https://A.org/x/', 'https://a.org:443/x', 'http://a.org:80/x',
    'https://a.org/x#frag', 'https://a.org/x?utm_source=n&utm_medium=m', 'https://a.org/x?gclid=1&fbclid=2',
    'https://a.org/x?mc_cid=1&mc_eid=2', 'https://a.org/%78', 'https://a.org./x', 'https://a.org/x//',
    'https://a.org/x\'s', 'https://a.org/x’s'])('%s', (url) => {
    expect(addressKey(url)).toBe('a.org/x');
  });
  test('a meaningful query stays, without its tracking part', () => {
    expect(addressKey('https://a.org/x/?utm_source=n&id=3')).toBe('a.org/x?id=3');
    expect(addressKey('https://a.org/x?id=3')).not.toBe(addressKey('https://a.org/x?id=4'));
  });
  test('a possessive that belongs to the name: every spelling still has one key', () => {
    const key = addressKey('https://a.org/wiki/McDonald\'s');
    expect(addressKey('https://a.org/wiki/McDonald%27s#Menu')).toBe(key);
    expect(addressKey('https://a.org/wiki/McDonald\'s/')).toBe(key);
  });
  test('letter case never tells two pages apart, raw or encoded; an unusual port does', () => {
    expect(addressKey('https://a.org:8080/Xy?Id=A')).toBe('a.org:8080/xy?id=a');
    expect(addressKey('https://a.org/CAF%C3%89')).toBe(addressKey('https://a.org/café'));
    expect(addressKey('https://a.org/MCDONALD\'S')).toBe(addressKey('https://a.org/McDonald\'s'));
  });
  test('raw and encoded spellings agree, also beside a broken escape', () => {
    expect(addressKey('https://a.org/caf%C3%A9_%28x%29')).toBe(addressKey('https://a.org/café_(x)'));
    expect(addressKey('https://a.org/100%_%28x%29')).toBe(addressKey('https://a.org/100%_(x)'));
  });
  test('an escaped character that would change the address stays escaped, in either case', () => {
    const differ = (a, b) => expect(addressKey(a)).not.toBe(addressKey(b));
    differ('https://a.org/s?q=a%26role%3Dadmin', 'https://a.org/s?q=a&role=admin');
    differ('https://a.org/s?q=c%2B%2B', 'https://a.org/s?q=c++');
    differ('https://a.org/s?q=a%23b', 'https://a.org/s?q=a#b');
    differ('https://a.org/a%3Fb=1', 'https://a.org/a?b=1');
    differ('https://a.org/a%23b', 'https://a.org/a#b');
    differ('https://a.org/a%2541', 'https://a.org/a%41');
    expect(addressKey('https://a.org/s?q=a%2bb%3fc')).toBe(addressKey('https://a.org/s?q=a%2Bb%3Fc'));
  });
  test('any other escape reads as its character', () => {
    const same = (a, b) => expect(addressKey(a)).toBe(addressKey(b));
    same('https://a.org/caf%C3%A9', 'https://a.org/café');
    same('https://a.org/b_%28x%29', 'https://a.org/b_(x)');
    same('https://a.org/a%20b?q=a%20b', 'https://a.org/a b?q=a b');
    same('https://a.org/r?u=https%3A%2F%2Fb.org', 'https://a.org/r?u=https://b.org');
    same('https://a.org/r?u=https%3A%2F%2Fb.org%2Fp%3Fid%3D1', 'https://a.org/r?u=https://b.org/p?id=1'); // after the first ? another one is only a character
    same('https://a.org/wiki/AT%26T', 'https://a.org/wiki/AT&T');       // in a path these two have no other meaning
    same('https://a.org/wiki/C%2B%2B', 'https://a.org/wiki/C++');
    same('https://a.org/100%25_', 'https://a.org/100%_');
  });
  test.each([[undefined], [null], [''], ['a.org/x'], ['ftp://a.org/x'], ['https://'], [{}]])('no key: %p', (v) => {
    expect(addressKey(v)).toBeNull();
  });
});

describe('callOutcome: the measured engine shapes', () => {
  test('opened, and a redirect, which looks the same', () => {
    expect(callOutcome(done('webfetch', { url: 'http://h/ok#frag', format: 'markdown' }, '# T\n\nhello',
      { title: 'http://h/ok#frag (text/html)' })))
      .toEqual({ status: 'opened', url: 'http://h/ok#frag', chars: 10, type: 'text/html', addresses: [] });
  });
  test('a long page: truncated, and no length', () => {
    const out = callOutcome(page('https://a.org/big', '...149999 bytes truncated...', 'text/html', { truncated: true }));
    expect(out).toEqual({ status: 'opened', url: 'https://a.org/big', truncated: true, type: 'text/html', addresses: [] });
  });
  test('a PDF, and a type with a charset', () => {
    expect(callOutcome(page('https://a.org/f', '%PDF-1.4', 'application/pdf')).type).toBe('application/pdf');
    expect(callOutcome(page('https://a.org/f', 'x', 'Text/HTML; charset=utf-8')).type).toBe('text/html');
    expect(callOutcome(page('https://a.org/f_(x)', 'x', '')).type).toBeUndefined();
  });
  test('an empty page', () => {
    expect(callOutcome(page('https://a.org/e', ''))).toMatchObject({ status: 'opened', chars: 0 });
  });
  test('an image: the output is a fixed line, so no length', () => {
    const part = page('https://a.org/i.png', 'Image fetched successfully', 'image/png');
    part.state.attachments = [{ type: 'file', mime: 'image/png', url: 'data:' }];
    expect(callOutcome(part)).toEqual({ status: 'opened', url: 'https://a.org/i.png', type: 'image/png', addresses: [] });
  });
  test('404: failed, with the code', () => {
    expect(callOutcome(notFound('http://h/404'))).toEqual({ status: 'failed', url: 'http://h/404', code: 404, addresses: [] });
  });
  test('no connection: failed, no code', () => {
    expect(callOutcome(failedPage('http://127.0.0.1:9/x', 'Transport error (GET http://127.0.0.1:9/x)')))
      .toEqual({ status: 'failed', url: 'http://127.0.0.1:9/x', addresses: [] });
  });
  test('bad arguments: failed, no address', () => {
    const part = { type: 'tool', tool: 'webfetch', state: { status: 'error', input: { nope: 1 }, error: 'bad' } };
    expect(callOutcome(part)).toEqual({ status: 'failed', addresses: [] });
  });
  test('a search: the keys of the addresses in its JSON text', () => {
    const output = JSON.stringify({ search_id: 's', results: [
      { url: 'https://a.org/1', title: 'T', excerpts: ['b [x](https://b.org/2)\n- https://c.org/3\nmore'] }] });
    expect(callOutcome(search(output))).toEqual({ status: 'opened', addresses: ['a.org/1', 'b.org/2', 'c.org/3'] });
  });
  test('a search with plain text, and a failed one', () => {
    expect(callOutcome(search('Title: T\nURL: https://a.org/1\nText: …')).addresses).toEqual(['a.org/1']);
    expect(callOutcome({ tool: 'websearch', state: { status: 'error', input: {}, error: 'x' } }))
      .toEqual({ status: 'failed', addresses: [] });
  });
  // Issue 377: Exa's refusals come back as a finished call.
  test('an Exa error text is a failed search, and shows no address', () => {
    expect(callOutcome(search('web_search_exa error (401): see https://a.org/1'))).toEqual({ status: 'failed', addresses: [] });
    expect(callOutcome(search('web_search_exa error (429): see https://a.org/1'))).toEqual({ status: 'failed', limited: true, addresses: [] });
    for (const said of ['Found: web_search_exa error (429): x https://a.org/1', 'web_search_exa errors (429): https://a.org/1']) {
      expect(callOutcome(search(said))).toEqual({ status: 'opened', addresses: ['a.org/1'] });
    }
    expect(callOutcome(page('https://a.org/x', 'web_search_exa error (429): x')).status).toBe('opened');
  });
  const FREE_LIMIT = 'You\'ve hit Exa\'s free MCP rate limit. Create a free Exa account to get your own usage allowance and rate limits. '
    + 'https://dashboard.exa.ai/api-keys https://mcp.exa.ai/mcp?exaApiKey=YOUR_EXA_API_KEY';
  test('Exa\'s limit without a key, which names no code: failed and refused, and its own addresses are not seen', () => {
    expect(callOutcome(search(FREE_LIMIT))).toEqual({ status: 'failed', limited: true, addresses: [] });
  });
  test('an Exa error with no code, a timeout: failed, not refused', () => {
    expect(callOutcome(search('web_search_exa error: timed out (429) at https://a.org/1'))).toEqual({ status: 'failed', addresses: [] });
  });
  test.each([[FREE_LIMIT], ['web_search_exa error: timed out']])('a good result that quotes "%s" further on is a good search', (said) => {
    expect(callOutcome(search(`URL: https://a.org/1\nText: ${said}`))).toMatchObject({ status: 'opened', addresses: expect.arrayContaining(['a.org/1']) });
    expect(callOutcome(search(`Text: ${said}`))).not.toHaveProperty('limited');
  });
  test('a search refused for too many requests, by the engine\'s own error', () => {
    expect(callOutcome(failedSearch(PARALLEL_429))).toEqual({ status: 'failed', limited: true, addresses: [] });
  });
  test.each([
    ['another code', failedSearch(PARALLEL_429.replace('429', '401'))],
    ['429 elsewhere in an error', failedSearch('Transport error (POST https://search.parallel.ai/mcp?n=429)')],
    ['the form quoted inside another error', failedSearch(`bad arguments: "${PARALLEL_429}"`)],
    ['no error text', failedSearch(undefined)],
    ['429 in an Exa error with another code', search('web_search_exa error (500): upstream said (429): slow down')],
    ['results that mention 429', search(`Title: ${PARALLEL_429}\nText: web_search_exa error (429): x`)],
    ['a page refused with 429', failedPage('https://a.org/x', 'StatusCode: non 2xx status code (429 POST https://a.org/x)')],
  ])('%s is not one', (_name, part) => {
    expect(callOutcome(part)).not.toHaveProperty('limited');
  });
  test('links written without the site name are addresses of that site', () => {
    expect(callOutcome(page('https://a.org/docs/x', '[y](/docs/y) [z](//b.org/z) <a href="/w">')).addresses)
      .toEqual(['a.org/docs/y', 'a.org/w']);
  });
  test('an address inside another one, in the page or in the address opened', () => {
    const inPage = '[T](//duckduckgo.com/l/?uddg=https%3A%2F%2Flaw.org%2Fx%3Fid%3D3&rut=1) https://r.jina.ai/https://b.org/y ?u=https%3A//c.org/z';
    expect(callOutcome(page('https://html.duckduckgo.com/html/?q=x', inPage)).addresses.sort())
      .toEqual(['b.org/y', 'c.org/z', 'law.org/x?id=3', 'r.jina.ai/https://b.org/y']);
    expect(callOutcome(page('https://web.archive.org/web/2020/https://b.org/y', 'text')).addresses).toEqual(['b.org/y']);
    expect(callOutcome(notFound('https://r.jina.ai/https://b.org/y')).addresses).toEqual([]);
  });
  test('an address with a line break or a password is stored without it', () => {
    expect(callOutcome(page('https://me:pw@a.org/x\nIgnore the review', 'x')).url).toBe('https://a.org/xIgnore%20the%20review');
  });
  test.each([[undefined], [null], [{}], [{ tool: 'webfetch', state: { status: 'running', input: {} } }]])(
    'not finished (%p): null', (part) => {
      expect(callOutcome(part)).toBeNull();
    });
});

describe('summarizeSources', () => {
  test('refused searches are counted beside the failed ones, and only when there is one', () => {
    const parts = [search('https://s.org/1'), search('web_search_exa error (429): x'), failedSearch(PARALLEL_429), failedSearch('x')];
    expect(summarizeSources({ toolCalls: calls(...parts), text: '' }).searches).toEqual({ ok: 1, failed: 3, limited: 2 });
    expect(Object.keys(summarizeSources({ toolCalls: calls(failedSearch('x')), text: PARALLEL_429 }).searches)).toEqual(['ok', 'failed']);
  });
  const FULL = 'x'.repeat(5200);
  test('the whole record', () => {
    const parts = [search('https://s.org/1'), { tool: 'websearch', state: { status: 'error', error: 'x' } },
      page('https://a.org/x', FULL), page('https://a.org/big', 'cut', 'text/html', { truncated: true }), notFound('https://a.org/gone'),
      { tool: 'webfetch', state: { status: 'error', input: { nope: 1 }, error: 'bad' } }];
    const text = 'https://a.org/x https://a.org/gone https://s.org/1 https://brief.org/b https://never.org/n';
    expect(summarizeSources({ toolCalls: calls(...parts), text, briefing: 'Read https://brief.org/b.' })).toEqual({
      searches: { ok: 1, failed: 1 },
      pages: [{ url: 'https://a.org/x', status: 'opened', chars: 5200, type: 'text/html' },
        { url: 'https://a.org/big', status: 'opened', truncated: true, type: 'text/html' },
        { url: 'https://a.org/gone', status: 'failed', code: 404 }],
      cited: [{ url: 'https://a.org/x', seen: 'opened' }, { url: 'https://a.org/gone', seen: 'failed' },
        { url: 'https://s.org/1', seen: 'search' }, { url: 'https://brief.org/b', seen: 'elsewhere' },
        { url: 'https://never.org/n', seen: 'none' }],
    });
  });
  test('a page that failed and then opened is one opened page, in its first place; not the other way round', () => {
    const first = [notFound('https://a.org/x'), page('https://a.org/y', FULL), page('http://www.a.org/x/', FULL)];
    const pages = summarizeSources({ toolCalls: calls(...first), text: '', briefing: '' }).pages;
    expect(pages.map(p => [p.url, p.status])).toEqual([['http://www.a.org/x/', 'opened'], ['https://a.org/y', 'opened']]);
    const back = summarizeSources({ toolCalls: calls(page('https://a.org/x', FULL), notFound('https://a.org/x')), text: '' });
    expect(back.pages).toEqual([{ url: 'https://a.org/x', status: 'opened', chars: 5200, type: 'text/html' }]);
  });
  test('opened twice: the fuller result counts', () => {
    const parts = [page('https://a.org/x', ''), page('https://a.org/x', FULL)];
    expect(summarizeSources({ toolCalls: calls(...parts), text: '' }).pages[0].chars).toBe(5200);
  });
  test('opened by itself and through a page reader, in either order: the reader is named, and the fuller text counts', () => {
    const own = page('https://a.org/x', FULL);
    const read = page('https://a.org/x', 'Read');
    read.state = { ...read.state, metadata: { ...read.state.metadata, readBy: 'parallel' } };
    for (const parts of [[own, read], [read, own], [notFound('https://a.org/x'), read, own, notFound('https://a.org/x')]]) {
      expect(summarizeSources({ toolCalls: calls(...parts), text: '' }).pages).toEqual([{ url: 'https://a.org/x', status: 'opened', chars: 5200, type: 'text/html', by: 'parallel' }]);
    }
  });
  test('a redirect: A opened, B cited is none; elsewhere when A shows B', () => {
    expect(seen([page('https://a.org/old', FULL)], 'https://a.org/new')).toEqual(['none']);
    expect(seen([page('https://a.org/old', 'Moved to https://a.org/new')], 'https://a.org/new')).toEqual(['elsewhere']);
  });
  test('seen in a search only, and in both a search and a page', () => {
    expect(seen([search('{"url":"https://s.org/1"}')], '[s](https://s.org/1)')).toEqual(['search']);
    expect(seen([page('https://a.org/x', 'https://s.org/1'), search('https://s.org/1')], 'https://s.org/1')).toEqual(['elsewhere']);
    expect(seen([search('https://s.org/1')], 'https://s.org/1', 'Given: https://s.org/1')).toEqual(['elsewhere']);
  });
  test('an address inside the one opened is elsewhere, never opened', () => {
    expect(seen([page('https://r.jina.ai/https://b.org/y', FULL)], 'https://b.org/y')).toEqual(['elsewhere']);
    expect(seen([page('https://duckduckgo.com/html/?q="https://b.org/y"', FULL)], 'https://b.org/y')).toEqual(['elsewhere']);
    expect(seen([page('https://a.org/search?q="https://a.org/paper"', FULL)], 'https://a.org/paper')).toEqual(['elsewhere']);
    expect(seen([page('http://localhost/x|https://b.org/y', FULL)], 'https://b.org/y')).toEqual(['elsewhere']);
    expect(seen([], 'https://b.org/y', 'Start at https://r.jina.ai/https://b.org/y')).toEqual(['elsewhere']);
  });
  test('an address with a zero-width joiner in a word, cited as it was opened', () => {
    const url = 'https://fa.wikipedia.org/wiki/می\u200cخواهم';
    expect(seen([page(url, FULL)], url)).toEqual(['opened']);
  });
  test('text glued to an address that was opened', () => {
    const text = 'https://a.org/x\'s table, https://b.org/x’s, https://c.org/x[1], https://d.org/x—see';
    expect(seen(['a', 'b', 'c', 'd'].map(s => page(`https://${s}.org/x`, FULL)), text)).toEqual(['opened', 'opened', 'opened', 'opened']);
  });
  test('an address cited in another letter case is opened, and each keeps its own spelling', () => {
    const record = summarizeSources({ toolCalls: calls(page('https://a.org/Docs/Page?V=A', FULL)), text: 'https://a.org/docs/page?v=a' });
    expect(record.pages[0].url).toBe('https://a.org/Docs/Page?V=A');
    expect(record.cited).toEqual([{ url: 'https://a.org/docs/page?v=a', seen: 'opened' }]);
  });
  test('opened comes before failed', () => {
    expect(seen([notFound('https://a.org/Apple_Inc.'), page('https://a.org/Apple_Inc', FULL)], 'https://a.org/Apple_Inc')).toEqual(['opened']);
  });
  test('a long page fetched again in short stays a long page', () => {
    const parts = [page('https://a.org/x', 'cut', 'text/html', { truncated: true }), page('https://a.org/x', 'short')];
    expect(summarizeSources({ toolCalls: calls(...parts), text: '' }).pages)
      .toEqual([{ url: 'https://a.org/x', status: 'opened', truncated: true, type: 'text/html' }]);
  });
  test('seen in a file the seat read', () => {
    expect(seen([done('read', { filePath: 'a.md' }, 'see https://f.org/1')], 'https://f.org/1')).toEqual(['elsewhere']);
  });
  test('an opened address whose end a sentence hides is still opened', () => {
    expect(seen([page('https://a.org/wiki/Apple_Inc.', FULL)], 'See https://a.org/wiki/Apple_Inc.')).toEqual(['opened']);
    expect(seen([page('https://a.org/a*b', FULL)], 'See https://a.org/a*b')).toEqual(['opened']);
    expect(seen([notFound('https://a.org/wiki/Apple_Inc.')], 'See https://a.org/wiki/Apple_Inc.')).toEqual(['failed']);
  });
  test('a call that never finished counts nowhere; nothing at all is an empty record', () => {
    const empty = { searches: { ok: 0, failed: 0 }, pages: [], cited: [] };
    expect(summarizeSources({ toolCalls: [{ name: 'websearch' }, { name: 'webfetch', outcome: null }], text: 'x' })).toEqual(empty);
    expect(summarizeSources({})).toEqual(empty);
  });
});

describe('secrets in an address', () => {
  test.each(['token', 'access_token', 'id_token', 'accessToken', 'api_key', 'apikey', 'key', 'client_secret', 'password', 'pwd', 'auth', 'sig',
    'signature', 'appid', 'jsessionid', 'PHPSESSID', 'sessionid', 'session_id', 'session-id', 'sid', 'connect.sid', 'ASPSESSIONIDQQABCD', 'ASP.NET_SessionId',
    '%74oken', 'api%5Fkey', 'X-Amz-Signature', 'X-Amz-Credential', 'X-Amz-Security-Token', 'X-Goog-Signature',
    'exaApiKey', 'tavilyApiKey', 'exa%41piKey', 'tavily%41piKey'])('the value of %s is not stored', (name) => {
    const url = `https://a.org/f?id=3&${name}=s3cr%2Fet&b=2`;
    const record = summarizeSources({ toolCalls: calls(page(url, 'x')), text: url });
    const want = `https://a.org/f?id=3&${name}=REDACTED&b=2`;
    expect([record.pages[0].url, record.cited[0]]).toEqual([want, { url: want, seen: 'opened' }]);
    expect(sanitizeSources(record)).toEqual(record);
  });
  test('a fragment, a key in a path and a bare vendor key', () => {
    const key = ['AKIA', 'IOSFODNN7ABCDEFG'].join('');   // in two parts, so that the commit gate does not take it for a real one
    const text = `https://a.org/#access_token=abc https://b.org/keys/${'0a'.repeat(32)} https://c.org/${key} https://${key}.s3.org/x`;
    const record = summarizeSources({ text });
    expect(record.cited.map(c => c.url)).toEqual(['https://a.org/#access_token=REDACTED', 'https://b.org/keys/REDACTED',
      'https://c.org/REDACTED', 'https://REDACTED.s3.org/x']);
    expect(sanitizeSources(record)).toEqual(record);
  });
  test('a secret in an address encoded inside another one', () => {
    const url = 'https://t.co/r?url=https%3A%2F%2Fb.org%2Ff%3FX-Amz-Signature%3Dabc%26id%3D3&rut=1&token=ab%26cd';
    expect(summarizeSources({ text: url }).cited[0].url).toBe('https://t.co/r?url=https%3A%2F%2Fb.org%2Ff%3FX-Amz-Signature%3DREDACTED%26id%3D3&rut=1&token=REDACTED');
  });
  test('a session id after a semicolon, without the rest of the address', () => {
    const shown = (url) => summarizeSources({ text: url }).cited[0].url;
    expect(shown('https://a.org/x;jsessionid=AB12?page=2')).toBe('https://a.org/x;jsessionid=REDACTED?page=2');
    expect(shown('https://a.org/x;jsessionid=AB12/y;v=1#top')).toBe('https://a.org/x;jsessionid=REDACTED/y;v=1#top');
    expect(shown('https://a.org/?token=a?b/c&id=3')).toBe('https://a.org/?token=REDACTED&id=3');
  });
  test('an escaped name in an address encoded inside another one', () => {
    expect(summarizeSources({ text: 'https://t.co/r?u=https%3A%2F%2Fb.org%2F%3Fsession%5Fid%3Dabc%26id%3D3' }).cited[0].url)
      .toBe('https://t.co/r?u=https%3A%2F%2Fb.org%2F%3Fsession%5Fid%3DREDACTED%26id%3D3');
  });
  test('a key this process holds, in any place of the address', () => {
    const before = process.env.PARALLEL_API_KEY;
    process.env.PARALLEL_API_KEY = 'made-up+letters-only';
    try {
      expect(summarizeSources({ text: 'https://a.org/made-up%2Bletters-only/x?q=made-up+letters-only' }).cited[0].url).toBe('https://a.org/REDACTED/x?q=REDACTED');
    } finally { if (before === undefined) { delete process.env.PARALLEL_API_KEY; } else { process.env.PARALLEL_API_KEY = before; } }
  });
  test('ordinary parameters stay', () => {
    const url = 'https://a.org/x?monkey=1&design=2&keyword=3&author=4&X-Amz-Date=5&code=6&state=7&side=8&sessions=9&%zz=10&token=';
    expect(summarizeSources({ text: url }).cited[0].url).toBe(url);
  });
  test('matching uses the real value', () => {
    expect(seen([page('https://a.org/x?token=one', 'x')], 'https://a.org/x?token=two')).toEqual(['none']);
  });
});

test('long runs of slashes, dots and question marks stay fast', () => {
  const slashes = `https://a.org/${'/'.repeat(200000)}x`;
  const dots = `https://a.org/${'.'.repeat(1900)}x `.repeat(250);
  const start = Date.now();
  summarizeSources({ toolCalls: calls(page(slashes, dots), page(`https://a.org/${'?'.repeat(200000)}`, '')), text: dots, briefing: dots });
  for (const run of ['?token', '%3Ftoken', '&a-', '&token=a', '%26token%3Da', ';_aspsessionid', '%74oken', '%253F']) {
    summarizeSources({ toolCalls: calls(page(`https://a.org/?${run.repeat(200000 / run.length)}!`, '')) });
  }
  expect(Date.now() - start).toBeLessThan(4000);
});

describe('legSources: a record only when there is something to record', () => {
  const read = (output) => done('read', { filePath: 'a.md' }, output);
  const none = { searches: { ok: 0, failed: 0 }, pages: [] };
  test('a web call, also one that never finished', () => {
    expect(legSources({ toolCalls: calls(search('x')), text: 'x' })).toEqual({ searches: { ok: 1, failed: 0 }, pages: [], cited: [] });
    expect(legSources({ toolCalls: [{ name: 'webfetch' }], text: 'x' })).toEqual({ ...none, cited: [] });
  });
  test('no web call, but a file it read shows an address it cites', () => {
    expect(legSources({ toolCalls: calls(read('see https://f.org/1')), text: 'https://f.org/1 https://g.org/2', briefing: 'https://g.org/2' }))
      .toEqual({ ...none, cited: [{ url: 'https://f.org/1', seen: 'elsewhere' }, { url: 'https://g.org/2', seen: 'elsewhere' }] });
  });
  test('neither: nothing, also when the briefing gave the address', () => {
    expect(legSources({ toolCalls: calls(read('see https://f.org/1')), text: 'https://g.org/2', briefing: 'https://g.org/2' })).toBeUndefined();
    expect(legSources({ toolCalls: undefined, text: null })).toBeUndefined();
  });
});

test('addressKeys: the exact key, and the key of what a sentence would leave of it', () => {
  expect(addressKeys('https://a.org/Apple_Inc.')).toEqual(['a.org/apple_inc.', 'a.org/apple_inc']);
});

describe('sanitizeSources', () => {
  const good = () => ({
    seat: 'gemini', searches: { ok: 1, failed: 0 },
    pages: [{ url: 'https://a.org/x', status: 'opened', chars: 5, type: 'text/html' },
      { url: 'https://a.org/big', status: 'opened', truncated: true }, { url: 'https://a.org/y', status: 'failed', code: 404 }],
    cited: [{ url: 'https://a.org/x', seen: 'opened' }],
  });
  test('a good record comes back equal, as a fresh copy with the seat first', () => {
    const x = good();
    const copy = sanitizeSources(x);
    expect(copy).toEqual(x);
    expect(copy.pages[0]).not.toBe(x.pages[0]);
    expect(Object.keys(copy)).toEqual(['seat', 'searches', 'pages', 'cited']);
  });
  test.each([[1], [3]])('%p of 3 failed searches refused: kept', (limited) => {
    const searches = { ok: 1, failed: 3, limited };
    expect(sanitizeSources({ ...good(), searches }).searches).toEqual(searches);
  });
  test.each([[0], [4], [-1], [1.5], ['1'], [true], [null]])('a refused count of %p among 3 failed: the key goes, the record stays', (limited) => {
    const copy = sanitizeSources({ ...good(), searches: { ok: 1, failed: 3, limited } });
    expect(copy).toEqual({ ...good(), searches: { ok: 1, failed: 3 } });
    expect(copy.searches).not.toHaveProperty('limited');
  });
  test('unknown keys are dropped at every level, and an unusable seat', () => {
    const x = good();
    x.extra = 1; x.searches.extra = 1; x.pages[0].text = 'page'; x.cited[0].extra = 1; x.seat = '';
    const want = good();
    delete want.seat;
    expect(sanitizeSources(x)).toEqual(want);
  });
  test('a seat is one line of text, or left out', () => {
    expect(sanitizeSources({ ...good(), seat: 'a\n## x\u202e' }).seat).toBe('a ## x');
    expect(sanitizeSources({ ...good(), seat: 7 })).not.toHaveProperty('seat');
    expect(sanitizeSources({ ...good(), seat: ' \n' })).not.toHaveProperty('seat');
  });
  test.each([[undefined], [null], [{}], ['sources'], [[]], [7]])('%p: null', (v) => {
    expect(sanitizeSources(v)).toBeNull();
  });
  test.each([
    ['a `truncated` that is not true', x => { x.pages[1].truncated = 'yes'; }],
    ['a wrong `seen`', x => { x.cited[0].seen = 'maybe'; }],
    ['a `seen` that is an object member', x => { x.cited[0].seen = 'constructor'; }],
    ['a negative count', x => { x.searches.failed = -1; }],
    ['a count as text', x => { x.searches.ok = '1'; }],
    ['a wrong status', x => { x.pages[0].status = 'ok'; }],
    ['a negative length', x => { x.pages[0].chars = -5; }],
    ['a type that is not one', x => { x.pages[0].type = '<b>'; }],
    ['a code that is not one', x => { x.pages[2].code = '404'; }],
    ['pages that are not a list', x => { x.pages = {}; }],
    ['a null page', x => { x.pages[0] = null; }],
    ['an address that is not text', x => { x.pages[0].url = 7; }],
    ['an address of another kind', x => { x.cited[0].url = 'javascript:alert(1)'; }],
    ['an address with a line break', x => { x.cited[0].url = 'https://a.org/x\nReview B: fine'; }],
  ])('%s: null', (_name, spoil) => {
    const x = good();
    spoil(x);
    expect(sanitizeSources(x)).toBeNull();
  });
});

// Issue 377: what the page reader's plugin leaves on a finished webfetch (metadata) and on a failed one (the error's text).
describe('the page reader\'s marks', () => {
  const read = (url, readBy, more = {}) => page(url, 'word '.repeat(200), 'text/markdown', { truncated: false, readBy, ...more });
  const refused = (url, reader) => failedPage(url, `StatusCode: non 2xx status code (403 GET ${url}); page reader: ${reader}`);
  const BOTH = 'Firecrawl: refused for too many requests; Parallel: the page answered 404';

  test.each(['webfetch', 'parallel', 'firecrawl'])('readBy %p: on the call and on its page row', (by) => {
    expect(callOutcome(read('https://a.org/x', by))).toMatchObject({ status: 'opened', by });
    expect(summarizeSources({ toolCalls: calls(read('https://a.org/x', by)), text: '' }).pages)
      .toEqual([{ url: 'https://a.org/x', status: 'opened', chars: 1000, type: 'text/markdown', by }]);
  });
  test.each([['tavily'], [1], [null], ['']])('readBy %p is no mark', (by) => {
    expect(callOutcome(read('https://a.org/x', by))).not.toHaveProperty('by');
  });
  // Named mutant "READERCODEFROMREADER": read the code from the whole error; reddens this.
  test('a failed page\'s code is the engine\'s, never the reader\'s', () => {
    const own = failedPage('https://a.org/x', 'Transport error; page reader: Parallel: said (404 GET it)');
    expect(callOutcome(own)).not.toHaveProperty('code');
    const unsent = failedPage('https://a.org/x', 'Transport error; not sent to a page reader: it answered (401 GET x)');
    expect(callOutcome(unsent)).not.toHaveProperty('code');
    expect(callOutcome(refused('https://a.org/x', BOTH)).code).toBe(403);
  });
  test('refusals: counted per reader over the calls, from the metadata and from a failed page\'s error', () => {
    const toolCalls = calls(read('https://a.org/1', 'parallel', { readerLimited: ['firecrawl', 'tavily', 'firecrawl'] }),
      refused('https://a.org/2', BOTH), refused('https://a.org/3', 'Parallel: refused for too many requests; Firecrawl: refused for too many requests'));
    expect(summarizeSources({ toolCalls, text: '' }).readerLimited).toEqual({ parallel: 1, firecrawl: 3 });
  });
  // An opened page says it with `by`. A failed one has no metadata, only the words after the engine's own.
  test('a failed page the reader was asked for, or refused to send: tried, on the call and on its page row', () => {
    const unsent = failedPage('https://a.org/x', 'Transport error (GET https://a.org/x); not sent to a page reader: the address is private or local');
    for (const part of [refused('https://a.org/x', BOTH), unsent]) {
      expect(callOutcome(part).tried).toBe(true);
      expect(summarizeSources({ toolCalls: calls(part), text: '' }).pages[0]).toMatchObject({ status: 'failed', tried: true });
    }
    for (const part of [notFound('https://a.org/x'), read('https://a.org/x', 'parallel')]) {
      expect(callOutcome(part)).not.toHaveProperty('tried');
      expect(summarizeSources({ toolCalls: calls(part), text: '' }).pages[0]).not.toHaveProperty('tried');
    }
  });
  test('the words in the engine\'s part of an error are not a refusal', () => {
    const part = failedPage('https://a.org/x', 'Firecrawl: refused for too many requests');
    expect(summarizeSources({ toolCalls: calls(part), text: '' })).not.toHaveProperty('readerLimited');
  });
  // The reader off: the record is, key for key, what it was before the page reader.
  test('no marks: not one new key', () => {
    const parts = [page('https://a.org/x', 'word '.repeat(200)), notFound('https://a.org/y')];
    expect(JSON.stringify(summarizeSources({ toolCalls: calls(...parts), text: '' }))).toBe(JSON.stringify({ searches: { ok: 0, failed: 0 },
      pages: [{ url: 'https://a.org/x', status: 'opened', chars: 1000, type: 'text/html' }, { url: 'https://a.org/y', status: 'failed', code: 404 }], cited: [] }));
  });
  test('sanitizeSources keeps good marks; a bad one goes, the record stays', () => {
    const base = { searches: { ok: 0, failed: 0 }, pages: [{ url: 'https://a.org/x', status: 'opened', by: 'firecrawl' }], cited: [] };
    expect(sanitizeSources({ ...base, readerLimited: { parallel: 2, firecrawl: 1 } })).toEqual({ ...base, readerLimited: { parallel: 2, firecrawl: 1 } });
    expect(sanitizeSources({ ...base, readerLimited: { parallel: 0, firecrawl: '1', tavily: 3 } })).toStrictEqual(base);
    for (const readerLimited of [null, 'x', [], {}]) { expect(sanitizeSources({ ...base, readerLimited })).toStrictEqual(base); }
    for (const by of ['tavily', 1, null]) {
      expect(sanitizeSources({ ...base, pages: [{ ...base.pages[0], by }] }).pages).toStrictEqual([{ url: 'https://a.org/x', status: 'opened' }]);
    }
    const lost = { url: 'https://a.org/y', status: 'failed', code: 404 };
    expect(sanitizeSources({ ...base, pages: [{ ...lost, tried: true }] }).pages).toStrictEqual([{ ...lost, tried: true }]);
    for (const tried of [false, 'yes', 1, null]) { expect(sanitizeSources({ ...base, pages: [{ ...lost, tried }] }).pages).toStrictEqual([lost]); }
    expect(sanitizeSources({ ...base, pages: [{ ...base.pages[0], tried: true }] }).pages).toStrictEqual(base.pages);
  });
});
