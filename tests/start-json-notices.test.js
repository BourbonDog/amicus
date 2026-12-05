// tests/start-json-notices.test.js
'use strict';

/**
 * `start --json` (sidecar/start.js :: startSidecar): the run document gains a top-level `notices`
 * array when this process recorded a notice (utils/process-notices.js), and has no such key
 * otherwise; stdout stays one JSON document. Harness as tests/start-json.test.js: runHeadless is
 * mocked, nothing launches.
 */
const mockRunHeadless = jest.fn();
jest.mock('../src/headless', () => ({ ...jest.requireActual('../src/headless'), runHeadless: mockRunHeadless }));
jest.mock('../src/sidecar/context-builder', () => ({ buildContext: jest.fn(() => 'CTX'), parseDuration: jest.fn() }));
jest.mock('../src/utils/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() } }));

const fs = require('fs');
const os = require('os');
const path = require('path');
const { startSidecar } = require('../src/sidecar/start');
const P = require('../src/utils/process-notices');

let project; let logSpy;
beforeEach(() => {
  project = fs.mkdtempSync(path.join(os.tmpdir(), 'amicus-startjson-notices-'));
  logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
  mockRunHeadless.mockResolvedValue({ summary: 'S', completed: true, timedOut: false, aborted: false, taskId: 'x', toolCalls: [], exitCode: 0 });
});
afterEach(() => {
  logSpy.mockRestore();
  P.resetProcessNotices();
  fs.rmSync(project, { recursive: true, force: true });
});
const run = (taskId) => startSidecar({ model: 'openrouter/a/b', prompt: 'task', noUi: true, cwd: project, includeContext: false, json: true, taskId });

test('a recorded notice rides the run document', async () => {
  P.recordProcessNotice('Notice: project-level engine configuration was not loaded.\n');
  await run('feed00a1');
  expect(logSpy).toHaveBeenCalledTimes(1);
  const doc = JSON.parse(logSpy.mock.calls[0][0]);
  expect(doc.type).toBe('run');
  expect(doc.notices).toEqual(['project-level engine configuration was not loaded.']);
});

// GREEN at base (preservation): named mutant NOTICESALWAYS reddens it.
test('no notice: the run document has no notices key', async () => {
  await run('feed00a2');
  expect(logSpy).toHaveBeenCalledTimes(1);
  expect(JSON.parse(logSpy.mock.calls[0][0])).not.toHaveProperty('notices');
});
