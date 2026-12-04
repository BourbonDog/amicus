'use strict';
/**
 * The layout of CLI --json output is part of its contract: the commands that printed a two-space indented
 * document before the shared serializer (council/run-text.js :: terminalJson) still do, and the
 * line-oriented streams (watch, --follow) still print one document per line. Pinned per command.
 */
const fs = require('fs');
const path = require('path');
const { tempRoot } = require('./helpers/temp-root');
const { capture } = require('./helpers/hostile-tree');

let root;
beforeEach(() => {
  root = tempRoot('cli-json-shape-');
  const d = path.join(root, '.claude', 'amicus_sessions', 'cafe0001');
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'metadata.json'), JSON.stringify({ taskId: 'cafe0001', status: 'complete', model: 'm', createdAt: new Date().toISOString() }));
  fs.writeFileSync(path.join(d, 'summary.md'), 'done');
});
afterEach(() => { jest.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }); });
const indented = (out) => { const t = out.trim(); expect(t).toBe(JSON.stringify(JSON.parse(t), null, 2)); };

test.each([
  ['abort <id> --json (not running)', () => require('../src/cli-handlers-abort').handleAbort({ _: ['abort', 'cafe0001'], json: true, cwd: root })],
  ['abort --all --json', () => require('../src/cli-handlers-abort').handleAbort({ _: ['abort'], all: true, json: true, cwd: root })],
  ['status <id> --json', () => require('../src/cli-handlers-status').handleStatus({ _: ['status', 'cafe0001'], json: true, cwd: root })],
  ['read <id> --json', () => require('../src/sidecar/read').readSidecar({ taskId: 'cafe0001', json: true, project: root })],
  ['list --json', () => require('../src/sidecar/read').listSidecars({ json: true, project: root })],
])('%s prints a two-space indented document', async (_label, run) => {
  const r = await capture(run);
  expect(r.threw).toBeNull();
  indented(r.out);
});

test('watch --json doc lines and --follow --json event lines stay one document per line', () => {
  const { emitJsonChange } = require('../src/observe/watch-render');
  const c = emitJsonChange({ a: 1, b: { c: 'x' } }, null);
  expect(c.text).not.toContain('\n');
  let out = '';
  require('../src/observe/follow').createFollowPrinter({ json: true, stream: { write: (s) => { out += s; return true; } } }).onEvent({ t: 'e', n: 1 });
  expect(out.split('\n').filter(Boolean)).toHaveLength(1);
});

test('watch --json doc lines escape bidi characters too', () => {
  const RLO = String.fromCodePoint(0x202e);
  const { emitJsonChange } = require('../src/observe/watch-render');
  const c = emitJsonChange({ stage: `s${RLO}x` }, null);
  expect(c.text).not.toContain(RLO);
  expect(JSON.parse(c.text).stage).toBe(`s${RLO}x`);
});
