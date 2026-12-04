// tests/postinstall-node-path.test.js
'use strict';

/**
 * postinstall starts scripts/setup-hooks.js with the Node binary that runs postinstall itself
 * (process.execPath), not the bare name `node`. child_process is a recording spy; nothing runs.
 */
jest.mock('child_process', () => ({ execFileSync: jest.fn() }));
const { execFileSync } = require('child_process');
const postinstall = require('../scripts/postinstall');

beforeEach(() => { execFileSync.mockReset(); });

test('setupHooks starts setup-hooks.js with the absolute path of the running Node binary', () => {
  postinstall.setupHooks();
  expect(execFileSync).toHaveBeenCalledTimes(1);
  const [cmd, args] = execFileSync.mock.calls[0];
  expect(cmd).toBe(process.execPath);
  expect(args[0]).toMatch(/setup-hooks\.js$/);
});

test('setupHooks runs with the amicus empty working folder as its working folder', () => {
  postinstall.setupHooks();
  expect(execFileSync.mock.calls[0][2].cwd).toBe(require('../src/utils/neutral-cwd').neutralCwd('node'));
});
