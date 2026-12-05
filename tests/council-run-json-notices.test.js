// tests/council-run-json-notices.test.js
'use strict';

/**
 * `council run --json` (cli-handlers-council-run.js :: handleCouncilRun): the run document on
 * stdout, and the error envelope of an exit-1 run, gain a top-level `notices` array when this
 * process recorded a notice (utils/process-notices.js); without one, neither has the key. The
 * engine (council/run.js :: runCouncil) is mocked; nothing launches. stdout stays one JSON document.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

jest.mock('../src/council/run', () => ({ runCouncil: jest.fn() }));
const { runCouncil } = require('../src/council/run');
const { handleCouncilRun } = require('../src/cli-handlers-council-run');
const P = require('../src/utils/process-notices');

let tmp; let out; let err; let briefingFile;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-council-notices-'));
  briefingFile = path.join(tmp, 'briefing.md');
  fs.writeFileSync(briefingFile, 'Review this.');
  out = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
  err = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
  runCouncil.mockReset();
});
afterEach(() => {
  out.mockRestore(); err.mockRestore();
  P.resetProcessNotices();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const args = () => ({ _: ['council', 'run'], json: true, cwd: tmp, 'prompt-file': briefingFile, models: 'gemini,gpt,qwen' });
const onlyDoc = () => {
  expect(out).toHaveBeenCalledTimes(1);
  return JSON.parse(String(out.mock.calls[0][0]));
};
const LINE = 'Notice: project-level engine configuration was not loaded.';

test('a recorded notice rides the council-run document; the engine\'s own run object is not changed', async () => {
  const run = { schemaVersion: 2, type: 'council-run', runId: 'r1', status: 'complete' };
  runCouncil.mockResolvedValue({ exitCode: 0, run });
  P.recordProcessNotice(LINE);
  expect(await handleCouncilRun(args())).toBe(0);
  expect(onlyDoc()).toEqual({ ...run, notices: ['project-level engine configuration was not loaded.'] });
  expect(run).not.toHaveProperty('notices');
});

test('an exit-1 run: the error envelope carries the notice', async () => {
  runCouncil.mockResolvedValue({ exitCode: 1, run: { status: 'error', error: { code: 'COUNCIL_QUORUM', message: 'only 1 survived' } } });
  P.recordProcessNotice(LINE);
  expect(await handleCouncilRun(args())).toBe(1);
  const doc = onlyDoc();
  expect(doc.type).toBe('error');
  expect(doc.notices).toEqual(['project-level engine configuration was not loaded.']);
});

test('a pre-flight refusal: the error envelope carries the notice', async () => {
  P.recordProcessNotice(LINE);
  expect(await handleCouncilRun({ ...args(), models: 'gemini' })).toBe(1);
  const doc = onlyDoc();
  expect(doc.type).toBe('error');
  expect(doc.notices).toEqual(['project-level engine configuration was not loaded.']);
  expect(runCouncil).not.toHaveBeenCalled();
});

// GREEN at base (preservation): named mutant NOTICESALWAYS reddens it.
test('no notice: neither document has a notices key', async () => {
  runCouncil.mockResolvedValue({ exitCode: 0, run: { schemaVersion: 2, type: 'council-run', runId: 'r1', status: 'complete' } });
  await handleCouncilRun(args());
  expect(onlyDoc()).not.toHaveProperty('notices');
});
