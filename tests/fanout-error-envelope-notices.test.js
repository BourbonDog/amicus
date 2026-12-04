// tests/fanout-error-envelope-notices.test.js
'use strict';

/**
 * A fan-out refused before any wave (sidecar/fanout.js :: runFanout's failPre: validation or the
 * budget gate) prints the --json error envelope; it now carries the council notices it was handed
 * and this process's notices in a top-level `notices` array. The refusal happens before any
 * engine, wave directory or leg.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { runFanout } = require('../src/sidecar/fanout');
const P = require('../src/utils/process-notices');

let tmp; let log;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fanout-envelope-'));
  log = jest.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => {
  log.mockRestore();
  P.resetProcessNotices();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('a validation refusal under --json: the envelope carries the council notices, then this process\'s', async () => {
  P.recordProcessNotice('Notice: project-level engine configuration was not loaded.');
  const r = await runFanout({ prompt: 'p', models: '', json: true, project: tmp, councilNotices: ['seat deepseek was not seated — r'] });
  expect(r.exitCode).toBe(1);
  expect(r.wave).toBeNull();
  expect(log).toHaveBeenCalledTimes(1); // stdout is one JSON document
  const doc = JSON.parse(log.mock.calls[0][0]);
  expect(doc.type).toBe('error');
  expect(doc.notices).toEqual(['seat deepseek was not seated — r', 'project-level engine configuration was not loaded.']);
  expect(fs.readdirSync(tmp)).toEqual([]); // refused before anything was written
});

// GREEN at base (preservation): named mutant NOTICESALWAYS (process-notices.js) reddens it.
test('nothing to carry: the envelope has no notices key', async () => {
  await runFanout({ prompt: 'p', models: '', json: true, project: tmp });
  expect(JSON.parse(log.mock.calls[0][0])).not.toHaveProperty('notices');
});
