'use strict';

/**
 * N-01: the fanout half of the leg record and its one human surface.
 * Named mutants (red sets measured 2026-12-03, lane n01):
 *   WAVELATEDROPPED        utils/leg-riders.js — delete the `lateError` spread.
 *                          -> reds 'legRiders carries …', 'the note sits right after …', 'promoted AND late: …'
 *                             here, and the e2e solo '--json: …', '--json start: no file, stream or ledger row …'
 *                             and fanout 'metadata.json, the returned document and wave.json …'.
 *   SCRUBKEEPSLATE         fanout-leg-meta.js :: clearAttemptFields — remove `'lateError'` from the list.
 *                          -> reds 'clearAttemptFields drops lateError …'.
 *   FANOUTLATENOTEDROPPED  fanout-output.js — delete `if (late) { lines.push(late); }`.
 *                          -> reds 'the note sits right after …', 'promoted AND late: …' and the e2e fanout
 *                             'metadata.json, the returned document and wave.json …'.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const Ajv2020 = require('ajv/dist/2020');
const { legRiders } = require('../src/utils/leg-riders');
const { clearAttemptFields } = require('../src/sidecar/fanout-leg');
const { formatWaveHuman } = require('../src/sidecar/fanout-output');
const { buildRunResult, buildWaveResult } = require('../src/utils/result-schema');

const LATE = 'Key limit exceeded (monthly limit).';
const LATE_NOTE = `Note: the engine reported an error after this leg's text was produced: ${LATE}`;

test('legRiders carries a non-blank string, last; anything else is dropped', () => {
  const r = legRiders({ finish: 'stop', promoted: true, lateError: LATE });
  expect(r.lateError).toBe(LATE);
  expect(Object.keys(r)).toEqual(['finish', 'promoted', 'lateError']);
  for (const bad of [42, '', '  ', null, { a: 1 }]) { expect('lateError' in legRiders({ lateError: bad })).toBe(false); }
});

test('clearAttemptFields drops lateError before a substitute attempt', () => {
  const legDir = fs.mkdtempSync(path.join(os.tmpdir(), 'n01-scrub-'));
  try {
    fs.writeFileSync(path.join(legDir, 'metadata.json'), JSON.stringify({ taskId: 'w1-1', status: 'complete', lateError: LATE, finish: 'stop' }));
    clearAttemptFields(legDir);
    const meta = JSON.parse(fs.readFileSync(path.join(legDir, 'metadata.json'), 'utf-8'));
    expect('lateError' in meta).toBe(false);
    expect('finish' in meta).toBe(false); // control: the family it joins
    expect(meta.taskId).toBe('w1-1');
  } finally { fs.rmSync(legDir, { recursive: true, force: true }); }
});

describe('formatWaveHuman', () => {
  const leg = (extra) => buildRunResult({ taskId: 'w1-1', metadata: { model: 'x/y', status: 'complete', ...extra }, summary: 'The answer.', modelInput: 'xy', waveId: 'w1' });
  test('the note sits right after the leg text, inside its section', () => {
    const lines = formatWaveHuman(buildWaveResult({ waveId: 'w1', legs: [leg({ lateError: LATE })] })).split('\n');
    expect(lines[lines.indexOf('The answer.') + 1]).toBe(LATE_NOTE);
  });
  test('promoted AND late: the reasoning-only note first', () => {
    const lines = formatWaveHuman(buildWaveResult({ waveId: 'w1', legs: [leg({ lateError: LATE, promoted: true, finish: 'stop' })] })).split('\n');
    const i = lines.indexOf('The answer.');
    expect(lines[i + 1]).toMatch(/^Note: the text shown is the model's reasoning/);
    expect(lines[i + 2]).toBe(LATE_NOTE);
  });
  test('a leg without the rider prints no such line', () => {
    expect(formatWaveHuman(buildWaveResult({ waveId: 'w1', legs: [leg({})] }))).not.toContain('engine reported an error');
  });
});

describe('the published schemas declare the field', () => {
  const compile = (name) => new Ajv2020({ allErrors: true, strict: true })
    .compile(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'schemas', `${name}.schema.json`), 'utf-8')));
  test('run.schema.json accepts a run document with lateError and rejects a non-string', () => {
    const doc = buildRunResult({ taskId: 't1', metadata: { model: 'x/y', status: 'complete', lateError: LATE }, summary: 's' });
    const validate = compile('run');
    expect(validate(doc)).toBe(true);
    expect(validate({ ...doc, lateError: 42 })).toBe(false);
  });
  test('wave.schema.json accepts a wave whose leg carries lateError', () => {
    const legDoc = buildRunResult({ taskId: 'w1-1', metadata: { model: 'x/y', status: 'complete', lateError: LATE }, summary: 's', waveId: 'w1' });
    const validate = compile('wave');
    const wave = buildWaveResult({ waveId: 'w1', legs: [legDoc] });
    expect(validate(wave)).toBe(true);
    // fix round 1 (review M6): the declaration bites — a non-string rider on a leg is rejected (named mutant
    // "WAVESCHEMAUNDECLARED": delete the wave schema's `lateError` block -> reds this line).
    expect(validate({ ...wave, legs: [{ ...wave.legs[0], lateError: 42 }] })).toBe(false);
  });
});
