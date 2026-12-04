// tests/engine-folder-refusal-cli.test.js
'use strict';

/**
 * How the engine-folder refusal (src/utils/engine-path-first.js :: refuseEngineFolder, run first in
 * opencode-client.js :: startServer) reaches a CLI user: the real runHeadless -> the real
 * startServer from a working folder holding a planted engine-named script. The run ends with
 * `Failed to start server: <the sentence>`, the error logger writes the sentence to stderr, and
 * the run's terminal state is an error with exit code 1 (sidecar/session-finalize.js ::
 * resolveTerminalState, which sidecar/start.js uses for `amicus start`). The engine-binary check
 * and self-heal are stubbed to "missing", so nothing past the refusal can ever reach the SDK.
 */
jest.mock('../src/utils/path-setup', () => ({
  ...jest.requireActual('../src/utils/path-setup'),
  ensureNodeModulesBinInPath: jest.fn(),
  hasOpencodeBinary: jest.fn(() => false),
}));
jest.mock('../src/utils/engine-ensure', () => ({ ensureEngine: jest.fn(async () => ({ ok: false, reason: 'stubbed' })) }));

const fs = require('fs');
const os = require('os');
const path = require('path');
const { runHeadless } = require('../src/headless');
const { resolveTerminalState } = require('../src/sidecar/session-finalize');
const { plantDecoys } = require('./helpers/decoy-project');

const winTest = process.platform === 'win32' ? test : test.skip;
const SENTENCE = 'amicus did not start the engine: a file in this folder has the same name as the engine program (opencode.cmd), '
  + 'and amicus will not start the engine from a folder that holds one. Run amicus from another folder or rename the file.';

winTest('Windows only: a run started from a folder holding opencode.cmd fails with the refusal on stderr and exit code 1', async () => {
  const d = plantDecoys([['opencode', '.cmd']], { interpreterLine: true });
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-refusal-project-'));
  const written = [];
  const errSpy = jest.spyOn(console, 'error').mockImplementation((...a) => { written.push(a.join(' ')); });
  const saved = process.cwd();
  let result;
  let ran;
  try {
    process.chdir(d.dir);
    result = await runHeadless('openrouter/a/b', 'sys', 'user', 'task1234', project, 60000, 'build', { retryDelayMs: 1 });
  } finally {
    process.chdir(saved);
    errSpy.mockRestore();
    ran = d.ran();
    d.cleanup();
    fs.rmSync(project, { recursive: true, force: true });
  }
  expect(result.error).toBe(`Failed to start server: ${SENTENCE}`);
  expect(written.join('\n')).toContain(SENTENCE.replace(/"/g, '\\"'));
  expect(resolveTerminalState(result)).toEqual({ status: 'error', exitCode: 1 });
  expect(require('../src/utils/path-setup').hasOpencodeBinary).not.toHaveBeenCalled();
  expect(ran).toEqual([]);
});
