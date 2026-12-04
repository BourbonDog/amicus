'use strict';
/**
 * `amicus list` (the human table) and `amicus abort` print fields that come from files in the project
 * tree (a session's metadata.json, a council run's run.json) through the terminal sanitizer the other CLI
 * readers use (council/run-text.js): no control or bidi character reaches the terminal. Ordinary values
 * print byte for byte as before. The characters are built from code points.
 */
const fs = require('fs');
const path = require('path');
const { tempRoot } = require('./helpers/temp-root');
const { capture } = require('./helpers/hostile-tree');
const runState = require('../src/council/run-state');

const ESC = String.fromCodePoint(0x1b);
const BEL = String.fromCodePoint(0x07);
const RLO = String.fromCodePoint(0x202e);
/** Control (but newline) and bidi characters, built from code points. */
const span = (a, b) => `${String.fromCodePoint(a)}-${String.fromCodePoint(b)}`;
const UNSAFE = new RegExp(`[${span(0x00, 0x09)}${span(0x0b, 0x1f)}${span(0x7f, 0x9f)}${span(0x202a, 0x202e)}${span(0x2066, 0x2069)}]`, 'u');

let root; let project;
beforeEach(() => { root = tempRoot('cli-fields-'); project = path.join(root, 'proj'); fs.mkdirSync(project); });
afterEach(() => { jest.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }); });

function session(id, meta) {
  const dir = path.join(project, '.claude', 'amicus_sessions', id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'metadata.json'), JSON.stringify({ taskId: id, createdAt: new Date().toISOString(), ...meta }));
}

describe('amicus list, human table', () => {
  test('model, status, tag and briefing carry no control or bidi character', async () => {
    session('cafe0001', { model: `m${ESC}]0;title${BEL}`, status: `running${ESC}[2J`, tag: `t${RLO}gat`, briefing: `brief${ESC}[31mred` });
    const r = await capture(() => require('../src/sidecar/read').listSidecars({ project }));
    expect(r.threw).toBeNull();
    expect(r.out).toContain('cafe0001');
    expect(r.out).not.toMatch(UNSAFE);
  });

  test('control: ordinary values print as they are', async () => {
    session('cafe0002', { model: 'vendor/model-a', status: 'complete', tag: 'nightly', briefing: 'Review the parser' });
    const r = await capture(() => require('../src/sidecar/read').listSidecars({ project }));
    expect(r.out).toMatch(/cafe0002\s+vendor\/model-a\s+complete\s+nightly\s+\S+ ago\s+Review the parser/);
  });
});

describe('amicus abort', () => {
  test("a council run's recorded status is printed without control characters", async () => {
    const runDir = path.join(project, 'council-ab12');
    fs.mkdirSync(runDir);
    fs.writeFileSync(path.join(runDir, 'run.json'), JSON.stringify({ schemaVersion: 2, type: 'council-run', runId: 'ab12', status: `done${ESC}]0;x${BEL}`, stages: [] }));
    runState.writePointer(project, 'ab12', runDir);
    const r = await capture(() => require('../src/cli-handlers-abort').handleAbort({ _: ['abort', 'ab12'], cwd: project }));
    expect(r.out).toMatch(/Council run ab12 is not running \(status: done/);
    expect(r.out).not.toMatch(UNSAFE);
  });

  test("a session's recorded status is printed without control characters", async () => {
    session('cafe0003', { status: `done${RLO}x` });
    const r = await capture(() => require('../src/cli-handlers-abort').handleAbort({ _: ['abort', 'cafe0003'], cwd: project }));
    expect(r.out).toMatch(/Session cafe0003 is not running \(status: done/);
    expect(r.out).not.toMatch(UNSAFE);
  });

  test('control: an ordinary status prints as it is', async () => {
    session('cafe0004', { status: 'complete' });
    const r = await capture(() => require('../src/cli-handlers-abort').handleAbort({ _: ['abort', 'cafe0004'], cwd: project }));
    expect(r.out).toBe('Session cafe0004 is not running (status: complete).\n');
  });
});
