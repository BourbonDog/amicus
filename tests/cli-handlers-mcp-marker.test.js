'use strict';

/**
 * handleMcp marks the MCP server process before the server starts, so every CLI child it spawns
 * inherits AMICUS_UNDER_MCP_SERVER=1 and a --trust-project-config that reaches a child's argv is
 * not honoured (src/utils/project-config-trust.js :: resolveProjectConfigTrust).
 */
let seenAtStart;
jest.mock('../src/mcp-server', () => ({
  startMcpServer: jest.fn(async () => { seenAtStart = process.env.AMICUS_UNDER_MCP_SERVER; }),
}));

const { handleMcp } = require('../src/cli-handlers');

test('the marker is set before the MCP server starts', async () => {
  const saved = process.env.AMICUS_UNDER_MCP_SERVER;
  delete process.env.AMICUS_UNDER_MCP_SERVER;
  try {
    await handleMcp();
    expect(seenAtStart).toBe('1');
  } finally {
    if (saved === undefined) { delete process.env.AMICUS_UNDER_MCP_SERVER; } else { process.env.AMICUS_UNDER_MCP_SERVER = saved; }
  }
});
