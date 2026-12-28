/**
 * @module page-reader/readers
 * The two outside reading services (issue 377): one JSON-RPC `tools/call` each, in the shapes measured 2026-12-28.
 * Every error thrown here carries `why`, a fixed phrase: a service's words, the address and the key never leave this file in one.
 */
'use strict';

const MAX_ANSWER = 10 * 1024 * 1024;
const MAX_PDF_PAGES = 30;
// A service's words for its own limit; not "the page returned 429 Too Many Requests", nor "no credits were charged".
const LIMIT_WORDS = /rate.?limit (?:has been )?(?:exceeded|reached)|(?<!\b(?:page|site|website)\b[^.]*)too many requests|daily limit|(?:out of|insufficient) credits|credits (?:ran|run) out/i;

const fail = (why, more) => Object.assign(new Error(why), { why }, more);
const tooMany = () => fail('refused for too many requests', { limited: true });
const notPage = status => (Number.isInteger(status) ? fail(`the page answered ${status}`) : fail('could not reach the page'));

/** The first message with a result or an error among these server-sent events. */
function answerIn(events) {
  for (const event of events) {
    const data = event.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5)).join('\n').trim();
    const message = data && JSON.parse(data);
    if (message?.result || message?.error) { return message; }
  }
  return undefined;
}

/**
 * The JSON-RPC message of a plain JSON body or of an event stream, of which no more than MAX_ANSWER is read. A stream is
 * left as soon as its answer is there: the service may keep it open.
 */
async function messageOf(response) {
  const decoder = new TextDecoder();
  let text = '';
  let size = 0;
  for await (const chunk of response.body || []) {
    size += chunk.length;
    if (size > MAX_ANSWER) { throw fail('the answer was too large'); }
    const part = decoder.decode(chunk, { stream: true });
    text += part;
    if (part.includes('\n') && !/^\s*\{/.test(text)) {
      const events = text.split(/\r?\n\r?\n/);
      text = events.pop(); // not finished yet
      const message = answerIn(events);
      if (message) { return message; } // leaving the loop cancels the stream
    }
  }
  return /^\s*\{/.test(text) ? JSON.parse(text) : answerIn([text]);
}

/** One `tools/call`. `limits` are the HTTP statuses that mean too many requests. */
async function call(endpoint, name, args, { key, signal, fetchFn = fetch, limits }) {
  try {
    const response = await fetchFn(endpoint, {
      method: 'POST',
      // Named mutant "KEYFOLLOWS": drop `redirect`; reddens tests/page-reader/readers.test.js "Parallel: one tools/call for the whole page".
      redirect: 'error',
      signal,
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(key && { authorization: `Bearer ${key}` }) },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    });
    if (!response.ok) {
      response.body?.cancel().catch(() => {});
      if (limits.includes(response.status)) { throw tooMany(); }
      // Without a key a 403 is no verdict on one.
      throw fail(response.status === 401 || (response.status === 403 && key) ? 'the key was refused' : `the service answered ${response.status}`);
    }
    const { result, error } = await messageOf(response);
    if (!result) { throw LIMIT_WORDS.test(String(error?.message)) ? tooMany() : fail('no usable answer'); }
    const said = String(result.content?.[0]?.text ?? '');
    const data = result.structuredContent ?? (result.isError ? undefined : JSON.parse(said));
    const isError = result.isError === true;
    const words = `${said} ${data?.error?.message ?? ''}`;
    if (isError && LIMIT_WORDS.test(words)) { throw tooMany(); }
    return { isError, words, data };
  } catch (error) {
    // What fetch or a parser throws can quote a header, so the key, or the body.
    // Named mutant "RAWFETCHERROR": `throw error;`; reddens tests/page-reader/readers.test.js "what fetch throws is not passed on: it may quote the key".
    throw error.why ? error : fail('no usable answer');
  }
}

const READERS = Object.freeze({
  parallel: Object.freeze({
    name: 'Parallel',
    keyVar: 'PARALLEL_API_KEY',
    async read(url, options = {}) {
      // Without full_content the service returns excerpts only.
      const { isError, data } = await call('https://search.parallel.ai/mcp', 'web_fetch',
        { urls: [url], full_content: true }, { ...options, limits: [429] });
      const text = data?.results?.[0]?.full_content;
      if (!isError && typeof text === 'string') { return { text }; }
      const problem = data?.errors?.[0];
      throw problem ? notPage(problem.http_status_code) : fail('no usable answer');
    },
  }),
  firecrawl: Object.freeze({
    name: 'Firecrawl',
    keyVar: 'FIRECRAWL_API_KEY',
    async read(url, options = {}) {
      const { isError, words, data } = await call('https://mcp.firecrawl.dev/v2/mcp', 'firecrawl_scrape', {
        url, objective: 'Read this public page', formats: ['markdown'], domainTools: false,
        // Always: an address whose fetch failed can be a long PDF, and each page costs a credit (measured: no change for a web page).
        parsers: ['pdf'], pdfOptions: { maxPages: MAX_PDF_PAGES },
      }, { ...options, limits: [402, 429] });
      if (isError) {
        throw fail(/invalid or revoked/i.test(words) ? 'the key was refused' : 'could not read the page');
      }
      const { statusCode, numPages, totalPages } = data?.metadata ?? {};
      // The site's own "not found" page arrives as a normal answer.
      // Named mutant "GONEPAGEREAD": drop this line; reddens tests/page-reader/readers.test.js "firecrawl: a page that does not exist".
      if (statusCode >= 400) { throw notPage(statusCode); }
      if (typeof data?.markdown !== 'string') { throw fail('no usable answer'); }
      const cut = Number.isInteger(numPages) && Number.isInteger(totalPages) && totalPages > numPages;
      return { text: data.markdown, ...(cut && { cut: true, pages: { read: numPages, total: totalPages } }) };
    },
  }),
});

/** Which readers to try, and in what order. Any other setting means none. */
function orderFor(setting, pdf) {
  if (setting === 'auto') { return pdf ? ['firecrawl', 'parallel'] : ['parallel', 'firecrawl']; }
  return Object.hasOwn(READERS, setting) ? [setting] : [];
}

module.exports = { READERS, orderFor };
