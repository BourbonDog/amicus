// tests/page-reader/hooks.test.js
'use strict';
// Issue 377: the two hooks with a page site and a reader that are fakes, and the real copy on 127.0.0.1.
// The engine side is tests/page-reader-engine.integration.test.js. Mutants: src/page-reader/hooks.js names its own.
const { createHooks } = require('../../src/page-reader/hooks');

const SITE = 'https://93.184.216.34'; // a public address, so that the real guard looks no name up
const PAGE = `${SITE}/page`;
const LONG = 'word '.repeat(60).trim();
const READ = 'read '.repeat(80).trim();
const MB5 = 5 * 1024 * 1024;
const env = { AMICUS_PAGE_READER: 'auto' };

const page = (body = LONG, { status = 200, ...headers } = {}) => new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8', ...headers } });
const to = (location) => new Response(null, { status: 302, headers: { location } });
/** Sends `parts` one by one, `every` ms apart, and then ends, or sends nothing more until the request is given up. */
const drips = (parts, every, ends) => (_url, { signal }) => page(new ReadableStream({
  start(c) {
    let n = 0;
    const timer = setInterval(() => {
      if (n < parts) { n += 1; c.enqueue(Buffer.from('word ')); return; }
      if (ends) { clearInterval(timer); c.close(); }
    }, every);
    signal.addEventListener('abort', () => { clearInterval(timer); c.error(signal.reason); });
  },
}));
const never = (_url, { signal }) => new Promise((_resolve, reject) => { signal.addEventListener('abort', () => reject(signal.reason)); });

/** Hooks over fakes. `site` answers a page request, `answer` is the reader's. */
async function setup(site, answer = { text: READ, by: 'parallel' }, more = {}) {
  const fetchFn = jest.fn(async (url, init) => site(url, init));
  const readOutside = jest.fn(async () => (typeof answer === 'function' ? answer() : answer));
  const hooks = await createHooks({ env, fetchFn, readOutside, ...more });
  const before = async (args, sessionID = 's') => {
    const o = { args: { ...args } };
    await hooks['tool.execute.before']({ tool: 'webfetch', sessionID, callID: 'c' }, o);
    return o.args;
  };
  const after = async (args, result, sessionID = 's') => {
    await hooks['tool.execute.after']({ tool: 'webfetch', sessionID, callID: 'c', args }, result);
    return result;
  };
  /** One webfetch call as the engine makes it; `result` stands for what its converter does. */
  const webfetch = async (args, { sessionID, result } = {}) => {
    const given = await before(args, sessionID);
    const copy = await fetch(given.url);
    return after(given, { title: `${given.url} (${copy.headers.get('content-type') ?? ''})`, output: await copy.text(), metadata: { truncated: false }, ...result }, sessionID);
  };
  return { fetchFn, readOutside, before, after, webfetch };
}
const refusal = (promise) => promise.then(() => { throw new Error('it did not throw'); }, (e) => e.message);

afterEach(() => jest.restoreAllMocks());

describe('a page that opens', () => {
  test('reaches webfetch as it is, and nobody else is asked', async () => {
    const t = await setup(() => page());
    await expect(t.webfetch({ url: PAGE, format: 'markdown' })).resolves.toEqual({
      title: `${PAGE} (text/html; charset=utf-8)`, output: LONG, metadata: { truncated: false, readBy: 'webfetch' } });
    expect(t.readOutside).not.toHaveBeenCalled();
  });

  test('whatever its address, and without a type when the site gives none', async () => {
    const t = await setup(() => new Response(Buffer.from(LONG)));
    await expect(t.webfetch({ url: 'http://10.0.0.1/x' })).resolves.toMatchObject({ title: 'http://10.0.0.1/x ()', output: LONG });
  });

  test.each([
    ['markdown', 'text/markdown;q=1.0, text/x-markdown;q=0.9, text/plain;q=0.8, text/html;q=0.7, */*;q=0.1'],
    [undefined, 'text/markdown;q=1.0, text/x-markdown;q=0.9, text/plain;q=0.8, text/html;q=0.7, */*;q=0.1'],
    ['text', 'text/plain;q=1.0, text/markdown;q=0.9, text/html;q=0.8, */*;q=0.1'],
    ['html', 'text/html;q=1.0, application/xhtml+xml;q=0.9, text/plain;q=0.8, text/markdown;q=0.7, */*;q=0.1'],
  ])('is asked for with the engine\'s own headers: format %s', async (format, accept) => {
    const t = await setup(() => page());
    await t.before({ url: PAGE, format });
    expect(t.fetchFn.mock.calls[0][1].headers).toEqual({ accept, 'accept-language': 'en-US,en;q=0.9',
      'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36' });
  });

  test('a challenge is answered once more as opencode', async () => {
    const t = await setup((_url, { headers }) => (headers['user-agent'] === 'opencode' ? page() : page('no', { status: 403, 'cf-mitigated': 'challenge' })));
    await expect(t.webfetch({ url: PAGE })).resolves.toMatchObject({ output: LONG, metadata: { readBy: 'webfetch' } });
    expect(t.fetchFn).toHaveBeenCalledTimes(2);
  });

  test('the same page twice at once: each call has its own copy', async () => {
    let n = 0;
    const t = await setup(() => page(`${LONG} ${n += 1}`));
    const both = await Promise.all([t.webfetch({ url: PAGE }), t.webfetch({ url: PAGE })]);
    expect(both.map(r => r.output).sort()).toEqual([`${LONG} 1`, `${LONG} 2`]);
    expect(both.map(r => r.title)).toEqual(Array(2).fill(`${PAGE} (text/html; charset=utf-8)`));
  });
});

describe('a page that fails', () => {
  const down = () => { throw new TypeError('fetch failed'); };
  const FAILURES = [
    ['404', () => page('gone', { status: 404 }), `StatusCode: non 2xx status code (404 GET ${PAGE})`],
    ['403', () => page('no', { status: 403 }), `StatusCode: non 2xx status code (403 GET ${PAGE})`],
    ['no connection', down, `Transport error (GET ${PAGE})`],
    ['over 5 MB, with no length given', () => page(Buffer.alloc(MB5 + 1, 'x')), 'Response too large (exceeds 5MB limit)'],
    ['no answer in time', never, 'Request timed out'],
    ['a body that breaks off', () => page(new ReadableStream({ start(c) { c.enqueue(Buffer.from('<p>part')); }, pull(c) { c.error(new TypeError('terminated')); } })), `Decode error (200 GET ${PAGE})`],
    ['a PDF', () => page(Buffer.from('\n%PDF-1.7 \xff\xfe', 'latin1'), { 'content-type': 'application/octet-stream' }), `The page is a PDF, which webfetch cannot read (GET ${PAGE})`],
  ];

  test.each(FAILURES)('%s: the reader\'s text, and who read it', async (_name, site) => {
    const t = await setup(site, { text: READ, by: 'firecrawl', limited: ['parallel'] });
    await expect(t.webfetch({ url: PAGE, timeout: 0.2 })).resolves.toEqual({
      title: `${PAGE} (text/markdown)`, output: READ, metadata: { truncated: false, readBy: 'firecrawl', readerLimited: ['parallel'] } });
    expect(t.readOutside).toHaveBeenCalledTimes(1);
    expect(t.readOutside).toHaveBeenCalledWith(PAGE, { pdf: _name === 'a PDF', setting: 'auto', env });
  });

  // leg-sources.js reads the code from these words, and the report looks for "refused for too many requests".
  test.each(FAILURES)('%s, and the reader fails too: the engine\'s words, then the reader\'s', async (_name, site, why) => {
    const t = await setup(site, { problem: 'Parallel: refused for too many requests', limited: ['parallel'] });
    await expect(refusal(t.before({ url: PAGE, timeout: 0.2 }))).resolves.toBe(`${why}; page reader: Parallel: refused for too many requests`);
  });

  test.each([401, 407])('%i: a page behind a sign-in is not sent, and nothing is added', async (status) => {
    const t = await setup(() => page('sign in', { status }));
    await expect(refusal(t.before({ url: PAGE }))).resolves.toBe(`StatusCode: non 2xx status code (${status} GET ${PAGE})`);
    expect(t.readOutside).not.toHaveBeenCalled();
  });

  test('exactly 5 MB is not too large; a longer one is read no further', async () => {
    const t = await setup(() => page(Buffer.alloc(MB5, 'x')));
    await expect(t.webfetch({ url: PAGE })).resolves.toMatchObject({ metadata: { readBy: 'webfetch' } });
    let sent = 0;
    const endless = await setup(() => page(new ReadableStream({ pull(c) { sent += 1; c.enqueue(Buffer.alloc(1024 * 1024)); } })));
    await endless.webfetch({ url: PAGE });
    expect(sent).toBeLessThan(9);
  });

  test('a failed address that ends in .pdf is asked for as a PDF', async () => {
    const t = await setup(() => page('gone', { status: 404 }));
    await t.before({ url: `${SITE}/Table.PDF?v=2` });
    await t.before({ url: `${SITE}/page?file=x.pdf` });
    expect(t.readOutside.mock.calls.map(([, o]) => o.pdf)).toEqual([true, false]);
  });

  describe('the time limits', () => {
    beforeEach(() => { jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'queueMicrotask'] }); });
    afterEach(() => { jest.useRealTimers(); });
    /** How long one call takes, in seconds of the fake clock, and its error or null. */
    const run = async (site, args = {}) => {
      const t = await setup(site, { problem: 'none' }, { listen: async () => 'http://127.0.0.1:1' });
      const from = Date.now();
      let end;
      const call = t.before({ url: PAGE, ...args }).then(() => null, e => e.message).finally(() => { end = Date.now(); });
      for (let i = 0; i < 700 && end === undefined; i += 1) { await jest.advanceTimersByTimeAsync(250); await new Promise(setImmediate); }
      return [Math.round((end - from) / 1000), await call];
    };
    const TIMED_OUT = 'Request timed out; page reader: none';

    test.each([[undefined, 30], [null, 30], ['20', 20], [7, 7], [900, 120]])('for the headers, the engine\'s own: timeout %j is %i s', async (timeout, seconds) => {
      await expect(run(never, { timeout })).resolves.toEqual([seconds, TIMED_OUT]);
    });

    // Without the page reader such a page opens, however long it takes.
    test('a slow page that keeps arriving opens, past the limit for the headers', async () => {
      await expect(run(drips(10, 10000, true), { timeout: 2 })).resolves.toEqual([110, null]);
    });

    test('a body ends after 15 seconds without a byte, or 120 in all', async () => {
      await expect(run(drips(3, 1000, false))).resolves.toEqual([18, TIMED_OUT]);
      await expect(run(drips(1e6, 10000, false))).resolves.toEqual([120, TIMED_OUT]);
    });
  });

  test('a cut PDF ends with how much of it was read', async () => {
    const t = await setup(() => page('%PDF-1.7'), { text: READ, by: 'firecrawl', cut: true, pages: { read: 30, total: 41 } });
    await expect(t.webfetch({ url: PAGE })).resolves.toMatchObject({ output: `${READ}\n\n[Only the first 30 of 41 pages of this PDF were read.]` });
  });
});

describe('what is a PDF', () => {
  const words = 'x'.repeat(300);
  test.each([
    ['at the start, whatever the type', '%PDF-1.7', 'text/html', true],
    ['after a byte order mark and white space', '\u00ef\u00bb\u00bf\r\n %PDF-1.7', 'text/plain', true],
    ['after other bytes, as a PDF', 'junk%PDF-1.7', 'application/pdf', true],
    ['after other bytes, as bytes', 'junk%PDF-1.7', 'application/octet-stream; x=1', true],
    ['after other bytes, with no type', 'junk%PDF-1.7', '', true],
    ['past the first 1,024 bytes', `${'x'.repeat(1020)}%PDF-1.7`, 'application/pdf', false],
    ['a web page about it', `<title>What the %PDF-1.7 header means</title>${words}`, 'text/html', false],
    ['source code that names it', `const MAGIC = "%PDF-";${words}`, 'text/plain', false],
    ['JSON that names it', `{"magic":"%PDF-1.7${words}"}`, 'application/json', false],
    ['a picture that names it', `\u0089PNG %PDF-1.7${words}`, 'image/png', false],
    ['the letters without the dash', `%PDF ${words}`, 'application/octet-stream', false],
  ])('%s', async (_name, body, type, pdf) => {
    const t = await setup(() => new Response(Buffer.from(body, 'latin1'), { headers: type ? { 'content-type': type } : {} }));
    await t.before({ url: PAGE });
    expect(t.readOutside.mock.calls.map(([, o]) => o.pdf)).toEqual(pdf ? [true] : []);
  });
});

describe('redirects', () => {
  const PRIVATE = '; not sent to a page reader: the address is private or local';
  const gone = () => page('gone', { status: 404 });

  test('are followed, also to a location in raw UTF-8', async () => {
    const raw = Buffer.from('/caf\u00e9').toString('latin1'); // as fetch gives the header
    const t = await setup((url) => ({ '/page': to('/two'), '/two': { status: 302, headers: { get: (n) => (n === 'location' ? raw : null) } } })[new URL(url).pathname] || page());
    await expect(t.webfetch({ url: PAGE })).resolves.toMatchObject({ title: `${PAGE} (text/html; charset=utf-8)`, output: LONG });
    expect(t.fetchFn.mock.calls.map(([url]) => url)).toEqual([PAGE, `${SITE}/two`, `${SITE}/caf%C3%A9`]);
  });

  test.each([
    ['a private host that answers 404', 'http://10.0.0.1/x', gone, `StatusCode: non 2xx status code (404 GET ${PAGE})${PRIVATE}`],
    ['a private host that cannot be reached', 'http://10.0.0.1/x', () => { throw new TypeError('fetch failed'); }, `Transport error (GET ${PAGE})${PRIVATE}`],
    ['a signed address', `${SITE}/x?X-Amz-Signature=abc`, gone,
      `StatusCode: non 2xx status code (404 GET ${PAGE}); not sent to a page reader: the address holds a password or an access token`],
  ])('to %s: not sent', async (_name, location, last, message) => {
    const t = await setup((url) => (url === PAGE ? to(location) : last()));
    await expect(refusal(t.before({ url: PAGE }))).resolves.toBe(message);
    expect(t.readOutside).not.toHaveBeenCalled();
  });

  // The reader follows the redirects itself, so an address on the way counts as much as the last one.
  test.each([['a private host', 'http://10.0.0.1/x', PRIVATE],
    ['a signed address', `${SITE}/x?X-Amz-Signature=abc`, '; not sent to a page reader: the address holds a password or an access token'],
  ])('through %s to a public page that fails: not sent', async (_name, middle, why) => {
    const t = await setup((url) => ({ [PAGE]: to(middle), [middle]: to(`${SITE}/end`) })[url] || gone());
    await expect(refusal(t.before({ url: PAGE }))).resolves.toBe(`StatusCode: non 2xx status code (404 GET ${PAGE})${why}`);
    expect(t.fetchFn).toHaveBeenCalledTimes(3);
    expect(t.readOutside).not.toHaveBeenCalled();
  });

  test('through public pages only: sent, as the address that was asked for', async () => {
    const t = await setup((url) => ({ [PAGE]: to('/two'), [`${SITE}/two`]: to('/three') })[url] || gone());
    await expect(t.webfetch({ url: PAGE })).resolves.toMatchObject({ output: READ, metadata: { readBy: 'parallel' } });
    expect(t.readOutside.mock.calls.map(([url]) => url)).toEqual([PAGE]);
  });

  test('to a private host that opens: the page goes to webfetch as today', async () => {
    const t = await setup((url) => (url === PAGE ? to('http://10.0.0.1/x') : page()));
    await expect(t.webfetch({ url: PAGE })).resolves.toMatchObject({ output: LONG, metadata: { readBy: 'webfetch' } });
  });

  test('to a file on this machine, or in a circle: never opened', async () => {
    const file = await setup(() => to('file:///C:/secret.txt'));
    await file.webfetch({ url: PAGE });
    expect(file.fetchFn).toHaveBeenCalledTimes(1);
    const circle = await setup(() => to(PAGE));
    await circle.webfetch({ url: PAGE });
    expect(circle.fetchFn).toHaveBeenCalledTimes(127); // as often as Bun's own fetch asks (1.4.4, measured in the engine)
  });

  test('keep the user name and password for the same origin only', async () => {
    const SIGNED = 'https://us:pw@93.184.216.34';
    const at = (last) => async (url) => (new URL(url).pathname === '/page' ? to(last) : page());
    for (const [location, next] of [[`${SITE}/b`, `${SIGNED}/b`], ['/b', `${SIGNED}/b`], ['https://93.184.216.35/b', 'https://93.184.216.35/b'], ['http://93.184.216.34/b', 'http://93.184.216.34/b'], ['https://x:y@93.184.216.34/b', 'https://x:y@93.184.216.34/b']]) {
      const t = await setup(at(location));
      await t.before({ url: `${SIGNED}/page` });
      expect(t.fetchFn.mock.calls[1][0]).toBe(next);
    }
  });
});

describe('a page with almost no text', () => {
  const thin = (body = 'Lost', more) => [() => page(body), more];

  test('the reader\'s text when it is longer', async () => {
    const t = await setup(...thin('x'.repeat(199), { text: READ, by: 'parallel' }));
    await expect(t.webfetch({ url: PAGE })).resolves.toEqual({ title: `${PAGE} (text/markdown)`, output: READ,
      metadata: { truncated: false, readBy: 'parallel' } });
    expect(t.readOutside).toHaveBeenCalledWith(PAGE, { minChars: 200, setting: 'auto', env }); // one more than the page has
  });

  test('its own text when that is longer, or the reader has none, or may not be asked', async () => {
    const own = { title: `${PAGE} (text/html; charset=utf-8)`, output: 'Lost and found' };
    const run = async (answer, url = PAGE) => (await setup(...thin(own.output, answer))).webfetch({ url });
    await expect(run({ problem: 'Parallel: timed out', limited: ['firecrawl'] })).resolves.toEqual({ ...own,
      metadata: { truncated: false, readBy: 'webfetch', readerLimited: ['firecrawl'] } });
    await expect(run(undefined, 'http://10.0.0.1/x')).resolves.toMatchObject({ output: own.output,
      metadata: { truncated: false, readBy: 'webfetch' } });
  });

  test.each([
    ['a first reader with no more text than the page: the second one is asked', READ, { output: READ, metadata: { readBy: 'firecrawl' } }],
    ['neither reader has more text than the page: its own stays', 'Lost', { output: 'Lost', metadata: { readBy: 'webfetch' } }],
  ])('%s', async (_name, second, result) => {
    const { readOutside } = require('../../src/page-reader/read-page');
    const asked = [];
    const fetchFn = async (service) => {
      const parallel = service.includes('parallel');
      asked.push(parallel ? 'parallel' : 'firecrawl');
      const structuredContent = parallel ? { results: [{ full_content: 'Lost' }] } : { markdown: second, metadata: { statusCode: 200 } };
      return Response.json({ jsonrpc: '2.0', id: 1, result: { structuredContent } });
    };
    const t = await setup(() => page('Lost'), undefined, { readOutside: (url, options) => readOutside(url, { ...options, fetchFn }) });
    await expect(t.webfetch({ url: PAGE })).resolves.toMatchObject(result);
    expect(asked).toEqual(['parallel', 'firecrawl']);
  });

  test.each([
    ['200 characters', 'x'.repeat(200), {}],
    ['an image', 'Lost', { attachments: [{}] }],
    ['a page the engine cut', 'Lost', { metadata: { truncated: true } }],
  ])('%s is not one', async (_name, body, result) => {
    const t = await setup(...thin(body));
    await t.webfetch({ url: PAGE }, { result });
    expect(t.readOutside).not.toHaveBeenCalled();
  });

  // Only a page that a script would fill can hold more than it shows.
  test.each([
    ['JSON', '{"version":"1.2.3"}', { 'content-type': 'application/json' }],
    ['plain text', 'v1.2.3', { 'content-type': 'text/plain; charset=utf-8' }],
    ['an SVG', '<svg/>', { 'content-type': 'image/svg+xml' }],
    ['an empty file', '', { 'content-type': 'text/csv' }],
    ['a 204', null, { status: 204 }],
  ])('%s that is short is complete, and is not sent', async (_name, body, more) => {
    const t = await setup(() => page(body, more));
    await expect(t.webfetch({ url: PAGE })).resolves.toMatchObject({ output: body ?? '', metadata: { readBy: 'webfetch' } });
    expect(t.readOutside).not.toHaveBeenCalled();
  });

  test.each([['TEXT/HTML'], ['application/xhtml+xml; charset=utf-8'], ['']])('type "%s" can be one', async (type) => {
    const t = await setup(() => new Response(Buffer.from('Lost'), { headers: type ? { 'content-type': type } : {} }));
    await expect(t.webfetch({ url: PAGE })).resolves.toMatchObject({ output: READ });
  });

  test('a reader\'s own short text is not sent again', async () => {
    const t = await setup(() => page('gone', { status: 404 }), { text: 'short', by: 'parallel' });
    await t.webfetch({ url: PAGE });
    expect(t.readOutside).toHaveBeenCalledTimes(1);
  });

  // The engine has shortened its own result by now, so nothing else keeps a very long one from the model.
  test('a very long text from the reader is cut', async () => {
    const t = await setup(...thin('Lost', { text: `${'x'.repeat(51199)}\u{1F600}${'y'.repeat(1e6)}`, by: 'parallel' }));
    const { output, metadata } = await t.webfetch({ url: PAGE });
    expect(output.length).toBeLessThan(52000); // first: jest needs minutes to show how two very long texts differ
    expect(output).toBe(`${'x'.repeat(51199)}\ufffd\n\n[Only the first 51200 characters of this page were kept.]`);
    expect(metadata.truncated).toBe(true);
  });
});

describe('at most 8 pages for one seat', () => {
  const LIMIT = 'the limit of 8 pages for one seat was reached';

  test('also when it asks for nine at once; another seat has its own', async () => {
    const t = await setup(() => page('gone', { status: 404 }));
    const all = await Promise.allSettled(Array.from({ length: 9 }, () => t.before({ url: PAGE })));
    expect(all.filter(r => r.status === 'rejected').map(r => r.reason.message)).toEqual([`StatusCode: non 2xx status code (404 GET ${PAGE}); page reader: ${LIMIT}`]);
    expect(t.readOutside).toHaveBeenCalledTimes(8);
    await t.before({ url: PAGE }, 'another');
    expect(t.readOutside).toHaveBeenCalledTimes(9);
  });

  test('a page with almost no text counts too, and past the limit stays as it is', async () => {
    const t = await setup(() => page('Lost'));
    for (let i = 0; i < 8; i += 1) { await t.webfetch({ url: PAGE }); }
    await expect(t.webfetch({ url: PAGE })).resolves.toEqual({ title: `${PAGE} (text/html; charset=utf-8)`, output: 'Lost', metadata: { truncated: false, readBy: 'webfetch' } });
    expect(t.readOutside).toHaveBeenCalledTimes(8);
  });

  test('an address that may not be sent does not count', async () => {
    const t = await setup(() => page('gone', { status: 404 }));
    for (let i = 0; i < 8; i += 1) { await refusal(t.before({ url: 'http://10.0.0.1/x' })); }
    await expect(t.webfetch({ url: PAGE })).resolves.toMatchObject({ output: READ });
  });
});

describe('anything unexpected leaves the call as the model made it', () => {
  test.each([
    ['the copy cannot be offered', () => page(), { listen: async () => { throw new Error('EADDRINUSE'); } }],
    ['the reader breaks its promise', () => page('gone', { status: 404 }), { readOutside: async () => { throw new Error('a bug'); } }],
  ])('%s', async (_name, site, more) => {
    const t = await setup(site, undefined, more);
    await expect(t.before({ url: PAGE, format: 'text' })).resolves.toEqual({ url: PAGE, format: 'text' });
  });

  // Measured on the engine: its error would name the copy's address to the model.
  test('a proxy answers for the copy: webfetch is left alone', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(new Response('no', { status: 502 }));
    const t = await setup(() => page());
    await expect(t.before({ url: PAGE })).resolves.toEqual({ url: PAGE });
    expect(t.fetchFn).not.toHaveBeenCalled();
  });

  test.each([[{}], [{ url: 7 }], [{ url: 'ftp://a.org/x' }], [{ url: 'http://' }], [{ url: PAGE, timeout: -1 }]])('arguments the engine refuses: %j', async (args) => {
    const t = await setup(() => page());
    await expect(t.before(args)).resolves.toEqual(args);
    expect(t.fetchFn).not.toHaveBeenCalled();
  });

  test('another tool, and a call that was left alone', async () => {
    const t = await setup(() => page());
    const hooks = await createHooks({ env });
    const o = { args: { url: PAGE } };
    await hooks['tool.execute.before']({ tool: 'read', sessionID: 's', callID: 'c' }, o);
    expect(o.args).toEqual({ url: PAGE });
    await expect(t.after({ url: PAGE }, { title: 't', output: 'x', metadata: {} })).resolves.toEqual({ title: 't', output: 'x', metadata: {} });
  });

  test('a reader that breaks after the page opened: the page', async () => {
    const t = await setup(() => page('Lost'), () => { throw new Error('a bug'); });
    await expect(t.webfetch({ url: PAGE })).resolves.toMatchObject({ output: 'Lost', metadata: { readBy: 'webfetch' } });
  });
});

test('the copies are offered on 127.0.0.1 only, and one nobody asks for goes after 5 minutes', async () => {
  const listen = jest.spyOn(require('node:http').Server.prototype, 'listen');
  const later = jest.spyOn(global, 'setTimeout');
  const t = await setup(() => page());
  const given = await t.before({ url: PAGE });
  expect(listen.mock.calls.map(([port, host]) => [port, host])).toEqual([[0, '127.0.0.1']]);
  const [forget] = later.mock.calls.filter(([, ms]) => ms === 5 * 60 * 1000).map(([fn]) => fn);
  expect((await fetch(given.url)).status).toBe(200);
  forget();
  expect((await fetch(given.url)).status).toBe(410);
});

test('the copy\'s address is in neither the title nor the text, whatever the real one holds', async () => {
  const url = `${SITE}/$&$1`;
  const t = await setup(() => page());
  const given = await t.before({ url });
  expect(given.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f-]{36}$/);
  await expect(t.after(given, { title: given.url, output: `${LONG} ${given.url} ${given.url}`, metadata: {} })).resolves.toMatchObject({ title: url, output: `${LONG} ${url} ${url}` });
  expect((await fetch(given.url)).status).toBe(410); // and it is gone after the call
});
