// tests/cli-council-run-workspace-notice.test.js
'use strict';

/**
 * The CLI's Workspace notice (cli-handlers-council-run.js) for a run whose directory is outside the
 * project (#281, a local-tool run): the launch directory cannot find such a run, so the command it
 * offers names the --cwd that does. runCouncil is mocked and the Electron probe is a fake: nothing
 * launches.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

jest.mock('../src/council/run', () => ({ runCouncil: jest.fn() }));
const { runCouncil } = require('../src/council/run');
const { handleCouncilRun } = require('../src/cli-handlers-council-run');
const { isSafeDisplayDir } = require('../src/council/outside-run-hint');

let tmp; let outside; let out; let err; let briefingFile;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-notice-'));
  outside = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-notice-out-'));
  briefingFile = path.join(tmp, 'briefing.md');
  fs.writeFileSync(briefingFile, 'Review this.');
  out = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
  err = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
  runCouncil.mockReset();
  runCouncil.mockResolvedValue({ exitCode: 0, run: { runId: 'wsn281a', status: 'complete', exitCode: 0 } });
});
afterEach(() => {
  out.mockRestore();
  err.mockRestore();
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.rmSync(outside, { recursive: true, force: true });
});

const args = (extra = {}) => ({
  _: ['council', 'run'], cwd: tmp, 'prompt-file': briefingFile, models: 'gemini,gpt,qwen', 'run-id': 'wsn281a', ...extra,
});
const electron = { getElectronPath: () => '/fake/Electron.app' };
const workspaceLines = () => err.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('Council Workspace'));

test('an outside run: the Workspace notice names the --cwd that finds it', async () => {
  expect(await handleCouncilRun(args({ tools: 'read', 'out-dir': outside }), electron)).toBe(0);
  expect(isSafeDisplayDir(outside)).toBe(true); // a temp dir on this machine: the quoted form, not the placeholder
  expect(workspaceLines()).toEqual([
    `Notice: the Council Workspace can render this run live — open it with: amicus watch wsn281a --ui --cwd "${outside}"\n`,
  ]);
});

// GREEN at base (preservation): named mutant WATCHCWDALWAYS reddens it.
test('a run inside the project: the Workspace notice is unchanged', async () => {
  expect(await handleCouncilRun(args({ tools: 'webfetch' }), electron)).toBe(0);
  expect(workspaceLines()).toEqual([
    'Notice: the Council Workspace can render this run live — open it with: amicus watch wsn281a --ui\n',
  ]);
});
