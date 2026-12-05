// tests/mcp-refusal-no-value.test.js
'use strict';

/**
 * A refusal an MCP tool returns names the argument or the pack field and the rule, never the value:
 * the council chair/critic refusals, and the pack refusals that come from pack validation, from the
 * pack merge and from the forwarded max-cost check. Each row feeds a marker value through one such
 * refusal and asserts the marker is absent from the tool result while the field is named. The CLI
 * wording of the same refusals is unchanged (tests/pack/pack-validate.test.js and others pin it).
 */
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
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-no-value-'));
  fs.writeFileSync(path.join(tmp, 'briefing.md'), 'Review this.');
  mockSpawns.length = 0;
});
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

const packFile = (kind, fields, raw) => {
  const file = path.join(tmp, `p-${kind}.json`);
  fs.writeFileSync(file, raw !== undefined ? raw : JSON.stringify({ schemaVersion: 1, type: 'pack', name: 'novalue', version: '1.0.0', kind, description: 'x', options: {}, briefing: {}, ...fields }));
  return file;
};
const brief = () => path.join(tmp, 'briefing.md');

test.each([
  ['council chair is a bench seat (row 0)', 'amicus_council_run', () => ({ briefingFile: brief(), models: ['a/b', 'm/mka1'], chair: 'm/mka1' }), 'mka1', 'chair'],
  ['council critic outside the bench (row 1)', 'amicus_council_run', () => ({ briefingFile: brief(), models: ['a/b', 'c/d'], critic: 'm/mka2' }), 'mka2', 'critic'],
  ['council pack chair is a bench seat (row 2)', 'amicus_council_run', () => ({ briefingFile: brief(), pack: packFile('council', { bench: ['a/b', 'm/mka3'], chair: 'm/mka3' }) }), 'mka3', 'chair'],
  ['council pack critic outside the bench (row 3)', 'amicus_council_run', () => ({ briefingFile: brief(), pack: packFile('council', { bench: ['a/b', 'c/d'], critic: 'm/mka4' }) }), 'mka4', 'critic'],
  ['solo pack model does not resolve (row 4)', 'amicus_start', () => ({ prompt: 'p', pack: packFile('solo', { model: 'mkafive' }) }), 'mkafive', 'model'],
  ['fanout pack bench member does not resolve (row 5)', 'amicus_fanout', () => ({ prompt: 'p', pack: packFile('fanout', { bench: ['mkasix', 'c/d'] }) }), 'mkasix', 'bench'],
  ['council pack bench names no council (row 6)', 'amicus_council_run', () => ({ briefingFile: brief(), pack: packFile('council', { bench: 'mkaseven' }) }), 'mkaseven', 'bench'],
  ['solo pack forwarded max cost is not positive (row 7)', 'amicus_start', () => ({ prompt: 'p', model: 'a/b', pack: packFile('solo', { model: 'a/b', options: { maxCost: -987654321 } }) }), '987654321', 'max'],
  ['solo pack file is not JSON (row 8)', 'amicus_start', () => ({ prompt: 'p', pack: packFile('solo', {}, '{"mkanine": nope}') }), 'mkanine', 'JSON'],
  ['solo pack name and version malformed (row 9)', 'amicus_start', () => ({ prompt: 'p', pack: packFile('solo', { name: 'mka ten!', version: 'mkaeleven', model: 'a/b' }) }), 'mka', 'name'],
  ['pack of another kind (row 10)', 'amicus_start', () => ({ prompt: 'p', pack: packFile('solo', { kind: 'mkatwelve' }) }), 'mkatwelve', 'kind'],
])('%s: the result names the field and never repeats the value', async (_t, tool, input, marker, field) => {
  const res = await handlers[tool](input(), tmp, null);
  expect(res.isError).toBe(true);
  const text = res.content.map((c) => c.text).join('\n');
  expect(text).toContain(field);
  expect(text.toLowerCase().includes(marker)).toBe(false);
  expect(mockSpawns).toEqual([]);
});
