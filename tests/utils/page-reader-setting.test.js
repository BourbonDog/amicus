'use strict';

/** Issue 377: the `pageReader` setting (src/utils/page-reader-setting.js), pure: no file is read here. */
const { resolvePageReader } = require('../../src/utils/page-reader-setting');

const BAD = 'pageReader in the amicus config must be "auto", "parallel", "firecrawl" or "off"';
const on = (setting) => ({ setting, problem: null });
const ask = (config, webSearchService = 'parallel', problem = null) => resolvePageReader({ config, problem, webSearchService });

test.each([
  ['no config file', null, 'parallel', on('auto')],
  ['nothing set, search on Exa', {}, 'exa', on('auto')],
  ['nothing set, search off or an all-local council', {}, null, on(null)],
  ['webSearch off, pageReader unset', { webSearch: 'off' }, null, on(null)],
  ['auto wins over search off', { pageReader: 'auto' }, null, on('auto')],
  ['parallel wins over search off', { pageReader: 'parallel' }, null, on('parallel')],
  ['firecrawl wins over search off', { pageReader: 'firecrawl' }, null, on('firecrawl')],
  ['off', { pageReader: 'off' }, 'parallel', on(null)],
  ['false', { pageReader: false }, 'parallel', on(null)],
  ['any letter case of key and value, trimmed', { PAGEREADER: ' FireCrawl ' }, null, on('firecrawl')],
  ['the exact key decides', { pagereader: 'auto', pageReader: 'off' }, 'parallel', on(null)],
])('%s', (_label, config, service, expected) => {
  expect(ask(config, service)).toEqual(expected);
});

// Named mutant "READERBADDEFAULTS" (page-reader-setting.js): fall back to 'auto' for a value it does not know.
test.each(['tavily', '', true, null, 1, ['auto']])('a value it does not know (%j) is off, with a problem', (value) => {
  expect(ask({ pageReader: value })).toEqual({ setting: null, problem: BAD });
});

// The web search notice already says this problem: a second line for the same cause is not printed.
test('a config that cannot be trusted is off, with no problem of its own', () => {
  expect(ask(null, 'parallel', 'the amicus config could not be read')).toEqual(on(null));
});
