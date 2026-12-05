// tests/mcp-spawn-marker-env.test.js
'use strict';

/**
 * Every CLI child the MCP server spawns carries AMICUS_UNDER_MCP_SERVER=1 when the server process
 * has it (set by cli-handlers.js :: handleMcp), so a --trust-project-config that reached a child's
 * argv is not honoured (utils/project-config-trust.js :: resolveProjectConfigTrust). This drives
 * the real mcp-server.js :: spawnSidecarProcess through the tool handlers that spawn: continue,
 * resume, council run (its injected spawnFn), setup, start (its CLI-child path) and fanout.
 * child_process is a recording spy that starts nothing; every other child_process entry point refuses.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const mockSpawns = [];
jest.mock('child_process', () => {
  const refuse = (name) => () => { throw new Error(`REFUSED child_process.${name}`); };
  return {
    spawn: jest.fn((cmd, argv, opts) => {
      mockSpawns.push({ cmd, argv, env: opts && opts.env });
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
// The machine's own OpenCode auth.json (os.homedir()) must not decide a route here: a CI runner has none.
jest.mock('../src/utils/auth-json', () => ({ ...jest.requireActual('../src/utils/auth-json'), readAuthJsonKeys: () => ({}) }));
// amicus_start routes its model in-process before the spawn: a resolving route, so no key on this machine decides it.
jest.mock('../src/utils/route-launch', () => ({
  ...jest.requireActual('../src/utils/route-launch'),
  resolveRouteForLaunch: jest.fn(async ({ model }) => ({ kind: 'resolved', gateway: 'direct', executableId: model, provenance: {} })),
}));
jest.mock('../src/sidecar/interactive-process', () => ({
  ...jest.requireActual('../src/sidecar/interactive-process'),
  checkElectronAvailable: () => true,
}));

const { handlers } = require('../src/mcp-server');

const MARKER = 'AMICUS_UNDER_MCP_SERVER';
let tmp;
let savedMarker;

function writeSession(taskId) {
  const dir = path.join(tmp, '.claude', 'amicus_sessions', taskId);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'metadata.json'), JSON.stringify({
    taskId, status: 'complete', model: 'gemini', createdAt: new Date().toISOString(),
  }, null, 2));
}

beforeAll(() => { savedMarker = process.env[MARKER]; });
afterAll(() => { if (savedMarker === undefined) { delete process.env[MARKER]; } else { process.env[MARKER] = savedMarker; } });
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-marker-'));
  mockSpawns.length = 0;
  process.env[MARKER] = '1';
});
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

const lastSpawn = () => {
  expect(mockSpawns).toHaveLength(1);
  return mockSpawns[0];
};

test('amicus_continue: the CLI child carries the MCP server marker', async () => {
  writeSession('mk-cont-1');
  const res = await handlers.amicus_continue({ taskId: 'mk-cont-1', prompt: 'follow up', noUi: true }, tmp);
  expect(res.isError).toBeFalsy();
  const s = lastSpawn();
  expect(s.argv).toContain('continue');
  expect(s.env[MARKER]).toBe('1');
});

test('amicus_resume: the CLI child carries the MCP server marker', async () => {
  writeSession('mk-res-1');
  const res = await handlers.amicus_resume({ taskId: 'mk-res-1' }, tmp, null);
  expect(res.isError).toBeFalsy();
  const s = lastSpawn();
  expect(s.argv).toContain('resume');
  expect(s.env[MARKER]).toBe('1');
});

test('amicus_council_run: the CLI child carries the MCP server marker', async () => {
  const briefingFile = path.join(tmp, 'briefing.md');
  fs.writeFileSync(briefingFile, 'Review this.');
  const res = await handlers.amicus_council_run({ briefingFile, models: ['gemini', 'gpt', 'qwen'] }, tmp, null);
  expect(res.isError).toBeFalsy();
  const s = lastSpawn();
  expect(s.argv.slice(1, 3)).toEqual(['council', 'run']);
  expect(s.env[MARKER]).toBe('1');
});

test('amicus_setup: the CLI child carries the MCP server marker', async () => {
  const res = await handlers.amicus_setup();
  expect(res.isError).toBeFalsy();
  const s = lastSpawn();
  expect(s.argv.slice(1)).toEqual(['setup']);
  expect(s.env[MARKER]).toBe('1');
});

test('amicus_start (the CLI-child path, not the shared engine): the child carries the MCP server marker', async () => {
  const res = await handlers.amicus_start({ prompt: 'p', model: 'a/b', noUi: false }, tmp, null);
  expect({ isError: !!res.isError, text: res.isError ? res.content[0].text : '' }).toEqual({ isError: false, text: '' }); // the refusal, if any, is shown
  const s = lastSpawn();
  expect(s.argv).toContain('start');
  expect(s.env[MARKER]).toBe('1');
});

test('amicus_fanout: the CLI child carries the MCP server marker', async () => {
  const res = await handlers.amicus_fanout({ prompt: 'compare approaches', models: ['a/b', 'c/d'] }, tmp, null);
  expect(res.isError).toBeFalsy();
  const s = lastSpawn();
  expect(s.argv).toContain('fanout');
  expect(s.env[MARKER]).toBe('1');
});
