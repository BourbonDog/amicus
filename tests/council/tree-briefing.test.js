// tests/council/tree-briefing.test.js
'use strict';

/**
 * #307 step 3a, Task 6: a tree run tells its Stage-1 seats that their tools open a read-only copy,
 * and the copy's path appears in no prompt and no artifact. Named mutants: TREESENTENCEONREPAIR
 * (the repair prompt carries the sentence), TREEPATHINPROMPT (the sentence names tree.dir).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const briefings = require('../../src/council/briefings');
const { TREE_SEAT_SENTENCE } = require('../../src/council/seat-dir');
const { runCouncil } = require('../../src/council/run');
const fakes = require('./helpers/fake-launchers');

const SENTENCE = 'Your tools open a read-only copy of the repository under review; paths are relative to the folder your tools start in. Some files are left out of the copy: secrets, engine configuration and agent instruction files. Before you rate a finding major or blocker, open the code it depends on; if you cannot open it, add the "unchecked" note naming what you could not open.';
const args = (extra = {}) => ({ briefing: 'MATERIAL', date: '2026-12-07', tools: ['glob', 'grep', 'read'], ...extra });
const TOOLS_LINE = 'Your tools: glob, grep, read. You have no others; if research is incomplete, say so in the deliverable rather than leave it unwritten.';

describe('the tree sentence', () => {
  test('exact bytes', () => { expect(TREE_SEAT_SENTENCE).toBe(SENTENCE); });
  test('the seat briefing carries it right after the tools sentence, in the same paragraph', () => {
    const second = briefings.stage1SeatBriefing(undefined, args({ tree: true })).split('\n\n')[1];
    expect(second).toBe(`${TOOLS_LINE} ${SENTENCE}`);
  });
  test('critic and lens seats carry it too', () => {
    expect(briefings.stage1CriticBriefing(undefined, args({ tree: true }))).toContain(` ${SENTENCE}`);
    expect(briefings.stage1LensBriefing(undefined, args({ tree: true, lens: 'security engineer' }))).toContain(` ${SENTENCE}`);
  });
  test('without tree, seat, critic and lens briefings are byte-identical to before', () => {
    for (const a of [args(), args({ tree: false }), args({ tree: undefined })]) {
      expect(briefings.stage1SeatBriefing(undefined, a)).not.toContain('read-only copy');
    }
    expect(briefings.stage1SeatBriefing(undefined, args({ tree: false }))).toBe(briefings.stage1SeatBriefing(undefined, { briefing: 'MATERIAL', date: '2026-12-07', tools: ['glob', 'grep', 'read'] }));
    expect(briefings.stage1LensBriefing(undefined, args({ tree: false, lens: 'x' }))).toBe(briefings.stage1LensBriefing(undefined, { briefing: 'MATERIAL', date: '2026-12-07', tools: ['glob', 'grep', 'read'], lens: 'x' }));
  });
  test('the sentence says what is left out and names no path', () => {
    expect(SENTENCE).toMatch(/left out of the copy: secrets, engine configuration and agent instruction files/);
    expect(SENTENCE).not.toMatch(/[A-Za-z]:\\|\/tmp|\/var/);
  });
  // Named mutant TREESENTENCEONREPAIR.
  test('the repair prompt does not carry it', () => {
    const p = briefings.stage1RepairPrompt(undefined, { errors: [{ code: 'X', detail: 'y' }], review: 'r', tree: true });
    expect(p).not.toContain('read-only copy');
  });
});

describe('a scripted tree run', () => {
  let tmp; let project; let runDir; let snap;
  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tree-briefing-'));
    project = path.join(tmp, 'proj');
    runDir = path.join(project, '.amicus', 'council-r1');
    snap = path.join(tmp, 'snap-sentinel');
    fs.mkdirSync(runDir, { recursive: true });
    fs.mkdirSync(snap);
  });
  afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });
  const base = (extra = {}) => ({
    briefing: 'Review this.', models: ['gemini', 'gpt', 'qwen'], chair: 'deepseek',
    project, runId: 'r1', runDir, timeout: 1, maxCost: null, gateway: 'auto', noValidateModel: true,
    date: '2026-12-07', json: true, ...extra,
  });
  const tree = () => ({ dir: snap, source: 'working-tree', files: 4, bytes: 99, withheld: { secret: 1 }, release: () => {} });
  const seams = () => ({
    listEngineToolIdsFn: jest.fn(async () => ['glob', 'grep', 'read', 'webfetch']),
    listEngineAgentsFn: jest.fn(async () => ([
      { name: 'council-seat', mode: 'primary', permission: [
        { permission: '*', pattern: '*', action: 'deny' },
        ...['glob', 'grep', 'read'].map((id) => ({ permission: id, pattern: '*', action: 'allow' })),
        ...['*.env', '*.env.*', '*.envrc'].map((p) => ({ permission: 'read', pattern: p, action: 'deny' })),
      ] },
      { name: 'council-support', mode: 'primary', permission: [{ permission: '*', pattern: '*', action: 'deny' }] },
    ])),
  });

  test('only Stage-1 seat prompts carry the sentence; the copy path is in no prompt and no artifact', async () => {
    const launchers = fakes.scriptedLaunchers(fakes.happyScript('r1'));
    const { exitCode } = await runCouncil(base({ tree: tree() }), { launchers, ...seams() });
    expect(exitCode).toBe(0);
    for (const c of launchers.calls) {
      const has = c.prompt.includes(SENTENCE);
      expect(has).toBe(c.waveId === 'r1-s1');
      expect(c.prompt).not.toContain('snap-sentinel');
    }
    expect(fs.readFileSync(path.join(runDir, 'briefing-stage1.md'), 'utf8')).toContain(SENTENCE);
    const run = JSON.parse(fs.readFileSync(path.join(runDir, 'run.json'), 'utf8'));
    expect(run.coverage.tree).toEqual({ source: 'working-tree', files: 4, bytes: 99 });
    expect(run.coverage.access).toBe('tree');
    const verdict = JSON.parse(fs.readFileSync(path.join(runDir, 'verdict.json'), 'utf8'));
    expect(verdict.coverage.tree).toEqual({ source: 'working-tree', files: 4, bytes: 99 });
    const names = fs.readdirSync(runDir).filter((n) => /\.(json|md|html)$/.test(n));
    expect(names).toEqual(expect.arrayContaining(['run.json', 'verdict.json', 'report.html']));
    for (const n of names) {
      expect([n, fs.readFileSync(path.join(runDir, n), 'utf8').includes('snap-sentinel')]).toEqual([n, false]);
    }
  });

  test('a run without a tree: coverage has no tree key and no prompt carries the sentence', async () => {
    const launchers = fakes.scriptedLaunchers(fakes.happyScript('r1'));
    await runCouncil(base(), { launchers });
    expect(launchers.calls.every((c) => !c.prompt.includes('read-only copy'))).toBe(true);
    const run = JSON.parse(fs.readFileSync(path.join(runDir, 'run.json'), 'utf8'));
    expect('tree' in run.coverage).toBe(false);
  });
});
