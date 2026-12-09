// tests/council/judges-read-chain.test.js
'use strict';
// #307 step 4, Task 7: the judgesRead flag crosses every hop the judgeMaterial flag crosses: buildTallyInput -> tally
// (provisional) -> applyDebate (spreads the tally input) -> run-finish's meta spread -> tally (final) -> writeTallyFiles
// (tally.json). All hops call the real functions except run-finish's meta spread, which is an inline expression in
// finishRun (not exported) and is MIRRORED here by a line copied from it. RED at HEAD: buildTallyInput drops the key.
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

test('judgesRead survives buildTallyInput, tally, the debate reassembly, a mirrored copy of the run-finish meta spread and tally.json, and lifts the mark at the end', () => {
  const cut = 'x'.repeat(JUDGE_MATERIAL_CAP_CHARS + 1);
  expect(judgesSawMaterial({ briefing: cut })).toBe(false);          // the material was cut: judgeMaterial stays out
  const input = inputFor({ judgeMaterial: judgesSawMaterial({ briefing: cut }), judgesRead: true });
  expect(input.meta.judgesRead).toBe(true);
  expect('judgeMaterial' in input.meta).toBe(false);
  expect(tally(input).findings[0].tier).toBe('Confirmed');           // the provisional tally already lifts
  const { input: debated } = applyDebate({ tallyInput: input, defenseByRaiser: {}, revoteByJudge: {} });
  expect(debated.meta.judgesRead).toBe(true);
  const finalInput = { ...debated, meta: { ...debated.meta, chair: 'z' } };   // MIRRORS run-finish.js :: finishRun (line 39), which is not callable on its own
  const record = tally(finalInput);
  expect(record.meta.judgesRead).toBe(true);
  expect(record.findings[0].tier).toBe('Confirmed');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jr-chain-'));
  try {
    writeTallyFiles({ runDir: dir, tallyInput: finalInput, record });
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'tally.json'), 'utf8')).meta.judgesRead).toBe(true);
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'tally-input.json'), 'utf8')).meta.judgesRead).toBe(true);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('without the flag the same chain leaves the mark Unchecked and writes no judgesRead key', () => {
  const input = inputFor({});
  expect('judgesRead' in input.meta).toBe(false);
  const { input: debated } = applyDebate({ tallyInput: input, defenseByRaiser: {}, revoteByJudge: {} });
  const record = tally({ ...debated, meta: { ...debated.meta, chair: 'z' } });
  expect('judgesRead' in record.meta).toBe(false);
  expect(record.findings[0].tier).toBe('Unchecked');
});
