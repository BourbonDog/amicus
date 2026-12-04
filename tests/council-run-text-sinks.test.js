'use strict';
/**
 * A council run's own files (run.json, briefing.md, events.jsonl) are files in the project tree.
 * Their strings reach `amicus status`, `amicus list`, `amicus watch`, amicus_status, amicus_list and
 * the Council Workspace run list with control and bidi characters removed (council/run-text.js), at
 * the place each payload is built. Asserted at each final sink: the bytes a terminal or an agent
 * receives. Ordinary values are pinned byte for byte, so the sanitizer changes nothing else.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { tempRoot } = require('./helpers/temp-root'); // canonical temp roots (8.3 names expanded)

// eslint-disable-next-line no-control-regex
const CONTROL_OR_BIDI = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\u200e\u200f\u061c]/;
const H = 'X\u001b[2J\u001b]8;;https://192.0.2.1/\u0007L\u001b]8;;\u0007\r\nFAKE\u0000\u202eY';
/** Every string value and key in a parsed JSON document, joined. */
const strings = (v) => (v && typeof v === 'object'
  ? Object.entries(v).map(([k, x]) => `${k}|${strings(x)}`).join('|') : String(v));
/** A human sink may end lines with \n; nothing else from the C0/C1/bidi set may appear. */
const clean = (s) => !CONTROL_OR_BIDI.test(s.replace(/\r/g, '\u0000'));

let root; let project; let runDir;
beforeEach(() => {
  jest.resetModules();
  root = tempRoot('run-text-sinks-');
  project = path.join(root, 'proj');
  runDir = path.join(project, 'council-h1');
  fs.mkdirSync(path.join(project, '.claude', 'amicus_sessions'), { recursive: true });
  fs.mkdirSync(runDir);
  fs.writeFileSync(path.join(project, '.claude', 'amicus_sessions', 'council-h1.json'), JSON.stringify({ runId: 'h1', runDir }));
});
afterEach(() => {
  jest.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});
function writeRun(fields) {
  fs.writeFileSync(path.join(runDir, 'run.json'), JSON.stringify({
    schemaVersion: 2, type: 'council-run', runId: 'h1', status: 'complete',
    createdAt: '2026-12-03T00:00:00.000Z', completedAt: '2026-12-03T00:01:00.000Z', bench: ['a', 'b'],
    stages: [{ name: 'stage1', status: 'complete', project: runDir, waveId: 'w1' }], ...fields,
  }));
}
const hostileRun = () => writeRun({
  runId: `h1${H}`, status: `error${H}`, tag: `tag${H}`,
  stages: [{ name: `stage1${H}`, status: `complete${H}`, project: runDir, waveId: `w1${H}` }],
  error: { code: `E${H}`, message: `msg${H}` }, degrades: [{ code: `D${H}`, nested: { deep: `v${H}` } }],
});
async function capture(fn) {
  let out = ''; let err = '';
  jest.spyOn(process.stdout, 'write').mockImplementation((s) => { out += String(s); return true; });
  jest.spyOn(process.stderr, 'write').mockImplementation((s) => { err += String(s); return true; });
  jest.spyOn(console, 'log').mockImplementation((...a) => { out += `${a.join(' ')}\n`; });
  jest.spyOn(console, 'error').mockImplementation((...a) => { err += `${a.join(' ')}\n`; });
  const code = await fn();
  jest.restoreAllMocks();
  return { code, out, err };
}
const status = (extra = {}) => require('../src/cli-handlers-status').handleStatus({ _: ['status', 'h1'], cwd: project, ...extra });
const list = (extra = {}) => require('../src/sidecar/read').listSidecars({ project, ...extra });

describe('hostile run.json strings never reach a sink with their control or bidi characters', () => {
  test('amicus status (human)', async () => {
    hostileRun();
    const { out } = await capture(() => status());
    expect(out).toContain('Council run h1X');
    expect(clean(out)).toBe(true);
  });

  test('amicus status --json', async () => {
    hostileRun();
    const { out } = await capture(() => status({ json: true }));
    expect(clean(strings(JSON.parse(out)))).toBe(true);
  });

  test('amicus list (human) and --json', async () => {
    hostileRun();
    fs.writeFileSync(path.join(runDir, 'briefing.md'), `brief${H}`);
    const human = await capture(() => list());
    expect(human.out).toContain('h1X');
    expect(clean(human.out)).toBe(true);
    const json = await capture(() => list({ json: true }));
    expect(clean(strings(JSON.parse(json.out)))).toBe(true);
  });

  test('amicus_status and amicus_list (MCP)', async () => {
    hostileRun();
    const { handlers } = require('../src/mcp-server');
    const st = await handlers.amicus_status({ taskId: 'h1' }, project);
    expect(clean(strings(JSON.parse(st.content[0].text)))).toBe(true);
    expect(clean(st.content.map((c) => c.text).join(''))).toBe(true);
    const ls = await handlers.amicus_list({}, project);
    expect(clean(strings(JSON.parse(ls.content[0].text)))).toBe(true);
  });

  test('amicus watch: the table and the plain milestone lines (events.jsonl)', () => {
    hostileRun();
    const { renderTable, renderPlainLines } = require('../src/observe/watch-render');
    const doc = require('../src/mcp-council-awareness').buildCouncilStatusPayload(project, 'h1');
    expect(clean(renderTable(doc))).toBe(true);
    const events = [{ event: 'run-started', id: `h1${H}`, bench: [`a${H}`] }, { event: 'stage-terminal', stage: `s${H}`, status: `ok${H}` }];
    const lines = renderPlainLines(events, doc);
    expect(lines.length).toBe(3);
    for (const line of lines) { expect(clean(line)).toBe(true); }
  });

  test('the Workspace run list row', () => {
    hostileRun();
    const [row] = require('../src/workspace/run-scan').scanCouncilRuns(project);
    expect(row.runId).toContain('h1X');
    expect(clean(strings(row))).toBe(true);
  });

  test('a run.json that does not parse: the Workspace row and the detail carry no bytes of it', () => {
    fs.writeFileSync(path.join(runDir, 'run.json'), `{"runId": X${H}`);
    const [row] = require('../src/workspace/run-scan').scanCouncilRuns(project);
    expect(row.error).toMatch(/^run\.json: /);
    expect(clean(row.error)).toBe(true);
    const d = require('../src/workspace/run-detail').getRunDetail(project, 'h1');
    expect(clean(d.run.parseError)).toBe(true);
  });
});

describe('ordinary values are unchanged, byte for byte', () => {
  const REASON = 'plain message with  two spaces and a long tail '.repeat(6);

  test('amicus status (human) prints exactly what it printed before', async () => {
    writeRun({ status: 'error', error: { code: 'X', message: REASON } });
    const { out } = await capture(() => status());
    expect(out).toBe(`Council run h1: error (1m 0s)\n  stage1     complete   wave w1\n  Reason: X: ${REASON}\n`);
  });

  test('amicus list --json prints exactly what it printed before', async () => {
    writeRun({ status: 'error', tag: 'nightly  two-spaces' });
    const { out } = await capture(() => list({ json: true }));
    expect(JSON.parse(out)).toEqual([{
      id: 'h1', type: 'council-run', status: 'error', mode: 'headless', model: null, agent: 'Plan',
      createdAt: '2026-12-03T00:00:00.000Z', briefing: '', stage: null, tag: 'nightly  two-spaces',
    }]);
  });

  test('the status payload keeps every ordinary field, the run dir included', () => {
    writeRun({ status: 'error', error: { code: 'X', message: REASON } });
    const doc = require('../src/mcp-council-awareness').buildCouncilStatusPayload(project, 'h1');
    expect(doc).toMatchObject({ taskId: 'h1', runId: 'h1', runDir, status: 'error', reason: `X: ${REASON}`,
      stages: [{ name: 'stage1', status: 'complete', waveId: 'w1' }], elapsed: '1m 0s' });
  });
});
