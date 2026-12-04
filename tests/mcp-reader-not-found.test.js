// tests/mcp-reader-not-found.test.js
'use strict';

/**
 * #281 over MCP: amicus_status, amicus_read and amicus_abort answer an id whose launch-directory
 * pointer names a council run outside the project with the sentence they always returned, then the
 * hint the CLI's not-found prints (council/outside-run-hint.js :: outsideRunHint, its one home).
 * Nothing is ever signalled: the planted run has no pid. A pointer whose directory cannot be shown
 * safely gives the hint's placeholder, never a byte of the directory. No handler writes to stdout.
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

const runState = require('../src/council/run-state');
const { outsideRunHint } = require('../src/council/outside-run-hint');
const { handlers } = require('../src/mcp-server');
const { HOSTILE, rawParts, watchStdout } = require('./helpers/mcp-agent-hostile');

const TOOLS = ['amicus_status', 'amicus_read', 'amicus_abort'];
let root; let project; let outside; let cfg; let savedCfg; let quiet;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-notfound-'));
  project = path.join(root, 'proj');
  fs.mkdirSync(project);
  outside = path.join(root, 'out-run');
  cfg = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-notfound-cfg-'));
  savedCfg = process.env.AMICUS_CONFIG_DIR;
  process.env.AMICUS_CONFIG_DIR = cfg;
  quiet = watchStdout(jest);
});
afterEach(() => {
  const strays = quiet.restore();
  if (savedCfg === undefined) { delete process.env.AMICUS_CONFIG_DIR; } else { process.env.AMICUS_CONFIG_DIR = savedCfg; }
  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(cfg, { recursive: true, force: true });
  expect(strays).toEqual([]); // nothing reached the MCP protocol channel
});

function seedOutside(runId, dir = outside) {
  runState.initRun(outside, {
    schemaVersion: 2, type: 'council-run', runId, status: 'running', stages: [],
    bench: ['gemini', 'gpt'], chair: 'deepseek', options: { outDir: outside }, usage: null,
    createdAt: new Date().toISOString(),
  });
  runState.writePointer(project, runId, dir);
}
const base = (id) => `Session ${id} not found in project ${project}. If you ran it in a different project, pass the original "project".`;

test.each(TOOLS)('%s: an outside run is not found here, and the result says where to ask', async (tool) => {
  seedOutside('nf281a');
  const res = await handlers[tool]({ taskId: 'nf281a' }, project);
  expect(res.isError).toBe(true);
  const hint = outsideRunHint(project, 'nf281a', { runDir: outside });
  expect(hint).toContain('outside this project');
  expect(res.content[0].text).toBe(`${base('nf281a')}\n${hint}`);
  expect(runState.readRun(outside).status).toBe('running'); // the abort never reached it
});

test.each(TOOLS)('%s: a pointer whose directory cannot be shown safely: the placeholder, no byte of it', async (tool) => {
  const hostileDir = path.join(root, `x${HOSTILE.replace(/\//g, '_')}`);
  seedOutside('nf281c', hostileDir);
  const res = await handlers[tool]({ taskId: 'nf281c' }, project);
  expect(res.isError).toBe(true);
  const text = res.content[0].text;
  expect(text.startsWith(`${base('nf281c')}\n`)).toBe(true);
  expect(text).toContain('--cwd <your --out-dir>');
  expect(text).not.toContain('MARKA');
  expect(rawParts(text)).toEqual([]);
});

// GREEN at base (preservation): named mutant HINTALWAYS reddens it.
test.each(TOOLS)('%s: an unknown id keeps the plain sentence', async (tool) => {
  const res = await handlers[tool]({ taskId: 'nf281b' }, project);
  expect(res.isError).toBe(true);
  expect(res.content[0].text).toBe(base('nf281b'));
});

describe('the CLI status that reads amicus_status names the hint once', () => {
  // The CLI writes its own stdout on purpose: the stray watch is paused around it (and checked first).
  const capture = async (args) => {
    expect(quiet.restore()).toEqual([]);
    const out = []; const err = [];
    const so = jest.spyOn(process.stdout, 'write').mockImplementation((c) => { out.push(String(c)); return true; });
    const se = jest.spyOn(process.stderr, 'write').mockImplementation((c) => { err.push(String(c)); return true; });
    let code;
    try { code = await require('../src/cli-handlers-status').handleStatus(args); } finally { so.mockRestore(); se.mockRestore(); quiet = watchStdout(jest); }
    return { code, out: out.join(''), err: err.join('') };
  };

  test('human: the sentence, then the hint, once', async () => {
    seedOutside('nf281d');
    const hint = outsideRunHint(project, 'nf281d', { runDir: outside });
    const { code, err } = await capture({ _: ['status', 'nf281d'], cwd: project });
    expect(code).toBe(1);
    expect(err.split(hint).length - 1).toBe(1);
    expect(err.startsWith(`${base('nf281d')}\n`)).toBe(true);
  });

  test('--json: the message is the sentence alone; error.hint is the hint', async () => {
    seedOutside('nf281e');
    const { code, out } = await capture({ _: ['status', 'nf281e'], cwd: project, json: true });
    expect(code).toBe(1);
    const doc = JSON.parse(out);
    expect(doc.error.message).toBe(base('nf281e'));
    expect(doc.error.hint).toBe(outsideRunHint(project, 'nf281e', { runDir: outside }));
  });
});
