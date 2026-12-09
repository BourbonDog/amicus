// tests/mcp-refusal-writes-nothing.test.js
'use strict';

/**
 * A value the child-argv rule refuses is refused BEFORE amicus_start (both of its paths),
 * amicus_resume, amicus_continue, amicus_fanout or amicus_council_run writes anything: the project
 * tree AND the user-level config dir (a temp one here; it holds the session index and config.json)
 * are byte-identical before and after (every path, and every file's bytes). That includes the
 * one-time "routing moved to direct" flag the router persists (src/utils/route-launch.js ::
 * maybeMigrationNotice): the routing mock below behaves as the real router does for a vendor first
 * routed direct, persisting the flag at once unless the caller asks it to wait. child_process is a
 * recording spy and the shared engine refuses to start.
 */
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const mockSpawns = [];
let mockEngineStarts = 0;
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
    async ensureServer() { mockEngineStarts += 1; throw new Error('REFUSED engine start'); }
    addSession() {}
    removeSession() {}
    getSessionWatchdog() { return null; }
    shutdown() {}
  },
}));
jest.mock('../src/utils/route-launch', () => ({
  ...jest.requireActual('../src/utils/route-launch'),
  resolveRouteForLaunch: jest.fn(async ({ model, deferMigrationPersist }) => {
    const r = { kind: 'resolved', gateway: 'direct', executableId: model, provenance: {} };
    // As maybeMigrationNotice does for a vendor routed direct for the first time.
    r.notice = 'Routing vendorx via direct API (previously OpenRouter).';
    if (deferMigrationPersist) { r.migrationVendor = 'vendorx'; } else { require('../src/utils/config').markMigrationNotified('vendorx'); }
    return r;
  }),
}));
jest.mock('../src/sidecar/workspace-auto-open', () => ({
  shouldAutoOpenWorkspace: () => ({ open: false, reason: 'test' }),
}));

const { handlers } = require('../src/mcp-server');

const V = '--mcp=a=b';
let tmp; let cfg; let prevCfg;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-refuse-nowrite-'));
  cfg = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-refuse-nowrite-cfg-'));
  prevCfg = process.env.AMICUS_CONFIG_DIR;
  process.env.AMICUS_CONFIG_DIR = cfg;
  fs.writeFileSync(path.join(cfg, 'config.json'), JSON.stringify({ routing: { migration_notified: {} } }));
  fs.writeFileSync(path.join(tmp, 'briefing.md'), 'Review this.');
  const dir = path.join(tmp, '.claude', 'amicus_sessions', 'nw-1');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'metadata.json'), JSON.stringify({ taskId: 'nw-1', status: 'complete', model: 'a/b', pid: null }));
  mockSpawns.length = 0;
  mockEngineStarts = 0;
});
afterEach(() => {
  if (prevCfg === undefined) { delete process.env.AMICUS_CONFIG_DIR; } else { process.env.AMICUS_CONFIG_DIR = prevCfg; }
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.rmSync(cfg, { recursive: true, force: true });
});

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
const both = () => ({ project: snapshot(tmp), config: snapshot(cfg) });

test.each([
  ['amicus_start', () => ({ prompt: 'p', model: 'a/b', noUi: false, coworkProcess: V })],
  ['amicus_continue', () => ({ taskId: 'nw-1', prompt: 'p', gateway: V })],
  ['amicus_continue', () => ({ taskId: '--json', prompt: 'p' })],
  ['amicus_fanout', () => ({ prompt: 'p', models: ['a/b', 'c/d'], coworkProcess: V })],
  ['amicus_council_run', () => ({ briefingFile: path.join(tmp, 'briefing.md'), models: ['a/b', 'c/d', 'e/f'], chair: V })],
  ['amicus_start', () => ({ prompt: 'p', model: 'a/b', noUi: true, coworkProcess: V })],
  ['amicus_resume', () => ({ taskId: 'nw-1', timeout: V })],
  ['amicus_continue', () => ({ taskId: '--json', prompt: 'p', model: 'a/b' })],
  ['amicus_council_run', () => ({ briefingFile: path.join(tmp, 'briefing.md'), models: ['a/b', 'c/d', 'e/f'], treeRef: V })], // #307 step 3b
])('%s: a refused value writes nothing, in the project or the config dir (case %#)', async (tool, input) => {
  const before = both();
  const res = await handlers[tool](input(), tmp, null);
  expect(res.isError).toBe(true);
  expect(res.content[0].text).toMatch(/refused before start: the value for /);
  expect(mockSpawns).toEqual([]);
  expect(mockEngineStarts).toBe(0);
  expect(both()).toEqual(before);
});

// #307 step 3b: the tree/treeRef conflicts (mcp-council-tree.js :: resolveMcpTree) are refused before the first write too.
test.each([
  [{ tree: 'working', treeRef: 'main' }],
  [{ tree: 'working', intent: 'task' }],
  [{ treeRef: 'main', agent: 'Build' }],
  [{ tree: 'all' }],
  [{ treeJudges: true, tree: 'none' }], // #307 step 4
  [{ treeJudges: true, agent: 'Build' }],
  [{ treeJudges: true, intent: 'task' }],
])('amicus_council_run: a tree conflict %j writes nothing, in the project or the config dir', async (extra) => {
  const before = both();
  const res = await handlers.amicus_council_run({ briefingFile: path.join(tmp, 'briefing.md'), models: ['a/b', 'c/d', 'e/f'], ...extra }, tmp, null);
  expect(res.isError).toBe(true);
  expect(mockSpawns).toEqual([]);
  expect(both()).toEqual(before);
});

test.each([
  ['amicus_start', () => ({ prompt: 'p', model: 'a/b', noUi: false })],
  ['amicus_continue', () => ({ taskId: 'nw-1', prompt: 'p', model: 'a/b' })],
])('%s: an accepted call still records the one-time routing notice as shown', async (tool, input) => {
  const res = await handlers[tool](input(), tmp, null);
  expect(res.isError).toBeUndefined();
  expect(mockSpawns).toHaveLength(1);
  const config = JSON.parse(fs.readFileSync(path.join(cfg, 'config.json'), 'utf-8'));
  expect(config.routing.migration_notified).toEqual({ vendorx: true });
});
