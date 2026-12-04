// tests/mcp-council-run-fail-closed.test.js
'use strict';

/**
 * amicus_council_run judges its child's complete command line with src/mcp-child-argv.js, required
 * directly (never injected), before its first write, and refuses when no child starter is supplied.
 * A list it joins with commas is judged item by item first. The injected spawnFn here is a
 * recording spy that does NOT judge anything, so every refusal below comes from the handler itself.
 */
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { handleCouncilRunTool } = require('../src/mcp-council-run');

const V = '--mcp=a=b';
let tmp;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-council-closed-'));
  fs.writeFileSync(path.join(tmp, 'briefing.md'), 'Review this.');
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
const noOpen = { decide: () => ({ open: false, reason: 'test' }), launch: () => {} };
const base = () => ({ briefingFile: path.join(tmp, 'briefing.md'), models: ['a/b', 'c/d', 'e/f'] });

test.each([
  ['a refused chair (case 0)', { chair: V }],
  ['a lens item holding a comma (case 1)', { lenses: ['a,b', 'c', 'd'] }],
  ['a bench item holding a comma (case 2)', { models: ['a/b,g/h', 'c/d', 'e/f'] }],
])('%s is refused by the handler itself before any write, whatever spawnFn does', async (_t, extra) => {
  const calls = [];
  const before = snapshot(tmp);
  const res = await handleCouncilRunTool({ ...base(), ...extra }, tmp, { spawnFn: (a) => { calls.push(a); return { pid: undefined }; }, clientName: 'cowork', autoOpen: noOpen });
  expect(res.isError).toBe(true);
  expect(res.content[0].text).toMatch(/refused before start: (the value for|an item of) /);
  expect(calls).toEqual([]);
  expect(snapshot(tmp)).toEqual(before);
});

test('no child starter supplied: refused before any write', async () => {
  const before = snapshot(tmp);
  const res = await handleCouncilRunTool(base(), tmp, { clientName: 'cowork', autoOpen: noOpen });
  expect(res.isError).toBe(true);
  expect(res.content[0].text).toContain('no child process starter');
  expect(snapshot(tmp)).toEqual(before);
});

test('an accepted call still reaches the injected starter once, with the list the rule judged', async () => {
  const calls = [];
  const res = await handleCouncilRunTool(base(), tmp, { spawnFn: (a) => { calls.push(a); return { pid: undefined }; }, clientName: 'cowork', autoOpen: noOpen });
  expect(res.isError).toBeUndefined();
  expect(calls).toHaveLength(1);
  expect(require('../src/mcp-child-argv').buildChildArgv(calls[0])[0]).toBe('council');
});
