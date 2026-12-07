// tests/council/judge-material-run.test.js
'use strict';
// Owner ruling 2026-12-06, end to end through runCouncil: the tally input says judges were shown the
// material (emit-when-true), a cut briefing raises ONE info note and does not move the exit code, and
// the coverage record carries what the judges were shown. RED at HEAD: all of it.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { runCouncil } = require('../../src/council/run');
const { JUDGE_MATERIAL_CAP_CHARS } = require('../../src/council/briefing-fence');
const { scriptedLaunchers, happyScript, baseOptions } = require('./helpers/fake-launchers');

let tmp;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'council-jm-')); });
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });
const deps = (launchers) => ({ launchers, appendRunFn: jest.fn(), statsFn: () => [], installSignalAbortFn: () => () => {} });
const readDoc = (name) => JSON.parse(fs.readFileSync(path.join(tmp, 'council-abc123', name), 'utf-8'));
const drive = (opts) => runCouncil(baseOptions(tmp, opts), deps(scriptedLaunchers(happyScript())));

test('a review run with a briefing: meta.judgeMaterial true in tally-input and tally, judgeMaterial in coverage, no cut note', async () => {
  const { exitCode } = await drive({});
  expect(exitCode).toBe(0);
  expect(readDoc('tally-input.json').meta.judgeMaterial).toBe(true);
  expect(readDoc('tally.json').meta.judgeMaterial).toBe(true);
  expect(readDoc('run.json').coverage.parts[0].judgeMaterial).toEqual({ shown: 21, total: 21 });
  expect(readDoc('verdict.json').coverage.parts[0].judgeMaterial).toEqual({ shown: 21, total: 21 });
  expect((readDoc('run.json').degrades || []).filter(d => d.channel === 'judge-material-cut')).toHaveLength(0);
});

test('no briefing, no flag: judgesSawMaterial is false and buildTallyInput leaves the key out; only the literal true writes it', () => {
  const { judgesSawMaterial } = require('../../src/council/coverage');
  const { buildTallyInput } = require('../../src/council/run-assemble');
  for (const briefing of ['', '   ', '\n \t', undefined, 42]) { expect(judgesSawMaterial({ briefing })).toBe(false); }
  expect(judgesSawMaterial({ briefing: 'x' })).toBe(true);
  const args = { runId: 'r', date: 'd', bench: ['a'], chair: 'c', reviews: [], judgeResults: [], chairStats: null };
  for (const flag of [undefined, false, 'yes', 1]) { expect('judgeMaterial' in buildTallyInput({ ...args, judgeMaterial: flag }).meta).toBe(false); }
  expect(buildTallyInput({ ...args, judgeMaterial: true }).meta.judgeMaterial).toBe(true);
});

test('a briefing over the cap: one info note, exit code unchanged, the bundle ends on the notice, coverage says how much', async () => {
  const briefing = `${'line of the diff\n'.repeat(JUDGE_MATERIAL_CAP_CHARS / 8)}`;
  const { exitCode } = await drive({ briefing });
  expect(exitCode).toBe(0);
  const notes = (readDoc('run.json').degrades || []).filter(d => d.channel === 'judge-material-cut');
  expect(notes).toHaveLength(1);
  expect(notes[0].kind).toBe('info');
  const jm = readDoc('run.json').coverage.parts[0].judgeMaterial;
  expect(jm.total).toBe(briefing.trim().length);
  expect(jm.shown).toBeLessThanOrEqual(JUDGE_MATERIAL_CAP_CHARS);
  expect(notes[0].data).toMatchObject({ shown: jm.shown, total: jm.total });
  expect(notes[0].why).toContain(`the briefing is ${jm.total} characters`);
  const bundle = fs.readFileSync(path.join(tmp, 'council-abc123', 'bundle-stage2.md'), 'utf-8');
  expect(bundle.endsWith(`[material cut to fit: ${jm.shown} of ${jm.total} characters shown; the rest was not shown to you]\n</council_briefing>`)).toBe(true);
  expect(readDoc('verdict.json').degraded).not.toBe(true);
});

// Owner-approved (task B10): a CUT material must not lift a raiser's mark.
// Named mutant "CUTSTILLLIFTS" (src/council/coverage.js :: judgesSawMaterial): ignore the cut flag; reddens "a briefing over the cap leaves meta.judgeMaterial out, so a marked finding with two agrees stays Unchecked".
test('a briefing over the cap leaves meta.judgeMaterial out, so a marked finding with two agrees stays Unchecked', async () => {
  const { tally } = require('../../src/council/tally');
  const { judgesSawMaterial } = require('../../src/council/coverage');
  const { buildTallyInput } = require('../../src/council/run-assemble');
  const big = 'x'.repeat(JUDGE_MATERIAL_CAP_CHARS + 1);
  expect(judgesSawMaterial({ briefing: big })).toBe(false);
  const meta = buildTallyInput({ runId: 'r', date: 'd', bench: ['a', 'b', 'c'], chair: 'z', reviews: [], judgeResults: [], chairStats: null, judgeMaterial: judgesSawMaterial({ briefing: big }) }).meta;
  expect('judgeMaterial' in meta).toBe(false);
  const rec = (m) => tally({ meta: m, findings: [{ id: 'F1', raiser: 'a', severity: 'major', unchecked: 'the callee' }], rankings: [],
    adjudications: [{ findingId: 'F1', judge: 'b', verdict: 'agree' }, { findingId: 'F1', judge: 'c', verdict: 'agree' }] }).findings[0];
  expect(rec(meta).tier).toBe('Unchecked');
  expect(rec({ ...meta, judgeMaterial: true }).tier).toBe('Confirmed');
});

test('end to end: over the cap tally.json has no meta.judgeMaterial (coverage still records the cut); at the cap it is true', async () => {
  await drive({ briefing: 'y'.repeat(JUDGE_MATERIAL_CAP_CHARS + 5) });
  expect('judgeMaterial' in readDoc('tally.json').meta).toBe(false);
  expect('judgeMaterial' in readDoc('tally-input.json').meta).toBe(false);
  expect(readDoc('run.json').coverage.parts[0].judgeMaterial).toEqual({ shown: JUDGE_MATERIAL_CAP_CHARS, total: JUDGE_MATERIAL_CAP_CHARS + 5 });
  fs.rmSync(path.join(tmp, 'council-abc123'), { recursive: true, force: true });
  await drive({ briefing: 'y'.repeat(JUDGE_MATERIAL_CAP_CHARS) });
  expect(readDoc('tally.json').meta.judgeMaterial).toBe(true);
});
