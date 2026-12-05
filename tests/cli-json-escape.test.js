'use strict';
/**
 * Every CLI --json output that can carry text from files writes bidi and invisible characters as JSON
 * escapes (council/run-text.js :: terminalJson, the one serializer): `read`, `list`, `status`, `abort`
 * and the `--follow` event lines (`watch`). The output stays valid JSON and parses back to the same values.
 */
const fs = require('fs');
const path = require('path');
const { tempRoot } = require('./helpers/temp-root');
const { capture } = require('./helpers/hostile-tree');

const RLO = String.fromCodePoint(0x202e);
const BIDI = new RegExp(`[${String.fromCodePoint(0x202a)}-${String.fromCodePoint(0x202e)}]`, 'u');
let root;
beforeEach(() => { root = tempRoot('cli-json-'); });
afterEach(() => { jest.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }); });

test('amicus status --json', async () => {
  const d = path.join(root, '.claude', 'amicus_sessions', 'cafe0001');
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'metadata.json'), JSON.stringify({ taskId: 'cafe0001', status: 'complete', model: `m${RLO}x`, createdAt: new Date().toISOString() }));
  const r = await capture(() => require('../src/cli-handlers-status').handleStatus({ _: ['status', 'cafe0001'], json: true, cwd: root }));
  expect(r.out).not.toMatch(BIDI);
  expect(JSON.stringify(JSON.parse(r.out))).toContain(RLO);
});

test('--follow --json event lines (watch)', () => {
  let out = '';
  const stream = { write: (s) => { out += s; return true; } };
  require('../src/observe/follow').createFollowPrinter({ json: true, stream }).onEvent({ type: 'note', text: `a${RLO}b` });
  expect(out).not.toMatch(BIDI);
  expect(JSON.parse(out).text).toBe(`a${RLO}b`);
});

test('the shared serializer itself: valid JSON, same value back, bidi escaped', () => {
  const { terminalJson } = require('../src/council/run-text');
  const v = { a: `x${RLO}y`, b: [1, 'z'] };
  const t = terminalJson(v, 2);
  expect(t).not.toMatch(BIDI);
  expect(JSON.parse(t)).toEqual(v);
});
