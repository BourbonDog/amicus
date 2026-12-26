// tests/mcp-project-config-notice.test.js
'use strict';

/**
 * The project-level engine configuration notice on the MCP results of the tools that start a run:
 * amicus_start on the shared engine and on its CLI-child path, amicus_resume, amicus_continue,
 * amicus_fanout and amicus_council_run. Each carries it ONCE: a `notices` entry in its JSON and
 * one text line (src/mcp-notices.js). The project is a temp dir holding `.git` (the finder stops
 * there) and, where planted, an inert `opencode.json`. child_process is a recording spy, the
 * shared engine is a fake that never starts anything, the Workspace never opens, and the
 * user-level config dir is a temp one (no trust setting in it; the session index lands there).
 *
 * Every result this file produces is also checked for the names of the opt-in routes (the
 * command-line flag, the environment variable, the config key): an MCP result never carries
 * one. And no handler writes to stdout, the MCP protocol channel.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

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
    async ensureServer() { return { server: { url: 'http://192.0.2.1:9', goPid: null }, client: {} }; }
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
jest.mock('../src/sidecar/workspace-auto-open', () => ({
  shouldAutoOpenWorkspace: () => ({ open: false, reason: 'test' }),
}));

const { handlers } = require('../src/mcp-server');
const T = require('../src/utils/project-config-trust');

const LINE = T.formatIgnoredNotice({ kinds: ['opencode.json'], viaMcp: true });
const SENTENCE = LINE.slice('Notice: '.length);
const FAILED_LINE = T.formatIgnoredNotice({ kinds: [], problem: T.PROBLEMS.envValue, viaMcp: true });
const TRUST_ENV = T.TRUST_ENV;
const OPT_IN_NAMES = [T.TRUST_FLAG, T.TRUST_ENV, T.TRUST_CONFIG_KEY];

let tmp; let cfg; let savedTrust; let savedCfg; let strays; let spies;
const seen = [];
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-pcn-'));
  cfg = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-pcn-cfg-'));
  fs.mkdirSync(path.join(tmp, '.git'));
  fs.writeFileSync(path.join(tmp, 'briefing.md'), 'Review this.');
  const dir = path.join(tmp, '.claude', 'amicus_sessions', 'pcn-1');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'metadata.json'), JSON.stringify({
    taskId: 'pcn-1', status: 'complete', model: 'a/b', pid: null, createdAt: new Date().toISOString(),
  }));
  savedTrust = process.env[TRUST_ENV];
  delete process.env[TRUST_ENV];
  savedCfg = process.env.AMICUS_CONFIG_DIR;
  process.env.AMICUS_CONFIG_DIR = cfg;
  // console.error/warn go to stderr in the MCP server; under jest they would print through stdout,
  // so they are silenced here. console.log/info/debug go to stdout in Node: recorded as stray.
  strays = [];
  spies = [
    jest.spyOn(console, 'error').mockImplementation(() => {}),
    jest.spyOn(console, 'warn').mockImplementation(() => {}),
    jest.spyOn(process.stdout, 'write').mockImplementation((chunk) => { strays.push(String(chunk)); return true; }),
    ...['log', 'info', 'debug'].map((m) => jest.spyOn(console, m).mockImplementation((...a) => { strays.push(`console.${m}: ${a.join(' ')}`); })),
  ];
});
afterEach(async () => {
  for (let i = 0; i < 6; i += 1) { await new Promise((resolve) => setImmediate(resolve)); } // let the in-process run settle
  const stray = strays.slice();
  for (const s of spies) { s.mockRestore(); }
  if (savedTrust === undefined) { delete process.env[TRUST_ENV]; } else { process.env[TRUST_ENV] = savedTrust; }
  if (savedCfg === undefined) { delete process.env.AMICUS_CONFIG_DIR; } else { process.env.AMICUS_CONFIG_DIR = savedCfg; }
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.rmSync(cfg, { recursive: true, force: true });
  expect(stray).toEqual([]); // nothing reached the MCP protocol channel
});

const bodyOf = (res) => {
  const text = res.content[0].text;
  const m = text.match(/\{[\s\S]*\}/); // amicus_council_run's body is fenced; the others are bare JSON
  return JSON.parse(m[0]);
};
// The text lines AFTER the JSON body (content[0], whose `notices` entry holds the same sentence).
const noticeLines = (res) => res.content.slice(1).filter((c) => typeof c.text === 'string' && c.text.includes('project-level engine configuration'));
const call = async (run) => { const res = await run(); seen.push(res); return res; };

const CALLS = [
  ['amicus_start on the shared engine', () => handlers.amicus_start({ prompt: 'p', model: 'a/b', noUi: true }, tmp, null)],
  ['amicus_start on its CLI-child path', () => handlers.amicus_start({ prompt: 'p', model: 'a/b', noUi: false }, tmp, null)],
  ['amicus_resume', () => handlers.amicus_resume({ taskId: 'pcn-1' }, tmp, null)],
  ['amicus_continue', () => handlers.amicus_continue({ taskId: 'pcn-1', prompt: 'p' }, tmp, null)],
  ['amicus_fanout', () => handlers.amicus_fanout({ prompt: 'p', models: ['a/b', 'c/d'] }, tmp, null)],
  ['amicus_council_run', () => handlers.amicus_council_run({ briefingFile: path.join(tmp, 'briefing.md'), models: ['a/b', 'c/d'] }, tmp, null)],
];

describe.each(CALLS)('%s', (_name, run) => {
  test('project configuration present: the result carries the notice once, as data and as a line', async () => {
    fs.writeFileSync(path.join(tmp, 'opencode.json'), '{}');
    const res = await call(run);
    expect(res.isError).toBeFalsy();
    expect(bodyOf(res).notices).toEqual([SENTENCE]);
    expect(noticeLines(res)).toEqual([{ type: 'text', text: LINE }]);
  });

  test('a trust setting that could not be applied: the result names it once, as data and as a line', async () => {
    process.env[TRUST_ENV] = 'yes';
    const res = await call(run);
    expect(res.isError).toBeFalsy();
    expect(bodyOf(res).notices).toEqual([FAILED_LINE.slice('Notice: '.length)]);
    expect(noticeLines(res)).toEqual([{ type: 'text', text: FAILED_LINE }]);
  });

  // GREEN at base (preservation): named mutant NOTICEALWAYS reddens it.
  test('no project configuration: no notices key and no notice line', async () => {
    const res = await call(run);
    expect(res.isError).toBeFalsy();
    expect(bodyOf(res)).not.toHaveProperty('notices');
    expect(noticeLines(res)).toEqual([]);
  });

  // GREEN at base (preservation): named mutant NOTICEALWAYS reddens it.
  test('a trusted project: no notice', async () => {
    fs.writeFileSync(path.join(tmp, 'opencode.json'), '{}');
    process.env[TRUST_ENV] = '1';
    const res = await call(run);
    expect(bodyOf(res)).not.toHaveProperty('notices');
    expect(noticeLines(res)).toEqual([]);
  });
});

test('harness: the shared-engine row stays in process (no child), the CLI-child row spawns one', async () => {
  const cp = require('child_process');
  cp.spawn.mockClear();
  await CALLS[0][1]();
  expect(cp.spawn).not.toHaveBeenCalled();
  await CALLS[1][1]();
  expect(cp.spawn).toHaveBeenCalledTimes(1);
});

test('no MCP result produced above names a route to trust the project (flag, variable or key)', () => {
  expect(seen).toHaveLength(CALLS.length * 4);
  for (const res of seen) {
    const all = JSON.stringify(res);
    for (const name of OPT_IN_NAMES) { expect(all).not.toContain(name); }
  }
});
