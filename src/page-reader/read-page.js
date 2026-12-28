/**
 * @module page-reader/read-page
 * A page's text from an outside reader (issue 377): the address guard, then one reader after the other.
 */
'use strict';

const { refusalFor, sendable } = require('./address-guard');
const { READERS, orderFor } = require('./readers');

const TIMEOUT_MS = 20000;
/** A page that failed has no text of its own to compare with: less than this is an error page or a notice, not the page. */
const MIN_CHARS = 200;

/**
 * @param {string} url
 * @param {{pdf?: boolean, setting?: 'auto'|'parallel'|'firecrawl', env?: object, signal?: AbortSignal, fetchFn?: Function,
 *   lookup?: Function, minChars?: number}} [options] `minChars` 0: any text that is not blank, for a caller that compares lengths itself
 * @returns {Promise<{text: string, by: string, cut?: true, pages?: {read: number, total: number}, limited?: string[]}
 *   |{problem: string, limited?: string[]}>} never rejects; `problem` holds fixed words and numbers only; `limited` names
 *   the readers that refused for too many requests
 */
async function readOutside(url, { pdf = false, setting, env = process.env, signal, fetchFn, lookup, minChars = MIN_CHARS } = {}) {
  try {
    if (signal?.aborted) { return { problem: 'the call was stopped' }; }
    const refusal = await refusalFor(url, { lookup });
    if (refusal) { return { problem: refusal }; }
    const address = sendable(url).href; // as the guard read it
    const problems = [];
    const limited = [];
    for (const id of orderFor(setting, pdf)) {
      if (signal?.aborted) { return { problem: 'the call was stopped' }; }
      const { name, keyVar, read } = READERS[id];
      const timeout = AbortSignal.timeout(TIMEOUT_MS);
      try {
        const answer = await read(address, {
          fetchFn, key: String(env[keyVar] ?? '').trim() || undefined,
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        });
        const text = answer.text.trim();
        // Named mutant "THINPASSES": drop `|| text.length < minChars`; reddens tests/page-reader/read-page.test.js "under 200 characters is not the page".
        if (!text || text.length < minChars) { problems.push(`${name}: too little text`); continue; }
        return { ...answer, text, by: id, ...(limited.length && { limited }) };
      } catch (error) {
        if (signal?.aborted) { return { problem: 'the call was stopped' }; }
        if (error.limited) { limited.push(id); }
        problems.push(`${name}: ${timeout.aborted ? 'timed out' : error.why || 'no usable answer'}`);
      }
    }
    return { problem: problems.join('; ') || 'no page reader is set', ...(limited.length && { limited }) };
  } catch {
    return { problem: 'no usable answer' };
  }
}

module.exports = { readOutside };
