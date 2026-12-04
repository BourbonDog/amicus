// tests/mcp-child-node-path.test.js
'use strict';

/**
 * The MCP server starts each amicus CLI child with the Node binary that runs the server itself
 * (process.execPath), an absolute path, not the bare name `node`. Drives the real
 * mcp-server.js :: spawnSidecarProcess through amicus_setup; child_process is a recording spy that
 * starts nothing, and every other child_process entry point refuses.
 */
const path = require('path');

const mockSpawns = [];
jest.mock('child_process', () => {
  const refuse = (name) => () => { throw new Error(`REFUSED child_process.${name}`); };
  return {
    spawn: jest.fn((cmd, argv, opts) => {
      mockSpawns.push({ cmd, argv, opts });
      return { pid: undefined, unref: () => {}, on: () => {}, once: () => {} };
    }),
    spawnSync: refuse('spawnSync'),
    exec: refuse('exec'),
    execSync: refuse('execSync'),
    execFile: refuse('execFile'),
    execFileSync: refuse('execFileSync'),
    fork: refuse('fork'),
  };
});
jest.mock('../src/sidecar/interactive-process', () => ({
  ...jest.requireActual('../src/sidecar/interactive-process'),
  checkElectronAvailable: () => true,
}));

const { handlers } = require('../src/mcp-server');

beforeEach(() => { mockSpawns.length = 0; });

test('amicus_setup: the CLI child is started with the absolute path of the running Node binary', async () => {
  const res = await handlers.amicus_setup();
  expect(res.isError).toBeFalsy();
  expect(mockSpawns).toHaveLength(1);
  expect(mockSpawns[0].cmd).toBe(process.execPath);
  expect(path.isAbsolute(mockSpawns[0].cmd)).toBe(true);
  expect(mockSpawns[0].argv[0]).toMatch(/amicus\.js$/);
});
