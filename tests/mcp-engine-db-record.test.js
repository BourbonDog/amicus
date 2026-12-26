// tests/mcp-engine-db-record.test.js
'use strict';

/**
 * BourbonDog/amicus issue 364, step 1: amicus_start on the shared engine (the MCP server's in-process path)
 * writes the session's metadata itself, so it must record the engine database file the session lives in,
 * as start.js does for the CLI (tests/sidecar/engine-db-session-record.test.js). Without the record an
 * interactive resume would read the session as made before isolation and open the shared file, where the
 * session is not. Harness copied from tests/mcp-engine-trust-notice.test.js: the shared engine is a fake
 * that never starts anything; the user-level config dir is a temp one.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

let mockEngineDb;
jest.mock('child_process', () => {
  const refuse = (name) => () => { throw new Error(`REFUSED child_process.${name}`); };
  return {
    spawn: jest.fn(() => ({ pid: undefined, unref: () => {}, on: () => {}, once: () => {} })),
    spawnSync: refuse('spawnSync'), exec: refuse('exec'), execSync: refuse('execSync'),
    execFile: refuse('execFile'), execFileSync: refuse('execFileSync'), fork: refuse('fork'),
  };
});
jest.mock('../src/utils/shared-server', () => ({
  SharedServerManager: class {
    constructor() { this.enabled = true; }
    readyForCurrentKeys() { return true; }
    async ensureServer() {
      const server = { url: 'http://192.0.2.1:9', goPid: null };
      if (mockEngineDb !== 'absent') { server.engineDb = mockEngineDb; }
      return { server, client: {} };
    }
    addSession() {}
    removeSession() {}
    getSessionWatchdog() { return null; }
    shutdown() {}
  },
}));
jest.mock('../src/opencode-client', () => ({
  ...jest.requireActual('../src/opencode-client'),
  createSession: jest.fn(async () => 'oc-session-1'),
}));
jest.mock('../src/headless', () => ({
  ...jest.requireActual('../src/headless'),
  runHeadless: jest.fn(async () => ({ completed: true, summary: 'ok' })),
}));
jest.mock('../src/sidecar/context-builder', () => ({
  ...jest.requireActual('../src/sidecar/context-builder'),
  buildContext: jest.fn(() => null),
}));
jest.mock('../src/prompt-builder', () => ({
  ...jest.requireActual('../src/prompt-builder'),
  buildPrompts: jest.fn(() => ({ system: 'sys', userMessage: 'user' })),
}));
jest.mock('../src/utils/route-launch', () => ({
  ...jest.requireActual('../src/utils/route-launch'),
  resolveRouteForLaunch: jest.fn(async ({ model }) => ({ kind: 'resolved', gateway: 'direct', executableId: model, provenance: {} })),
}));

const { handlers } = require('../src/mcp-server');

let tmp; let cfg; let savedCfg;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-edb-'));
  cfg = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-edb-cfg-'));
  fs.mkdirSync(path.join(tmp, '.git'));
  savedCfg = process.env.AMICUS_CONFIG_DIR;
  process.env.AMICUS_CONFIG_DIR = cfg;
  jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(async () => {
  for (let i = 0; i < 6; i += 1) { await new Promise((resolve) => setImmediate(resolve)); } // let the in-process run settle
  jest.restoreAllMocks();
  if (savedCfg === undefined) { delete process.env.AMICUS_CONFIG_DIR; } else { process.env.AMICUS_CONFIG_DIR = savedCfg; }
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.rmSync(cfg, { recursive: true, force: true });
});

async function startAndReadMeta() {
  const res = await handlers.amicus_start({ prompt: 'p', model: 'a/b', noUi: true }, tmp, null);
  expect(res.isError).toBeFalsy();
  const { taskId } = JSON.parse(res.content[0].text);
  return JSON.parse(fs.readFileSync(path.join(tmp, '.claude', 'amicus_sessions', taskId, 'metadata.json'), 'utf-8'));
}

test('the shared engine on amicus.db: the session records amicus.db beside its engine session id', async () => {
  mockEngineDb = 'amicus.db';
  // Named mutant "MCPNORECORD": drop the `engineDb:` line from the shared-path metadata write.
  expect(await startAndReadMeta()).toMatchObject({ opencodeSessionId: 'oc-session-1', engineDb: 'amicus.db' });
});

test('a shared engine handle that does not carry the field still started on amicus.db: the record says so', async () => {
  mockEngineDb = 'absent';
  expect(await startAndReadMeta()).toMatchObject({ engineDb: 'amicus.db' });
});
