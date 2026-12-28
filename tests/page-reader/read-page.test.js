// tests/page-reader/read-page.test.js
'use strict';
// Issue 377: the guard, then one reader after the other. Mutants: src/page-reader/read-page.js names its own.
const { readOutside } = require('../../src/page-reader/read-page');

const URL_ = 'https://a.org/x?id=3';
const env = { PARALLEL_API_KEY: ` par-${'0'.repeat(32)} `, FIRECRAWL_API_KEY: '   ' };
const lookup = async () => [{ address: '93.184.216.34', family: 4 }];
const LONG = 'word '.repeat(60).trim();

const reply = (structuredContent, status = 200) => new Response(
  JSON.stringify({ jsonrpc: '2.0', id: 1, result: { isError: false, structuredContent } }), { status });
const good = {
  parallel: (text) => reply({ results: [{ full_content: text }], errors: [] }),
  firecrawl: (text, metadata = {}) => reply({ markdown: text, metadata: { statusCode: 200, ...metadata } }),
};
const gone = {
  parallel: () => reply({ results: [], errors: [{ error_type: 'http_error', http_status_code: 404 }] }),
  firecrawl: () => reply({ markdown: LONG, metadata: { statusCode: 404 } }),
};
const limited = () => new Response('{}', { status: 429 });
const hangs = (init) => new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)));

/** A fetch that answers per service and records who was asked. */
function services(answers) {
  const fetchFn = jest.fn(async (endpoint, init) => answers[endpoint.includes('parallel') ? 'parallel' : 'firecrawl'](init));
  fetchFn.asked = () => fetchFn.mock.calls.map(([endpoint]) => (endpoint.includes('parallel') ? 'parallel' : 'firecrawl'));
  return fetchFn;
}
const run = (fetchFn, more = {}) => readOutside(URL_, { setting: 'auto', env, fetchFn, lookup, ...more });

afterEach(() => jest.restoreAllMocks());

test('a web page: Parallel first, and the text trimmed', async () => {
  const fetchFn = services({ parallel: () => good.parallel(`\n ${LONG} \n`) });
  await expect(run(fetchFn)).resolves.toEqual({ text: LONG, by: 'parallel' });
  expect(fetchFn.asked()).toEqual(['parallel']);
});

test('a PDF: Firecrawl first, with the cut and its pages', async () => {
  const fetchFn = services({ firecrawl: () => good.firecrawl(LONG, { numPages: 30, totalPages: 41 }) });
  await expect(run(fetchFn, { pdf: true })).resolves.toEqual({ text: LONG, by: 'firecrawl', cut: true, pages: { read: 30, total: 41 } });
  expect(fetchFn.asked()).toEqual(['firecrawl']);
});

test('keys: from each reader\'s variable, trimmed, blank meaning none', async () => {
  const fetchFn = services({ parallel: gone.parallel, firecrawl: () => good.firecrawl(LONG) });
  await run(fetchFn);
  expect(fetchFn.mock.calls.map(([, init]) => init.headers.authorization)).toEqual([`Bearer ${env.PARALLEL_API_KEY.trim()}`, undefined]);
});

test('the second is tried when the first fails; one reader alone is not', async () => {
  const both = { parallel: gone.parallel, firecrawl: () => good.firecrawl(LONG) };
  const fetchFn = services(both);
  await expect(run(fetchFn)).resolves.toEqual({ text: LONG, by: 'firecrawl' });
  expect(fetchFn.asked()).toEqual(['parallel', 'firecrawl']);
  const one = services(both);
  await expect(run(one, { setting: 'parallel' })).resolves.toEqual({ problem: 'Parallel: the page answered 404' });
  expect(one.asked()).toEqual(['parallel']);
});

test('both fail: each is named with its cause', async () => {
  const fetchFn = services({ parallel: gone.parallel, firecrawl: gone.firecrawl });
  await expect(run(fetchFn, { pdf: true })).resolves.toEqual({ problem: 'Firecrawl: the page answered 404; Parallel: the page answered 404' });
});

test('limited is kept when the next reader succeeds', async () => {
  const fetchFn = services({ parallel: limited, firecrawl: () => good.firecrawl(LONG) });
  await expect(run(fetchFn)).resolves.toEqual({ text: LONG, by: 'firecrawl', limited: ['parallel'] });
});

test('limited lists who refused for too many requests', async () => {
  const fetchFn = services({ parallel: limited, firecrawl: gone.firecrawl });
  await expect(run(fetchFn)).resolves.toEqual({
    problem: 'Parallel: refused for too many requests; Firecrawl: the page answered 404', limited: ['parallel'] });
});

test('under 200 characters is not the page; with minChars 0 it is, but blank never is', async () => {
  const short = 'x'.repeat(199);
  const answers = { parallel: () => good.parallel(short), firecrawl: () => good.firecrawl(`${short}y`) };
  await expect(run(services(answers))).resolves.toEqual({ text: `${short}y`, by: 'firecrawl' });
  await expect(run(services(answers), { minChars: 0 })).resolves.toEqual({ text: short, by: 'parallel' });
  const blank = { parallel: () => good.parallel(' \n '), firecrawl: () => good.firecrawl('') };
  await expect(run(services(blank), { minChars: 0 })).resolves.toEqual({ problem: 'Parallel: too little text; Firecrawl: too little text' });
});

test('each reader has 20 seconds of its own', async () => {
  const timers = [];
  const timeout = jest.spyOn(AbortSignal, 'timeout').mockImplementation(() => {
    const controller = new AbortController();
    timers.push(controller);
    return controller.signal;
  });
  const fetchFn = services({
    parallel: (init) => { const p = hangs(init); timers[0].abort(); return p; },
    firecrawl: () => good.firecrawl(LONG),
  });
  await expect(run(fetchFn, { signal: new AbortController().signal })).resolves.toEqual({ text: LONG, by: 'firecrawl' });
  expect(timeout.mock.calls).toEqual([[20000], [20000]]);
  const alone = services({ parallel: (init) => { const p = hangs(init); timers[timers.length - 1].abort(); return p; } });
  await expect(run(alone, { setting: 'parallel' })).resolves.toEqual({ problem: 'Parallel: timed out' });
});

test('a stopped caller stops the sequence', async () => {
  const caller = new AbortController();
  const fetchFn = services({ parallel: (init) => { const p = hangs(init); caller.abort(); return p; } });
  await expect(run(fetchFn, { signal: caller.signal })).resolves.toEqual({ problem: 'the call was stopped' });
  expect(fetchFn.asked()).toEqual(['parallel']);
  await expect(run(fetchFn, { signal: caller.signal })).resolves.toEqual({ problem: 'the call was stopped' });
  expect(fetchFn).toHaveBeenCalledTimes(1);
});

test('a refused address is sent nowhere', async () => {
  const fetchFn = jest.fn();
  await expect(readOutside('https://a.org/x?token=abc', { setting: 'auto', env, fetchFn, lookup }))
    .resolves.toEqual({ problem: 'the address holds a password or an access token' });
  expect(fetchFn).not.toHaveBeenCalled();
});

test('the lookup given is the one that guards the address', async () => {
  const fetchFn = jest.fn();
  const inside = async () => [{ address: '10.0.0.5', family: 4 }];
  await expect(run(fetchFn, { lookup: inside })).resolves.toEqual({ problem: 'the address is private or local' });
  expect(fetchFn).not.toHaveBeenCalled();
});

test('a call stopped during the last reader says so, not that reader\'s failure', async () => {
  const caller = new AbortController();
  const fetchFn = services({ parallel: () => { caller.abort(); return gone.parallel(); } });
  await expect(run(fetchFn, { setting: 'parallel', signal: caller.signal })).resolves.toEqual({ problem: 'the call was stopped' });
});

test('a call already stopped looks no name up', async () => {
  const asked = jest.fn(lookup);
  await expect(run(jest.fn(), { signal: AbortSignal.abort(), lookup: asked })).resolves.toEqual({ problem: 'the call was stopped' });
  expect(asked).not.toHaveBeenCalled();
});

test('what follows # is not sent', async () => {
  const fetchFn = services({ parallel: () => good.parallel(LONG) });
  await readOutside('https://a.org/file/AbC?id=3#decryption-key', { setting: 'auto', env, fetchFn, lookup });
  expect(JSON.parse(fetchFn.mock.calls[0][1].body).params.arguments.urls).toEqual(['https://a.org/file/AbC?id=3']);
});

test('the address is sent as it was checked', async () => {
  const fetchFn = services({ parallel: () => good.parallel(LONG) });
  await readOutside('https://a.org\\@b.org/x', { setting: 'auto', env, fetchFn, lookup });
  expect(JSON.parse(fetchFn.mock.calls[0][1].body).params.arguments.urls).toEqual(['https://a.org/@b.org/x']);
});

test('no setting that names a reader: nothing is sent', async () => {
  const fetchFn = jest.fn();
  await expect(run(fetchFn, { setting: 'off' })).resolves.toEqual({ problem: 'no page reader is set' });
  expect(fetchFn).not.toHaveBeenCalled();
});

test('it never rejects, and a problem never holds an address, a key or a body', async () => {
  const leak = () => { throw new Error(`${URL_} ${env.PARALLEL_API_KEY}`); };
  await expect(run(services({ parallel: leak, firecrawl: () => new Response(`secret body ${URL_}`, { status: 500 }) })))
    .resolves.toEqual({ problem: 'Parallel: no usable answer; Firecrawl: the service answered 500' });
  await expect(readOutside(undefined)).resolves.toEqual({ problem: 'only http and https addresses are sent' });
  await expect(run(jest.fn(), { env: null })).resolves.toEqual({ problem: 'Parallel: no usable answer; Firecrawl: no usable answer' });
});
