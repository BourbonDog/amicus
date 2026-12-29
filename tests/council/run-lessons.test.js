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
    ['lost twice', [lost('m'), superseded('m')], [], ['seat-lost: delivered no review, even after a second attempt']],
    ['retried', [row('m', { waveId: 'r-s1r1' }), superseded('m')], [], ['seat-retried: needed a second attempt to deliver its review']],
    ['repaired', [row('m', { conformance: 'repaired' })], [], ['answer-repaired: one of its answers had to be repaired before it could be read']],
    ['unreadable', [row('m', { conformance: 'unstructured' })], [], ['answer-unreadable: one of its answers could not be read']],
    ['not delivered, so not called unreadable', [lost('m', { conformance: 'unstructured' })], [], ['seat-lost: delivered no review']],
    ['one search refused', [row('m')], [web('m', { searches: { ok: 3, failed: 1, limited: 1 } })],
      ['searches-refused: 1 of its 4 web searches was refused for too many requests']],
    ['more refused', [row('m')], [web('m', { searches: { ok: 1, failed: 3, limited: 2 } })],
      ['searches-refused: 2 of its 4 web searches were refused for too many requests']],
    ['the only search refused', [row('m')], [web('m', { searches: { ok: 0, failed: 1, limited: 1 } })],
      ['searches-refused: its only web search was refused for too many requests']],
    ['failed for another reason', [row('m')], [web('m', { searches: { ok: 1, failed: 3 } })], []],
    ['none of three opened', [row('m')], [web('m', { cited: cites('none', 'search', 'none') })],
      ['pages-not-opened: cited 3 addresses and never opened 3 of them']],
    ['one of three', [row('m')], [web('m', { cited: cites('opened', 'search', 'opened') })],
      ['pages-not-opened: cited 3 addresses and never opened 1 of them']],
    ['one of one', [row('m')], [web('m', { cited: cites('search') })], ['pages-not-opened: cited 1 address and never opened it']],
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
    expect(facts).toEqual(['a', 'b', 'c'].map(model => ({ model, delivered: true, retried: false, conformance: 'clean' })));
  });

  test('a seat that answered only in its reasoning channel delivered nothing', () => {
    expect(seatFactsOf({ runStats: [row('a', { promoted: true })] })[0].delivered).toBe(false);
  });

  test('the web fields: searches, pages opened, addresses cited; elsewhere and failed are not "not opened"', () => {
    const pages = [{ url: 'https://site.org/0', status: 'opened' }, { url: 'https://site.org/1', status: 'failed' }];
    const sources = [web('a', { searches: { ok: 2, failed: 1, limited: 1 }, pages, cited: cites('opened', 'failed', 'elsewhere', 'search', 'none') })];
    const [a, b] = seatFactsOf({ runStats: [row('a'), row('b')], sources });
    expect(a).toMatchObject({ searches: { ok: 2, failed: 1, limited: 1 }, pagesOpened: 1, cited: 5, citedNotOpened: 2 });
    expect(Object.keys(b)).toEqual(['model', 'delivered', 'retried', 'conformance']);
  });

  test.each(['r-d1', 'r-rv'])('a debate answer that was asked for again (%s) is not a second attempt at the review', (waveId) => {
    expect(seatFactsOf({ runStats: [row('a'), superseded('a', waveId)] })[0].retried).toBe(false);
  });

  test.each(['r-s1r1', 'r-c1r1', 'r-l2r1', 'r-s1o1'])('a row from the retry wave %s is a second attempt, with no superseded row too', (waveId) => {
    expect(seatFactsOf({ runStats: [row('a', { waveId })] })[0].retried).toBe(true);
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
      await runCouncil(baseOptions(tmp, over), { launchers: scriptedLaunchers(script), appendRunFn: jest.fn(), statsFn: () => [], installSignalAbortFn: () => () => {} });
      const read = f => fs.readFileSync(path.join(tmp, 'council-abc123', f), 'utf-8');
      return { read, doc: JSON.parse(read('run.json')), stderr: spy.mock.calls.map(c => c[0]).join('') };
    } finally { spy.mockRestore(); }
  }
  const status = async () => JSON.parse((await require('../../src/mcp-server').handlers.amicus_status({ taskId: 'abc123' }, tmp)).content[0].text);
  const unopened = (model) => ({ ...mkLeg(model, review(model)), sources: { searches: { ok: 1, failed: 0 }, pages: [], cited: cites('search', 'none', 'none') } });
  const happy = happyScript();
  const NOT_OPENED = 'cited 3 addresses and never opened 3 of them';

  test('a seat that opened nothing: in run.json and in amicus_status with the notes file, and in no prompt', async () => {
    const { read, doc, stderr } = await run({ ...happy, 'abc123-s1': o => okWave(o.models.map(m => (m === 'gpt' ? unopened(m) : mkLeg(m, review(m))))) });
    const lessons = [{ model: 'gpt', kind: 'pages-not-opened', text: NOT_OPENED }];
    expect(doc.lessons).toEqual(lessons);
    expect(validate(doc) || validate.errors).toBe(true);
    expect(validate({ ...doc, lessons: [{ ...lessons[0], kind: 'other' }] })).toBe(false);
    expect(await status()).toMatchObject({ status: 'complete', lessons, notesFile: userNotesPath() });
    for (const f of ['bundle-stage2.md', 'chair-packet.md', 'verdict.json', 'report.html']) { expect(read(f)).not.toContain('never opened'); }
    expect(stderr).not.toContain('never opened');
  });

  test('a clean run has no lessons key, and its status has neither field', async () => {
    const { doc } = await run(happy);
    expect(doc.status).toBe('complete');
    expect(doc).not.toHaveProperty('lessons');
    const body = await status();
    expect(body).not.toHaveProperty('lessons');
    expect(body).not.toHaveProperty('notesFile');
  });

  test('the list of findings was fine and only the ranking answer was repaired: the sentence is still true', async () => {
    const good = happy['abc123-s2']().wave.legs[0].summary;
    const { doc } = await run({ ...happy, 'abc123-s2': () => { const w = happy['abc123-s2'](); w.wave.legs[0].summary = 'no block'; return w; },
      'abc123-q1': () => okWave([mkLeg('gemini', good)]) });
    expect(doc.lessons).toEqual([{ model: 'gemini', kind: 'answer-repaired', text: 'one of its answers had to be repaired before it could be read' }]);
  });

  test('twins, the first one dead after two attempts: its loss and its twin\'s pages each name the right seat', async () => {
    const votes = judgeOut(['Review A', 'Review B'], [{ id: 'A1', verdict: 'agree' }, { id: 'B1', verdict: 'agree' }]);
    const { doc } = await run({ ...happy,
      'abc123-s1': o => okWave(o.models.map((m, i) => (i === 0 ? mkLeg(m, '', 'error') : m === 'gemini' ? unopened(m) : mkLeg(m, review(m))))),
      'abc123-s1r1': o => okWave(o.models.map(m => mkLeg(m, '', 'error'))),
      'abc123-s2': o => okWave(o.models.map(m => mkLeg(m, votes))) }, { models: ['gemini', 'gemini', 'qwen'] });
    expect(doc.lessons).toEqual([
      { model: 'gemini', seat: 'gemini#1', kind: 'seat-lost', text: 'delivered no review, even after a second attempt' },
      { model: 'gemini', seat: 'gemini#2', kind: 'pages-not-opened', text: NOT_OPENED },
    ]);
  });

  test('a task run says "answer"', async () => {
    const { doc } = await run({ ...happy, 'abc123-s1': o => okWave(o.models.map((m, i) => (i === 0 ? mkLeg(m, '', 'error') : mkLeg(m, review(m))))),
      'abc123-s1r1': o => okWave(o.models.map(m => mkLeg(m, review(m)))),
      'abc123-ch1': () => okWave([mkLeg('deepseek', 'Synthesis.\n\nANSWER: Converged')]) }, { intent: 'task' });
    expect(doc.lessons).toEqual([{ model: 'gemini', kind: 'seat-retried', text: 'needed a second attempt to deliver its answer' }]);
  });
});
