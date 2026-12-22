'use strict';

/** A busy --opencode-port is a normal failed run: no engine started, the holder not touched. */

const mockStartServer = jest.fn();

jest.mock('../src/opencode-client', () => ({ startServer: mockStartServer }));
jest.mock('../src/utils/port-pid', () => ({ findListenerPid: jest.fn(() => 5555) }));
jest.mock('fs', () => require('./helpers/fs-mock-complete').completeFsMock({
  existsSync: jest.fn(() => true),
  mkdirSync: jest.fn(),
  appendFileSync: jest.fn(),
  writeFileSync: jest.fn(),
  readFileSync: jest.fn(() => JSON.stringify({ status: 'running' })),
  unlinkSync: jest.fn(),
  renameSync: jest.fn(),
  rmSync: jest.fn(),
}));
jest.mock('../src/utils/logger', () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));

const { runHeadless } = require('../src/headless');

test('returns a failed result naming the port and pid, without starting an engine or signalling', async () => {
  const kill = jest.spyOn(process, 'kill').mockImplementation(() => {});
  const result = await runHeadless('openrouter/a/b', 'sys', 'user', 'task1234', '/proj', 60000, 'build', { port: 4096 });
  expect(result).toMatchObject({
    completed: false,
    taskId: 'task1234',
    error: 'Failed to start server: Port 4096 is already in use by process 5555. '
      + 'Stop that process, or choose another port with --opencode-port.',
  });
  expect(mockStartServer).not.toHaveBeenCalled();
  expect(kill).not.toHaveBeenCalled();
  kill.mockRestore();
});
