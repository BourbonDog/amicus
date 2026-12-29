/**
 * @module page-reader/hooks
 * An outside reader behind the engine's own `webfetch` (issue 377). The before hook opens the page itself; when that fails or gives
 * a PDF it asks a reader. Either way webfetch gets a copy on 127.0.0.1, so the engine still converts, shortens and stores the text.
 * It runs inside the engine (Bun) and must write nothing to stdout or stderr.
 */
'use strict';

const http = require('node:http');
const { randomUUID } = require('node:crypto');

const MAX_PAGE = 5 * 1024 * 1024;
/** Redirects, as many as Bun's own fetch follows (1.4.4, measured in the engine: a chain of 126 opens, one of 127 does not). */
const MAX_HOPS = 126;
/** The time limit is for the headers, as in the engine. A body ends after this long without a byte, or this long in all. */
const BODY_IDLE_MS = 15000;
const BODY_MS = 120000;
const MAX_RESCUES = 8;
const THIN = 200;
/** What the engine passes on of a long result; a text that replaces its result has to be cut here. */
const MAX_TEXT = 50 * 1024;
/** A copy whose call never ended (a stopped seat) goes after this. */
const HOLD_MS = 5 * 60 * 1000;
const LIMIT_REACHED = `the limit of ${MAX_RESCUES} pages for one seat was reached`;

// As the engine's webfetch asks (opencode-ai 1.19.6), or a site could answer it and this differently.
const AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';
const ACCEPT = Object.freeze({
  markdown: 'text/markdown;q=1.0, text/x-markdown;q=0.9, text/plain;q=0.8, text/html;q=0.7, */*;q=0.1',
  text: 'text/plain;q=1.0, text/markdown;q=0.9, text/html;q=0.8, */*;q=0.1',
  html: 'text/html;q=1.0, application/xhtml+xml;q=0.9, text/plain;q=0.8, text/markdown;q=0.7, */*;q=0.1',
});

const mediaOf = type => type.split(';')[0].trim().toLowerCase();

/** A PDF starts with `%PDF-`. Other bytes may come first, but in a text or a picture those letters are only a mention. */
function isPdf(body, type) {
  const head = body.subarray(0, 1024).toString('latin1');
  // Named mutant "PDFMENTIONED": `true` for the test of the type; reddens tests/page-reader/hooks.test.js "a web page about it".
  return /^(?:\xef\xbb\xbf)?\s*%PDF-/.test(head) || (/^$|pdf|octet-stream|download/.test(mediaOf(type)) && head.includes('%PDF-'));
}

const drop = response => { response.body?.cancel().catch(() => {}); };

/** Where a redirect leads. A site may write its Location in raw UTF-8, which a header gives byte by byte. */
function nextAddress(location, from) {
  let text = location;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(location, 'latin1')); } catch { /* it was not UTF-8 */ }
  const next = new URL(text, from);
  // Named mutant "FILEREDIRECT": drop this line; reddens tests/page-reader/hooks.test.js "to a file on this machine, or in a circle: never opened".
  if (!/^https?:$/.test(next.protocol)) { throw new Error('not a web address'); } // Bun's fetch opens file: too
  // A sign-in stays with its own site, as in fetch.
  const { origin, username, password } = new URL(from);
  if (next.origin === origin && !next.username && !next.password) { Object.assign(next, { username, password }); }
  return next.href;
}

/**
 * The page as webfetch would get it, but for a body that stalls: that ends, where webfetch would wait for ever.
 * @returns {Promise<{url: string, asked: Set<string>, type?: string, body?: Buffer, why?: string, status?: number, pdf?: boolean}>}
 *   `why`, in the engine's own words, when there is nothing webfetch can use; `asked`: every address of the redirects
 */
async function openPage({ url, format, timeout }, fetchFn) {
  const page = { url, asked: new Set([url]) };
  const headersMs = Math.min(timeout ?? 30, 120) * 1000;
  if (!(headersMs >= 0)) { throw new Error('not a time limit'); }
  const controller = new AbortController();
  const { signal } = controller;
  let timer;
  const endIn = ms => { clearTimeout(timer); timer = setTimeout(() => controller.abort(), ms); };
  endIn(headersMs);
  // Redirects are followed here: fetch does not say where one led when that host cannot be reached.
  const ask = async (agent) => {
    let address = url;
    for (let hop = 0; hop <= MAX_HOPS; hop += 1) {
      page.asked.add(address);
      const response = await fetchFn(address, { signal, redirect: 'manual',
        headers: { 'user-agent': agent, accept: ACCEPT[format] ?? ACCEPT.markdown, 'accept-language': 'en-US,en;q=0.9' } });
      const location = [301, 302, 303, 307, 308].includes(response.status) && response.headers.get('location');
      if (!location) { return response; }
      drop(response);
      address = nextAddress(location, address);
    }
    throw new Error('too many redirects');
  };
  try {
    let response = await ask(AGENT);
    if (response.status === 403 && response.headers.get('cf-mitigated') === 'challenge') {
      drop(response);
      response = await ask('opencode');
    }
    page.status = response.status;
    if (!response.ok) {
      drop(response);
      page.why = `StatusCode: non 2xx status code (${response.status} GET ${url})`;
    } else {
      const chunks = [];
      let size = 0;
      const end = Date.now() + BODY_MS;
      // Named mutant "BODYINHEADERTIME": drop both calls; reddens tests/page-reader/hooks.test.js "a slow page that keeps arriving opens, past the limit for the headers".
      endIn(BODY_IDLE_MS);
      for await (const chunk of response.body || []) {
        chunks.push(chunk);
        size += chunk.length;
        if (size > MAX_PAGE) { break; }
        endIn(Math.min(BODY_IDLE_MS, end - Date.now()));
      }
      page.body = Buffer.concat(chunks);
      page.type = (response.headers.get('content-type') || '').replace(/[^\x20-\x7e]/g, ''); // anything else would break the copy's header
      page.pdf = isPdf(page.body, page.type);
      if (size > MAX_PAGE) { page.why = 'Response too large (exceeds 5MB limit)'; }
      else if (page.pdf) { page.why = `The page is a PDF, which webfetch cannot read (GET ${url})`; }
    }
  } catch {
    page.why = signal.aborted ? 'Request timed out' : page.status ? `Decode error (${page.status} GET ${url})` : `Transport error (GET ${url})`;
  } finally {
    clearTimeout(timer);
  }
  page.pdf = Boolean(page.pdf || (page.why && /\.pdf$/i.test(new URL(url).pathname)));
  return page;
}

/** Offers `handler` on 127.0.0.1. @returns {Promise<string>} its address, once a request from here was seen to reach it */
async function listenHere(handler) {
  const server = http.createServer(handler);
  await new Promise((resolve, reject) => {
    server.on('error', reject); // stays: an error nobody hears would end the engine
    server.listen(0, '127.0.0.1', resolve);
  });
  server.unref();
  const base = `http://127.0.0.1:${server.address().port}`;
  // A proxy that takes local addresses too would make webfetch fail, with this address in the error the model sees.
  // Named mutant "COPYUNSEEN": drop the look; reddens tests/page-reader/hooks.test.js "a proxy answers for the copy: webfetch is left alone".
  const answer = await fetch(base, { signal: AbortSignal.timeout(5000) }).catch(() => null);
  if (answer?.status !== 410) { server.close(); throw new Error('the copy cannot be reached'); }
  return base;
}

/**
 * The hooks for one engine plugin.
 * @param {{env?: object, fetchFn?: Function, readOutside?: Function, refusalFor?: Function, listen?: Function}} [deps]
 * @returns {Promise<{'tool.execute.before': Function, 'tool.execute.after': Function}>} the after hook leaves on the call's metadata:
 *   `readBy` ('webfetch' or the reader) and `readerLimited` (the readers that refused for too many requests)
 */
async function createHooks({ env = process.env, fetchFn = fetch, readOutside = require('./read-page').readOutside,
  refusalFor = require('./address-guard').refusalFor, listen = listenHere } = {}) {
  const copies = new Map(); // the copy's address -> the page
  const used = new Map(); // session -> how often a reader was asked
  let listening;

  const serve = (request, response) => {
    const page = copies.get(`http://${request.headers.host}${request.url}`);
    // Closed each time: a kept connection that ends just as the engine reuses it would fail its fetch.
    response.writeHead(page ? 200 : 410, { connection: 'close', ...(page?.type && { 'content-type': page.type }) });
    response.end(page?.body);
  };

  /** A reader's text for a page, else `refused` (it may not be sent) or `problem`. */
  async function rescue(sessionID, { url, asked }, options) {
    // The reader is sent `url` alone, but it follows the same redirects.
    // Named mutant "REDIRECTUNCHECKED": `[url]` for `asked`; reddens tests/page-reader/hooks.test.js "through a private host to a public page that fails: not sent".
    for (const address of asked) {
      const refused = await refusalFor(address);
      if (refused) { return { refused }; }
    }
    // No await between the look and the count, or calls made at once would pass the limit.
    // Named mutant "LIMITLATE": count after readOutside; reddens tests/page-reader/hooks.test.js "also when it asks for nine at once; another seat has its own".
    const count = used.get(sessionID) || 0;
    if (count >= MAX_RESCUES) { return { problem: LIMIT_REACHED }; }
    used.set(sessionID, count + 1);
    const answer = await readOutside(url, { ...options, setting: env.AMICUS_PAGE_READER, env });
    if (answer.cut) { answer.text += `\n\n[Only the first ${answer.pages.read} of ${answer.pages.total} pages of this PDF were read.]`; }
    return answer;
  }

  /** Gives webfetch the copy. @returns {Promise<string|undefined>} the error the seat gets instead */
  async function replace(sessionID, args) {
    const { url } = args;
    if (!/^https?:\/\//.test(url) || !URL.canParse(url)) { return undefined; }
    const base = await (listening ??= listen(serve));
    const page = { ...await openPage(args, fetchFn), by: 'webfetch' };
    if (page.why) {
      if (page.status === 401 || page.status === 407) { return page.why; }
      const answer = await rescue(sessionID, page, { pdf: page.pdf });
      if (answer.refused) { return `${page.why}; not sent to a page reader: ${answer.refused}`; }
      if (answer.text === undefined) { return `${page.why}; page reader: ${answer.problem}`; }
      Object.assign(page, { by: answer.by, limited: answer.limited, body: Buffer.from(answer.text), type: 'text/markdown' });
    }
    const copy = `${base}/${randomUUID()}`;
    copies.set(copy, page);
    setTimeout(() => copies.delete(copy), HOLD_MS).unref();
    args.url = copy;
    return undefined;
  }

  /** Can the page hold more than it shows? Only one a script would fill: a short file of another type is complete. */
  const mayBeThin = ({ by, status, type }) => by === 'webfetch' && status !== 204 && /^(?:text\/html|application\/xhtml\+xml)?$/.test(mediaOf(type));

  /** A page that opened with almost no text: the reader's, when that is longer. */
  async function improve(sessionID, page, result) {
    // Named mutant "SHORTERENDSIT": `minChars: 0`; reddens tests/page-reader/hooks.test.js "a first reader with no more text than the page: the second one is asked".
    const answer = await rescue(sessionID, page, { minChars: result.output.trim().length + 1 });
    if (answer.limited) { result.metadata.readerLimited = answer.limited; }
    if (answer.text === undefined) { return; }
    // Named mutant "LONGTEXTWHOLE": `false` for the test; reddens tests/page-reader/hooks.test.js "a very long text from the reader is cut".
    const long = answer.text.length > MAX_TEXT;
    result.output = long ? `${answer.text.slice(0, MAX_TEXT).toWellFormed()}\n\n[Only the first ${MAX_TEXT} characters of this page were kept.]` : answer.text;
    result.title = `${page.url} (text/markdown)`;
    Object.assign(result.metadata, { readBy: answer.by, ...(long && { truncated: true }) });
  }

  return {
    'tool.execute.before': async (call, { args }) => {
      if (call.tool !== 'webfetch') { return; }
      let error;
      // Named mutant "BUGTHROWN": let it through; reddens tests/page-reader/hooks.test.js "the copy cannot be offered".
      try { error = await replace(call.sessionID, args); } catch { return; } // the engine's own webfetch runs, as without this plugin
      if (error) { throw new Error(error); }
    },
    'tool.execute.after': async (call, result) => {
      const copy = call.args?.url;
      const page = call.tool === 'webfetch' && copies.get(copy);
      if (!page) { return; }
      copies.delete(copy);
      try {
        // Named mutant "COPYSHOWN": drop this loop; reddens tests/page-reader/hooks.test.js "the copy's address is in neither the title nor the text, whatever the real one holds".
        for (const field of ['title', 'output']) { result[field] = result[field].replaceAll(copy, () => page.url); }
        result.metadata = { ...result.metadata, readBy: page.by, ...(page.limited && { readerLimited: page.limited }) };
        const thin = !result.attachments?.length && !result.metadata.truncated && result.output.trim().length < THIN;
        if (thin && mayBeThin(page)) { await improve(call.sessionID, page, result); }
      } catch { /* the page as webfetch read it */ }
    },
  };
}

module.exports = { createHooks };
