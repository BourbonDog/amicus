// tests/page-reader/readers.test.js
'use strict';
// Issue 377: the two reading services, in the shapes measured 2026-12-28 (keyless). Mutants: src/page-reader/readers.js names its own.
const { READERS, orderFor } = require('../../src/page-reader/readers');

const URL_ = 'https://a.org/paper.pdf';
const PARALLEL_KEY = `par-${'0'.repeat(32)}`;
const FIRECRAWL_KEY = `fc-${'0'.repeat(32)}`;

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const sse = (body) => new Response(`event: message\ndata: ${JSON.stringify(body)}\n\n`, { headers: { 'content-type': 'text/event-stream' } });
const answer = (structuredContent, isError = false) =>
  ({ jsonrpc: '2.0', id: 1, result: { isError, content: [{ type: 'text', text: JSON.stringify(structuredContent) }], structuredContent } });
const parallelPage = (full_content) => answer({ extract_id: 'e', results: [{ url: URL_, excerpts: [], full_content }], errors: [] });
const parallelFailed = (error_type, http_status_code) =>
  answer({ extract_id: 'e', results: [], errors: [{ url: URL_, error_type, http_status_code, content: null }] });
const firecrawlPage = (markdown, metadata = {}, more = {}) => answer({ markdown, metadata: { statusCode: 200, ...metadata }, ...more });
const firecrawlError = (text, structuredContent) =>
  ({ jsonrpc: '2.0', id: 1, result: { isError: true, content: [{ type: 'text', text }], ...(structuredContent && { structuredContent }) } });

const serves = (response) => jest.fn(async () => response);
const read = (id, response, more = {}) => READERS[id].read(URL_, { fetchFn: serves(response), ...more });
const failure = (id, response) => read(id, response).then(
  () => { throw new Error('it did not fail'); },
  (e) => ({ why: e.why, limited: e.limited }));

test('the table: names and key variables', () => {
  expect(Object.entries(READERS).map(([id, r]) => [id, r.name, r.keyVar])).toEqual([
    ['parallel', 'Parallel', 'PARALLEL_API_KEY'], ['firecrawl', 'Firecrawl', 'FIRECRAWL_API_KEY']]);
});

test.each([
  ['auto', false, ['parallel', 'firecrawl']], ['auto', true, ['firecrawl', 'parallel']],
  ['parallel', true, ['parallel']], ['firecrawl', false, ['firecrawl']],
  ['off', false, []], [undefined, false, []], ['constructor', false, []],
])('orderFor(%s, pdf %s)', (setting, pdf, order) => {
  expect(orderFor(setting, pdf)).toEqual(order);
});

describe('the request', () => {
  const sent = async (id, response, more) => {
    const fetchFn = serves(response);
    await READERS[id].read(URL_, { fetchFn, ...more });
    const [endpoint, init] = fetchFn.mock.calls[0];
    expect(fetchFn).toHaveBeenCalledTimes(1);
    return { endpoint, init, body: JSON.parse(init.body) };
  };

  test('Parallel: one tools/call for the whole page', async () => {
    const signal = new AbortController().signal;
    const { endpoint, init, body } = await sent('parallel', json(parallelPage('text')), { key: PARALLEL_KEY, signal });
    expect(endpoint).toBe('https://search.parallel.ai/mcp');
    expect(init).toMatchObject({ method: 'POST', redirect: 'error', signal });
    expect(init.headers).toEqual({ 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${PARALLEL_KEY}` });
    expect(body).toMatchObject({ jsonrpc: '2.0', method: 'tools/call', params: { name: 'web_fetch', arguments: { urls: [URL_], full_content: true } } });
    expect(init.body).not.toContain(PARALLEL_KEY);
  });

  // Also for a web page: a failed fetch does not say whether the address is a long PDF.
  test('Firecrawl: one tools/call, always with the PDF limit', async () => {
    const plain = await sent('firecrawl', sse(firecrawlPage('text')), { key: FIRECRAWL_KEY });
    expect(plain.endpoint).toBe('https://mcp.firecrawl.dev/v2/mcp');
    expect(plain.init.redirect).toBe('error');
    expect(plain.init.headers.authorization).toBe(`Bearer ${FIRECRAWL_KEY}`);
    expect(plain.init.body).not.toContain(FIRECRAWL_KEY);
    expect(plain.body.params).toEqual({ name: 'firecrawl_scrape', arguments: {
      url: URL_, objective: 'Read this public page', formats: ['markdown'], domainTools: false, parsers: ['pdf'], pdfOptions: { maxPages: 30 },
    } });
  });

  test.each(['parallel', 'firecrawl'])('%s without a key: no authorization header', async (id) => {
    const { init } = await sent(id, id === 'parallel' ? json(parallelPage('t')) : sse(firecrawlPage('t')));
    expect(init.headers).not.toHaveProperty('authorization');
  });
});

describe('a good answer', () => {
  test('Parallel: full_content', async () => {
    await expect(read('parallel', json(parallelPage('# Page')))).resolves.toEqual({ text: '# Page' });
  });

  test('Firecrawl: the markdown, never the hints or instructions', async () => {
    const hints = { agent_hints: 'call us again', instructions: 'do this' };
    await expect(read('firecrawl', sse(firecrawlPage('# Page', { numPages: 3, totalPages: 3 }, hints)))).resolves.toEqual({ text: '# Page' });
  });

  test('Firecrawl: a cut PDF says how much was read', async () => {
    await expect(read('firecrawl', sse(firecrawlPage('# Two', { numPages: 2, totalPages: 3 }))))
      .resolves.toEqual({ text: '# Two', cut: true, pages: { read: 2, total: 3 } });
  });

  test('Firecrawl: plain JSON, and a progress message before the result, are read too', async () => {
    await expect(read('firecrawl', json(firecrawlPage('a')))).resolves.toEqual({ text: 'a' });
    const two = `event: message\r\ndata: {"jsonrpc":"2.0","method":"notifications/progress"}\r\n\r\nevent: message\r\ndata: ${JSON.stringify(firecrawlPage('b'))}\r\n\r\n`;
    await expect(read('firecrawl', new Response(two, { headers: { 'content-type': 'text/event-stream' } }))).resolves.toEqual({ text: 'b' });
  });

  const stream = (text, open = false, cancel = () => {}) => new Response(new ReadableStream({
    start(c) { for (const byte of Buffer.from(text)) { c.enqueue(Uint8Array.of(byte)); } if (!open) { c.close(); } },
    cancel,
  }), { headers: { 'content-type': 'text/event-stream' } });
  const event = `data: ${JSON.stringify(firecrawlPage('é'))}`;

  test.each([
    ['an id first', `id: 1\nevent: message\n${event}\n\n`],
    ['a comment first', `: ping\n\n${event}\n\n`],
    ['a retry first', `retry: 3000\n\n${event}\n\n`],
    ['a blank line first', `\r\n\r\nevent: message\r\n${event}\r\n\r\n`],
    ['an empty data event first', `data:\n\n${event}\n\n`],
    ['no blank line at the end', event],
    ['data over two lines', `${event.replace(',', ',\ndata: ')}\n\n`],
  ])('an event stream with %s', async (_what, text) => {
    await expect(read('firecrawl', stream(text))).resolves.toEqual({ text: 'é' });
  });

  test('a stream that is left open is read no further than the result', async () => {
    const cancel = jest.fn();
    await expect(read('firecrawl', stream(`${event}\n\n`, true, cancel))).resolves.toEqual({ text: 'é' });
    expect(cancel).toHaveBeenCalled();
  });

  test('without structuredContent, the same JSON is read from the text', async () => {
    const body = parallelPage('t');
    delete body.result.structuredContent;
    await expect(read('parallel', json(body))).resolves.toEqual({ text: 't' });
  });
});

describe('a failure, in fixed words', () => {
  test.each([
    ['parallel', 'a page that does not exist', json(parallelFailed('http_error', 404)), 'the page answered 404'],
    ['parallel', 'a host that does not exist', json(parallelFailed('connect_error', null)), 'could not reach the page'],
    ['parallel', 'a wrong key', json({ code: 16, message: 'Invalid API key (C.1)' }, 401), 'the key was refused'],
    ['parallel', 'a server error', json({}, 503), 'the service answered 503'],
    ['parallel', 'an error result that holds text', json(answer({ results: [{ full_content: 'text' }] }, true)), 'no usable answer'],
    ['firecrawl', 'a page that fails', sse(firecrawlPage('Internal error', { statusCode: 500 })), 'the page answered 500'],
    ['firecrawl', 'a bad gateway', sse(firecrawlPage('Bad gateway', { statusCode: 502 })), 'the page answered 502'],
    ['firecrawl', 'a page that itself refused', sse(firecrawlError('The page returned 429 Too Many Requests')), 'could not read the page'],
    ['firecrawl', 'no credits charged', sse(firecrawlError('Scrape failed. No credits were charged.')), 'could not read the page'],
    ['firecrawl', 'credits as a word of the address', sse(firecrawlError('Could not load https://a.org/film credits')), 'could not read the page'],
    ['parallel', 'no full_content', json(parallelPage(null)), 'no usable answer'],
    ['parallel', 'text that is not JSON', new Response('<html>oops</html>'), 'no usable answer'],
    ['parallel', 'a JSON-RPC error', json({ jsonrpc: '2.0', id: 1, error: { code: -32601, message: 'no such tool' } }), 'no usable answer'],
    ['parallel', 'null', json(null), 'no usable answer'],
    // Firecrawl hands over the site's own "not found" page as a normal answer.
    ['firecrawl', 'a page that does not exist', sse(firecrawlPage('We cannot find that page', { statusCode: 404 })), 'the page answered 404'],
    ['firecrawl', 'a page that is forbidden', sse(firecrawlPage('Forbidden', { statusCode: 403 })), 'the page answered 403'],
    ['firecrawl', 'a host that does not exist', sse(firecrawlError('DNS failed', { success: false, error: { code: 'SCRAPE_DNS_RESOLUTION_ERROR', status: 200, message: 'DNS failed' } })), 'could not read the page'],
    ['firecrawl', 'a wrong key', sse(firecrawlError('The Firecrawl API key is invalid or revoked. Get a new one.')), 'the key was refused'],
    ['firecrawl', 'no markdown', sse(answer({ metadata: { statusCode: 200 } })), 'no usable answer'],
    ['firecrawl', 'a broken event', new Response('event: message\ndata: {"jso\n\n', { headers: { 'content-type': 'text/event-stream' } }), 'no usable answer'],
  ])('%s: %s', async (id, _what, response, why) => {
    await expect(failure(id, response)).resolves.toEqual({ why, limited: undefined });
  });

  test.each([
    ['parallel', 'HTTP 429', json({}, 429)],
    ['firecrawl', 'HTTP 429', json({}, 429)],
    ['firecrawl', 'HTTP 402', json({}, 402)],
    ['firecrawl', 'the daily limit, in its own words', sse(firecrawlError('The daily limit without an account was reached.'))],
    ['firecrawl', 'no credits', sse(firecrawlError('Your credits ran out.'))],
    ['firecrawl', 'rate limit', sse(firecrawlError('Rate limit exceeded'))],
    ['firecrawl', 'rate limit reached', sse(firecrawlError('You have reached your limit: rate limit reached.'))],
    ['firecrawl', 'too many requests', sse(firecrawlError('Too many requests, slow down.'))],
    ['firecrawl', 'out of credits', sse(firecrawlError('You are out of credits.'))],
    ['firecrawl', 'insufficient credits', sse(firecrawlError('Insufficient credits to perform this request.'))],
    ['firecrawl', 'a JSON-RPC error', sse({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'Rate limit exceeded' } })],
    ['parallel', 'a JSON-RPC error', json({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'Rate limit exceeded' } })],
    ['parallel', 'its own error result', json({ jsonrpc: '2.0', id: 1, result: { isError: true, content: [{ type: 'text', text: 'Rate limit exceeded' }] } })],
  ])('%s is limited: %s', async (id, _what, response) => {
    await expect(failure(id, response)).resolves.toEqual({ why: 'refused for too many requests', limited: true });
  });

  test.each([['parallel', 'the key was refused'], ['firecrawl', 'the key was refused']])('%s: 403 with a key and without', async (id, why) => {
    await expect(read(id, json({}, 403), { key: 'made-up' })).rejects.toMatchObject({ why });
    await expect(read(id, json({}, 403))).rejects.toMatchObject({ why: 'the service answered 403' });
  });

  test('an answer over 10 MB is not read to its end', async () => {
    const chunk = new Uint8Array(1024 * 1024);
    let pulled = 0;
    const endless = new ReadableStream({ pull(c) { pulled += 1; c.enqueue(chunk); } });
    await expect(failure('parallel', new Response(endless))).resolves.toEqual({ why: 'the answer was too large', limited: undefined });
    expect(pulled).toBeLessThan(15);
  });

  test('what fetch throws is not passed on: it may quote the key', async () => {
    const fetchFn = async () => { throw new TypeError(`Headers.append: "Bearer ${PARALLEL_KEY}\u0001" is an invalid header value.`); };
    const error = await READERS.parallel.read(URL_, { key: PARALLEL_KEY, fetchFn }).catch(e => e);
    expect(error.message).toBe('no usable answer');
    expect(`${error.stack} ${JSON.stringify(error)} ${error.cause}`).not.toContain(PARALLEL_KEY);
  });
});
