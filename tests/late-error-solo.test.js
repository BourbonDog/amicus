'use strict';

/**
 * N-01 (owner decision 2026-12-03): the solo writers of a leg's record and the solo stderr note.
 *
 * Named mutants (red sets measured 2026-12-03, lane n01):
 *   SOLOLATEDROPPED    session-utils.js :: finalizeSession — delete the `lateError` stamp line.
 *                      -> reds 'a completed result with a rider stamps it', 'a result without one removes …',
 *                         'a completed result carries the rider …' here, and the e2e solo 'human: …', '--json: …'
 *                         and '--json start: no file, stream or ledger row carries the key'.
 *   STALELATE          same line — drop its `else { delete metadata.lateError; }`.
 *                      -> reds 'a result without one removes a stale rider; …'.
 *   SHAREDLATEDROPPED  session-finalize.js — drop `, lateError: result && result.lateError` from the opts.
 *                      -> reds 'a completed result carries the rider onto metadata.json'.
 *   SHAREDSTALELATE    session-finalize.js — drop `delete metadata.lateError;` from the error branch.
 *                      -> reds 'an error result REMOVES a stale rider …'.
 *   RESUMESTALELATE    resume.js :: updateSessionStatus — drop ` delete meta.lateError;` from the reopen line.
 *                      -> reds "resume's reopen drops the previous attempt's lateError" and (fix round 1, M7)
 *                         tests/late-error-reopen.test.js 'a resume that ends in error drops the rider …'; a CLEAN
 *                         resume is cleared by finalizeSession anyway.
 *   NOTEORDERSWAPPED   session-utils.js :: soloNotes — swap the two array entries.
 *                      -> reds 'promoted AND late: …'.
 *   NOTEONERROR        session-utils.js :: soloNotes — delete the `status === 'error'` branch.
 *                      -> reds 'an error status prints its reason once and no late-error note …' and 'the reason is redacted …'.
 *   LATENOTEONSTDOUT   session-utils.js :: outputSummary — print notes with console.log instead of stderr.
 *                      -> reds 'outputSummary: the note goes to stderr, never stdout' and the e2e 'human: …'.
 */

jest.mock('../src/utils/logger', () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));

const fs = require('fs');
const os = require('os');
const path = require('path');
const { finalizeSession, soloNotes, outputSummary } = require('../src/sidecar/session-utils');
const { finalizeHeadlessResult } = require('../src/sidecar/session-finalize');
const { updateSessionStatus } = require('../src/sidecar/resume');

const LATE = 'Key limit exceeded (monthly limit).';
const LATE_NOTE = `Note: the engine reported an error after this leg's text was produced: ${LATE}`;

let dir;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'n01-solo-')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

function seed(extra = {}) {
  const meta = { taskId: 't1', status: 'running', createdAt: new Date().toISOString(), filesWritten: [], ...extra };
  fs.writeFileSync(path.join(dir, 'metadata.json'), JSON.stringify(meta));
  return meta;
}
const onDisk = () => JSON.parse(fs.readFileSync(path.join(dir, 'metadata.json'), 'utf-8'));

describe('finalizeSession stamps lateError emit-when-set and removes a stale one', () => {
  test('a completed result with a rider stamps it', () => {
    finalizeSession(dir, 'answer', dir, seed(), { status: 'complete', lateError: LATE });
    expect(onDisk().lateError).toBe(LATE);
  });
  test('a result without one removes a stale rider; a non-string is never stamped', () => {
    finalizeSession(dir, 'answer', dir, seed({ lateError: 'old' }), { status: 'complete' });
    expect('lateError' in onDisk()).toBe(false);
    finalizeSession(dir, 'answer', dir, seed(), { status: 'complete', lateError: 42 });
    expect('lateError' in onDisk()).toBe(false);
  });
});

describe('finalizeHeadlessResult (the MCP in-process writer)', () => {
  test('a completed result carries the rider onto metadata.json', () => {
    finalizeHeadlessResult(dir, { completed: true, summary: 'answer', lateError: LATE }, os.tmpdir(), seed());
    const m = onDisk();
    expect(m.status).toBe('complete');
    expect(m.lateError).toBe(LATE);
  });
  test('an error result REMOVES a stale rider from an earlier completed turn', () => {
    finalizeHeadlessResult(dir, { completed: false, error: 'boom' }, os.tmpdir(), seed({ lateError: 'old' }));
    const m = onDisk();
    expect(m.status).toBe('error');
    expect('lateError' in m).toBe(false);
  });
});

test("resume's reopen drops the previous attempt's lateError", () => {
  seed({ status: 'complete', lateError: 'old' });
  updateSessionStatus(dir, 'running');
  expect(onDisk().status).toBe('running');
  expect('lateError' in onDisk()).toBe(false);
});

describe('soloNotes / outputSummary', () => {
  test('a completed result with a rider gets the late-error note', () => {
    expect(soloNotes({ completed: true, lateError: LATE })).toEqual([LATE_NOTE]);
  });
  test('promoted AND late: the reasoning-only note first, then the late-error note', () => {
    const notes = soloNotes({ completed: true, promoted: true, finish: 'stop', lateError: LATE,
      usage: { tokens: { input: 1, output: 1, reasoning: 5, cacheRead: 0, cacheWrite: 0 } } });
    expect(notes).toHaveLength(2);
    expect(notes[0]).toMatch(/^Note: the text shown is the model's reasoning/);
    expect(notes[1]).toBe(LATE_NOTE);
  });
  test('an error status prints its reason once and no late-error note; no rider and no reason print nothing', () => {
    expect(soloNotes({ completed: false, error: LATE, lateError: LATE })).toEqual([`Note: the run failed: ${LATE}`]);
    expect(soloNotes({ completed: true })).toEqual([]);
    expect(soloNotes({ completed: false })).toEqual([]);
    expect(soloNotes(null)).toEqual([]);
  });
  test('the reason is redacted, then collapsed to one line with no control character', () => {
    const key = `sk-or-v1-${'0123456789abcdef'.repeat(4)}`;
    const esc = String.fromCodePoint(0x1b);
    expect(soloNotes({ completed: false, error: `bad key ${key}\nsecond ${esc}[31mline` }))
      .toEqual(['Note: the run failed: bad key <redacted> second line']);
  });
  test('an aborted or timed-out run prints what it did: its late-error note, no failure note', () => {
    expect(soloNotes({ completed: false, aborted: true, lateError: LATE })).toEqual([LATE_NOTE]);
    expect(soloNotes({ completed: false, timedOut: true, lateError: LATE })).toEqual([LATE_NOTE]);
  });
  test('outputSummary: the note goes to stderr, never stdout', () => {
    const out = jest.spyOn(console, 'log').mockImplementation(() => {});
    const err = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      outputSummary('answer', { completed: true, lateError: LATE });
      expect(out.mock.calls.map((c) => c.join(' ')).join('\n')).not.toContain('engine reported an error');
      expect(err.mock.calls.map((c) => c[0])).toEqual([`${LATE_NOTE}\n`]);
    } finally { out.mockRestore(); err.mockRestore(); }
  });
});
