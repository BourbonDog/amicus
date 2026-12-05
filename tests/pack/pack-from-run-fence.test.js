'use strict';
/**
 * `amicus pack save <name> --from-run <id>` reads the council pointer's run dir through the same fence
 * as every other reader (src/utils/path-fence.js :: containsOnDisk), so a pointer naming a network root,
 * or a directory outside the project, is refused before run.json is read from it. The command then
 * answers the existing not-found, with the house outside-run hint (council/outside-run-hint.js), and
 * writes no pack. Planted paths use TEST-NET-1 only; the fs spy refuses (never forwards) calls on them.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { tempRoot } = require('../helpers/temp-root'); // canonical temp roots (8.3 names expanded)
const { installFsTouchSpy } = require('../helpers/fs-touch-spy');
const { parseArgs } = require('../../src/cli');
const { handlePack } = require('../../src/cli-handlers-pack');
const runState = require('../../src/council/run-state');
const { outsideRunHint } = require('../../src/council/outside-run-hint');

const UNC = '\\\\192.0.2.1\\share\\x';
let tmp; let root; let project; let out; let err;
beforeEach(() => {
  tmp = tempRoot('pack-fence-cfg-');
  process.env.AMICUS_CONFIG_DIR = tmp;
  root = tempRoot('pack-fence-');
  project = path.join(root, 'proj');
  fs.mkdirSync(project);
  out = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
  err = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
});
afterEach(() => {
  out.mockRestore();
  err.mockRestore();
  delete process.env.AMICUS_CONFIG_DIR;
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.rmSync(root, { recursive: true, force: true });
});
const stdout = () => out.mock.calls.map((c) => c[0]).join('');
const stderr = () => err.mock.calls.map((c) => c[0]).join('');
const save = (extra = []) => handlePack(parseArgs(['pack', 'save', 'fenced', '--from-run', 'pk1', '--cwd', project, ...extra]));
const packFile = () => path.join(tmp, 'packs', 'fenced.json');

test('a pointer naming a network root: not found, the safe hint, no filesystem call on the path, no pack', async () => {
  runState.writePointer(project, 'pk1', UNC);
  const spy = installFsTouchSpy(['192.0.2.1']);
  let code;
  try { code = await save(['--json']); } finally { spy.uninstall(); }
  expect(code).toBe(1);
  const doc = JSON.parse(stdout());
  expect(doc.error.code).toBe('BAD_SESSION');
  expect(doc.error.message).toBe('Error: Session pk1 not found');
  expect(doc.error.hint).toBe(outsideRunHint(project, 'pk1', { runDir: UNC }));
  expect(doc.error.hint).toContain('cannot be shown safely');
  expect(spy.touches).toEqual([]);
  expect(fs.existsSync(packFile())).toBe(false);
});

test('a pointer naming a real directory outside the project: its run.json is never read; human mode prints the hint', async () => {
  const outside = path.join(root, 'out-run');
  runState.initRun(outside, {
    schemaVersion: 2, type: 'council-run', runId: 'pk1', status: 'complete', stages: [],
    bench: ['alpha', 'beta'], chair: 'chairmodel', options: { outDir: outside }, usage: null,
    createdAt: new Date().toISOString(),
  });
  runState.writePointer(project, 'pk1', outside);
  const reads = jest.spyOn(fs, 'readFileSync');
  const code = await save();
  const outsideReads = reads.mock.calls.filter((c) => String(c[0]).startsWith(outside));
  reads.mockRestore();
  expect(code).toBe(1);
  expect(outsideReads).toEqual([]);
  expect(stderr()).toBe(`Error: Session pk1 not found\n  → ${outsideRunHint(project, 'pk1', { runDir: outside })}\n`);
  expect(fs.existsSync(packFile())).toBe(false);
});

test('an id with no pointer and no session still prints the bare not-found, with no hint line (unchanged)', async () => {
  const code = await save();
  expect(code).toBe(1);
  expect(stderr()).toBe('Error: Session pk1 not found\n');
});
