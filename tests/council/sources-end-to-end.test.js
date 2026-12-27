// tests/council/sources-end-to-end.test.js
'use strict';
// Issue 379, the whole path: the engine's own tool parts (shapes measured on 1.19.6), through the conversation mirror and
// the leg record, to what the judges and the chair read and what both reports print. Each layer has its own suite; this
// one fails when two layers stop fitting together.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createMirrorState, mirrorMessages } = require('../../src/sidecar/conversation-mirror');
const { legSources } = require('../../src/utils/leg-sources');
const { legRiders } = require('../../src/utils/leg-riders');
const { runCouncil } = require('../../src/council/run');
const { buildReport } = require('../../src/council/report');
const { review, mkLeg, okWave, scriptedLaunchers, happyScript, baseOptions } = require('./helpers/fake-launchers');

const BRIEFING = 'Check the claim at https://given.org/start';
const opened = (url, over = {}) => ({ tool: 'webfetch', state: { status: 'completed', input: { url, format: 'markdown' },
  output: 'word '.repeat(300), title: `${url} (text/html)`, metadata: { truncated: false }, ...over } });
const PARTS = [
  { tool: 'websearch', state: { status: 'completed', input: { query: 'q' }, title: 'Parallel Web Search: q', metadata: { provider: 'parallel', truncated: false },
    output: JSON.stringify({ search_id: 's', results: [{ url: 'https://found.org/hit', title: 't', excerpts: ['See [x](https://found.org/hit)\n- more'] }] }, null, 2) } },
  opened('https://www.read.org/page/'),
  opened('https://old.org/moved'), // the engine never says that this one ended at https://new.org/landed
  opened('https://api.org/v?token=sup3rs3cret&id=7'),
  opened('https://docs.org/file.pdf', { title: 'https://docs.org/file.pdf (application/pdf)', output: '%PDF-1.4 junk' }),
  { tool: 'webfetch', state: { status: 'error', input: { url: 'https://gone.org/x' }, error: 'StatusCode: non 2xx status code (404 GET https://gone.org/x)' } },
].map((p, i) => ({ id: `prt_${i}`, type: 'tool', callID: `c${i}`, ...p }));
const PROSE = 'From [the page](http://read.org/page#top), https://found.org/hit, https://new.org/landed, https://gone.org/x, '
  + 'https://given.org/start and https://api.org/v?token=sup3rs3cret&id=7.';

/** What fanout-leg.js puts on a leg, from the engine's messages. */
function riderOf(text, toolParts = PARTS) {
  const parts = [...toolParts, { id: 'prt_text', type: 'text', text }];
  const { state } = mirrorMessages([{ info: { id: 'm1', role: 'assistant', time: { completed: 1 }, finish: 'stop' }, parts }], createMirrorState());
  return legRiders({ sources: legSources({ toolCalls: state.toolCalls, text: state.output, briefing: BRIEFING }) });
}

let tmp;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sources-e2e-')); });
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

test('from the engine\'s messages to the judges, the chair, run.json and both reports', async () => {
  const text = `${PROSE}\n\n${review('gemini')}`;
  const script = { ...happyScript(),
    'abc123-s1': (opts) => okWave(opts.models.map(m => (m === 'gemini' ? { ...mkLeg(m, text), ...riderOf(text) } : mkLeg(m, review(m))))) };
  const { exitCode } = await runCouncil(baseOptions(tmp, { briefing: BRIEFING, runDir: tmp }), { launchers: scriptedLaunchers(script),
    appendRunFn: jest.fn(), statsFn: () => [], installSignalAbortFn: () => () => {} });
  expect(exitCode).toBe(0);
  const read = (f) => fs.readFileSync(path.join(tmp, f), 'utf-8');
  const verdict = JSON.parse(read('verdict.json'));

  const [row] = JSON.parse(read('run.json')).sources;
  expect(row.seat).toBe('gemini');
  expect(row.cited.map(c => c.seen)).toEqual(['opened', 'search', 'none', 'failed', 'elsewhere', 'opened']);
  expect(verdict.sources).toEqual([row]);

  const headline = '1 search, 4 pages opened, 1 could not be opened; cites 6 addresses: 2 opened, 1 could not be opened, '
    + '1 seen only in search results, 1 seen elsewhere, 1 not seen';
  const sectionOf = (doc) => doc.slice(doc.indexOf('OPENED ON THE WEB'), doc.indexOf('more than one address.', doc.indexOf('OPENED ON THE WEB')) + 2500);
  expect(sectionOf(read('bundle-stage2.md'))).toContain(`Review A: ${headline}`);
  expect(sectionOf(read('chair-packet.md'))).toContain(`gemini: ${headline}`);
  for (const doc of [sectionOf(read('bundle-stage2.md')), sectionOf(read('chair-packet.md'))]) {
    expect(doc).toContain('Could not be opened: https://gone.org/x (404, cited)');
    expect(doc).toContain('Cited, seen only in search results: https://found.org/hit');
    expect(doc).toContain('Cited, with no record that the seat saw it: https://new.org/landed');
    expect(doc).toContain('  Opened: https://www.read.org/page/');
    expect(doc).toContain('https://old.org/moved'); // so that a reader can match the two
    expect(doc).toContain('https://docs.org/file.pdf (PDF, may not have been readable)');
  }
  const md = buildReport({ verdict }, { format: 'md' });
  const html = read('report.html');
  for (const doc of [md, html]) {
    expect(doc).toContain('Sources each seat opened');
    expect(doc).toContain(headline);
    expect(doc).toContain('https://new.org/landed');
  }
  // The masked value is nowhere in what amicus wrote about sources; only the seat's own text still has it.
  for (const doc of [JSON.stringify(row), md, html, sectionOf(read('chair-packet.md'))]) { expect(doc).not.toContain('sup3rs3cret'); }
});

// Named mutant "LEGFILEUNSEEN": in leg-sources.js :: legSources, return undefined without a web call; reddens the first test here.
describe('a seat that only read a file, and cites an address the file holds', () => {
  const READ = [{ id: 'prt_r', type: 'tool', callID: 'r', tool: 'read', state: { status: 'completed', input: { filePath: 'a.md' }, output: 'see https://f.org/1', title: 'a.md', metadata: {} } }];
  const run = async (name, rider, options) => {
    const text = `Per https://f.org/1.\n\n${review('gemini')}`;
    const runDir = path.join(tmp, name);
    const script = { ...happyScript(), 'abc123-s1': (opts) => okWave(opts.models.map(m => (m === 'gemini' ? { ...mkLeg(m, text), ...rider(text) } : mkLeg(m, review(m))))),
      ...(options && { 'abc123-ch1': () => okWave([mkLeg('deepseek', 'Synthesis.\n\nANSWER: Converged')]) }) };
    const { exitCode } = await runCouncil(baseOptions(tmp, { ...options, runDir }), { launchers: scriptedLaunchers(script), appendRunFn: jest.fn(), statsFn: () => [],
      installSignalAbortFn: () => () => {} });
    expect(exitCode).toBe(0);
    return (f) => fs.readFileSync(path.join(runDir, f), 'utf-8');
  };
  const own = (text) => { const rider = riderOf(text, READ); expect(rider.sources.cited).toEqual([{ url: 'https://f.org/1', seen: 'elsewhere' }]); return rider; };

  test('with web tools offered, its row says so', async () => {
    const read = await run('task', own, { intent: 'task' });
    expect(JSON.parse(read('run.json')).sources[0].cited).toEqual([{ url: 'https://f.org/1', seen: 'elsewhere' }]);
    expect(read('chair-packet.md')).toContain('gemini: no searches, no pages opened; cites 1 address: 1 seen elsewhere');
  });
  test('with none offered, nothing in the run changes', async () => {
    const plain = await run('plain', () => ({}));
    const rich = await run('rich', own);
    for (const f of ['bundle-stage2.md', 'chair-packet.md']) { expect(rich(f)).toBe(plain(f)); }
    for (const f of ['run.json', 'verdict.json']) { expect(Object.keys(JSON.parse(rich(f)))).toEqual(Object.keys(JSON.parse(plain(f)))); }
    expect(rich('report.html')).not.toContain('Sources each seat opened');
  });
});
