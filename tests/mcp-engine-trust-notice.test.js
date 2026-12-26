// tests/mcp-engine-trust-notice.test.js
'use strict';

/**
 * amicus_start on the shared engine (the MCP server's in-process path): the project-level engine
 * configuration notice describes the engine that serves the call. That engine's trust was decided
 * when it started and is recorded on its handle (opencode-client.js :: startServer stamps
 * `projectConfigTrusted`); the present setting may have changed since (the user turned trust off, or
 * on, while the MCP server kept its engine). When the two differ the result says so once, in the MCP
 * wording, with what restarting the MCP server does. The CLI-child path starts a fresh engine under the
 * present setting, so it keeps the present-setting notice. The shared engine is a fake that never starts
 * anything; child_process is a recording spy; the user-level config dir is a temp one.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

let mockEngineTrusted;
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
      if (mockEngineTrusted !== undefined) { server.projectConfigTrusted = mockEngineTrusted; }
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
const T = require('../src/utils/project-config-trust');

const TRUST_ENV = T.TRUST_ENV;
const OPT_IN = /--trust-project-config|AMICUS_TRUST_PROJECT_CONFIG|trustProjectConfig/;
const RESTART = 'The engine serving this call was started under a different trust setting; restarting the MCP server applies the current one.';

let tmp; let cfg; let savedTrust; let savedCfg;
beforeEach(() => {
  mockEngineTrusted = undefined;
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-etn-'));
  cfg = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-etn-cfg-'));
  fs.mkdirSync(path.join(tmp, '.git'));
  fs.writeFileSync(path.join(tmp, 'opencode.json'), '{}');
  savedTrust = process.env[TRUST_ENV];
  delete process.env[TRUST_ENV];
  savedCfg = process.env.AMICUS_CONFIG_DIR;
  process.env.AMICUS_CONFIG_DIR = cfg;
  jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(async () => {
  for (let i = 0; i < 6; i += 1) { await new Promise((resolve) => setImmediate(resolve)); } // let the in-process run settle
  jest.restoreAllMocks();
  if (savedTrust === undefined) { delete process.env[TRUST_ENV]; } else { process.env[TRUST_ENV] = savedTrust; }
  if (savedCfg === undefined) { delete process.env.AMICUS_CONFIG_DIR; } else { process.env.AMICUS_CONFIG_DIR = savedCfg; }
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.rmSync(cfg, { recursive: true, force: true });
});

const start = () => handlers.amicus_start({ prompt: 'p', model: 'a/b', noUi: true }, tmp, null);
const lines = (res) => res.content.slice(1).map((c) => c.text).filter((t) => typeof t === 'string' && t.includes('project-level engine configuration'));
const notices = (res) => JSON.parse(res.content[0].text).notices;

test('the engine was started trusted, the setting is now off: the notice says the configuration is loaded, and what a restart does', async () => {
  mockEngineTrusted = true;
  const res = await start();
  expect(res.isError).toBeFalsy();
  const expected = T.formatIgnoredNotice({ kinds: ['opencode.json'], viaMcp: true, engineTrusted: true });
  expect(lines(res)).toEqual([expected]);
  expect(notices(res)).toEqual([expected.slice('Notice: '.length)]);
  expect(expected).toContain(RESTART);
  expect(expected).toMatch(/^Notice: project-level engine configuration is loaded for this call: opencode\.json\. /);
  expect(expected).not.toMatch(/was not loaded/);
  expect(expected).not.toMatch(OPT_IN);
});

test('the engine was started untrusted, the setting is now on: the notice says it was not loaded, and what a restart does', async () => {
  mockEngineTrusted = false;
  process.env[TRUST_ENV] = '1';
  const res = await start();
  expect(res.isError).toBeFalsy();
  const expected = T.formatIgnoredNotice({ kinds: ['opencode.json'], viaMcp: true, engineTrusted: false });
  expect(lines(res)).toEqual([expected]);
  expect(expected).toMatch(/^Notice: project-level engine configuration was not loaded; ignored here: opencode\.json\. /);
  expect(expected).toContain(RESTART);
  expect(expected).not.toMatch(/can choose to trust/);
  expect(expected).not.toMatch(OPT_IN);
});

test('the engine and the setting agree (both off): the ordinary notice, no restart sentence', async () => {
  mockEngineTrusted = false;
  const res = await start();
  expect(lines(res)).toEqual([T.formatIgnoredNotice({ kinds: ['opencode.json'], viaMcp: true })]);
  expect(lines(res)[0]).not.toContain(RESTART);
});

test('the engine and the setting agree (both on): no notice', async () => {
  mockEngineTrusted = true;
  process.env[TRUST_ENV] = '1';
  const res = await start();
  expect(lines(res)).toEqual([]);
  expect(notices(res)).toBeUndefined();
});

test('an engine handle with no recorded trust: the present setting decides, as before', async () => {
  const res = await start();
  expect(lines(res)).toEqual([T.formatIgnoredNotice({ kinds: ['opencode.json'], viaMcp: true })]);
});

test('the restart sentence is sanitized and single-line', () => {
  for (const engineTrusted of [true, false]) {
    const line = T.formatIgnoredNotice({ kinds: ['opencode.json', '.opencode'], viaMcp: true, engineTrusted });
    expect(/[\r\n]/.test(line)).toBe(false);
    expect([...line].some((ch) => ch.codePointAt(0) < 32)).toBe(false);
  }
});
