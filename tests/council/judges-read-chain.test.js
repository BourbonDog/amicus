// tests/council/judges-read-chain.test.js
'use strict';
// #307 step 4 (owner decision 12): judges that read the copy do not lift a raiser's `unchecked` mark; only judges given
// the whole material do. Followed through every hop the tally input crosses: buildTallyInput -> tally (provisional) ->
// applyDebate (spreads the tally input) -> run-finish's meta spread -> tally (final) -> writeTallyFiles (tally.json).
// All hops call the real functions except run-finish's meta spread, which is an inline expression in finishRun (not
// exported) and is MIRRORED here by a line copied from it.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { buildTallyInput, writeTallyFiles } = require('../../src/council/run-assemble');
const { tally } = require('../../src/council/tally');
const { applyDebate } = require('../../src/council/debate');
const { judgesSawMaterial } = require('../../src/council/coverage');
const { JUDGE_MATERIAL_CAP_CHARS } = require('../../src/council/briefing-fence');

const inputFor = (extra) => buildTallyInput({
  runId: 'r', date: 'd', bench: ['a', 'b', 'c'], chair: 'z', chairStats: null, ...extra,
  reviews: [{ model: 'a', role: 'seat', leg: null, globalFindings: [
    { id: 'F1', raiser: 'a', severity: 'major', claim: 'x', unchecked: 'the callee in x.js' }] }],
  judgeResults: ['b', 'c'].map((judge) => ({ ok: true, judge, order: ['a'], adjudications: [{ id: 'F1', verdict: 'agree' }] })),
});

// What this test proves: buildTallyInput drops a judgesRead argument, so no hop carries the key, and with the material
// cut the two-agree finding stays Unchecked. The input never carries judgesRead, so tally.js's LIFTONREAD mutant does not
// redden it; the guard for that is tests/council/tally.test.js "marked, two agrees, judgesRead alone is Unchecked".
test('a judgesRead argument is dropped by buildTallyInput; with the material cut no hop carries the key and the two-agree finding stays Unchecked', () => {
  const cut = 'x'.repeat(JUDGE_MATERIAL_CAP_CHARS + 1);
  expect(judgesSawMaterial({ briefing: cut })).toBe(false);          // the material was cut: judgeMaterial stays out
  // `judgesRead: true` is what an unreleased build of this branch passed here; buildTallyInput takes no such argument now.
  const input = inputFor({ judgeMaterial: judgesSawMaterial({ briefing: cut }), judgesRead: true });
  expect('judgesRead' in input.meta).toBe(false);
  expect('judgeMaterial' in input.meta).toBe(false);
  expect(tally(input).findings[0].tier).toBe('Unchecked');
  const { input: debated } = applyDebate({ tallyInput: input, defenseByRaiser: {}, revoteByJudge: {} });
  const finalInput = { ...debated, meta: { ...debated.meta, chair: 'z' } };   // MIRRORS run-finish.js :: finishRun, which is not callable on its own
  const record = tally(finalInput);
  expect('judgesRead' in record.meta).toBe(false);
  expect(record.findings[0].tier).toBe('Unchecked');
  expect(record.findings[0].unchecked).toBe('the callee in x.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jr-chain-'));
  try {
    writeTallyFiles({ runDir: dir, tallyInput: finalInput, record });
    expect('judgesRead' in JSON.parse(fs.readFileSync(path.join(dir, 'tally.json'), 'utf8')).meta).toBe(false);
    expect('judgesRead' in JSON.parse(fs.readFileSync(path.join(dir, 'tally-input.json'), 'utf8')).meta).toBe(false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the whole material given: the same chain lifts the mark (judgeMaterial is the one lift)', () => {
  const input = inputFor({ judgeMaterial: judgesSawMaterial({ briefing: 'Review this.' }) });
  expect(input.meta.judgeMaterial).toBe(true);
  const { input: debated } = applyDebate({ tallyInput: input, defenseByRaiser: {}, revoteByJudge: {} });
  const record = tally({ ...debated, meta: { ...debated.meta, chair: 'z' } });
  expect(record.findings[0].tier).toBe('Confirmed');
  expect(record.findings[0].unchecked).toBe('the callee in x.js');
});
