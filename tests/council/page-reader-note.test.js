// tests/council/page-reader-note.test.js
'use strict';
const fs = require('fs');
const path = require('path');
// Issue 377: the one note of a run about its page reader. Mutants: src/council/page-reader-note.js names its own.
// The whole path is in sources-end-to-end.test.js.
const { pageReaderNote } = require('../../src/council/page-reader-note');
const { makeDegrade, formatDegrade, DEGRADE_CHANNELS } = require('../../src/utils/degrade');

const KEY = 'Zq9FAKEreaderKEY00112233';
const page = (by, status = 'opened') => ({ url: 'https://a.org/private', status, ...(by && { by }) });
const row = (pages, readerLimited) => ({ seat: 's', searches: { ok: 0, failed: 0 }, pages, cited: [], ...(readerLimited && { readerLimited }) });
const run = (...sources) => ({ sources, seatTools: ['webfetch'], webSearch: { service: 'parallel', pageReader: 'auto' } });
const line = (o, env = {}) => formatDegrade(makeDegrade(pageReaderNote(o, env)));
const FC_ADVICE = '`amicus key firecrawl <key>`, with a key from https://www.firecrawl.dev/app/api-keys';

test('both channels are registered, and both records are information', () => {
  for (const o of [run(row([page('parallel')])), run(row([page()]))]) {
    const note = makeDegrade(pageReaderNote(o, {}));
    expect(note.kind).toBe('info');
    expect(DEGRADE_CHANNELS.has(note.channel)).toBe(true);
  }
});
test('pages read, by service, over all seats', () => {
  const o = run(row([page('parallel'), page('webfetch'), page('firecrawl')]), null, row([page('parallel'), page(undefined, 'failed')]));
  expect(line(o)).toBe('Note: 3 pages were read through an outside page reader (Parallel 2, Firecrawl 1) — '
    + 'they failed, came back nearly empty or are PDFs. The seats got the reader\'s text.\n');
  expect(line(run(row([page('firecrawl')])))).toMatch(/^Note: 1 page was read through an outside page reader \(Firecrawl 1\) — it /);
  expect(pageReaderNote(o, {}).data).toEqual({ read: { parallel: 2, firecrawl: 1 } });
});
test('a refusal without a key: who, how often, how to add one', () => {
  expect(line(run(row([page('webfetch')], { firecrawl: 2 })))).toBe('Note: Firecrawl refused 2 page reader calls for too many requests — '
    + 'Firecrawl takes only so many without a key, and a Firecrawl key of your own raises the limit. Some pages may not have been read. '
    + `Try: ${FC_ADVICE}.\n`);
});
test('pages read and both readers refused', () => {
  const o = run(row([page('parallel')], { firecrawl: 1, parallel: 1 }), row([page('webfetch')], { firecrawl: 1 }));
  expect(line(o)).toBe('Note: 1 page was read through an outside page reader (Parallel 1); Parallel refused 1 page reader call for too many requests; '
    + 'Firecrawl refused 2 page reader calls for too many requests — Parallel takes only so many without a key, and a Parallel key of your own raises the limit; '
    + 'Firecrawl takes only so many without a key, and a Firecrawl key of your own raises the limit. The seats got the reader\'s text; some pages may not have been read. '
    + `Try: \`amicus key parallel <key>\`, with a key from platform.parallel.ai; ${FC_ADVICE}.\n`);
  expect(pageReaderNote(o, {}).data).toEqual({ read: { parallel: 1 }, limited: { parallel: 1, firecrawl: 2 } });
});
test('with a key: the account\'s limit, no advice for that service, nothing of the key', () => {
  const env = { FIRECRAWL_API_KEY: KEY };
  const note = pageReaderNote(run(row([], { firecrawl: 1, parallel: 1 })), env);
  expect(note.why).toBe('Parallel takes only so many without a key, and a Parallel key of your own raises the limit; '
    + 'the Firecrawl account your key belongs to reached its limit');
  expect(note.remedy).toBe('`amicus key parallel <key>`, with a key from platform.parallel.ai');
  expect(JSON.stringify(note)).not.toMatch(/Zq9|2233|private/);
  expect(pageReaderNote(run(row([], { firecrawl: 1 })), env)).not.toHaveProperty('remedy');
});
test('a local provider named firecrawl: the setup window; one holding the variable: no command', () => {
  const config = path.join(process.env.AMICUS_CONFIG_DIR, 'config.json'); // the suite's scratch folder
  const lab = { type: 'openai-compatible', baseURL: 'http://127.0.0.1:1/v1', flavor: 'vllm' };
  const withProviders = (providers) => { fs.writeFileSync(config, JSON.stringify({ providers })); return pageReaderNote(run(row([], { firecrawl: 1 })), {}); };
  try {
    expect(withProviders({ firecrawl: { ...lab, apiKeyEnv: 'LAB_API_KEY' } }).remedy)
      .toBe('`amicus setup`, under "Web search and page reader (optional)", with a key from https://www.firecrawl.dev/app/api-keys');
    expect(withProviders({ lab: { ...lab, apiKeyEnv: 'Firecrawl_Api_Key' } })).not.toHaveProperty('remedy');
  } finally { fs.rmSync(config); }
});
test('pages opened and not one marked: the page reader did not run', () => {
  expect(line(run(row([page()]), row([page(undefined, 'failed')])))).toBe('Note: The page reader did not run — '
    + 'the engine did not load amicus\'s page reader plugin, or it could not start. Known causes: an OpenCode config folder is not prepared '
    + '(see "Engine prepared" and "Page reader" in `amicus doctor`), or OPENCODE_PURE is set, which turns plugins off. '
    + 'Pages that failed or came back empty were not read another way.\n');
  expect(pageReaderNote(run(row([page()])), {}).channel).toBe('page-reader-not-loaded');
  expect(pageReaderNote(run(row([page(), page('webfetch')])), {})).toBeNull();
});
// Issue 377, branch review M1: the case where the reader was needed most.
// Named mutant "NOTLOADEDOPENEDONLY": count opened pages only; reddens this.
test('every page failed and none shows that the reader was asked: it did not run', () => {
  const lost = (more) => ({ url: 'https://a.org/x', status: 'failed', ...more });
  for (const pages of [[lost()], [lost({ code: 404 })], [lost({ code: 401 }), lost({ code: 503 })]]) {
    expect(pageReaderNote(run(row(pages)), {}).channel).toBe('page-reader-not-loaded');
  }
  // A page behind a sign-in is never sent, so it says nothing; one tried page says that the reader ran.
  for (const pages of [[lost({ code: 401 })], [lost({ code: 407 })], [lost({ code: 404 }), lost({ code: 404, tried: true })], [lost({ code: 404 }), page('webfetch')]]) {
    expect(pageReaderNote(run(row(pages)), {})).toBeNull();
  }
  expect(pageReaderNote({ ...run(row([lost({ code: 404 })])), webSearch: { service: 'parallel', pageReader: null } }, {})).toBeNull();
});
test('no note: no page asked for, no record, the reader off, seats without webfetch, --agent', () => {
  for (const sources of [undefined, [], [null], [row([])]]) { expect(pageReaderNote({ ...run(), sources }, {})).toBeNull(); }
  const off = { sources: [row([page()])], seatTools: ['webfetch'] };
  expect(pageReaderNote({ ...off, webSearch: { service: 'parallel', pageReader: null } }, {})).toBeNull();
  expect(pageReaderNote({ ...off, agent: 'Build', seatTools: [], webSearch: null }, {})).toBeNull();
  expect(pageReaderNote({ ...off, seatTools: ['websearch'], webSearch: { pageReader: 'auto' } }, {})).toBeNull();
});
// A refusal is the plugin's own word, so it ran.
test('a refusal and no marked page is not "did not run"', () => {
  expect(pageReaderNote(run(row([page()], { parallel: 1 })), {}).channel).toBe('page-reader');
});
