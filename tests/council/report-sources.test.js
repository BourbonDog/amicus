// tests/council/report-sources.test.js
'use strict';
// Issue 379: "Sources each seat opened" in both report formats, from verdict.sources.
// Mutants: src/council/report-sources.js names its own.
const { tally } = require('../../src/council/tally');
const { buildVerdict } = require('../../src/council/verdict');
const { buildReport, toModel } = require('../../src/council/report');
const { renderMd } = require('../../src/council/report-md');
const { renderHtml } = require('../../src/council/report-html');
const { SOURCES_NOTE } = require('../../src/council/source-lines');
const { uncheckedInput } = require('./fixtures/unchecked-input');

const HEADING = 'Sources each seat opened';
const row = (seat, over = {}) => ({ seat, searches: { ok: 0, failed: 0 }, pages: [], cited: [], ...over });
const full = () => row('gemini', {
  searches: { ok: 2, failed: 0 },
  pages: [{ url: 'https://a.org/x', status: 'opened', chars: 120 }, { url: 'https://a.org/gone', status: 'failed', code: 404 }],
  cited: [{ url: 'https://a.org/x', seen: 'opened' }, { url: 'https://b.org/y', seen: 'none' }],
});
const verdict = (sources) => ({ ...buildVerdict(tally(uncheckedInput()), []), ...(sources !== undefined && { sources }) });
const md = (sources) => buildReport({ verdict: verdict(sources) }, { format: 'md' });
const html = (sources) => buildReport({ verdict: verdict(sources) }, { format: 'html' });

describe('markdown', () => {
  test('directly before Cost: the note, the seat with its headline, then the lists without the weak one', () => {
    const out = md([full(), row('gpt')]);
    expect(out.slice(out.indexOf(`## ${HEADING}`), out.indexOf('## Cost'))).toBe([
      `## ${HEADING}`, '', SOURCES_NOTE, '',
      '**gemini**: 2 searches, 1 page opened, 1 could not be opened; cites 2 addresses: 1 opened, 1 not seen', '',
      '- Opened:', '  - `https://a.org/x` (nearly empty, 120 characters, cited)',
      '- Could not be opened:', '  - `https://a.org/gone` (404)',
      '- Cited, with no record that the seat saw it:', '  - `https://b.org/y`', '',
      '**gpt**: no searches, no pages opened; cites no addresses', '', '',
    ].join('\n'));
    expect(out).not.toContain('little or nothing readable');
  });
  test('a backtick in an address cannot end its code span', () => {
    const out = md([row('gemini', { pages: [{ url: 'https://a.org/`x`', status: 'opened' }] })]);
    expect(out).toContain('  - `https://a.org/%60x%60`\n');
  });
});

describe('html', () => {
  test('directly before Cost, each seat\'s lists in a details element, no links', () => {
    const out = html([full(), row('gpt')]);
    const section = out.slice(out.indexOf(`<h2>${HEADING}</h2>`), out.indexOf('<h2>Cost</h2>'));
    expect(section).toContain('<strong>gemini</strong>: 2 searches, 1 page opened');
    expect(section).toContain('<strong>gpt</strong>: no searches');
    expect(section.match(/<details>/g)).toHaveLength(1);
    expect(section).toContain('<li>https://a.org/gone (404)</li>');
    expect(section).toContain('seat\'s own web calls');
    expect(section).not.toMatch(/<a |href=|little or nothing readable/);
  });
  test('markup in an address and a seat name is escaped', () => {
    const out = html([row('<b>s', { cited: [{ url: 'https://a.org/?q=<script>&r=1', seen: 'none' }] })]);
    expect(out).toContain('<li>https://a.org/?q=&lt;script&gt;&amp;r=1</li>');
    expect(out).toContain('<strong>&lt;b&gt;s</strong>');
    expect(out).not.toContain('<script>');
  });
});

describe('no section', () => {
  const cases = {
    'no sources key': undefined,
    'not an array': 'gemini',
    'an empty array': [],
    'only malformed rows': [null, {}, 'x', row(undefined), row('g', { cited: [{ url: 'https://a.org/', seen: 'bogus' }] })],
  };
  test.each(Object.entries(cases))('%s: both formats are the report without it', (_name, sources) => {
    expect(md(sources)).toBe(md(undefined));
    expect(html(sources)).toBe(html(undefined));
    expect('sources' in toModel(verdict(sources))).toBe(false);
  });
  test('a malformed row is dropped, the good one stays, and both formats say one was not read', () => {
    const rows = [{ seat: 'bad' }, full()];
    expect(toModel(verdict(rows)).sources.map(r => r.seat)).toEqual(['gemini']);
    const words = '1 seat record in verdict.json could not be read and is not shown.';
    expect(md(rows)).toContain(`\n${words}\n\n## Cost`);
    expect(html(rows)).toContain(`<p>${words}</p>\n<h2>Cost</h2>`);
  });
  test('two unread rows, a seatless one among them; none unread says nothing', () => {
    expect(md([full(), null, row(undefined)])).toContain('2 seat records in verdict.json could not be read and are not shown.');
    expect(md([full()]) + html([full()])).not.toContain('could not be read');
  });
  test('a hand-built model has no sources key', () => {
    const { sources: _sources, ...model } = toModel(verdict([full()]));
    expect(renderMd(model)).not.toContain(HEADING);
    expect(renderHtml(model)).not.toContain(HEADING);
  });
});
