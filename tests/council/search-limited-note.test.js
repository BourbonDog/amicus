// tests/council/search-limited-note.test.js
'use strict';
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
  expect(line(run('parallel', row(1)), { PARALLEL_API_KEY: '' })).toMatch(/^Note: 1 web search was refused .*amicus key parallel/);
});
test('Parallel with a key: the account\'s limit, no command, nothing of the key', () => {
  const note = searchLimitedNote(run('parallel', row(2)), { PARALLEL_API_KEY: KEY });
  expect(line(run('parallel', row(2)), { PARALLEL_API_KEY: KEY })).toBe('Note: 2 web searches were refused for too many requests — '
    + 'the Parallel account your key belongs to reached its limit. The seats worked without those results.\n');
  expect(JSON.stringify(note)).not.toMatch(/Zq9|2233|private/);
});
test.each([['exa', 'Exa'], [null, 'the search service']])('service %p: the count and the reason, no key advice', (service, name) => {
  expect(line(run(service, row(2)))).toBe(`Note: 2 web searches were refused for too many requests — ${name} answered with the code 429. The seats worked without those results.\n`);
});
test('under --agent the run has no service: the setting is not read afresh', () => {
  const note = searchLimitedNote({ agent: 'Build', seatTools: [], webSearch: null, sources: [row(1)] }, {});
  expect(note).not.toHaveProperty('remedy');
  expect(note.data).toEqual({ limited: 1 });
});
