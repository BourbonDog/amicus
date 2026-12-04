// tests/mcp-list-items.test.js
'use strict';

/**
 * A list an MCP handler joins with commas for its child (fanout `models`; council bench, `lenses`,
 * `tools`) is judged item by item before the join, typed or pack-filled: an item holding a comma is
 * refused (the child's split would make two items of it), and a pack list is judged as a list of the
 * tool schema's item type BEFORE the pack merge's own join and split can reshape it. Nothing is
 * spawned or written on a refusal. child_process is a recording spy; the engine refuses to start.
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
  ...jest.requireActual('../src/utils/route-launch'),
  resolveRouteForLaunch: jest.fn(async ({ model }) => ({ kind: 'resolved', gateway: 'direct', executableId: model, provenance: {} })),
}));
jest.mock('../src/sidecar/workspace-auto-open', () => ({ shouldAutoOpenWorkspace: () => ({ open: false, reason: 'test' }) }));

const { handlers } = require('../src/mcp-server');

let tmp;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-list-items-'));
  fs.writeFileSync(path.join(tmp, 'briefing.md'), 'Review this.');
  mockSpawns.length = 0;
});
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

function snapshot(dir, rel = '') {
  const out = [];
  for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) { out.push(`${r}/`, ...snapshot(dir, r)); }
    else { out.push(`${r} ${crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, r))).digest('hex')}`); }
  }
  return out.sort();
}
const packFile = (kind, fields) => {
  const file = path.join(tmp, `p-${kind}.json`);
  fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, type: 'pack', name: 'lists', version: '1.0.0', kind, description: 'x', options: {}, briefing: {}, ...fields }));
  return file;
};

test.each([
  ['amicus_fanout: a typed model item holding a comma (case 0)', 'amicus_fanout', () => ({ prompt: 'p', models: ['a/b,g/h', 'c/d'] }), /an item of models/],
  ['amicus_council_run: a typed lens holding a comma (case 1)', 'amicus_council_run', () => ({ briefingFile: path.join(tmp, 'briefing.md'), models: ['a/b', 'c/d'], lenses: ['x,y', 'z'] }), /an item of lenses/],
  ['amicus_fanout: a pack bench item holding a comma (case 2)', 'amicus_fanout', () => ({ prompt: 'p', pack: packFile('fanout', { bench: ['a/b,g/h', 'c/d'] }) }), /pack 'lists' sets bench \(for models\)/],
  ['amicus_council_run: a pack bench item holding a comma (case 3)', 'amicus_council_run', () => ({ briefingFile: path.join(tmp, 'briefing.md'), pack: packFile('council', { bench: ['a/b,g/h', 'c/d'] }) }), /pack 'lists' sets bench \(for models\)/],
  ['amicus_council_run: a pack lens that is not text (case 4)', 'amicus_council_run', () => ({ briefingFile: path.join(tmp, 'briefing.md'), pack: packFile('council', { bench: ['a/b', 'c/d'], lenses: [1, 'x'] }) }), /pack 'lists' sets lenses \(for lenses\)/],
  ['amicus_council_run: a pack lens holding a comma (case 5)', 'amicus_council_run', () => ({ briefingFile: path.join(tmp, 'briefing.md'), pack: packFile('council', { bench: ['a/b', 'c/d'], lenses: ['x,y', 'z'] }) }), /pack 'lists' sets lenses \(for lenses\)/],
])('%s is refused, nothing spawned or written', async (_t, tool, input, says) => {
  const i = input();
  const before = snapshot(tmp);
  const res = await handlers[tool](i, tmp, null);
  expect(res.isError).toBe(true);
  expect(res.content[0].text).toMatch(says);
  expect(mockSpawns).toEqual([]);
  expect(snapshot(tmp)).toEqual(before);
});
