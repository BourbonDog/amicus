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

// Issue 377: a page an outside reader read, as the page reader's plugin marks it. The judges' and chair's sections list
// opened pages only beside an unrecorded citation (seat-sources.test.js), in these same words.
test('a rescued page: in the record, both reports, and one note', async () => {
  const errs = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
  const rescued = [{ id: 'prt_r', type: 'tool', callID: 'r', ...opened('https://blocked.org/a', { title: 'https://blocked.org/a (text/markdown)',
    metadata: { truncated: false, readBy: 'firecrawl', why: 'the page answered 403' } }) }];
  const script = { ...happyScript(), 'abc123-s1': (opts) => okWave(opts.models.map(m => ({ ...mkLeg(m, review(m)), ...riderOf(review(m), rescued) }))),
    'abc123-ch1': () => okWave([mkLeg('deepseek', 'Synthesis.\n\nANSWER: Converged')]) };
  const runDir = path.join(tmp, 'rescued');
  const { exitCode } = await runCouncil(baseOptions(tmp, { intent: 'task', runDir }), { launchers: scriptedLaunchers(script), appendRunFn: jest.fn(),
    statsFn: () => [], installSignalAbortFn: () => () => {}, listEngineToolIdsFn: async () => ['webfetch', 'websearch'] });
  errs.mockRestore();
  expect(exitCode).toBe(0);
  const read = (f) => fs.readFileSync(path.join(runDir, f), 'utf-8');
  const verdict = JSON.parse(read('verdict.json'));
  const words = 'https://blocked.org/a (read through Firecrawl, 1,500 characters)';
  expect(verdict.sources[0].pages[0].by).toBe('firecrawl');
  for (const doc of [buildReport({ verdict }, { format: 'md' }).replace(/`/g, ''), read('report.html')]) { expect(doc).toContain(words); }
  const notes = verdict.degrades.filter(d => d.channel.startsWith('page-reader'));
  expect(notes).toEqual([expect.objectContaining({ kind: 'info', channel: 'page-reader', data: { read: { firecrawl: 3 } } })]);
  expect(JSON.parse(read('run.json')).degrades.filter(d => d.channel === 'page-reader')).toEqual(notes);
  expect(JSON.stringify(notes)).not.toContain('blocked.org');
});

// Issue 377. The refusals as the engine words them: Parallel's as the call's error, Exa's as a finished call's text.
describe('searches refused for too many requests', () => {
  const refused = (n) => Array.from({ length: n }, (_, i) => ({ id: `prt_l${i}`, type: 'tool', callID: `l${i}`, tool: 'websearch',
    state: { status: 'error', input: { query: 'my secret plan' }, error: 'StatusCode: non 2xx status code (429 POST https://search.parallel.ai/mcp)' } }));
  let key; let errs;
  beforeEach(() => { key = process.env.PARALLEL_API_KEY; delete process.env.PARALLEL_API_KEY; errs = jest.spyOn(process.stderr, 'write').mockImplementation(() => true); });
  afterEach(() => { errs.mockRestore(); if (key === undefined) { delete process.env.PARALLEL_API_KEY; } else { process.env.PARALLEL_API_KEY = key; } });

  const run = async (name, partsOf) => {
    const script = { ...happyScript(), 'abc123-s1': (opts) => okWave(opts.models.map(m => ({ ...mkLeg(m, review(m)), ...riderOf(review(m), partsOf(m)) }))),
      'abc123-ch1': () => okWave([mkLeg('deepseek', 'Synthesis.\n\nANSWER: Converged')]) };
    const runDir = path.join(tmp, name);
    const { exitCode } = await runCouncil(baseOptions(tmp, { intent: 'task', runDir }), { launchers: scriptedLaunchers(script), appendRunFn: jest.fn(),
      statsFn: () => [], installSignalAbortFn: () => () => {}, listEngineToolIdsFn: async () => ['webfetch', 'websearch'] });
    const json = (f) => JSON.parse(fs.readFileSync(path.join(runDir, f), 'utf-8'));
    const notes = (json('run.json').degrades || []).filter(d => d.channel === 'web-search-limited');
    return { exitCode, json, notes, read: (f) => fs.readFileSync(path.join(runDir, f), 'utf-8') };
  };
  const printed = () => errs.mock.calls.map(c => String(c[0])).filter(l => l.includes('too many requests'));

  test('one note for the whole run, on stderr and in both records; the exit code stays', async () => {
    const { exitCode, json, notes, read } = await run('limited', m => ({ gemini: refused(2), gpt: refused(1) }[m] || PARTS));
    expect(exitCode).toBe(0);
    expect(json('run.json').webSearch).toBe('parallel');
    expect(json('run.json').sources.map(r => r.searches)).toEqual([{ ok: 0, failed: 2, limited: 2 }, { ok: 0, failed: 1, limited: 1 }, { ok: 1, failed: 0 }]);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ kind: 'info', data: { limited: 3, service: 'parallel' } });
    expect(printed()).toEqual(['Note: 3 web searches were refused for too many requests — Parallel takes only so many without a key, and a Parallel key of your own '
      + 'raises the limit. The seats worked without those results. Try: `amicus key parallel <key>`, with a key from platform.parallel.ai.\n']);
    expect(json('verdict.json').degrades.filter(d => d.channel === 'web-search-limited')).toEqual(notes);
    expect(JSON.stringify(notes)).not.toContain('secret plan');
    expect(read('chair-packet.md')).toContain('gemini: 2 searches (2 failed, 2 of them refused for too many requests)');
    expect(buildReport({ verdict: json('verdict.json') }, { format: 'md' })).toContain(printed()[0].trim());
  });
  // Council round 2 on PR 387, C4. Named mutant "NOTEAFTERQUORUM": in run.js, record the sources after the quorum check.
  test('too few reviews survive: the run ends with its error, and still says so', async () => {
    const script = { 'abc123-s1': (opts) => okWave(opts.models.map((m, i) => (i ? mkLeg(m, '', 'error') : { ...mkLeg(m, review(m)), ...riderOf(review(m), refused(2)) })), 2, 'partial'), 'abc123-s1r1': () => okWave([]) };
    const runDir = path.join(tmp, 'quorum');
    const { exitCode, run: doc } = await runCouncil(baseOptions(tmp, { intent: 'task', runDir }), { launchers: scriptedLaunchers(script), appendRunFn: jest.fn(),
      statsFn: () => [], installSignalAbortFn: () => () => {}, listEngineToolIdsFn: async () => ['webfetch', 'websearch'] });
    expect([exitCode, doc.error.code]).toEqual([1, 'COUNCIL_QUORUM']);
    expect(printed()).toEqual([expect.stringMatching(/^Note: 2 web searches were refused for too many requests/)]);
    expect(doc.sources).toEqual([expect.objectContaining({ searches: { ok: 0, failed: 2, limited: 2 } })]);
  });
  test('searches that failed for another reason: no note', async () => {
    const other = refused(1).map(p => ({ ...p, state: { ...p.state, error: 'Transport error (POST https://search.parallel.ai/mcp)' } }));
    const { exitCode, notes } = await run('other', () => other);
    expect([exitCode, notes, printed()]).toEqual([0, [], []]);
  });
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
