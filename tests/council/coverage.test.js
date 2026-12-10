// tests/council/coverage.test.js
'use strict';
// #307 B4: the coverage record. RED-at-HEAD (the module and every wire did not exist): all
// of readCoverageFile, buildCoverage, coverageLine, readPriorVerdictCoverage, the engine
// tests, the report and fold lines. GREEN-at-HEAD (preservation, each guarded by a named mutant
// beside the code): buildVerdict without opts.coverage has no `coverage` key; a rebuild of a
// verdict without one adds none; an existing report/fold without coverage prints no line.
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  readCoverageFile, buildCoverage, coverageLine, readPriorVerdictCoverage, sanitizeCoverage, checkDeclared,
} = require('../../src/council/coverage');
const { buildVerdict } = require('../../src/council/verdict');
const { tally } = require('../../src/council/tally');
const { buildReport } = require('../../src/council/report');
const { buildFoldText } = require('../../src/workspace/fold-format');
const { runCouncil } = require('../../src/council/run');
const { scriptedLaunchers, happyScript, baseOptions } = require('./helpers/fake-launchers');

const tmpDir = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const GOOD = { bytesShown: 239995, bytesTotal: 2853750, filesShown: 60, filesTotal: 521 };
const write = (dir, name, body) => {
  const p = path.join(dir, name);
  fs.writeFileSync(p, typeof body === 'string' ? body : JSON.stringify(body));
  return p;
};
const BOM = String.fromCharCode(0xFEFF);

describe('readCoverageFile', () => {
  const dir = tmpDir('cov-file-');
  test('a good file is read to the four numbers; extra keys are ignored; a BOM is stripped', () => {
    expect(readCoverageFile(write(dir, 'a.json', GOOD))).toEqual({ ok: true, declared: GOOD });
    expect(readCoverageFile(write(dir, 'b.json', { ...GOOD, note: 'x', filesShown: 0 }))).toEqual({ ok: true, declared: { ...GOOD, filesShown: 0 } });
    expect(readCoverageFile(write(dir, 'c.json', BOM + JSON.stringify(GOOD)))).toEqual({ ok: true, declared: GOOD });
  });
  test('equal shown and total is allowed; zero is allowed', () => {
    const z = { bytesShown: 0, bytesTotal: 0, filesShown: 0, filesTotal: 0 };
    expect(readCoverageFile(write(dir, 'z.json', z))).toEqual({ ok: true, declared: z });
  });
  test.each([
    ['a missing file', () => path.join(dir, 'nope.json'), /cannot read/],
    ['not json', () => write(dir, 'n.json', 'not json'), /not valid JSON/],
    ['an array', () => write(dir, 'arr.json', '[1,2]'), /one JSON object/],
    ['a negative number', () => write(dir, 'neg.json', { ...GOOD, bytesShown: -1 }), /"bytesShown" must be a non-negative whole number/],
    ['a fraction', () => write(dir, 'frac.json', { ...GOOD, filesTotal: 1.5 }), /"filesTotal" must be a non-negative whole number/],
    ['a string number', () => write(dir, 'str.json', { ...GOOD, filesShown: '5' }), /"filesShown" must be a non-negative whole number/],
    ['a missing key', () => write(dir, 'miss.json', { bytesShown: 1, bytesTotal: 2, filesShown: 1 }), /"filesTotal" must be/],
    ['a number past the safe range', () => write(dir, 'big.json', '{"bytesShown":1,"bytesTotal":99999999999999999999,"filesShown":1,"filesTotal":1}'), /"bytesTotal" must be/],
    ['bytes shown above total', () => write(dir, 'sb.json', { ...GOOD, bytesShown: GOOD.bytesTotal + 1 }), /"bytesShown" is larger than "bytesTotal"/],
    ['files shown above total', () => write(dir, 'sf.json', { ...GOOD, filesShown: GOOD.filesTotal + 1 }), /"filesShown" is larger than "filesTotal"/],
    ['a file past the size cap', () => write(dir, 'huge.json', ' '.repeat(9000) + JSON.stringify(GOOD)), /larger than 8192 bytes/],
  ])('%s is refused with council_coverage_invalid and says what a valid file looks like', (_n, make, detail) => {
    const r = readCoverageFile(make());
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/^council_coverage_invalid: /);
    expect(r.message).toMatch(detail);
    expect(r.message).toContain('a valid file is JSON like {"bytesShown": 239995, "bytesTotal": 2853750, "filesShown": 60, "filesTotal": 521}');
    expect(r.message).not.toMatch(/[\n\r]/);
  });
  test('checkDeclared (the MCP object) uses the same rules and returns null when valid', () => {
    expect(checkDeclared(GOOD)).toBeNull();
    expect(checkDeclared({ ...GOOD, bytesShown: GOOD.bytesTotal + 1 })).toMatch(/^council_coverage_invalid: "bytesShown" is larger/);
    expect(checkDeclared({ ...GOOD, filesShown: -1 })).toMatch(/^council_coverage_invalid: "filesShown" must be/);
  });
});

describe('buildCoverage', () => {
  const base = { briefing: 'Review X', seatTools: [], seatToolsLocal: false };
  test('no tools: briefing-only, empty tool lists, the briefing size in bytes (not characters)', () => {
    expect(buildCoverage({ ...base, briefing: 'caf\u00e9' }, null)).toEqual({
      access: 'briefing-only', tools: { seats: [], judges: [] }, parts: [{ briefingBytes: 5, judgeMaterial: { shown: 4, total: 4 } }] });
  });
  test('declared numbers become shown and total', () => {
    expect(buildCoverage(base, GOOD).parts).toEqual([{ briefingBytes: 8,
      shown: { bytes: 239995, files: 60 }, total: { bytes: 2853750, files: 521 }, judgeMaterial: { shown: 8, total: 8 } }]);
  });
  test('a local seat tool makes access tree; judges keep none', () => {
    expect(buildCoverage({ ...base, seatTools: ['read', 'glob', 'grep'], seatToolsLocal: true }, null)).toMatchObject({
      access: 'tree', tools: { seats: ['read', 'glob', 'grep'], judges: [] } });
  });
  test('a remote-only tool keeps access briefing-only but is named', () => {
    expect(buildCoverage({ ...base, seatTools: ['webfetch'] }, null)).toMatchObject({
      access: 'briefing-only', tools: { seats: ['webfetch'], judges: [] } });
  });
  test('judgeTree: judges list the three tree tools; --agent wins; no judgeTree keeps none', () => {
    expect(buildCoverage({ ...base, judgeTree: true }, null).tools.judges).toEqual(['glob', 'grep', 'read']);
    expect(buildCoverage({ ...base, judgeTree: true, agent: 'Plan' }, null).tools.judges).toEqual(['agent:Plan']);
    expect(buildCoverage({ ...base, judgeTree: false }, null).tools.judges).toEqual([]);
    expect(coverageLine(buildCoverage({ ...base, judgeTree: true, seatToolsLocal: true, seatTools: ['read', 'glob', 'grep'] }, GOOD)))
      .toContain('judges: glob, grep, read');
  });
  test('--agent: tree, and both lists name the agent', () => {
    expect(buildCoverage({ ...base, agent: 'Plan' }, null)).toMatchObject({
      access: 'tree', tools: { seats: ['agent:Plan'], judges: ['agent:Plan'] } });
  });
});

describe('coverageLine', () => {
  const brief = { briefing: 'x'.repeat(58637), seatTools: [], seatToolsLocal: false };
  test('declared, briefing only (verbatim)', () => {
    expect(coverageLine(buildCoverage(brief, GOOD))).toBe(
      'Coverage: briefing only, 58,637 bytes; shown 239,995 of 2,853,750 bytes and 60 of 521 files; seats: no tools; judges: no tools, material prepared for judges in full');
  });
  test('not declared (verbatim)', () => {
    expect(coverageLine(buildCoverage(brief, null))).toBe(
      'Coverage: not declared; the council saw the briefing only (58,637 bytes); seats: no tools; judges: no tools, material prepared for judges in full');
  });
  test('tree, not declared and declared (tool names sorted)', () => {
    const tree = { ...brief, seatTools: ['read', 'glob', 'grep'], seatToolsLocal: true };
    expect(coverageLine(buildCoverage(tree, null))).toBe(
      'Coverage: seats could read the project folder (glob, grep, read); briefing 58,637 bytes; totals not declared; judges: no tools, material prepared for judges in full');
    expect(coverageLine(buildCoverage(tree, GOOD))).toBe(
      'Coverage: seats could read the project folder (glob, grep, read); briefing 58,637 bytes; shown 239,995 of 2,853,750 bytes and 60 of 521 files; judges: no tools, material prepared for judges in full');
  });
  test('--agent, not declared and declared', () => {
    const ag = { ...brief, agent: 'Plan' };
    expect(coverageLine(buildCoverage(ag, null))).toBe(
      'Coverage: seats could read the project folder (agent:Plan); briefing 58,637 bytes; totals not declared; judges: agent:Plan, material prepared for judges in full');
    expect(coverageLine(buildCoverage(ag, GOOD))).toBe(
      'Coverage: seats could read the project folder (agent:Plan); briefing 58,637 bytes; shown 239,995 of 2,853,750 bytes and 60 of 521 files; judges: agent:Plan, material prepared for judges in full');
  });
  test('briefing-only with a remote tool names it and says the web tools reached beyond the briefing (m7)', () => {
    const web = { ...brief, seatTools: ['webfetch'] };
    expect(coverageLine(buildCoverage(web, null))).toBe(
      'Coverage: not declared; the council saw the briefing and what its web tools fetched (58,637 bytes of briefing); seats: webfetch; judges: no tools, material prepared for judges in full');
    expect(coverageLine(buildCoverage(web, GOOD))).toBe(
      'Coverage: briefing plus web tools, 58,637 bytes; shown 239,995 of 2,853,750 bytes and 60 of 521 files; seats: webfetch; judges: no tools, material prepared for judges in full');
  });
  test('grouping does not depend on the machine locale', () => {
    const spy = jest.spyOn(Number.prototype, 'toLocaleString').mockReturnValue('1.234');
    try {
      expect(coverageLine(buildCoverage({ ...brief, briefing: 'x'.repeat(1234567) }, null))).toContain('1,234,567 bytes');
    } finally { spy.mockRestore(); }
  });
  test.each([[null], [undefined], ['x'], [{}], [{ access: 'tree' }], [{ access: 'elsewhere', tools: { seats: [], judges: [] }, parts: [{ briefingBytes: 1 }] }]])(
    'a non-record %p has no line', (c) => { expect(coverageLine(c)).toBeNull(); });
});

describe('sanitizeCoverage and readPriorVerdictCoverage', () => {
  const cov = buildCoverage({ briefing: 'abc', seatTools: ['read'], seatToolsLocal: true }, GOOD);
  const priorDir = (doc) => { const d = tmpDir('cov-prior-'); write(d, 'verdict.json', doc); return d; };
  test('a stored record comes back, as a copy with only the known keys', () => {
    const d = priorDir({ runId: 'r1', coverage: { ...cov, extra: 1, parts: [{ ...cov.parts[0], junk: 1 }] } });
    expect(readPriorVerdictCoverage(d, 'r1')).toEqual(cov);
  });
  test('a foreign runId, a missing file, an unreadable file and an absent key are null', () => {
    expect(readPriorVerdictCoverage(priorDir({ runId: 'other', coverage: cov }), 'r1')).toBeNull();
    expect(readPriorVerdictCoverage(tmpDir('cov-empty-'), 'r1')).toBeNull();
    const d = tmpDir('cov-bad-'); write(d, 'verdict.json', '{not json');
    expect(readPriorVerdictCoverage(d, 'r1')).toBeNull();
    expect(readPriorVerdictCoverage(priorDir({ runId: 'r1' }), 'r1')).toBeNull();
  });
  test('no runId on the caller waives the guard, never the shape check', () => {
    expect(readPriorVerdictCoverage(priorDir({ runId: 'r1', coverage: cov }))).toEqual(cov);
    expect(readPriorVerdictCoverage(priorDir({ runId: 'r1', coverage: { access: 'tree' } }))).toBeNull();
  });
  test.each([
    ['an unknown access', { ...cov, access: 'everything' }],
    ['tools.seats not an array', { ...cov, tools: { seats: 'read', judges: [] } }],
    ['a tool name that is not short', { ...cov, tools: { seats: ['x'.repeat(65)], judges: [] } }],
    ['a tool name carrying markdown', { ...cov, tools: { seats: ['read', '[x](http://e)'], judges: [] } }],
    ['a tool name carrying html', { ...cov, tools: { seats: [], judges: ['<b>x</b>'] } }],
    ['an empty tool name', { ...cov, tools: { seats: [''], judges: [] } }],
    ['a tool name that is not a string', { ...cov, tools: { seats: [5], judges: [] } }],
    ['empty parts', { ...cov, parts: [] }],
    ['parts not an array', { ...cov, parts: { briefingBytes: 3 } }],
    ['a part with a string size', { ...cov, parts: [{ briefingBytes: '3' }] }],
    ['a part with a negative size', { ...cov, parts: [{ briefingBytes: -3 }] }],
    ['a half-shaped shown', { ...cov, parts: [{ briefingBytes: 3, shown: { bytes: 1 } }] }],
  ])('%s is no coverage', (_n, bad) => {
    expect(sanitizeCoverage(bad)).toBeNull();
    expect(readPriorVerdictCoverage(priorDir({ runId: 'r1', coverage: bad }), 'r1')).toBeNull();
  });
});

describe('real tool names pass the sanitizer (m8)', () => {
  test('every shipped tool and agent name is kept', () => {
    const names = ['read', 'glob', 'grep', 'webfetch', 'websearch', 'todowrite', 'agent:Plan', 'agent:Build'];
    const c = buildCoverage({ briefing: 'abc' }, null);
    c.tools = { seats: names, judges: names };
    expect(sanitizeCoverage(c).tools).toEqual({ seats: names, judges: names });
  });
});

describe('buildVerdict carries coverage after degrades, emit-when-set', () => {
  const record = tally({
    meta: { runId: 'r1', runType: 'headless', date: 'd', chair: 'c', models: ['A', 'B'], claudeInCouncil: false },
    findings: [{ id: 'A1', raiser: 'A', severity: 'major' }], rankings: [],
    adjudications: [{ findingId: 'A1', judge: 'B', verdict: 'agree' }],
  });
  const cov = buildCoverage({ briefing: 'abc' }, null);
  const degrades = [{ kind: 'degrade', channel: 'x', what: 'w', why: 'y', effect: 'e' }];
  test('without opts.coverage there is no key, with or without other opts', () => {
    // Named mutant "COVERAGEALWAYS": emit `coverage` whatever opts holds (an emptied default); reddens tests/council/coverage.test.js "without opts.coverage there is no key, with or without other opts".
    expect('coverage' in buildVerdict(record, [])).toBe(false);
    expect('coverage' in buildVerdict(record, [], { degrades })).toBe(false);
  });
  test('with it, the key is the last one, after degrades', () => {
    const keys = Object.keys(buildVerdict(record, [], { degrades, coverage: cov }));
    expect(keys.slice(-2)).toEqual(['degrades', 'coverage']);
    expect(buildVerdict(record, [], { coverage: cov }).coverage).toEqual(cov);
  });
});

describe('reports and the fold print the line only when the verdict has coverage', () => {
  const record = tally({
    meta: { runId: 'r1', runType: 'headless', date: '2026-12-06', chair: 'deepseek', models: ['A', 'B'], claudeInCouncil: false },
    findings: [{ id: 'A1', raiser: 'A', severity: 'major' }], rankings: [],
    adjudications: [{ findingId: 'A1', judge: 'B', verdict: 'agree' }],
  });
  const cov = buildCoverage({ briefing: 'x'.repeat(58637) }, GOOD);
  const line = coverageLine(cov);
  test('markdown: its own paragraph directly under the meta line', () => {
    const md = buildReport({ verdict: buildVerdict(record, [], { coverage: cov }) }, { format: 'md' }).split('\n');
    const at = md.findIndex((l) => l.startsWith('_2026-12-06'));
    expect(at).toBeGreaterThan(0);
    expect(md[at + 1]).toBe('');
    expect(md[at + 2]).toBe(line);
  });
  test('html: the line sits right after the meta paragraph', () => {
    const html = buildReport({ verdict: buildVerdict(record, [], { coverage: cov }) }, { format: 'html' });
    expect(html).toMatch(/<p class="meta">[^\n]*<\/p>\n<p class="meta">Coverage: [^\n]*<\/p>\n<h2>/);
  });
  test('html: a record with a markup tool name is refused whole (m8), so nothing of it reaches the page', () => {
    const hostile = { ...cov, tools: { seats: ['<img src=x onerror=alert(1)>'], judges: [] } };
    const html = buildReport({ verdict: { ...buildVerdict(record, []), coverage: hostile } }, { format: 'html' });
    expect(html).not.toContain('<img src=x');
    expect(html).not.toMatch(/Coverage:/);
  });
  test('neither renderer prints a Coverage line when the verdict has none', () => {
    // Named mutant "COVERAGEALWAYS": print the line with no record behind it (a fallback string in report-md.js and report-html.js); reddens this test and the pinned report snapshots.
    const v = buildVerdict(record, []);
    expect(buildReport({ verdict: v }, { format: 'md' })).not.toMatch(/Coverage:/);
    expect(buildReport({ verdict: v }, { format: 'html' })).not.toMatch(/Coverage:/);
  });
  test('the Workspace fold: the line follows Cost, and is absent without coverage', () => {
    const fx = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'council-run-complete', name), 'utf-8'));
    const o = { nonce: 'cafef00dcafef00d', project: 'C:\\proj', run: fx('run.json'), tally: fx('tally.json'), verdict: fx('verdict.json'), chairText: '' };
    const without = buildFoldText(o).split('\n');
    expect(without.some((l) => l.startsWith('Coverage:'))).toBe(false);
    const withCov = buildFoldText({ ...o, verdict: { ...o.verdict, coverage: cov } }).split('\n');
    const cost = withCov.findIndex((l) => l.startsWith('Cost:'));
    expect(withCov[cost + 1]).toBe(line);
    expect(withCov.filter((l) => l !== line)).toEqual(without);
  });
});

describe('the engine: coverage is validated before any launch and written once', () => {
  const noSignals = () => () => {};
  // baseOptions: briefing 'Review this material.' (21 bytes), runId abc123, runDir <tmp>/council-abc123.
  const opts = (tmp, extra) => baseOptions(tmp, extra);
  const BRIEFING_BYTES = 21;
  const runDirOf = (tmp) => path.join(tmp, 'council-abc123');
  const deps = (launchers) => ({ launchers, appendRunFn: jest.fn(), statsFn: () => [], installSignalAbortFn: noSignals });
  const json = (dir, name) => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf-8'));

  test('a bad file: exit 1, zero launches, the refusal in run.json', async () => {
    const tmp = tmpDir('cov-run-bad-');
    const file = write(tmp, 'coverage.json', { ...GOOD, bytesShown: GOOD.bytesTotal + 1 });
    const launches = [];
    const launchers = { launchWave: async (...a) => { launches.push(a); return { wave: { legs: [] } }; },
      launchSolo: async (...a) => { launches.push(a); return { wave: { legs: [] }, leg: null }; } };
    // Named mutant "COVERAGEAFTERLAUNCH": move the prepareCoverage call in run.js to after `runStage1`; reddens this test (the launch count is no longer 0).
    const { exitCode, run } = await runCouncil(opts(tmp, { coverageFile: file }), deps(launchers));
    expect(exitCode).toBe(1);
    expect(launches).toHaveLength(0);
    expect(run.error.message).toMatch(/^council_coverage_invalid: "bytesShown" is larger than "bytesTotal"; a valid file is JSON like /);
    const runDoc = json(runDirOf(tmp), 'run.json');
    expect(runDoc.status).toBe('error');
    expect(runDoc.error.message).toBe(run.error.message);
    expect('coverage' in runDoc).toBe(false);
    expect(fs.existsSync(path.join(runDirOf(tmp), 'verdict.json'))).toBe(false);
  });

  test('an unreadable file is the same refusal with zero launches (the fake launcher call count)', async () => {
    const tmp = tmpDir('cov-run-missing-');
    const script = scriptedLaunchers(happyScript());
    const { exitCode, run } = await runCouncil(opts(tmp, { coverageFile: path.join(tmp, 'nope.json') }), deps(script));
    expect(exitCode).toBe(1);
    expect(script.calls).toHaveLength(0);
    expect(run.error.message).toMatch(/^council_coverage_invalid: cannot read /);
  });

  test('a good run writes the declared coverage to run.json and verdict.json, and the report prints it', async () => {
    const tmp = tmpDir('cov-run-good-');
    const file = write(tmp, 'coverage.json', GOOD);
    const { exitCode } = await runCouncil(opts(tmp, { coverageFile: file }), deps(scriptedLaunchers(happyScript())));
    expect(exitCode).toBe(0);
    const expected = { access: 'briefing-only', tools: { seats: [], judges: [] },
      parts: [{ briefingBytes: BRIEFING_BYTES, shown: { bytes: 239995, files: 60 }, total: { bytes: 2853750, files: 521 }, judgeMaterial: { shown: BRIEFING_BYTES, total: BRIEFING_BYTES } }] };
    expect(json(runDirOf(tmp), 'run.json').coverage).toEqual(expected);
    expect(json(runDirOf(tmp), 'verdict.json').coverage).toEqual(expected);
    expect(fs.readFileSync(path.join(runDirOf(tmp), 'report.html'), 'utf-8')).toContain(coverageLine(expected));
  });

  test('no --coverage: the record still says what the engine knows (briefing only, no totals)', async () => {
    const tmp = tmpDir('cov-run-none-');
    const { exitCode } = await runCouncil(opts(tmp, {}), deps(scriptedLaunchers(happyScript())));
    expect(exitCode).toBe(0);
    const expected = { access: 'briefing-only', tools: { seats: [], judges: [] }, parts: [{ briefingBytes: BRIEFING_BYTES, judgeMaterial: { shown: BRIEFING_BYTES, total: BRIEFING_BYTES } }] };
    expect(json(runDirOf(tmp), 'run.json').coverage).toEqual(expected);
    expect(json(runDirOf(tmp), 'verdict.json').coverage).toEqual(expected);
  });
});

describe('a rebuild keeps coverage, and invents none (council verdict)', () => {
  const { handleCouncil } = require('../../src/cli-handlers-council');
  const tallyDoc = () => ({
    schemaVersion: 2, type: 'council-tally',
    meta: { runId: 'run-1', runType: 'headless', date: 'd', chair: 'deepseek', models: ['gemini', 'gpt'], claudeInCouncil: false },
    findings: [{ id: 'A1', raiser: 'gemini', severity: 'major', tier: 'Confirmed',
      basis: { a: 2, d: 0, n: 0 }, confidence: 'solid', tierOverride: null, adjudications: [] }],
    rankings: [], streetCred: [], runStats: [],
    tierCounts: { Confirmed: 1, Contested: 0, Singleton: 0, Disputed: 0 }, judged: true,
  });
  const cov = buildCoverage({ briefing: 'abc' }, GOOD);
  async function rebuild(prior) {
    const dir = tmpDir('cov-rebuild-');
    write(dir, 'tally.json', tallyDoc());
    write(dir, 'verdict.json', { schemaVersion: 2, type: 'council-verdict', runId: 'run-1', overallVerdict: 'Fix these first', ...prior });
    const out = path.join(dir, 'verdict.json');
    // Named mutant "COVERAGEDROPPEDONREBUILD": drop the readPriorVerdictCoverage spread in cli-handlers-council.js :: the verdict rebuild; reddens tests/council/coverage.test.js "a verdict with coverage keeps it through the rebuild".
    expect(await handleCouncil({ _: ['council', 'verdict', path.join(dir, 'tally.json')], out, render: true })).toBe(0);
    return JSON.parse(fs.readFileSync(out, 'utf-8'));
  }
  test('a verdict with coverage keeps it through the rebuild', async () => {
    expect((await rebuild({ coverage: cov })).coverage).toEqual(cov);
  });
  test('a verdict without one gains none', async () => {
    expect('coverage' in (await rebuild({}))).toBe(false);
  });
  test('a hand-edited, malformed record is dropped, not copied', async () => {
    expect('coverage' in (await rebuild({ coverage: { access: 'tree' } }))).toBe(false);
  });
});

// Group B (M6): the one place the two rebuild doors (CLI council verdict, MCP amicus_verdict) decide
// which coverage a rebuilt verdict carries. RED-at-HEAD: the helper did not exist.
describe('verdictCoverageOpts', () => {
  const { verdictCoverageOpts } = require('../../src/council/coverage');
  const argCov = buildCoverage({ briefing: 'abc', seatTools: [], seatToolsLocal: false }, GOOD);
  const priorCov = buildCoverage({ briefing: 'abcdef', seatTools: ['read'], seatToolsLocal: true }, GOOD);
  const priorDir = (doc) => { const d = tmpDir('cov-opts-'); write(d, 'verdict.json', doc); return d; };
  test('a usable argument wins over the run folder, as a clean copy', () => {
    const d = priorDir({ runId: 'r1', coverage: priorCov });
    expect(verdictCoverageOpts({ argument: { ...argCov, extra: 1 }, runDir: d, runId: 'r1' })).toEqual({ coverage: argCov });
  });
  test('an invalid argument is dropped and the run folder record is used', () => {
    const d = priorDir({ runId: 'r1', coverage: priorCov });
    for (const bad of [{ access: 'tree' }, 'x', 5, [], null, undefined]) {
      expect(verdictCoverageOpts({ argument: bad, runDir: d, runId: 'r1' })).toEqual({ coverage: priorCov });
    }
  });
  test('no usable source yields no key at all, never coverage: null', () => {
    expect(verdictCoverageOpts({ argument: 'x' })).toEqual({});
    expect(verdictCoverageOpts({ runDir: priorDir({ runId: 'other', coverage: priorCov }), runId: 'r1' })).toEqual({});
    expect(verdictCoverageOpts()).toEqual({});
  });
  test('the CLI shape: run folder only, runId guarded', () => {
    expect(verdictCoverageOpts({ runDir: priorDir({ runId: 'r1', coverage: priorCov }), runId: 'r1' })).toEqual({ coverage: priorCov });
  });
});

// #307 step 3a, Task 6: a tree run records the copy in the coverage record (emit-when-present).
describe('coverage.tree', () => {
  const { verdictCoverageOpts } = require('../../src/council/coverage');
  const TREE = { dir: path.join(os.tmpdir(), 'snap-x'), source: 'working-tree', files: 1234, bytes: 5678901, withheld: { secret: 2 }, release: () => {} };
  const opts = (tree, extra = {}) => ({ briefing: 'abc', seatTools: ['glob', 'grep', 'read'], seatToolsLocal: true, tree, ...extra });
  const COMMIT = 'a'.repeat(40);

  test('buildCoverage records a path-free tree and access is tree', () => {
    const c = buildCoverage(opts(TREE), null);
    expect(c.access).toBe('tree');
    expect(c.tree).toEqual({ source: 'working-tree', files: 1234, bytes: 5678901 });
    expect(JSON.stringify(c)).not.toContain('snap-x');
  });
  test('a run without a tree has no tree key and the record is what it was', () => {
    const c = buildCoverage({ briefing: 'abc', seatTools: [], seatToolsLocal: false }, null);
    expect('tree' in c).toBe(false);
    expect(Object.keys(c)).toEqual(['access', 'tools', 'parts']);
  });
  test('sanitize round-trips a tree for each source (ref and commit kept)', () => {
    for (const t of [{ source: 'working-tree', files: 3, bytes: 9 },
      { source: 'ref', ref: 'v1.2', commit: COMMIT, files: 0, bytes: 0 }, { source: 'folder', files: 1, bytes: 1 }]) {
      const c = buildCoverage(opts(t), GOOD);
      expect(sanitizeCoverage(JSON.parse(JSON.stringify(c)))).toEqual(c);
    }
  });
  // Named mutant TREEDROPPEDONREADBACK: sanitizeCoverage without the tree branch.
  test('a rebuilt verdict keeps tree', () => {
    const c = buildCoverage(opts({ source: 'ref', ref: 'main', commit: COMMIT, files: 7, bytes: 70 }), GOOD);
    const d = tmpDir('cov-tree-');
    write(d, 'verdict.json', { runId: 'r1', coverage: c });
    expect(readPriorVerdictCoverage(d, 'r1').tree).toEqual(c.tree);
    expect(verdictCoverageOpts({ argument: c }).coverage.tree).toEqual(c.tree);
  });
  test('a malformed tree is dropped and the rest of the record kept', () => {
    const c = buildCoverage(opts({ source: 'ref', ref: 'main', files: 7, bytes: 70 }), GOOD);
    for (const bad of [{ source: 'other', files: 1, bytes: 1 }, { source: 'ref', files: -1, bytes: 1 }, { source: 'ref', files: 1.5, bytes: 1 },
      { source: 'ref', files: 1, bytes: '1' }, { source: 'ref', ref: 'x'.repeat(201), files: 1, bytes: 1 }, { source: 'ref', ref: 5, files: 1, bytes: 1 },
      { source: 'ref', commit: 'zz', files: 1, bytes: 1 }, { source: 'ref', commit: 'a'.repeat(39), files: 1, bytes: 1 }, 'x', null, []]) {
      const k = sanitizeCoverage({ ...c, tree: bad });
      expect(k).not.toBeNull();
      expect('tree' in k).toBe(false);
      expect(k.access).toBe('tree');
    }
  });
  test('a ref is sanitized and ends up at most 200 characters', () => {
    const k = sanitizeCoverage({ ...buildCoverage(opts(TREE), null), tree: { source: 'ref', ref: 'a\u001b[31mb', files: 1, bytes: 1 } });
    expect(k.tree.ref).not.toMatch(/\u001b/);
  });
  test('the line for each source, exact bytes', () => {
    const line = (t) => coverageLine(buildCoverage(opts(t), null));
    const tail = '; briefing 3 bytes; totals not declared; judges: no tools, material prepared for judges in full';
    expect(line({ source: 'working-tree', files: 1234, bytes: 5678901 }))
      .toBe(`Coverage: seats could read a copy of the repository (working tree, 1,234 files, 5,678,901 bytes) with glob, grep, read${tail}`);
    expect(line({ source: 'ref', ref: 'v1.2', commit: COMMIT, files: 2, bytes: 3 }))
      .toBe(`Coverage: seats could read a copy of the repository (ref v1.2, 2 files, 3 bytes) with glob, grep, read${tail}`);
    expect(line({ source: 'folder', files: 1, bytes: 0 }))
      .toBe(`Coverage: seats could read a copy of the repository (prepared folder, 1 file, 0 bytes) with glob, grep, read${tail}`);
  });
  test('the line keeps declared totals and the judges clause', () => {
    expect(coverageLine(buildCoverage(opts({ source: 'folder', files: 1, bytes: 2 }), GOOD)))
      .toBe('Coverage: seats could read a copy of the repository (prepared folder, 1 file, 2 bytes) with glob, grep, read; briefing 3 bytes; shown 239,995 of 2,853,750 bytes and 60 of 521 files; judges: no tools, material prepared for judges in full');
  });
  // Fix round 1, item 1: a long ref is capped when the record is BUILT, so every reader carries the same value.
  test('a 500-character ref is capped at build time; the tree is kept by run.json, the coverage record, the read-back and a rebuilt verdict', () => {
    const long = 'b'.repeat(500);
    const c = buildCoverage(opts({ source: 'ref', ref: long, commit: COMMIT, files: 2, bytes: 3 }), GOOD);
    expect(c.tree.ref).toHaveLength(200);
    expect(c.tree.ref.endsWith('…')).toBe(true);
    const wire = JSON.parse(JSON.stringify(c));
    expect(sanitizeCoverage(wire)).toEqual(c);
    expect(coverageLine(c)).toContain('(ref ' + c.tree.ref + ', 2 files, 3 bytes)');
    const d = tmpDir('cov-tree-long-');
    write(d, 'verdict.json', { runId: 'r1', coverage: c });
    expect(readPriorVerdictCoverage(d, 'r1').tree).toEqual(c.tree);
    expect(require('../../src/council/seat-dir').treeRecord({ source: 'ref', ref: long, files: 1, bytes: 1 }).ref).toHaveLength(200);
  });
  test('the ref cap cuts on a code-point boundary: an astral character at the cut leaves no lone surrogate', () => {
    const { treeRecord } = require('../../src/council/seat-dir');
    const ref = 'a'.repeat(198) + String.fromCodePoint(0x1F600) + 'b'.repeat(20);
    const out = treeRecord({ source: 'ref', ref, files: 1, bytes: 1 }).ref;
    expect(out.length).toBeLessThanOrEqual(200);
    expect(out.endsWith(String.fromCharCode(0x2026))).toBe(true);
    expect(out).toBe('a'.repeat(198) + String.fromCharCode(0x2026));
    for (let i = 0; i < out.length; i++) {
      const u = out.charCodeAt(i);
      expect(u >= 0xD800 && u <= 0xDFFF).toBe(false);
    }
    expect(sanitizeCoverage({ ...buildCoverage(opts({ source: 'ref', ref, files: 1, bytes: 1 }), null) }).tree.ref).toBe(out);
  });
  test('a tree that does not validate reads as a copy (details unavailable), never as the live project folder', () => {
    const c = buildCoverage(opts(TREE), null);
    const line = coverageLine({ ...c, tree: { source: 'nowhere', files: 1, bytes: 1 } });
    expect(line).toBe('Coverage: seats could read a copy of the repository (details unavailable) with glob, grep, read; briefing 3 bytes; totals not declared; judges: no tools, material prepared for judges in full');
    expect(line).not.toContain('project folder');
  });

  test('a record without tree still renders as in 4.18.0', () => {
    expect(coverageLine(buildCoverage(opts(undefined), null)))
      .toBe('Coverage: seats could read the project folder (glob, grep, read); briefing 3 bytes; totals not declared; judges: no tools, material prepared for judges in full');
  });
});
