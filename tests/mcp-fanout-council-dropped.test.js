// tests/mcp-fanout-council-dropped.test.js
'use strict';

/**
 * MCP in-process amicus_fanout{council}: a dropped preset member is surfaced in
 * the ack as `droppedMembers: [{member, reason}]` (the shape amicus_council_run
 * returns) plus one `Notice:` text block each. Before: nothing at all.
 *
 * Named mutant MCPDROP (mcp-server.js: the ack spread
 * `...(droppedMembers.length ? { droppedMembers } : {}),` removed): RED the
 * `droppedMembers` assertion; the Notice block assertion stays green.
 */
jest.mock('child_process', () => ({ spawn: jest.fn(() => ({ pid: 4242, unref: jest.fn() })) }));

const fs = require('fs');
const os = require('os');
const path = require('path');
const { useFrozenPins } = require('./helpers/frozen-pins');

const REASON = 'resolved id is not present in the cached model catalog';
let cfgDir; let project;

beforeEach(() => {
  cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-drop-cfg-'));
  project = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-drop-proj-'));
  process.env.AMICUS_CONFIG_DIR = cfgDir;
  fs.writeFileSync(path.join(cfgDir, 'config.json'), JSON.stringify({ councils: { trio: ['gemini', 'gpt', 'deepseek'] } }));
});
afterEach(() => {
  delete process.env.AMICUS_CONFIG_DIR;
  fs.rmSync(cfgDir, { recursive: true, force: true }); fs.rmSync(project, { recursive: true, force: true });
  jest.dontMock(path.resolve(__dirname, '../src/utils/curated-pins'));
  jest.dontMock(path.resolve(__dirname, '../src/utils/model-catalog'));
  jest.resetModules();
});

function load({ withDeepseek }) {
  jest.resetModules();
  useFrozenPins(jest);
  const al = require('../src/utils/config').getEffectiveAliases();
  const ids = [al.gemini, al.gpt].concat(withDeepseek ? [al.deepseek] : []);
  jest.doMock(path.resolve(__dirname, '../src/utils/model-catalog'), () => ({
    ...jest.requireActual(path.resolve(__dirname, '../src/utils/model-catalog')),
    readCache: () => ({ models: ids.map((id) => ({ id })) }),
  }));
  return require('../src/mcp-server').handlers;
}

describe('amicus_fanout with a council that drops a member', () => {
  test('the ack carries droppedMembers and a Notice block with the reason', async () => {
    const handlers = load({ withDeepseek: false });
    const res = await handlers.amicus_fanout({ prompt: 'compare', council: 'trio' }, project, null);
    expect(res.isError).toBeFalsy();
    const doc = JSON.parse(res.content[0].text);
    expect(doc.type).toBe('wave');
    expect(doc.taskIds).toHaveLength(2); // gemini, gpt: the dropped seat is not launched
    expect(doc.droppedMembers).toEqual([{ member: 'deepseek', reason: REASON }]);
    expect(res.content.map((c) => c.text)).toContain(`Notice: seat deepseek was not seated — ${REASON}`);
  });

  test('nothing dropped: no droppedMembers key, no Notice block', async () => {
    const handlers = load({ withDeepseek: true });
    const res = await handlers.amicus_fanout({ prompt: 'compare', council: 'trio' }, project, null);
    const doc = JSON.parse(res.content[0].text);
    expect(doc.taskIds).toHaveLength(3);
    expect(doc).not.toHaveProperty('droppedMembers');
    expect(res.content.some((c) => /^Notice: seat /.test(c.text))).toBe(false);
  });
});
