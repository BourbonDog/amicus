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
const { treeSeatSentence } = require('../../src/council/seat-dir');
const { runCouncil } = require('../../src/council/run');
const fakes = require('./helpers/fake-launchers');

const PARA = String.fromCharCode(10).repeat(2);
const TAIL = ' Before you rate a finding major or blocker, open the code it depends on; if you cannot open it, add the "unchecked" note naming what you could not open.';
const LEAVES = 'secrets, engine configuration files, instruction files (AGENTS.md, CLAUDE.md, CONTEXT.md), the .git folder, links';
const NOT_THERE = "; so if something you need is not there, say you could not see it; do not conclude it does not exist.";
const WORKING = `Your working folder is a copy of the project made for this review; you can read it with read, glob and grep. It leaves out ${LEAVES}, files git ignores (build output, installed dependencies), and the records amicus keeps of this and earlier reviews${NOT_THERE}${TAIL}`;
const REF = `Your working folder is a copy of the commit under review (committed files only), made for this review; you can read it with read, glob and grep. It leaves out ${LEAVES}, and the records amicus keeps of this and earlier reviews${NOT_THERE}${TAIL}`;
const FOLDER = `Your working folder is a copy of a folder the user prepared for this review; you can read it with read, glob and grep. It leaves out ${LEAVES}, and the records amicus keeps of this and earlier reviews${NOT_THERE}${TAIL}`;
const SENTENCE = WORKING;
const args = (extra = {}) => ({ briefing: 'MATERIAL', date: '2026-12-07', tools: ['glob', 'grep', 'read'], ...extra });
const TOOLS_LINE = 'Your tools: glob, grep, read. You have no others; if research is incomplete, say so in the deliverable rather than leave it unwritten.';

describe('the tree sentence', () => {
  test('exact bytes, per source', () => {
    expect(treeSeatSentence('working-tree')).toBe(WORKING);
    expect(treeSeatSentence('ref')).toBe(REF);
    expect(treeSeatSentence('folder')).toBe(FOLDER);
  });
  test('only a working-tree copy says git-ignored files are left out; every sentence tells the seat to report what it could not see', () => {
    expect(WORKING).toContain('files git ignores');
    expect(REF).not.toContain('git ignores');
    expect(FOLDER).not.toContain('git ignores');
    for (const t of [WORKING, REF, FOLDER]) { expect(t).toContain('do not conclude it does not exist'); }
  });
  test('the seat briefing carries it right after the tools sentence, in the same paragraph', () => {
    expect(briefings.stage1SeatBriefing(undefined, args({ tree: 'working-tree' })).split(PARA)[1]).toBe(`${TOOLS_LINE} ${WORKING}`);
    expect(briefings.stage1SeatBriefing(undefined, args({ tree: 'ref' })).split(PARA)[1]).toBe(`${TOOLS_LINE} ${REF}`);
    expect(briefings.stage1SeatBriefing(undefined, args({ tree: 'folder' })).split(PARA)[1]).toBe(`${TOOLS_LINE} ${FOLDER}`);
  });
  test('critic and lens seats carry it too', () => {
    expect(briefings.stage1CriticBriefing(undefined, args({ tree: 'ref' }))).toContain(` ${REF}`);
    expect(briefings.stage1LensBriefing(undefined, args({ tree: 'folder', lens: 'security engineer' }))).toContain(` ${FOLDER}`);
  });
  test('a briefing with no tree is the literal text it was before this feature (toBe against a fixture)', () => {
    const expected = [
      'You are one reviewer on an independent multi-model review bench. Review the material below against the briefing\'s own criteria.',
      TOOLS_LINE,
    ];
    const got = briefings.stage1SeatBriefing(undefined, args()).split(PARA);
    expect(got.slice(0, 2)).toEqual(expected);
    expect(briefings.stage1SeatBriefing(undefined, args({ tree: false }))).toBe(briefings.stage1SeatBriefing(undefined, args()));
    expect(briefings.stage1SeatBriefing(undefined, args())).not.toContain('working folder');
  });
  test('the sentence names no path', () => {
    for (const t of [WORKING, REF, FOLDER]) { expect(t).not.toMatch(/[A-Za-z]:\\|\/tmp|\/var/); }
  });
  // Named mutant TREESENTENCEONREPAIR.
  test('the repair prompt does not carry it', () => {
    const p = briefings.stage1RepairPrompt(undefined, { errors: [{ code: 'X', detail: 'y' }], review: 'r', tree: 'ref' });
    expect(p).not.toContain('working folder');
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

  // Named mutants CRITICNOSENTENCE and LENSNOSENTENCE: delete `tree: o.tree && o.tree.source` at the critic / lens site of run-stage1-launch.js.
  test('a critic seat and a lens seat are told too, and a no-tree run tells neither', async () => {
    for (const [extra, wave] of [[{ critic: 'qwen' }, 'r1-c1'], [{ models: ['gemini', 'gpt'], critic: null, lenses: ['growth-stage VC', 'security architect'] }, 'r1-l1']]) {
      const withTree = fakes.scriptedLaunchers(fakes.happyScript('r1'));
      await runCouncil(base({ ...extra, tree: tree() }), { launchers: withTree, ...seams() });
      const seat = withTree.calls.find((c) => c.waveId === wave);
      expect(seat.prompt).toContain(SENTENCE);
      const without = fakes.scriptedLaunchers(fakes.happyScript('r1'));
      await runCouncil(base(extra), { launchers: without });
      expect(without.calls.find((c) => c.waveId === wave).prompt).not.toContain('working folder');
    }
  });

  test('a run without a tree: coverage has no tree key and no prompt carries the sentence', async () => {
    const launchers = fakes.scriptedLaunchers(fakes.happyScript('r1'));
    await runCouncil(base(), { launchers });
    expect(launchers.calls.every((c) => !c.prompt.includes('working folder'))).toBe(true);
    const run = JSON.parse(fs.readFileSync(path.join(runDir, 'run.json'), 'utf8'));
    expect('tree' in run.coverage).toBe(false);
  });
});

// Named mutant RETRYNOSENTENCE: delete `tree: o.tree && o.tree.source` at any of the three sites of run-retry-launch.js :: briefingFor.
describe('a retried seat is told too (run-retry-launch.js :: briefingFor)', () => {
  const { briefingFor } = require('../../src/council/run-retry-launch');
  const o = (extra = {}) => ({ intent: undefined, briefing: 'MATERIAL', date: '2026-12-07', seatTools: ['glob', 'grep', 'read'], lenses: ['security engineer'], ...extra });
  const units = [['seat', { unit: 'seat' }], ['critic', { unit: 'critic' }], ['lens', { unit: 'lens', lensIndex: 1 }]];
  test.each(units)('the %s retry prompt carries the sentence on a tree run', (_n, unit) => {
    expect(briefingFor(o({ tree: { source: 'ref', dir: '/x' } }), unit)).toContain(REF);
    expect(briefingFor(o({ tree: { source: 'folder', dir: '/x' } }), unit)).toContain(FOLDER);
  });
  test.each(units)('the %s retry prompt does not on a no-tree run', (_n, unit) => {
    expect(briefingFor(o(), unit)).not.toContain('working folder');
  });
});
