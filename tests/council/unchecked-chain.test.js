// tests/council/unchecked-chain.test.js
'use strict';
// #307 B2: a seat's `unchecked` mark, end to end with the REAL functions and no
// fakes between hops: findings JSON text -> validateFindings -> toGlobalFindings
// -> buildTallyInput -> tally -> buildVerdict (the last hop sits at the end of this file).
const { validateFindings } = require('../../src/council/findings');
const { toGlobalFindings } = require('../../src/council/anonymize');
const asm = require('../../src/council/run-assemble');
const { tally } = require('../../src/council/tally');
const { buildSeats } = require('../../src/council/seats');

const MARK = 'the callee in x.js was not in the excerpt';
const leg = (model) => ({
  taskId: `${model}-1`, model, modelInput: model, status: 'complete', summary: 's',
  durationMs: 1000, usage: { cost: { amount: 0.01, source: 'reported' } },
});
const seatText = (findings) => 'prose\n```json\n' + JSON.stringify({ overall: 'o', findings }) + '\n```';
const finding = (extra) => ({ id: 1, severity: 'major', claim: 'c', location: 'l', rationale: 'r', ...extra });

function run(rawMark) {
  const bench = ['gemini', 'gpt', 'qwen'];
  const reviews = bench.map((model, i) => {
    const v = validateFindings(seatText(i === 0 ? [finding(rawMark === undefined ? {} : { unchecked: rawMark })] : []));
    expect(v.ok).toBe(true);
    return { model, role: 'seat', conformance: 'clean', leg: leg(model),
      globalFindings: toGlobalFindings('ABC'[i], model, v.findings) };
  });
  const judgeResults = [
    { judge: 'gpt', ok: true, order: ['gemini', 'gpt', 'qwen'], adjudications: [{ id: 'A1', verdict: 'agree' }] },
    { judge: 'qwen', ok: true, order: ['gemini', 'qwen', 'gpt'], adjudications: [{ id: 'A1', verdict: 'agree' }] },
  ];
  const input = asm.buildTallyInput({
    runId: 'r', date: '2026-12-06', bench, chair: 'deepseek', reviews, judgeResults,
    chairStats: asm.buildRunStatsEntry({ leg: leg('deepseek'), role: 'chair', wasChair: true, conformance: 'clean' }),
    seats: buildSeats(bench, null, null),
  });
  return { input, result: tally(input) };
}

describe('a marked finding, end to end (through the tally)', () => {
  test('the string survives every hop and the tier is Unchecked, not Confirmed', () => {
    const { input, result } = run(` ${MARK} \u001b[31m `);
    expect(input.findings[0].unchecked).toBe(MARK);
    const f = result.findings.find(x => x.id === 'A1');
    expect(f.unchecked).toBe(MARK);
    expect(f.tier).toBe('Unchecked');
    expect(f.basis).toEqual({ a: 2, d: 0, n: 0 });
  });
  test('an unmarked finding with the same votes is Confirmed and has no unchecked key anywhere', () => {
    const { input, result } = run(undefined);
    expect('unchecked' in input.findings[0]).toBe(false);
    const f = result.findings.find(x => x.id === 'A1');
    expect(f.tier).toBe('Confirmed');
    expect('unchecked' in f).toBe(false);
  });
  test.each([[true], [''], [{}]])('a non-sentence mark %p does not fail the review and leaves the finding Confirmed', (v) => {
    const { result } = run(v);
    expect(result.findings.find(x => x.id === 'A1').tier).toBe('Confirmed');
  });
});

// The verdict hop (added by B3): buildVerdict is the last function that builds the document a reader opens.
const { buildVerdict } = require('../../src/council/verdict');
describe('a marked finding, through the verdict', () => {
  test('the string survives buildVerdict, and the tier is Unchecked', () => {
    const { result } = run(` ${MARK} `);
    const v = buildVerdict(result, []);
    const f = v.findings.find(x => x.id === 'A1');
    expect(f.unchecked).toBe(MARK);
    expect(f.tier).toBe('Unchecked');
    expect(v.tierCounts.Unchecked).toBe(1);
  });
  test('an unmarked finding has no unchecked key in the verdict and no Unchecked in its tierCounts', () => {
    const { result } = run(undefined);
    const v = buildVerdict(result, []);
    expect('unchecked' in v.findings.find(x => x.id === 'A1')).toBe(false);
    expect('Unchecked' in v.tierCounts).toBe(false);
  });
});
