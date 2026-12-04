// tests/mcp-agent-boundary-invariant.test.js
'use strict';

/**
 * The agent-facing boundary (src/mcp-agent-doc.js): every MCP result of the readers (amicus_status,
 * amicus_wait, amicus_read, amicus_list, amicus_abort), driven with the agent option the MCP
 * dispatch passes, over a temp tree in which EVERY string a run's files can hold is the hostile
 * marker. The tree is built by walking honest fixtures and replacing every string leaf (pass A
 * keeps the leaves that route a call, STRUCTURAL; pass B then turns each of those hostile in turn),
 * never by listing fields. Outside a fence no result may carry a raw piece of the marker.
 * Records carry `pid: null` (nothing is signalled); child_process and the shared engine refuse.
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
const { AGENT_FACING } = require('../src/mcp-agent-text');
const { agentLine } = require('../src/mcp-agent-doc');
const { HOSTILE, rawParts, watchStdout } = require('./helpers/mcp-agent-hostile');

const NOW = '2026-12-03T00:00:00.000Z';
const S = '.claude/amicus_sessions';
const CR = 'council-cr1';
/** Keys whose string value routes a call to a branch (kept honest in pass A, hostile one at a time in pass B). */
const STRUCTURAL = new Set(['type', 'legs', 'runDir', 'waveId', 'waveIds', 'project', 'runId', 'status']);

/** Honest files, by path below the project: JSON documents as objects, text files as strings. */
function honestFiles(root) {
  const runDir = path.join(root, CR);
  const leg = (id, extra) => ({ taskId: id, status: 'complete', model: 'a/b', modelInput: 'gemini', seat: 'gemini', pid: null,
    createdAt: NOW, completedAt: NOW, lateError: 'Key limit exceeded', reason: 'n/a', agent: 'Build', ...extra });
  return {
    [`${S}/s-run/metadata.json`]: { taskId: 's-run', status: 'running', model: 'a/b', mode: 'headless', headless: true, pid: null,
      createdAt: NOW, briefing: 'Review this', tag: 'tag1', agent: 'Build', opencodeSessionId: 'ses_1', cwd: root },
    [`${S}/s-run/progress.json`]: { stage: 'receiving', stageLabel: 'Thinking', latestTool: 'read', updatedAt: NOW, messagesReceived: 0 },
    [`${S}/s-run/conversation.jsonl`]: `${JSON.stringify({ role: 'assistant', content: 'partial', timestamp: NOW })}\n`,
    [`${S}/s-err/metadata.json`]: { taskId: 's-err', status: 'error', model: 'a/b', reason: 'Provider said no', pid: null,
      createdAt: NOW, completedAt: NOW, briefing: 'Review this', mode: 'headless' },
    [`${S}/s-done/metadata.json`]: leg('s-done', { promoted: true, finish: 'stop', usage: { tokens: { input: 1, output: 1, reasoning: 9 } } }),
    [`${S}/s-done/summary.md`]: 'The answer.',
    [`${S}/s-done/conversation.jsonl`]: `${JSON.stringify({ role: 'assistant', content: 'The answer.', timestamp: NOW })}\n`,
    [`${S}/w1/metadata.json`]: { taskId: 'w1', type: 'wave', status: 'error', reason: 'Fan-out failed', legs: ['w1-1', 'w1-2'],
      pid: null, createdAt: NOW, completedAt: NOW, briefing: 'Review this', model: 'fanout' },
    [`${S}/w1-1/metadata.json`]: leg('w1-1'),
    [`${S}/w1-1/progress.json`]: { stage: 'done', stageLabel: 'Done', latestTool: 'read', updatedAt: NOW },
    [`${S}/w1-2/metadata.json`]: leg('w1-2', { status: 'error' }),
    [`${S}/w2/metadata.json`]: { taskId: 'w2', type: 'wave', status: 'error', legs: [], pid: null, createdAt: NOW },
    [`${S}/w3/metadata.json`]: { taskId: 'w3', type: 'wave', status: 'running', legs: ['w3-1'], pid: null, goPid: null, createdAt: NOW },
    [`${S}/w3-1/metadata.json`]: leg('w3-1', { status: 'running' }),
    [`${S}/council-cr1.json`]: { runId: 'cr1', runDir },
    [`${CR}/run.json`]: { schemaVersion: 2, type: 'council-run', runId: 'cr1', status: 'running', createdAt: NOW, chair: 'deepseek',
      bench: ['gemini', 'gpt'], degrades: [{ code: 'D1', what: 'a seat was lost', why: 'Provider said no' }],
      error: { code: 'INTERNAL', message: 'Council engine failed' }, tag: 'tag1',
      stages: [{ name: 'stage1', status: 'running', project: runDir, waveId: 'cw1' }] },
    [`${CR}/${S}/cw1/metadata.json`]: { taskId: 'cw1', type: 'wave', status: 'running', legs: ['cw1-1'], pid: null, createdAt: NOW },
    [`${CR}/${S}/cw1-1/metadata.json`]: leg('cw1-1', { status: 'running', reason: undefined }),
    [`${CR}/${S}/cw1-1/progress.json`]: { stage: 'receiving', stageLabel: 'Thinking', latestTool: 'grep', updatedAt: NOW },
  };
}

/** Every string leaf of a document, as [path, key] pairs (path is a list of keys and indexes). */
function leaves(doc, at = [], key = null, out = []) {
  if (typeof doc === 'string') { out.push({ at, key }); return out; }
  if (Array.isArray(doc)) { doc.forEach((v, i) => leaves(v, [...at, i], key, out)); return out; }
  if (doc && typeof doc === 'object') { for (const [k, v] of Object.entries(doc)) { leaves(v, [...at, k], k, out); } }
  return out;
}
function setAt(doc, at, value) {
  let o = doc; for (const k of at.slice(0, -1)) { o = o[k]; }
  o[at[at.length - 1]] = value;
}

/** The planted tree: every non-structural leaf hostile; `extra` = [file, at] also made hostile. */
function plantedTree(root, extra = null) {
  const files = honestFiles(root);
  const planted = {};
  for (const [rel, content] of Object.entries(files)) {
    if (typeof content === 'string') { planted[rel] = HOSTILE; continue; }
    const doc = JSON.parse(JSON.stringify(content));
    for (const l of leaves(doc)) { if (!STRUCTURAL.has(l.key)) { setAt(doc, l.at, HOSTILE); } }
    if (extra && extra.file === rel) { setAt(doc, extra.at, HOSTILE); }
    planted[rel] = doc;
  }
  return planted;
}
function writeTree(root, planted) {
  for (const [rel, content] of Object.entries(planted)) {
    const p = path.join(root, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, typeof content === 'string' ? content : JSON.stringify(content));
  }
}

/** [tool, input, the files the call reads] — every reader, every branch the tree routes to. */
const CALLS = [
  ['amicus_status', { taskId: 's-run' }, ['s-run']], ['amicus_status', { taskId: 's-err' }, ['s-err']],
  ['amicus_status', { taskId: 's-done' }, ['s-done']], ['amicus_status', { taskId: 'w1' }, ['w1']],
  ['amicus_status', { taskId: 'cr1' }, ['council-cr1', CR]], ['amicus_status', { taskId: 'nobody' }, []],
  ['amicus_wait', { taskId: 's-done', timeoutMs: 1000 }, ['s-done']], ['amicus_wait', { taskId: 's-err', timeoutMs: 1000 }, ['s-err']],
  ['amicus_read', { taskId: 's-done' }, ['s-done']], ['amicus_read', { taskId: 's-done', offset: 3 }, ['s-done']],
  ['amicus_read', { taskId: 's-done', mode: 'metadata' }, ['s-done']], ['amicus_read', { taskId: 's-done', mode: 'conversation' }, ['s-done']],
  ['amicus_read', { taskId: 's-err' }, ['s-err']], ['amicus_read', { taskId: 'w2' }, ['w2']], ['amicus_read', { taskId: 'w1', mode: 'metadata' }, ['w1']],
  ['amicus_list', {}, ['']],
  ['amicus_abort', { taskId: 's-done' }, ['s-done']], ['amicus_abort', { taskId: 's-run' }, ['s-run']],
  ['amicus_abort', { taskId: 'w3' }, ['w3']], ['amicus_abort', { taskId: 'cr1' }, ['council-cr1', CR]], ['amicus_abort', { taskId: 'nobody' }, []],
];

/** The MCP dispatch's own shape (mcp-server.js :: startMcpServer): the agent option, and a throw as an `Error:` line. */
async function dispatch(tool, input, project) {
  try { return await handlers[tool](input, project, undefined, AGENT_FACING); }
  catch (err) { return { isError: true, content: [{ type: 'text', text: agentLine('Error:', err.message) }] }; }
}
const OPEN = '<untrusted_sidecar_output purpose="data_only">';
const CLOSE = '</untrusted_sidecar_output>';
/** The text of a result outside its fences (a fence's body is the fence module's business). */
function outsideFences(text) {
  let out = ''; let rest = text;
  for (;;) {
    const i = rest.indexOf(OPEN);
    if (i < 0) { return out + rest; }
    out += rest.slice(0, i);
    const j = rest.indexOf(CLOSE, i);
    if (j < 0) { return out; }
    rest = rest.slice(j + CLOSE.length);
  }
}

let quiet; let cfg; let savedCfg;
beforeEach(() => {
  cfg = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-boundary-cfg-'));
  savedCfg = process.env.AMICUS_CONFIG_DIR;
  process.env.AMICUS_CONFIG_DIR = cfg;
  quiet = watchStdout(jest);
});
afterEach(() => {
  const strays = quiet.restore();
  if (savedCfg === undefined) { delete process.env.AMICUS_CONFIG_DIR; } else { process.env.AMICUS_CONFIG_DIR = savedCfg; }
  fs.rmSync(cfg, { recursive: true, force: true });
  expect(strays).toEqual([]); // nothing reached the MCP protocol channel
});

/** Drive every call over a fresh planted tree; returns the problems found. */
async function driveAll(extra) {
  const problems = [];
  for (const [tool, input] of CALLS) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-boundary-'));
    try {
      writeTree(root, plantedTree(root, extra));
      const res = await dispatch(tool, input, root);
      const text = (res.content || []).map((c) => c.text).join('\n');
      const raw = rawParts(outsideFences(text));
      if (raw.length) { problems.push(`${tool} ${JSON.stringify(input)}: ${raw.join(', ')}`); }
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  }
  return problems;
}

test('pass A: every non-structural string leaf hostile; no result carries a raw piece outside a fence', async () => {
  expect(await driveAll(null)).toEqual([]);
});

/** Each structural leaf, hostile in turn on top of pass A's tree. */
const STRUCTURAL_LEAVES = (() => {
  const files = honestFiles('/r');
  const out = [];
  for (const [file, content] of Object.entries(files)) {
    if (typeof content === 'string') { continue; }
    for (const l of leaves(content)) { if (STRUCTURAL.has(l.key)) { out.push({ file, at: l.at, label: `${file} ${l.at.join('.')}` }); } }
  }
  return out;
})();

test.each(STRUCTURAL_LEAVES.map((l) => [l.label, l]))('pass B: %s hostile too', async (_label, l) => {
  expect(await driveAll(l)).toEqual([]);
});

test('the tree is hostile where it says it is, and every reader is driven', () => {
  const planted = plantedTree('/r');
  const counts = {};
  for (const [tool, , dirs] of CALLS) {
    const n = Object.entries(planted)
      .filter(([rel]) => dirs.some((d) => (d === '' ? true : rel.startsWith(`${S}/${d}/`) || rel === `${S}/${d}.json` || rel.startsWith(`${d}/`))))
      .reduce((sum, [, c]) => sum + (typeof c === 'string' ? 1 : leaves(c).filter((l) => !STRUCTURAL.has(l.key)).length), 0);
    counts[tool] = (counts[tool] || 0) + n;
  }
  for (const tool of ['amicus_status', 'amicus_wait', 'amicus_read', 'amicus_list', 'amicus_abort']) { expect(counts[tool]).toBeGreaterThan(10); }
  expect(STRUCTURAL_LEAVES.length).toBeGreaterThan(15);
});
