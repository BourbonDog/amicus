'use strict';
/**
 * #281: the Workspace still refuses a council run whose directory is outside the project (the
 * 'run directory escapes project' fence is unchanged), but its list row and its detail now carry
 * `hint`, the outside-run address from council/outside-run-hint.js, and the pointer-missing
 * message names the second pointer an outside run keeps in its own --out-dir.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const runState = require('../../src/council/run-state');
const { scanCouncilRuns, readPointer } = require('../../src/workspace/run-scan');
const { getRunDetail } = require('../../src/workspace/run-detail');
const { outsideRunHint } = require('../../src/council/outside-run-hint');

let root; let project; let outside;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-outside-run-'));
  project = path.join(root, 'proj');
  fs.mkdirSync(project);
  outside = path.join(root, 'out-run');
  runState.initRun(outside, {
    schemaVersion: 2, type: 'council-run', runId: 'wsout281', status: 'running', stages: [],
    bench: ['gemini', 'gpt'], chair: 'deepseek', options: { outDir: outside }, usage: null,
    createdAt: new Date().toISOString(),
  });
  runState.writePointer(project, 'wsout281', outside);
});
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

test('the run list error row keeps its error and gains the outside-run hint', () => {
  const row = scanCouncilRuns(project).find((r) => r.runId === 'wsout281');
  expect(row.error).toBe('run directory escapes project');
  expect(row.hint).toBe(outsideRunHint(project, 'wsout281', { runDir: outside }));
});

test('the run detail keeps its error and gains the outside-run hint', () => {
  const d = getRunDetail(project, 'wsout281');
  expect(d.error).toBe('run directory escapes project');
  expect(d.hint).toBe(outsideRunHint(project, 'wsout281', { runDir: outside }));
});

// GREEN at base (preservation): an ordinary in-project run's row has no hint key at all.
test('an in-project run row carries no hint key', () => {
  const inside = path.join(project, 'council-wsin281');
  runState.initRun(inside, {
    schemaVersion: 2, type: 'council-run', runId: 'wsin281', status: 'complete', stages: [],
    bench: ['gemini', 'gpt'], chair: 'deepseek', options: { outDir: inside }, usage: null,
    createdAt: new Date().toISOString(),
  });
  runState.writePointer(project, 'wsin281', inside);
  const row = scanCouncilRuns(project).find((r) => r.runId === 'wsin281');
  expect(row.error).toBeUndefined();
  expect('hint' in row).toBe(false);
});

test('the pointer-missing message names the second pointer an outside --out-dir keeps', () => {
  const { error } = readPointer(project, '99999999');
  expect(error).toMatch(/LAUNCH directory/);
  expect(error).toMatch(/--out-dir/);
  expect(error).toContain('keeps a second pointer there');
});
