// tests/council/repaired-findings.test.js
// A repaired review shows the findings that are counted (issue 242, item 1).
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { withCountedFindings } = require('../../src/council/repaired-findings');
const { validateFindings } = require('../../src/council/findings');
const { parseMdLite } = require('../../electron/workspace-ui/md-lite');
const { runStage1 } = require('../../src/council/run-stages');
const { buildJudgeBundle } = require('../../src/council/briefings-stage2');
const { buildSeats } = require('../../src/council/seats');

const finding = (claim) => ({ id: 1, severity: 'major', claim, location: 'loc', rationale: 'the-rationale' });
const block = (findings) => '```json\n' + JSON.stringify({ overall: 'o', findings }) + '\n```';
const HEAD = '--- FINDINGS AS COUNTED ---\n\n'
  + 'The findings list in this review was missing or not in the required form, so its author was asked to send it again.';
const SENT = ' This is the list that was sent, and the one that is counted.';
const UNCHECKED = ' Nothing could check it against the text above.';
const json = (findings) => '\n\n```json\n' + JSON.stringify({ findings }, null, 2) + '\n```';

describe('withCountedFindings', () => {
  const list = [finding('c')];

  test('checked against the original count: the exact section after the untouched text', () => {
    expect(withCountedFindings('Prose.\n', list, { unverified: false }))
      .toBe('Prose.\n\n\n' + HEAD + SENT + json(list));
  });

  test('unverified: one more sentence', () => {
    expect(withCountedFindings('Prose.', list, { unverified: true }))
      .toBe('Prose.\n\n' + HEAD + SENT + UNCHECKED + json(list));
  });

  test('no findings: said so, and no block', () => {
    expect(withCountedFindings('Prose.', [], { unverified: false }))
      .toBe('Prose.\n\n' + HEAD + ' The new list has no findings.');
    expect(withCountedFindings('Prose.', [], { unverified: true }))
      .toBe('Prose.\n\n' + HEAD + ' The new list has no findings.' + UNCHECKED);
  });

  test('a claim quoting a code fence parses back, even after a fence the review never closed', () => {
    const quoted = [finding('the ```json\n fence is ```js) dropped')];
    const out = withCountedFindings('Cut off.\n```json\n{"findings":[', quoted, { unverified: true });
    expect(validateFindings(out).findings).toEqual(quoted);
  });
});

describe('a review that ends inside a code fence', () => {
  const cut = 'Prose\n```json\n{"overall":"o","findings":[{"id":1,"claim":"foo ba';
  const added = (text, list) => withCountedFindings(text, list, { unverified: false });
  const tail = (list) => HEAD + (list.length ? SENT + json(list) : ' The new list has no findings.');

  test.each([
    ['with a list', cut, '```', [finding('c')]],
    ['with an empty list', cut, '```', []],
    ['opened with four backticks', 'Prose\n````md\n```\ninner', '````', [finding('c')]],
    ['opened with tildes', 'Prose\n~~~\n```\ninner', '~~~', [finding('c')]],
    ['opened with an indented fence', 'Prose\n  ```\ninner', '  ```', [finding('c')]],
  ])('%s: the fence is closed before the section', (_name, text, closer, list) => {
    expect(added(text, list)).toBe(`${text}\n${closer}\n\n${tail(list)}`);
  });

  test.each([
    ['a closed fence', 'Prose\n```js\nx\n```'],
    ['a longer closer', 'Prose\n```\nx\n`````  '],
    ['backticks inside a line', 'Prose ```x``` more'],
    ['```inline``` at the start of a line', '```x``` is wrong'],
    ['a closed fence that opens on a list item\'s line', '- ```js\n  x\n  ```\nDone.'],
    ['a closed fence in a numbered item', '1. ```js\n   x\n   ```'],
  ])('%s gains no line', (_name, text) => {
    expect(added(text, [])).toBe(`${text}\n\n${tail([])}`);
  });

  test('a review cut inside a fence that opens on a list item\'s line: closed at the item\'s indent', () => {
    const text = '- ```js\n  x';
    expect(added(text, [])).toBe(`${text}\n  \`\`\`\n\n${tail([])}`);
  });

  test.each([['a list', [finding('c')]], ['an empty list', []]])(
    'the viewer shows the heading and %s as their own blocks', (_name, list) => {
      const blocks = parseMdLite(added(cut, list));
      expect(blocks).toContainEqual({ t: 'p', text: '--- FINDINGS AS COUNTED ---' });
      expect(blocks.filter((b) => b.t === 'code').map((b) => b.text.startsWith('{\n  "findings"')))
        .toEqual(list.length ? [false, true] : [false]);
    });
});

describe('the keys that are printed', () => {
  test('only the known ones, in a fixed order: nothing else reaches the anonymous bundle', () => {
    const sent = { reviewer: 'gemini', unchecked: 'the config value', rationale: 'r', location: 'l',
      claim: 'c', severity: 'minor', id: 1 };
    const out = withCountedFindings('Prose.', [sent], { unverified: false });
    expect(out).not.toContain('gemini');
    expect(out.endsWith(json([{ id: 1, severity: 'minor', claim: 'c', location: 'l', rationale: 'r',
      unchecked: 'the config value' }]))).toBe(true);
  });
});

describe('through runStage1', () => {
  let tmp;
  beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'council-counted-')); });
  afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

  async function run(original, repairs) {
    const solos = [];
    const leg = (summary, waveId) => ({ taskId: `${waveId}-1`, waveId, model: 'gemini', modelInput: 'gemini',
      status: 'complete', summary, durationMs: 1, usage: { cost: { amount: 0, source: 'reported' } } });
    const okWave = (l) => ({ wave: { status: 'complete', legs: [l] }, exitCode: 0, leg: l });
    const ctx = {
      o: { briefing: 'material', models: ['gemini'], chair: 'deepseek', runId: 'r', runDir: tmp, timeout: 10,
        gateway: 'auto', date: '2026-12-27', seats: buildSeats(['gemini'], null, null) },
      launchers: {
        launchWave: async (opts) => okWave(leg(original, opts.waveId)),
        launchSolo: async (opts) => { solos.push(opts); return okWave(leg(repairs, opts.waveId)); },
      },
      addWave: () => {}, overBudget: () => false, degrade: { note: () => {} },
      scratchDir: path.join(tmp, '_scratch'),
    };
    const { reviews } = await runStage1(ctx);
    return { review: reviews[0], file: fs.readFileSync(path.join(tmp, 'review-gemini.md'), 'utf8'), solos };
  }

  const list = [finding('c')];
  const broken = 'Prose naming the bug.\n' + block([{ ...finding('c'), severity: 'huge' }]);

  test('an accepted repair: the review and its file gain the counted list; the repair saw the original', async () => {
    const { review, file, solos } = await run(broken, block(list));
    expect(review.conformance).toBe('repaired');
    expect(review.text).toBe(broken + '\n\n' + HEAD + SENT + json(list));
    expect(file).toBe(review.text);
    expect(solos[0].prompt).toContain('Prose naming the bug.');
    expect(solos[0].prompt).not.toContain('FINDINGS AS COUNTED');

    const bundle = buildJudgeBundle({ reviews: [{ label: 'Review A', text: review.text }],
      findings: [{ id: 'A1', severity: 'major', claim: 'c' }] });
    expect(bundle).toContain('the-rationale');
    expect(bundle).not.toContain('gemini');
  });

  test('an accepted repair of a review with no block says nothing could check it', async () => {
    const { review, file } = await run('Prose only.', block(list));
    expect(review.text).toBe('Prose only.\n\n' + HEAD + SENT + UNCHECKED + json(list));
    expect(file).toBe(review.text);
  });

  test.each([
    ['a refused repair', broken, block([finding('a'), { ...finding('b'), id: 2 }])],
    ['a failed repair', broken, 'still no json'],
    ['a clean seat', 'Fine.\n' + block(list), block(list)],
  ])('%s changes neither the review nor its file', async (_name, original, repairs) => {
    const { review, file } = await run(original, repairs);
    expect(review.text).toBe(original);
    expect(file).toBe(original);
  });
});
