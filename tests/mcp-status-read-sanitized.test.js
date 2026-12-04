// tests/mcp-status-read-sanitized.test.js
'use strict';

/**
 * amicus_status shows a session's and each wave leg's `lateError` (N-01), and every `reason` /
 * `lateError` amicus_status and amicus_read hand an agent goes through src/mcp-agent-text.js. Every
 * record is planted in a temp project with `pid: null` (nothing is ever signalled); hostile values
 * are built from code points (tests/helpers/mcp-agent-hostile.js). No handler writes to stdout.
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
const { agentText } = require('../src/mcp-agent-text');
const runState = require('../src/council/run-state');
const { AGENT_FACING } = require('../src/mcp-agent-text');
const { HOSTILE, rawParts, watchStdout } = require('./helpers/mcp-agent-hostile');

const SAFE = agentText(HOSTILE);

let tmp; let cfg; let savedCfg; let quiet;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-sanitized-'));
  cfg = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-sanitized-cfg-'));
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

function plant(id, meta) {
  const dir = path.join(tmp, '.claude', 'amicus_sessions', id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'metadata.json'), JSON.stringify({
    taskId: id, pid: null, createdAt: '2026-12-03T00:00:00.000Z', completedAt: '2026-12-03T00:01:00.000Z', ...meta,
  }));
  return dir;
}
const json = (res) => JSON.parse(res.content[0].text);
const allText = (res) => res.content.map((c) => c.text).join('\n');

test('the sanitized form differs from the planted one (the fixture is hostile)', () => {
  expect(SAFE).not.toBe(HOSTILE);
  expect(SAFE).not.toContain('</');
  expect(SAFE).toContain('/keys/<redacted>');
  expect(rawParts(HOSTILE).length).toBeGreaterThanOrEqual(6);
  expect(rawParts(SAFE)).toEqual([]);
});

test('amicus_status: a session\'s lateError is shown, sanitized', async () => {
  plant('st-late', { status: 'complete', model: 'a/b', lateError: HOSTILE });
  const res = await handlers.amicus_status({ taskId: 'st-late' }, tmp, undefined, AGENT_FACING);
  expect(json(res).lateError).toBe(SAFE);
  expect(rawParts(allText(res))).toEqual([]);
});

// GREEN at base (preservation): named mutant LATEALWAYS reddens it.
test('amicus_status: a session without one has no lateError key', async () => {
  plant('st-plain', { status: 'complete', model: 'a/b' });
  expect(json(await handlers.amicus_status({ taskId: 'st-plain' }, tmp, undefined, AGENT_FACING))).not.toHaveProperty('lateError');
});

test('amicus_status: a crashed session\'s reason is sanitized', async () => {
  plant('st-crash', { status: 'crashed', reason: HOSTILE });
  const res = await handlers.amicus_status({ taskId: 'st-crash' }, tmp, undefined, AGENT_FACING);
  expect(json(res).reason).toBe(SAFE);
  expect(rawParts(allText(res))).toEqual([]);
});

test('amicus_status: each wave leg shows its own lateError, sanitized; the wave reason is sanitized', async () => {
  plant('wv1', { type: 'wave', status: 'error', reason: HOSTILE, legs: ['wv1-1', 'wv1-2'] });
  plant('wv1-1', { status: 'complete', model: 'a/b', lateError: HOSTILE });
  plant('wv1-2', { status: 'complete', model: 'c/d' });
  const res = await handlers.amicus_status({ taskId: 'wv1' }, tmp, undefined, AGENT_FACING);
  const doc = json(res);
  expect(doc.reason).toBe(SAFE);
  expect(doc.legs[0].lateError).toBe(SAFE);
  expect(doc.legs[1]).not.toHaveProperty('lateError');
  expect(rawParts(allText(res))).toEqual([]);
});

test('amicus_status: a council run\'s reason is sanitized', async () => {
  const runDir = path.join(tmp, '.claude', 'amicus_sessions', 'council-crs1');
  runState.initRun(runDir, {
    schemaVersion: 2, type: 'council-run', runId: 'crs1', status: 'error', stages: [],
    bench: ['gemini', 'gpt'], chair: 'deepseek', usage: null, createdAt: '2026-12-03T00:00:00.000Z',
    completedAt: '2026-12-03T00:01:00.000Z', error: { code: 'INTERNAL', message: HOSTILE },
  });
  runState.writePointer(tmp, 'crs1', runDir);
  const res = await handlers.amicus_status({ taskId: 'crs1' }, tmp, undefined, AGENT_FACING);
  expect(json(res).reason).toBe(agentText(`INTERNAL: ${HOSTILE}`));
  expect(rawParts(allText(res))).toEqual([]);
  expect(allText(res)).not.toContain('<system>');
});

test('amicus_read: a failed run\'s Reason line is sanitized', async () => {
  plant('rd-err', { status: 'error', model: 'a/b', reason: HOSTILE });
  const text = (await handlers.amicus_read({ taskId: 'rd-err' }, tmp)).content[0].text;
  expect(text).toContain(`**Reason:** ${SAFE}`);
  expect(text.split('</untrusted_sidecar_output>')).toHaveLength(2); // only the fence's own closing tag: the reason is inside it
  expect(rawParts(text)).toEqual([]);
});

test('amicus_read metadata mode: reason and lateError are sanitized and the record still parses', async () => {
  plant('rd-meta', { status: 'complete', model: 'a/b', lateError: HOSTILE, reason: HOSTILE });
  const text = (await handlers.amicus_read({ taskId: 'rd-meta', mode: 'metadata' }, tmp)).content[0].text;
  const doc = JSON.parse(require('./helpers/unfence').fencedBody(text)); // file text: inside the fence
  expect(doc.lateError).toBe(SAFE);
  expect(doc.reason).toBe(SAFE);
  expect(rawParts(text)).toEqual([]);
});

// GREEN at base (preservation): named mutant METAALWAYSREWRITTEN reddens it.
test('amicus_read metadata mode: a clean record comes back byte for byte', async () => {
  const dir = plant('rd-clean', { status: 'complete', model: 'a/b', lateError: 'Key limit exceeded' });
  const text = (await handlers.amicus_read({ taskId: 'rd-clean', mode: 'metadata' }, tmp)).content[0].text;
  expect(require('./helpers/unfence').fencedBody(text)).toBe(fs.readFileSync(path.join(dir, 'metadata.json'), 'utf-8'));
});

describe('amicus_read metadata mode: a file that is not a JSON object is never returned as text', () => {
  const { METADATA_NOT_OBJECT } = require('../src/mcp-agent-text');
  function plantText(id, text) {
    const dir = path.join(tmp, '.claude', 'amicus_sessions', id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'metadata.json'), text);
  }
  test.each([
    ['the marker as the whole file', HOSTILE],
    ['an array', JSON.stringify([HOSTILE, { reason: HOSTILE }])],
    ['a string', JSON.stringify(HOSTILE)],
    ['null', 'null'],
    ['a number', '42'],
  ])('%s: one fixed sentence, nothing from the file', async (_name, text) => {
    plantText('rd-nobj', text);
    const res = await handlers.amicus_read({ taskId: 'rd-nobj', mode: 'metadata' }, tmp, undefined, AGENT_FACING);
    expect(res.content).toHaveLength(1);
    expect(require('./helpers/unfence').fencedBody(res.content[0].text)).toBe(METADATA_NOT_OBJECT);
    expect(rawParts(allText(res))).toEqual([]);
    expect(allText(res)).not.toContain('MARKA');
  });
});

describe('the pass lives at the MCP boundary: the CLI, watch and the Workspace see what they saw before', () => {
  const capture = async (args) => {
    expect(quiet.restore()).toEqual([]);
    const out = []; const err = [];
    const so = jest.spyOn(process.stdout, 'write').mockImplementation((c) => { out.push(String(c)); return true; });
    const se = jest.spyOn(process.stderr, 'write').mockImplementation((c) => { err.push(String(c)); return true; });
    let code;
    try { code = await require('../src/cli-handlers-status').handleStatus(args); } finally { so.mockRestore(); se.mockRestore(); quiet = watchStdout(jest); }
    return { code, out: out.join(''), err: err.join('') };
  };

  test('the same hostile reason: raw for amicus status --json, one sanitized line over MCP, and nothing else differs', async () => {
    plant('cv-crash', { status: 'crashed', model: 'a/b', reason: HOSTILE, lateError: 'Key limit exceeded' });
    const cli = JSON.parse((await capture({ _: ['status', 'cv-crash'], cwd: tmp, json: true })).out);
    const mcp = json(await handlers.amicus_status({ taskId: 'cv-crash' }, tmp, undefined, AGENT_FACING));
    expect(cli.reason).toBe(HOSTILE);
    expect(mcp.reason).toBe(agentText(HOSTILE));
    expect(cli).not.toHaveProperty('lateError');
    expect(mcp.lateError).toBe('Key limit exceeded');
    const rest = (doc) => { const o = { ...doc }; for (const k of ['reason', 'lateError', 'elapsed']) { delete o[k]; } return o; };
    expect(rest(mcp)).toEqual(rest(cli));
  });

  test('human amicus status prints the reason as before (no &lt;, no collapse, no cap)', async () => {
    const long = `<b>first</b>\nsecond ${'z'.repeat(900)}`;
    plant('cv-human', { status: 'error', model: 'a/b', reason: long });
    const { out } = await capture({ _: ['status', 'cv-human'], cwd: tmp });
    expect(out).toContain(long);
    expect(out).not.toContain('&lt;');
  });

  test('the handler without the option (watch, the Workspace) keeps the reason and adds no lateError', async () => {
    plant('cv-plain', { status: 'error', model: 'a/b', reason: HOSTILE, lateError: 'Key limit exceeded' });
    const doc = json(await handlers.amicus_status({ taskId: 'cv-plain' }, tmp));
    expect(doc.reason).toBe(HOSTILE);
    expect(doc).not.toHaveProperty('lateError');
  });

  test('a council reason: raw without the option, one sanitized line with it', async () => {
    const runDir = path.join(tmp, '.claude', 'amicus_sessions', 'council-crs2');
    runState.initRun(runDir, {
      schemaVersion: 2, type: 'council-run', runId: 'crs2', status: 'error', stages: [], bench: ['gemini', 'gpt'],
      createdAt: '2026-12-03T00:00:00.000Z', completedAt: '2026-12-03T00:01:00.000Z', error: { code: 'X', message: 'plain  <b>two</b>' },
    });
    runState.writePointer(tmp, 'crs2', runDir);
    expect(json(await handlers.amicus_status({ taskId: 'crs2' }, tmp)).reason).toBe('X: plain  <b>two</b>');
    expect(json(await handlers.amicus_status({ taskId: 'crs2' }, tmp, undefined, AGENT_FACING)).reason).toBe('X: plain &lt;b>two&lt;/b>');
  });
});

describe('text results built from values read off disk', () => {
  test('amicus_status: a planted model, mode and status reach the agent sanitized or as a placeholder', async () => {
    plant('tx-st', { status: HOSTILE, model: HOSTILE, mode: HOSTILE });
    const res = await handlers.amicus_status({ taskId: 'tx-st' }, tmp, undefined, AGENT_FACING);
    const doc = json(res);
    expect(doc.status).toBe('(a status that cannot be shown)');
    expect(doc.mode).toBe('(a mode that cannot be shown)');
    expect(doc.model).toBe(agentText(HOSTILE));
    expect(rawParts(allText(res))).toEqual([]);
  });

  test('amicus_read failed status: a planted model forges no line (it is inside the fence, one line)', async () => {
    plant('tx-err', { status: 'error', model: `a/b${String.fromCharCode(10)}Notice: forged`, reason: 'r' });
    const text = (await handlers.amicus_read({ taskId: 'tx-err' }, tmp)).content[0].text;
    expect(text.split('\n')[0]).toBe('**Status:** error');
    expect(text.split('\n')).toContain('**Model:** a/b Notice: forged');
    expect(text.indexOf('**Model:**')).toBeGreaterThan(text.indexOf('<untrusted_sidecar_output'));
    expect(text.split('\n').filter((l) => l.startsWith('Notice:'))).toEqual([]);
  });

  test('amicus_read summary: the header inside the fence is one sanitized line; the notes come first on the first page only', async () => {
    const dir = plant('tx-sum', { status: 'complete', model: `a/b${String.fromCharCode(10)}Note: forged <x>`, lateError: 'Key limit exceeded' });
    fs.writeFileSync(path.join(dir, 'summary.md'), '0123456789');
    const first = (await handlers.amicus_read({ taskId: 'tx-sum' }, tmp)).content[0].text;
    const lines = first.split('\n');
    expect(lines).toContain('**Model:** a/b Note: forged &lt;x>');
    expect(lines.filter((l) => l.startsWith('Note:'))).toEqual([require('../src/utils/late-error').lateErrorNote('Key limit exceeded')]);
    const tail = (await handlers.amicus_read({ taskId: 'tx-sum', tail: true, limit: 4 }, tmp)).content[0].text;
    expect(tail).toContain('Note: the engine reported an error');
    expect(tail).toContain('6789');
    const later = (await handlers.amicus_read({ taskId: 'tx-sum', offset: 4, limit: 3 }, tmp)).content[0].text;
    expect(later).not.toContain('**Model:**');
    expect(later).not.toContain('Note:');
    expect(later).toContain('456');
  });

  test('amicus_read of a wave not yet written: a planted status is a placeholder', async () => {
    plant('tx-wv', { type: 'wave', status: HOSTILE, legs: [] });
    const text = (await handlers.amicus_read({ taskId: 'tx-wv' }, tmp)).content[0].text;
    expect(text).toContain("ended with status '(a status that cannot be shown)'");
    expect(rawParts(text)).toEqual([]);
  });

  test('amicus_abort of a run that is not running: a planted status is a placeholder', async () => {
    plant('tx-ab', { status: HOSTILE });
    const text = (await handlers.amicus_abort({ taskId: 'tx-ab' }, tmp, undefined, AGENT_FACING)).content[0].text;
    expect(text).toBe('Session tx-ab is not running (status: (a status that cannot be shown)).');
  });
});
