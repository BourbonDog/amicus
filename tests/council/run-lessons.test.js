// tests/council/run-lessons.test.js
'use strict';
// Issue 380: what a finished run says about its seats that is worth a note. The two pure functions first, then the whole
// path: the real runCouncil with scripted launchers, run.json, and amicus_status.
const fs = require('fs');
const os = require('os');
const path = require('path');
const Ajv2020 = require('ajv/dist/2020');
const { seatFactsOf, lessonsOf, checkedLessons } = require('../../src/council/run-lessons');
const { buildSeats } = require('../../src/council/seats');
const { runCouncil } = require('../../src/council/run');
const { userNotesPath } = require('../../src/utils/user-notes-path');
const { review, judgeOut, mkLeg, okWave, scriptedLaunchers, happyScript, baseOptions } = require('./helpers/fake-launchers');

const row = (model, over = {}) => ({ model, role: 'seat', wasChair: false, conformance: 'clean', status: 'complete', waveId: 'r-s1', ...over });
const lost = (model, over = {}) => row(model, { status: 'error', conformance: 'none', waveId: undefined, ...over });
const superseded = (model, waveId = 'r-s1') => row(model, { role: 'superseded', status: 'error', conformance: 'none', waveId });
const cites = (...seen) => seen.map((s, i) => ({ url: `https://site.org/${i}`, seen: s }));
const web = (seat, over = {}) => ({ seat, searches: { ok: 0, failed: 0 }, pages: [], cited: [], ...over });
const textsOf = (input, opts) => lessonsOf(seatFactsOf(input), opts).map(l => `${l.kind}: ${l.text}`);

describe('lessonsOf: one row of the table each', () => {
  test.each([
    ['lost', [lost('m')], [], ['seat-lost: delivered no review']],
    ['lost twice', [lost('m', { waveId: 'r-s1r1' }), superseded('m')], [], ['seat-lost: delivered no review, even after a second attempt']],
    ['retried', [row('m', { waveId: 'r-s1r1' }), superseded('m')], [], ['seat-retried: needed a second attempt to deliver its review']],
    ['repaired', [row('m', { conformance: 'repaired' })], [], ['answer-repaired: had to be asked again for one of its answers']],
    ['unreadable', [row('m', { conformance: 'unstructured' })], [], ['answer-unreadable: did not give one of its answers in the required form']],
    ['not delivered, so not called unreadable', [lost('m', { conformance: 'unstructured' })], [], ['seat-lost: delivered no review']],
    ['one search refused', [row('m')], [web('m', { searches: { ok: 3, failed: 1, limited: 1 } })],
      ['searches-refused: 1 of its 4 web searches was refused for too many requests']],
    ['more refused', [row('m')], [web('m', { searches: { ok: 1, failed: 3, limited: 2 } })],
      ['searches-refused: 2 of its 4 web searches were refused for too many requests']],
    ['the only search refused', [row('m')], [web('m', { searches: { ok: 0, failed: 1, limited: 1 } })],
      ['searches-refused: its only web search was refused for too many requests']],
    ['failed for another reason', [row('m')], [web('m', { searches: { ok: 1, failed: 3 } })], []],
    ['none of three opened', [row('m')], [web('m', { cited: cites('none', 'search', 'none') })],
      ['pages-not-opened: cited 3 addresses, 3 of them with no record that it opened them']],
    ['one of three', [row('m')], [web('m', { cited: cites('opened', 'search', 'opened') })],
      ['pages-not-opened: cited 3 addresses, 1 of them with no record that it opened it']],
    ['one of one', [row('m')], [web('m', { cited: cites('search') })], ['pages-not-opened: cited 1 address, with no record that it opened it']],
    ['a clean seat', [row('m')], [web('m', { searches: { ok: 2, failed: 0 }, cited: cites('opened') })], []],
  ])('%s', (_name, runStats, sources, expected) => {
    expect(textsOf({ runStats, sources, seats: buildSeats(['m']) })).toEqual(expected);
  });

  test('on a task run "review" reads "answer"', () => {
    const runStats = [lost('a'), row('b', { waveId: 'r-s1r1' }), superseded('b')];
    expect(textsOf({ runStats }, { intent: 'task' })).toEqual(['seat-lost: delivered no answer', 'seat-retried: needed a second attempt to deliver its answer']);
  });

  test('bench order first, then the order of the table; the model is the one that really ran', () => {
    // As a run writes them: the reviews that came back, then the healed seat, then the lost one.
    const runStats = [row('c', { resolvedModel: 'vendor/c-2', conformance: 'repaired' }), row('b', { waveId: 'r-s1o1' }), superseded('b'), lost('a')];
    const sources = [web('c', { searches: { ok: 0, failed: 2, limited: 2 }, cited: cites('none', 'none') })];
    expect(lessonsOf(seatFactsOf({ runStats, sources, seats: buildSeats(['a', 'b', 'c']) })).map(l => `${l.model} ${l.kind}`))
      .toEqual(['a seat-lost', 'b seat-retried', 'vendor/c-2 answer-repaired', 'vendor/c-2 searches-refused', 'vendor/c-2 pages-not-opened']);
  });
});

describe('seatFactsOf', () => {
  test('a plain, a critic and a lens seat count; judge, debate, repair, chair and file-review rows do not', () => {
    const others = ['judge', 'rebuttal', 'revote', 'repair', 'relaunch', 'chair', 'claude'].map(role => row('x', { role }));
    const facts = seatFactsOf({ runStats: [row('a'), row('b', { role: 'critic' }), row('c', { role: 'lens:security' }), ...others] });
    expect(facts).toEqual(['a', 'b', 'c'].map(model => ({ model, alias: model, delivered: true, retried: false, conformance: 'clean' })));
  });

  test('a seat that answered only in its reasoning channel delivered nothing', () => {
    expect(seatFactsOf({ runStats: [row('a', { promoted: true })] })[0].delivered).toBe(false);
  });

  test('the web fields: searches, pages opened, addresses cited; elsewhere and failed are not "not opened"', () => {
    const pages = [{ url: 'https://site.org/0', status: 'opened' }, { url: 'https://site.org/1', status: 'failed' }];
    const sources = [web('a', { searches: { ok: 2, failed: 1, limited: 1 }, pages, cited: cites('opened', 'failed', 'elsewhere', 'search', 'none') })];
    const [a, b] = seatFactsOf({ runStats: [row('a'), row('b')], sources });
    expect(a).toMatchObject({ searches: { ok: 2, failed: 1, limited: 1 }, pagesOpened: 1, cited: 5, citedNotOpened: 2 });
    expect(Object.keys(b)).toEqual(['model', 'alias', 'delivered', 'retried', 'conformance']);
  });

  test('with web search and no page tool, nothing is said of pages', () => {
    const input = { runStats: [row('a')], sources: [web('a', { searches: { ok: 2, failed: 0 }, cited: cites('search', 'none') })], pageTool: false };
    expect(seatFactsOf(input)[0]).toEqual({ model: 'a', alias: 'a', delivered: true, retried: false, conformance: 'clean', searches: { ok: 2, failed: 0 } });
    expect(textsOf(input)).toEqual([]);
  });

  const opus = require('../../src/utils/curated-models').toGatewayRoutes().opus; // its two ids differ in more than the prefix
  test.each([['openai/gpt-5', 'openrouter/openai/gpt-5'], [opus.direct, opus.openrouter]])(
    'one model reached by two routes is one model: %s and %s', (direct, routed) => {
      const judge = row('a', { role: 'judge', resolvedModel: routed });
      expect(seatFactsOf({ runStats: [row('a', { conformance: 'repaired', resolvedModel: direct }), judge] })[0].conformance).toBe('repaired');
      const first = { ...superseded('a'), resolvedModel: routed };
      expect(seatFactsOf({ runStats: [row('a', { waveId: 'r-s1r1', resolvedModel: direct }), first] })[0].retried).toBe(true);
      expect(seatFactsOf({ runStats: [lost('a'), first, { ...first, resolvedModel: direct }], seats: buildSeats(['a']) })[0].model).toBe(routed);
    });

  // Named mutant "DOTISDASH": compare the ids with every dot written as a dash.
  test('two models whose names differ only in a dot and a dash are two models', () => {
    const judge = row('a', { role: 'judge', resolvedModel: 'vendor/model-3-2' });
    expect(seatFactsOf({ runStats: [row('a', { conformance: 'repaired', resolvedModel: 'vendor/model-3.2' }), judge] })[0].conformance).toBe('none');
  });

  describe('model: the one that ran, else the one its failed first attempt names, else the name on the bench', () => {
    const failed = (resolvedModel, waveId) => ({ ...superseded('a', waveId), resolvedModel });
    const twins = [lost('a', { seat: 'a#1' }), lost('a', { seat: 'a#2' }), failed('v/a')];
    test.each([
      ['the second attempt left no leg', [lost('a'), failed('v/a')], ['a'], ['v/a']],
      ['the row names its own model', [row('a', { resolvedModel: 'v/b' }), failed('v/a')], ['a'], ['v/b']],
      ['no first attempt on record', [lost('a')], ['a'], ['a']],
      ['first attempts on two models', [lost('a'), failed('v/a'), failed('v/b')], ['a'], ['a']],
      ['a first attempt whose model is not on record', [lost('a'), failed('v/a'), superseded('a')], ['a'], ['a']],
      ['the failed attempt was in the debate', [lost('a'), failed('v/a', 'r-d1')], ['a'], ['a']],
      ['the failed attempt was another seat\'s', [lost('a'), { ...superseded('b'), resolvedModel: 'v/b' }], ['a', 'b'], ['a']],
      ['twins keep the bench name', twins, ['a', 'a'], ['a', 'a']],
      ['twins, with no seat table', twins, undefined, ['a', 'a']],
      ['twins, only one of them with a row', [lost('a'), failed('v/a')], ['a', 'a'], ['a']],
      ['twins, one written with spaces around it', [lost('a'), failed('v/a')], ['a', ' a '], ['a']],
    ])('%s', (_name, runStats, names, expected) => {
      const facts = seatFactsOf({ runStats, seats: names && buildSeats(names) });
      expect(facts.map(f => f.model)).toEqual(expected);
      expect(facts.map(f => f.alias)).toEqual(expected.map(() => 'a'));
    });
  });

  test.each(['r-d1', 'r-rv'])('a debate answer that was asked for again (%s) is not a second attempt at the review', (waveId) => {
    expect(seatFactsOf({ runStats: [row('a', { waveId: 'r-s1r1' }), superseded('a', waveId)] })[0].retried).toBe(false);
  });

  describe('retried: the model\'s own first attempt failed, and the row is from a second one', () => {
    const retried = (own, ...others) => seatFactsOf({ runStats: [own, ...others] })[0].retried;
    test.each([['r-s1', 'r1'], ['r-c1', 'r1'], ['r-l2', 'r1'], ['r-s1', 'o1']])('wave %s, then its %s', (wave, retry) => {
      expect(retried(row('a', { waveId: wave + retry }), superseded('a', wave))).toBe(true);
      expect(retried(row('a', { waveId: wave + retry, resolvedModel: 'v/a' }), { ...superseded('a', wave), resolvedModel: 'v/a' })).toBe(true);
    });
    test('a retry that was not launched: the row is still the first attempt', () => {
      expect(retried(lost('a', { waveId: 'r-s1' }), superseded('a'))).toBe(false);
    });
    test('the first attempt was another model\'s', () => {
      expect(retried(row('a', { waveId: 'r-s1r1', resolvedModel: 'v/b' }), { ...superseded('a'), resolvedModel: 'v/a' })).toBe(false);
    });
    test('the first wave died before any model answered', () => {
      expect(retried(row('a', { waveId: 'r-s1r1' }))).toBe(false);
    });
    test('the failed attempt was another seat\'s', () => {
      const runStats = [row('a', { waveId: 'r-s1r1' }), row('b', { waveId: 'r-s1r1' }), superseded('b')];
      expect(seatFactsOf({ runStats }).map(f => f.retried)).toEqual([false, true]);
    });
    test('a second attempt that left no leg is not mentioned', () => {
      expect(retried(lost('a'), superseded('a'))).toBe(false);
    });
    test('a first attempt whose model is not on record does not count', () => {
      expect(retried(row('a', { waveId: 'r-s1r1', resolvedModel: 'v/a' }), superseded('a'))).toBe(false);
    });
    test.each([undefined, null, 5, {}, ['r-s1r1'], ''])('a wave id of %j is no retry', (waveId) => {
      expect(retried(row('a', { waveId }), superseded('a', waveId), row('a', { waveId }))).toBe(false);
    });

    const twin = (n, resolvedModel, waveId = 'r-s1r1') => row('t', { seat: `t#${n}`, resolvedModel, waveId });
    const failed = (resolvedModel, waveId) => ({ ...superseded('t', waveId), resolvedModel });
    test.each([
      ['both on one model, both failed first', [twin(1, 'A'), twin(2, 'A'), failed('A'), failed('A')], [true, true]],
      ['crossed: A then SUB, SUB then A', [twin(1, 'SUB'), twin(2, 'A'), failed('A'), failed('SUB')], [false, false]],
      ['A then A, SUB then A: which is which is not on record', [twin(1, 'A'), twin(2, 'A'), failed('A'), failed('SUB')], [false, false]],
      ['one first attempt left no leg', [twin(1, 'A'), twin(2, 'A'), failed('A')], [false, false]],
      ['lenses: the second launch died before any leg', [twin(1, 'A', 'r-l1r1'), twin(2, 'A', 'r-l2r1'), failed('A', 'r-l1')], [true, false]],
      ['one first attempt left no leg, and so did the other seat\'s second', [twin(1, 'A'), twin(2, undefined, null), failed('A')], [false, false]],
      ['one retried for its length, one for an error', [twin(1, 'A', 'r-s1o1'), twin(2, 'A'), failed('A'), failed('A')], [true, true]],
    ])('twins, %s', (_name, runStats, expected) => {
      expect(seatFactsOf({ runStats }).map(f => f.retried)).toEqual(expected);
    });
  });

  test('conformance is none when another model wrote the seat\'s ranking, for that seat only', () => {
    const judged = (own, judge) => [row('t', { conformance: 'unstructured', ...own }), row('t', { role: 'judge', conformance: 'unstructured', ...judge })];
    const of = (...rows) => seatFactsOf({ runStats: rows.flat() }).map(f => f.conformance);
    expect(of(judged({ resolvedModel: 'v/b' }, { resolvedModel: 'v/a' }))).toEqual(['none']);
    expect(of(judged({ resolvedModel: 'v/a' }, { resolvedModel: 'v/a' }))).toEqual(['unstructured']);
    expect(of(judged({ resolvedModel: 'v/a' }, {}))).toEqual(['unstructured']); // the judge left no leg: nothing says it was another model
    expect(of(judged({ seat: 't#1', resolvedModel: 'v/b' }, { seat: 't#1', resolvedModel: 'v/a' }),
      judged({ seat: 't#2', resolvedModel: 'v/a' }, { seat: 't#2', resolvedModel: 'v/a' }))).toEqual(['none', 'unstructured']);
  });

  test('a preset name with spaces around it keeps its place on the bench', () => {
    expect(seatFactsOf({ runStats: [row('b'), row('a')], seats: buildSeats([' a ', 'b']) }).map(f => f.model)).toEqual(['a', 'b']);
  });

  test('twins, the first one healed: only it was retried', () => {
    const runStats = [row('t', { seat: 't#2' }), row('t', { seat: 't#1', waveId: 'r-s1r1' }), superseded('t')];
    expect(seatFactsOf({ runStats, seats: buildSeats(['t', 't']) }).map(f => [f.seat, f.retried])).toEqual([['t#1', true], ['t#2', false]]);
  });

  test('twins no row can tell apart: no web facts for either, never the other one\'s', () => {
    const sources = [null, web('t', { cited: cites('none') })];
    expect(seatFactsOf({ runStats: [row('t'), row('t')], sources, seats: buildSeats(['t', 't']) }).map(f => 'cited' in f)).toEqual([false, false]);
  });

  test('of two such twins, a dead one does not get the living one\'s pages', () => {
    const input = { runStats: [row('t'), lost('t')], sources: [web('t', { cited: cites('none') })], seats: buildSeats(['t', 't']) };
    expect(seatFactsOf(input).map(f => [f.delivered, f.cited])).toEqual([[true, 1], [false, undefined]]);
  });

  test.each([undefined, null, {}, 'x', { runStats: {} }, { runStats: [null, 7, [], {}, { role: 'seat' }, { role: 'seat', model: 5 }], sources: 'x', seats: 7 }])(
    'malformed input %j gives no facts and no exception', (input) => {
      expect(seatFactsOf(input)).toEqual([]);
      expect(lessonsOf(seatFactsOf(input))).toEqual([]);
    });

  test('a malformed sources row costs only the web facts', () => {
    const facts = seatFactsOf({ runStats: [row('a'), row('b')], sources: [{ seat: 'a', cited: 9 }, 4, web('b')], seats: [null, 3] });
    expect(facts.map(f => f.cited)).toEqual([undefined, 0]);
  });
});

test('checkedLessons keeps known kinds made of strings, without other keys; anything else goes', () => {
  const good = { model: 'm', kind: 'seat-lost', text: 'delivered no review' };
  expect(checkedLessons([{ ...good, extra: 1 }, { ...good, seat: 'm#1' }, { ...good, seat: 4 }, { ...good, kind: 'toString' }, { ...good, text: { a: 1 } },
    { ...good, model: undefined }, null, 'x', [good]])).toEqual([good, { ...good, seat: 'm#1' }]);
  for (const x of [undefined, null, 'x', {}, 7]) { expect(checkedLessons(x)).toEqual([]); }
});

describe('a whole run', () => {
  const validate = new Ajv2020({ strict: false }).compile(require('../../schemas/council-run.schema.json'));
  let tmp;
  beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'run-lessons-')); });
  afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

  async function run(script, over) {
    const spy = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      const launchers = scriptedLaunchers(script);
      const { exitCode } = await runCouncil(baseOptions(tmp, { tools: ['webfetch'], ...over }), { launchers, appendRunFn: jest.fn(), statsFn: () => [], installSignalAbortFn: () => () => {},
        listEngineToolIdsFn: async () => ['webfetch', 'websearch'] });
      const read = f => fs.readFileSync(path.join(tmp, 'council-abc123', f), 'utf-8');
      return { read, exitCode, prompts: launchers.calls.map(c => c.prompt), doc: JSON.parse(read('run.json')), stderr: spy.mock.calls.map(c => c[0]).join('') };
    } finally { spy.mockRestore(); }
  }
  const status = async () => JSON.parse((await require('../../src/mcp-server').handlers.amicus_status({ taskId: 'abc123' }, tmp)).content[0].text);
  const unopened = (model) => ({ ...mkLeg(model, review(model)), sources: { searches: { ok: 1, failed: 1, limited: 1 }, pages: [], cited: cites('search', 'none', 'none') } });
  const happy = happyScript();
  const ofUnopened = (seat) => [
    { ...seat, kind: 'searches-refused', text: '1 of its 2 web searches was refused for too many requests' },
    { ...seat, kind: 'pages-not-opened', text: 'cited 3 addresses, 3 of them with no record that it opened them' }];
  // gemini needs a second attempt, gpt opens nothing.
  const eventful = { ...happy, 'abc123-s1': o => okWave(o.models.map(m => (m === 'gpt' ? unopened(m) : m === 'gemini' ? mkLeg(m, '', 'error') : mkLeg(m, review(m))))),
    'abc123-s1r1': o => okWave(o.models.map(m => mkLeg(m, review(m)))) };

  test('the lessons are in run.json and in amicus_status with the notes file, and in no prompt', async () => {
    const { read, doc, stderr, prompts } = await run(eventful);
    const lessons = [{ model: 'gemini', kind: 'seat-retried', text: 'needed a second attempt to deliver its review' }, ...ofUnopened({ model: 'gpt' })];
    expect(doc.lessons).toEqual(lessons);
    expect(validate(doc) || validate.errors).toBe(true);
    expect(validate({ ...doc, lessons: [{ ...lessons[0], kind: 'other' }] })).toBe(false);
    expect(await status()).toMatchObject({ status: 'complete', lessons, notesFile: userNotesPath() });
    expect(prompts.length).toBeGreaterThanOrEqual(4); // Stage 1, its retry, the judges, the chair
    const shown = [...prompts, ...['bundle-stage2.md', 'chair-packet.md', 'verdict.json', 'report.html'].map(read), stderr];
    for (const { text } of lessons) { for (const s of shown) { expect(s).not.toContain(text); } }
  });

  // Named mutant "PAGETOOLUNWIRED": drop `pageTool` from run-finish.js's call.
  // Named mutant "AGENTNOPAGES": drop its second half, the opened page. Named mutant "AGENTPAGES": `Boolean(o.agent)` for that half.
  // Named mutant "NULLROW": drop its `s &&`; reddens the "opened one" row, where the first seat's record is malformed.
  test.each([
    ['web search alone: only the refused search is a lesson', { tools: ['websearch'] }, ['searches-refused'], ''],
    // Named mutant "REQUESTEDTOOLS": `o.tools` for `o.seatTools` in run-finish.js; reddens the next row.
    ['a task run\'s default tools can open pages', { tools: undefined, intent: 'task' }, ['searches-refused', 'pages-not-opened'], ''],
    ['--agent, and no seat opened a page: they may have had no tool for it', { tools: undefined, agent: 'Build', intent: 'task' }, ['searches-refused'], ''],
    ['--agent, and another seat opened one', { tools: undefined, agent: 'Build', intent: 'task' }, ['searches-refused', 'pages-not-opened'], 'opened'],
    ['--agent, and another seat\'s page failed', { tools: undefined, agent: 'Build', intent: 'task' }, ['searches-refused'], 'failed'],
  ])('%s', async (_name, over, kinds, status) => {
    const other = m => ({ ...mkLeg(m, review(m)), ...(status && m === 'gemini' && { sources: {} }), ...(status && m === 'qwen' && { sources: { searches: { ok: 0, failed: 0 }, pages: [{ url: 'https://site.org/9', status }], cited: [] } }) });
    const { doc } = await run({ ...happy, 'abc123-s1': o => okWave(o.models.map(m => (m === 'gpt' ? unopened(m) : other(m)))),
      ...(over.intent && { 'abc123-ch1': () => okWave([mkLeg('deepseek', 'Synthesis.\n\nANSWER: Converged')]) }) }, over);
    expect(doc.lessons.map(l => l.kind)).toEqual(kinds);
  });

  test('lessons that cannot be written print a Notice and change nothing else', async () => {
    const plain = await run(eventful);
    fs.rmSync(path.join(tmp, 'council-abc123'), { recursive: true });
    const runState = require('../../src/council/run-state');
    const real = runState.checkpoint;
    const spy = jest.spyOn(runState, 'checkpoint').mockImplementation((dir, patch) => { if (patch.lessons) { throw new Error('disk full'); } return real(dir, patch); });
    let blocked;
    try { blocked = await run(eventful); } finally { spy.mockRestore(); }
    expect([blocked.exitCode, blocked.doc.status, blocked.doc.stages.map(s => [s.name, s.status])])
      .toEqual([plain.exitCode, plain.doc.status, plain.doc.stages.map(s => [s.name, s.status])]);
    expect(blocked.doc).not.toHaveProperty('lessons');
    expect(blocked.stderr).toContain('Notice: council lessons not written: disk full\n');
  });

  test('a clean run has no lessons key, and its status names only the notes file', async () => {
    const { doc } = await run(happy);
    expect(doc.status).toBe('complete');
    expect(doc).not.toHaveProperty('lessons');
    const body = await status();
    expect(body).not.toHaveProperty('lessons');
    expect(body.notesFile).toBe(userNotesPath());
  });

  test('the list of findings was fine and only the ranking answer was repaired: the sentence is still true', async () => {
    const good = happy['abc123-s2']().wave.legs[0].summary;
    const { doc } = await run({ ...happy, 'abc123-s2': () => { const w = happy['abc123-s2'](); w.wave.legs[0].summary = 'no block'; return w; },
      'abc123-q1': () => okWave([mkLeg('gemini', good)]) });
    expect(doc.lessons).toEqual([{ model: 'gemini', kind: 'answer-repaired', text: 'had to be asked again for one of its answers' }]);
  });

  test('the review came from a substitute and the unreadable ranking from the first model: nothing is said of the substitute', async () => {
    const bad = m => mkLeg(m, 'no block');
    const { doc } = await run({ ...happy, 'abc123-s1': o => okWave(o.models.map(m => ({ ...mkLeg(m, review(m)), ...(m === 'gemini' && { model: 'v/substitute' }) }))),
      'abc123-s2': () => { const w = happy['abc123-s2'](); w.wave.legs[0] = bad('gemini'); return w; },
      'abc123-q1': () => okWave([bad('gemini')]), 'abc123-q2': () => okWave([bad('gemini')]) });
    expect(doc).not.toHaveProperty('lessons');
  });

  test('twins, the first one dead after two attempts: its loss and its twin\'s pages each name the right seat', async () => {
    const votes = judgeOut(['Review A', 'Review B'], [{ id: 'A1', verdict: 'agree' }, { id: 'B1', verdict: 'agree' }]);
    const { doc } = await run({ ...happy,
      'abc123-s1': o => okWave(o.models.map((m, i) => (i === 0 ? mkLeg(m, '', 'error') : m === 'gemini' ? unopened(m) : mkLeg(m, review(m))))),
      'abc123-s1r1': o => okWave(o.models.map(m => mkLeg(m, '', 'error'))),
      'abc123-s2': o => okWave(o.models.map(m => mkLeg(m, votes))) }, { models: ['gemini', 'gemini', 'qwen'] });
    expect(doc.lessons).toEqual([
      { model: 'gemini', seat: 'gemini#1', kind: 'seat-lost', text: 'delivered no review, even after a second attempt' },
      ...ofUnopened({ model: 'gemini', seat: 'gemini#2' }),
    ]);
  });

  // The model of gemini's first attempt is on record; its second attempt leaves no leg at all.
  test.each([
    ['one seat: the lesson names the model', ['gemini', 'gpt', 'qwen'], { model: 'v/gemini' }],
    ['twins: the lesson keeps the bench name', ['gemini', 'gemini', 'qwen'], { model: 'gemini', seat: 'gemini#1' }],
  ])('a lost seat whose second attempt left nothing, %s', async (_name, models, who) => {
    const votes = judgeOut(['Review A', 'Review B'], [{ id: 'A1', verdict: 'agree' }, { id: 'B1', verdict: 'agree' }]);
    const { doc } = await run({ ...happy,
      'abc123-s1': o => okWave(o.models.map((m, i) => (i === 0 ? { ...mkLeg(m, '', 'error'), model: 'v/gemini' } : mkLeg(m, review(m))))),
      'abc123-s1r1': () => okWave([], 1, 'error'),
      'abc123-s2': o => okWave(o.models.map(m => mkLeg(m, votes))) }, { models });
    expect(doc.lessons).toEqual([{ ...who, kind: 'seat-lost', text: 'delivered no review' }]);
  });

  test('a task run says "answer"', async () => {
    const { doc } = await run({ ...happy, 'abc123-s1': o => okWave(o.models.map((m, i) => (i === 0 ? mkLeg(m, '', 'error') : mkLeg(m, review(m))))),
      'abc123-s1r1': o => okWave(o.models.map(m => mkLeg(m, review(m)))),
      'abc123-ch1': () => okWave([mkLeg('deepseek', 'Synthesis.\n\nANSWER: Converged')]) }, { intent: 'task' });
    expect(doc.lessons).toEqual([{ model: 'gemini', kind: 'seat-retried', text: 'needed a second attempt to deliver its answer' }]);
  });
});
