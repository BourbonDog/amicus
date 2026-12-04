// tests/mcp-refusal-writes-nothing.test.js
'use strict';

/**
 * A value the child-argv rule refuses is refused BEFORE amicus_start, amicus_continue, amicus_fanout
 * or amicus_council_run creates or marks any wave, session or run directory: the project tree is
 * byte-identical before and after (every path, and every file's bytes). child_process is a
 * recording spy, the shared engine refuses to start, routing is a passthrough.
 */
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const mockSpawns = [];
jest.mock('child_process', () => {
  const refuse = (name) => () => { throw new Error(`REFUSED child_process.${name}`); };
  return {
    spawn: jest.fn((cmd, argv) => { mockSpawns.push(argv); return { pid: undefined, unref: () => {}, on: () => {}, once: () => {} }; }),
    spawnSync: refuse('spawnSync'), exec: refuse('exec'), execSync: refuse('execSync'),
    execFile: refuse('execFile'), execFileSync: refuse('execFileSync'), fork: refuse('fork'),
  };
});
jest.mock('../src/utils/shared-server', () => ({
  SharedServerManager: class {
    constructor() { this.enabled = true; }
    async ensureServer() { throw new Error('REFUSED engine start'); }
    addSession() {}
    removeSession() {}
    getSessionWatchdog() { return null; }
    shutdown() {}
  },
}));
jest.mock('../src/utils/route-launch', () => ({
  resolveRouteForLaunch: jest.fn(async ({ model }) => ({ kind: 'resolved', gateway: 'direct', executableId: model, provenance: {} })),
}));
jest.mock('../src/sidecar/workspace-auto-open', () => ({
  shouldAutoOpenWorkspace: () => ({ open: false, reason: 'test' }),
}));

const { handlers } = require('../src/mcp-server');

const V = '--mcp=a=b';
let tmp;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-refuse-nowrite-'));
  fs.writeFileSync(path.join(tmp, 'briefing.md'), 'Review this.');
  const dir = path.join(tmp, '.claude', 'amicus_sessions', 'nw-1');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'metadata.json'), JSON.stringify({ taskId: 'nw-1', status: 'complete', model: 'a/b', pid: null }));
  mockSpawns.length = 0;
});
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

/** Every path under `dir` with its kind and, for a file, a hash of its bytes. */
function snapshot(dir, rel = '') {
  const out = [];
  for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) { out.push(`${r}/`, ...snapshot(dir, r)); }
    else { out.push(`${r} ${crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, r))).digest('hex')}`); }
  }
  return out.sort();
}

test.each([
  ['amicus_start', () => ({ prompt: 'p', model: 'a/b', noUi: false, coworkProcess: V })],
  ['amicus_continue', () => ({ taskId: 'nw-1', prompt: 'p', gateway: V })],
  ['amicus_continue', () => ({ taskId: '--json', prompt: 'p' })],
  ['amicus_fanout', () => ({ prompt: 'p', models: ['a/b', 'c/d'], coworkProcess: V })],
  ['amicus_council_run', () => ({ briefingFile: path.join(tmp, 'briefing.md'), models: ['a/b', 'c/d', 'e/f'], chair: V })],
])('%s: a refused value writes nothing (case %#)', async (tool, input) => {
  const before = snapshot(tmp);
  const res = await handlers[tool](input(), tmp, null);
  expect(res.isError).toBe(true);
  expect(res.content[0].text).toMatch(/refused before start: the value for /);
  expect(mockSpawns).toEqual([]);
  expect(snapshot(tmp)).toEqual(before);
});
