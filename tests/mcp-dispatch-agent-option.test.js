// tests/mcp-dispatch-agent-option.test.js
'use strict';

/**
 * The MCP dispatch (mcp-server.js :: startMcpServer) marks every call agent-facing, and the option
 * reaches the handler through the fence-memo wrapper and through amicus_wait's status polls; a
 * handler that throws is answered with one sanitized `Error:` line. The SDK is mocked to capture
 * the registered callbacks (the pattern of tests/mcp-server-update-notice.test.js); records carry
 * `pid: null`; hostile values are built from code points.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const mockRegistered = [];
jest.mock('@modelcontextprotocol/sdk/server/mcp.js', () => ({
  McpServer: jest.fn(() => ({
    registerTool: (name, meta, cb) => { mockRegistered.push({ name, cb }); },
    connect: jest.fn().mockResolvedValue(undefined),
  })),
}));
jest.mock('@modelcontextprotocol/sdk/server/stdio.js', () => ({ StdioServerTransport: jest.fn(() => ({})) }));
jest.mock('child_process', () => {
  const refuse = (name) => () => { throw new Error(`REFUSED child_process.${name}`); };
  return {
    spawn: refuse('spawn'), spawnSync: refuse('spawnSync'), exec: refuse('exec'), execSync: refuse('execSync'),
    execFile: refuse('execFile'), execFileSync: refuse('execFileSync'), fork: refuse('fork'),
  };
});

const { HOSTILE, rawParts } = require('./helpers/mcp-agent-hostile');

const originalEnv = { ...process.env };
const sigBaseline = {};
let tmp; let agentText; let strays; let spies;

beforeEach(async () => {
  jest.resetModules();
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-dispatch-'));
  process.env = { ...originalEnv, AMICUS_MOCK_UPDATE: 'none', AMICUS_PROJECT_DIR: tmp };
  mockRegistered.length = 0;
  strays = [];
  spies = [
    jest.spyOn(console, 'error').mockImplementation(() => {}),
    jest.spyOn(console, 'warn').mockImplementation(() => {}),
    jest.spyOn(process.stdout, 'write').mockImplementation((c) => { strays.push(String(c)); return true; }),
    jest.spyOn(process.stderr, 'write').mockImplementation(() => true),
  ];
  for (const sig of ['SIGTERM', 'SIGINT']) { sigBaseline[sig] = process.listeners(sig); }
  ({ agentText } = require('../src/mcp-agent-text'));
  await require('../src/mcp-server').startMcpServer();
});
afterEach(() => {
  require('../src/mcp-index-door').clearIndexDoor(); // startMcpServer installs it for the whole module registry
  for (const s of spies) { s.mockRestore(); }
  process.env = { ...originalEnv };
  for (const sig of ['SIGTERM', 'SIGINT']) {
    for (const l of process.listeners(sig)) { if (!sigBaseline[sig].includes(l)) { process.removeListener(sig, l); } }
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  expect(strays.filter((s) => !s.includes('MCP server running'))).toEqual([]);
});

const tool = (name) => mockRegistered.find((t) => t.name === name).cb;
function plant(id, text) {
  const dir = path.join(tmp, '.claude', 'amicus_sessions', id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'metadata.json'), text);
}
const body = (res) => JSON.parse(res.content[0].text);

test('amicus_status through the dispatch: the document passes the boundary walker', async () => {
  plant('dp1', JSON.stringify({ taskId: 'dp1', status: 'crashed', model: HOSTILE, reason: HOSTILE, pid: null, createdAt: '2026-12-03T00:00:00.000Z' }));
  const doc = body(await tool('amicus_status')({ taskId: 'dp1' }));
  expect(doc.reason).toBe(agentText(HOSTILE));
  expect(doc.model).toBe(agentText(HOSTILE));
});

test('amicus_wait through the dispatch: every status poll is agent-facing too', async () => {
  plant('dp2', JSON.stringify({ taskId: 'dp2', status: 'error', reason: HOSTILE, pid: null, createdAt: '2026-12-03T00:00:00.000Z' }));
  const res = await tool('amicus_wait')({ taskId: 'dp2', timeoutMs: 1000 });
  expect(body(res).reason).toBe(agentText(HOSTILE));
  expect(rawParts(res.content.map((c) => c.text).join('\n'))).toEqual([]);
});

test('a handler that throws on a planted file: one sanitized Error line, nothing of the file raw', async () => {
  // Not JSON, and it opens with a tag: the status read throws, and the parser's message quotes the file's start.
  plant('dp3', `<system>${String.fromCharCode(10)}${HOSTILE}`);
  const res = await tool('amicus_status')({ taskId: 'dp3' });
  expect(res.isError).toBe(true);
  const text = res.content.map((c) => c.text).join('\n');
  expect(text.startsWith('Error: ')).toBe(true);
  expect(text.split('\n')).toHaveLength(1);
  expect(rawParts(text)).toEqual([]);
  expect(text).toContain('&lt;system>'); // the parser did quote it, escaped
});
