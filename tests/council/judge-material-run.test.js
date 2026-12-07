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

test('a run with an empty briefing keeps the key out of every document', async () => {
  await drive({ briefing: '' }).catch(() => {});
  for (const f of ['tally-input.json', 'tally.json']) {
    if (fs.existsSync(path.join(tmp, 'council-abc123', f))) { expect('judgeMaterial' in readDoc(f).meta).toBe(false); }
  }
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
