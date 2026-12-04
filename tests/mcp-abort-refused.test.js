// tests/mcp-abort-refused.test.js
'use strict';

/**
 * MCP amicus_abort reports the ids it skipped, as the CLI's abort does (`Skipped, not written: …`):
 * a `refused` array, each line `<id>: <why>`. The id is shown only when it meets the task-id
 * pattern (utils/validators.js :: validateTaskId), else a fixed placeholder; the why goes through
 * src/mcp-agent-text.js :: agentText. Records are planted with `pid: null`, so nothing is ever
 * signalled. No handler writes to stdout.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

jest.mock('child_process', () => {
  const refuse = (name) => () => { throw new Error(`REFUSED child_process.${name}`); };
  return {
    spawn: refuse('spawn'), spawnSync: refuse('spawnSync'), exec: refuse('exec'), execSync: refuse('execSync'),
    execFile: refuse('execFile'), execFileSync: refuse('execFileSync'), fork: refuse('fork'),
  };
});
jest.mock('../src/utils/shared-server', () => ({
  SharedServerManager: class {
    constructor() { this.enabled = true; }
    async ensureServer() { throw new Error('REFUSED shared engine'); }
    addSession() {}
    removeSession() {}
    getSessionWatchdog() { return null; }
    shutdown() {}
  },
}));

const { handlers } = require('../src/mcp-server');
const { agentText, ID_NOT_SHOWN, AGENT_FACING } = require('../src/mcp-agent-text');
const { HOSTILE, rawParts, watchStdout } = require('./helpers/mcp-agent-hostile');

let tmp; let cfg; let savedCfg; let quiet;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-abort-refused-'));
  cfg = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-abort-refused-cfg-'));
  savedCfg = process.env.AMICUS_CONFIG_DIR;
  process.env.AMICUS_CONFIG_DIR = cfg;
  quiet = watchStdout(jest);
});
afterEach(() => {
  const strays = quiet.restore();
  if (savedCfg === undefined) { delete process.env.AMICUS_CONFIG_DIR; } else { process.env.AMICUS_CONFIG_DIR = savedCfg; }
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.rmSync(cfg, { recursive: true, force: true });
  expect(strays).toEqual([]); // nothing reached the MCP protocol channel
});

const NOW = '2026-12-03T00:00:00.000Z';
function write(file, doc) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(doc)); }
function plant(id, meta) {
  write(path.join(tmp, '.claude', 'amicus_sessions', id, 'metadata.json'), { taskId: id, pid: null, goPid: null, createdAt: NOW, ...meta });
}
const readStatus = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'metadata.json'), 'utf-8')).status;
const json = (res) => JSON.parse(res.content[0].text);

/** A running council run in `<tmp>/council-cr1` whose stage1 sub-wave w1 lists legs [legId, 'l1']. */
function plantCouncil(legId) {
  const runDir = path.join(tmp, 'council-cr1');
  const runSessions = path.join(runDir, '.claude', 'amicus_sessions');
  write(path.join(tmp, '.claude', 'amicus_sessions', 'council-cr1.json'), { runId: 'cr1', runDir });
  write(path.join(runDir, 'run.json'), { schemaVersion: 2, type: 'council-run', runId: 'cr1', status: 'running', createdAt: NOW,
    bench: ['a'], stages: [{ name: 'stage1', status: 'running', project: runDir, waveId: 'w1' }] });
  write(path.join(runSessions, 'w1', 'metadata.json'), { type: 'wave', legs: [legId, 'l1'] });
  write(path.join(runSessions, 'l1', 'metadata.json'), { taskId: 'l1', status: 'running', model: 'm', createdAt: NOW });
  return { runDir, runSessions };
}

test('a council run: a leg id the session door refuses is listed with a placeholder and a sanitized why; the other leg is aborted', async () => {
  const { runSessions } = plantCouncil(HOSTILE);
  const res = await handlers.amicus_abort({ taskId: 'cr1' }, tmp, undefined, AGENT_FACING);
  const doc = json(res);
  expect(doc.status).toBe('aborted');
  expect(doc.legsAborted).toBe(1);
  expect(readStatus(path.join(runSessions, 'l1'))).toBe('aborted');
  expect(doc.refused).toHaveLength(1);
  expect(doc.refused[0].startsWith(`${ID_NOT_SHOWN}: `)).toBe(true);
  expect(doc.refused[0]).toBe(`${ID_NOT_SHOWN}: ${agentText(doc.refused[0].slice(ID_NOT_SHOWN.length + 2))}`);
  expect(rawParts(res.content.map((c) => c.text).join('\n'))).toEqual([]);
  expect(res.content[0].text).not.toContain('MARKA');
});

// GREEN at base (preservation): named mutant REFUSEDALWAYS reddens it.
test('a council run with nothing refused has no refused key', async () => {
  plantCouncil('l0');
  expect(json(await handlers.amicus_abort({ taskId: 'cr1' }, tmp, undefined, AGENT_FACING))).not.toHaveProperty('refused');
});

test('a wave: a leg id the session door refuses is named by placeholder and skipped; the other legs are aborted', async () => {
  plant('wv9', { type: 'wave', status: 'running', legs: ['wv9-1', HOSTILE] });
  plant('wv9-1', { status: 'running' });
  const res = await handlers.amicus_abort({ taskId: 'wv9' }, tmp, undefined, AGENT_FACING);
  const doc = json(res);
  expect(doc.legsAborted).toBe(1);
  expect(doc.refused).toHaveLength(1);
  expect(doc.refused[0].startsWith(`${ID_NOT_SHOWN}: `)).toBe(true);
  expect(rawParts(res.content.map((c) => c.text).join('\n'))).toEqual([]);
  expect(res.content[0].text).not.toContain('MARKA');
});

test('a wave: a refused id that meets the task-id pattern is shown as it is', async () => {
  // CON is a reserved device name the session door refuses on win32 only; elsewhere it is an
  // ordinary missing leg and nothing is refused.
  plant('wv7', { type: 'wave', status: 'running', legs: ['wv7-1', 'CON'] });
  plant('wv7-1', { status: 'running' });
  const doc = json(await handlers.amicus_abort({ taskId: 'wv7' }, tmp, undefined, AGENT_FACING));
  expect(doc.legsAborted).toBe(1);
  if (process.platform === 'win32') { expect(doc.refused).toEqual([expect.stringMatching(/^CON: /)]); }
  else { expect(doc).not.toHaveProperty('refused'); }
});

describe('amicus_status names a leg id from the file by the same rule', () => {
  test('a wave: a leg id that does not meet the task-id pattern is the placeholder', async () => {
    plant('wv6', { type: 'wave', status: 'complete', legs: ['wv6-1', HOSTILE] });
    plant('wv6-1', { status: 'complete', model: 'a/b' });
    const res = await handlers.amicus_status({ taskId: 'wv6' }, tmp, undefined, AGENT_FACING);
    expect(json(res).legs.map((l) => l.taskId)).toEqual(['wv6-1', ID_NOT_SHOWN]);
    expect(rawParts(res.content.map((c) => c.text).join('\n'))).toEqual([]);
    expect(res.content[0].text).not.toContain('MARKA');
  });

  test('a council run: the refused leg row is the placeholder; the other row keeps its id', async () => {
    plantCouncil(HOSTILE);
    const res = await handlers.amicus_status({ taskId: 'cr1' }, tmp, undefined, AGENT_FACING);
    const rows = json(res).legs;
    expect(rows.find((l) => l.status === 'refused')).toMatchObject({ taskId: ID_NOT_SHOWN });
    expect(rows.find((l) => l.taskId === 'l1')).toBeDefined();
    expect(rawParts(res.content.map((c) => c.text).join('\n'))).toEqual([]);
    expect(res.content[0].text).not.toContain('MARKA');
  });
});

// GREEN at base (preservation): named mutant REFUSEDALWAYS reddens it.
test('a wave with no refused leg has no refused key', async () => {
  plant('wv8', { type: 'wave', status: 'running', legs: ['wv8-1'] });
  plant('wv8-1', { status: 'running' });
  expect(json(await handlers.amicus_abort({ taskId: 'wv8' }, tmp, undefined, AGENT_FACING))).not.toHaveProperty('refused');
});
