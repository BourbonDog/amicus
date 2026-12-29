// tests/council/search-limited-note.test.js
'use strict';
const fs = require('fs');
const path = require('path');
// Issue 377: the one note of a run whose searches were refused for too many requests. Mutants: src/council/
// search-limited-note.js names its own. The whole path is in sources-end-to-end.test.js.
const { searchLimitedNote } = require('../../src/council/search-limited-note');
const { makeDegrade, formatDegrade, DEGRADE_CHANNELS } = require('../../src/utils/degrade');

const KEY = 'Zq9FAKEparallelKEY00112233';
const row = (limited) => ({ seat: 's', searches: { ok: 1, failed: 5, ...(limited && { limited }) }, pages: [], cited: [{ url: 'https://a.org/private', seen: 'none' }] });
const run = (service, ...sources) => ({ sources, seatTools: ['webfetch', 'websearch'], webSearch: { service } });
const line = (o, env = {}) => formatDegrade(makeDegrade(searchLimitedNote(o, env)));

test('the channel is registered, and the record is information', () => {
  expect(DEGRADE_CHANNELS.has('web-search-limited')).toBe(true);
  expect(makeDegrade(searchLimitedNote(run('exa', row(1)), {}))).toMatchObject({ kind: 'info', channel: 'web-search-limited' });
});
test('no refused search, no row, or no record at all: no note', () => {
  for (const sources of [undefined, [], [null], [row(), null]]) { expect(searchLimitedNote({ ...run('parallel'), sources }, {})).toBeNull(); }
});
test('Parallel without a key: the count over all seats, the reason, the command', () => {
  expect(line(run('parallel', row(2), null, row(), row(3)))).toBe('Note: 5 web searches were refused for too many requests — Parallel takes only so many without a key, '
    + 'and a Parallel key of your own raises the limit. The seats worked without those results. Try: `amicus key parallel <key>`, with a key from platform.parallel.ai.\n');
  for (const blank of ['', '  ']) {
    expect(line(run('parallel', row(1)), { PARALLEL_API_KEY: blank })).toMatch(/^Note: 1 web search was refused .* without a key.*amicus key parallel/);
  }
});
test('Parallel with a key: the account\'s limit, no command, nothing of the key', () => {
  const note = searchLimitedNote(run('parallel', row(2)), { PARALLEL_API_KEY: KEY });
  expect(line(run('parallel', row(2)), { PARALLEL_API_KEY: KEY })).toBe('Note: 2 web searches were refused for too many requests — '
    + 'the Parallel account your key belongs to reached its limit. The seats worked without those results.\n');
  expect(JSON.stringify(note)).not.toMatch(/Zq9|2233|private/);
});
// The engine did not get that key as a search key, and `amicus key parallel <key>` is refused while the provider holds the name.
const withProviders = (providers, fn) => {
  const config = path.join(process.env.AMICUS_CONFIG_DIR, 'config.json'); // the suite's scratch folder
  fs.writeFileSync(config, JSON.stringify({ providers }));
  try { fn(); } finally { fs.rmSync(config); }
};
test('a local provider\'s key under the name is no Parallel key: the reason of a run without one, and no command', () => {
  withProviders({ lab: { apiKeyEnv: 'Parallel_Api_Key' } }, () => {
    expect(line(run('parallel', row(2)), { PARALLEL_API_KEY: KEY })).toBe('Note: 2 web searches were refused for too many requests — Parallel takes only so many '
      + 'without a key, and a Parallel key of your own raises the limit. The seats worked without those results.\n');
  });
});
// `amicus key parallel <key>` would save the search key as that provider's own.
test('a local provider named parallel, with its key elsewhere: the setup window, not the command', () => {
  const parallel = { type: 'openai-compatible', baseURL: 'http://127.0.0.1:1/v1', flavor: 'vllm', apiKeyEnv: 'LAB_API_KEY' };
  withProviders({ parallel }, () => {
    expect(line(run('parallel', row(2)))).toMatch(/ Try: `amicus setup`, under "Web search and page reader \(optional\)", with a key from platform\.parallel\.ai\.\n$/);
    expect(line(run('parallel', row(2)), { PARALLEL_API_KEY: KEY })).not.toMatch(/Try:/);
  });
});
test.each([['exa', 'Exa'], [null, 'the search service']])('service %p: the count and the reason, no key advice', (service, name) => {
  expect(line(run(service, row(2)))).toBe(`Note: 2 web searches were refused for too many requests — ${name} takes only so many. The seats worked without those results.\n`);
});
test('under --agent the run has no service: the setting is not read afresh', () => {
  const note = searchLimitedNote({ agent: 'Build', seatTools: [], webSearch: null, sources: [row(1)] }, {});
  expect(note).not.toHaveProperty('remedy');
  expect(note.data).toEqual({ limited: 1 });
});
