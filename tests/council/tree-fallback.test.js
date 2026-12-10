// tests/council/tree-fallback.test.js
'use strict';

/**
 * #307 step 3a, council round 1 C4: an UNTYPED default tree (`tree.defaulted === true`) that the engine door refuses
 * for a reason of the tree's own falls back to a run with no tree, exactly as --no-tree, and says so; a typed tree is
 * still refused. Same harness as run-tree.test.js (scripted launchers, the two lister seams); no engine, no provider.
 *
 * Named mutants (src/council/tree-fallback.js :: fallsBack): DEFAULTDOORREFUSES (return false): the "falls back"
 * rows redden. TYPEDDOORFALLSBACK (return !!o.tree): the "typed tree is still refused" rows redden.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { runCouncil } = require('../../src/council/run');
const runState = require('../../src/council/run-state');
const fakes = require('./helpers/fake-launchers');
const { treeSeatSentence } = require('../../src/council/seat-dir');

let tmp; let project; let runDir; let snap; let notices;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tree-fallback-'));
  project = path.join(tmp, 'proj');
  runDir = path.join(project, '.amicus', 'council-r1');
  snap = path.join(tmp, 'snap');
  fs.mkdirSync(runDir, { recursive: true });
  fs.mkdirSync(snap);
  notices = [];
});
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

const treeOf = (dir, extra = {}) => {
  const t = { dir, source: 'working-tree', scope: 'tracked', files: 4, bytes: 99, withheld: {}, released: 0, ...extra };
  t.release = () => { t.released += 1; };
  return t;
};
const base = (tree, extra = {}) => ({
  briefing: 'Review this.', models: ['gemini', 'gpt', 'qwen'], chair: 'deepseek',
  project, runId: 'r1', runDir, timeout: 1, maxCost: null, gateway: 'auto',
  noValidateModel: true, date: '2026-12-07', json: true, tree, ...extra,
});
const agentsFor = (tools) => jest.fn(async () => ([
  { name: 'council-seat', mode: 'primary', permission: [
    { permission: '*', pattern: '*', action: 'deny' },
    ...tools.map((id) => ({ permission: id, pattern: '*', action: 'allow' })),
    ...(tools.includes('read') ? ['*.env', '*.env.*', '*.envrc'].map((p) => ({ permission: 'read', pattern: p, action: 'deny' })) : []),
  ] },
  { name: 'council-support', mode: 'primary', permission: [{ permission: '*', pattern: '*', action: 'deny' }] },
]));
const deps = (launchers, extra = {}) => ({ launchers, treeNotice: (s) => notices.push(s),
  listEngineToolIdsFn: jest.fn(async () => ['glob', 'grep', 'read', 'webfetch']), listEngineAgentsFn: agentsFor([]), ...extra });

/** The fallback run: exit 0, no tree anywhere, seats with no tree tools and no tree sentence, the copy released. */
function expectNoTreeRun(launchers, tree, reason) {
  const run = runState.readRun(runDir);
  expect(run).not.toHaveProperty('tree');
  expect(run.seatTools).toBeUndefined();
  expect(run.coverage.access).toBe('briefing-only');
  expect(run.coverage).not.toHaveProperty('tree');
  const s1 = launchers.calls.find((c) => c.waveId === 'r1-s1');
  expect(s1.directory).toBeUndefined();
  expect(s1.prompt).not.toContain('working folder');
  expect(s1.prompt).not.toContain(treeSeatSentence('working-tree-tracked'));
  expect(tree.released).toBe(1);
  expect(notices).toHaveLength(1);
  expect(notices[0]).toMatch(/^Notice: the working-tree copy a review run makes by default was skipped \(/);
  expect(notices[0]).toContain(reason);
  expect(notices[0]).not.toContain('nothing was launched');
  // Council round 3 C3: the run goes on, so the notice never says it was refused or that nothing was launched.
  expect(notices[0]).not.toMatch(/refused the run|nothing was launched/i);
}

describe('an untyped default tree refused at the engine door falls back to no tree', () => {
  test.each([
    ['no usable folder', () => treeOf(path.join(tmp, 'gone')), '(the copy has no usable folder)'],
    ['an unknown source', () => treeOf(snap, { source: 'nowhere' }), '(the copy names no known source)'],
    ['the copy holding the project', () => treeOf(tmp), '(the run folder sits inside the copy)'],
    ['a .git above the copy', () => { fs.mkdirSync(path.join(tmp, '.git')); return treeOf(snap); }, "holds .git); the engine would treat that whole repository as the seats' project, so the seats would not be confined to the copy)"],
  ])('%s: the run goes ahead briefing-only and names the reason', async (_n, make, reason) => {
    const tree = make();
    tree.defaulted = true;
    const launchers = fakes.scriptedLaunchers(fakes.happyScript('r1'));
    const { exitCode } = await runCouncil(base(tree), deps(launchers));
    expect(exitCode).toBe(0);
    expectNoTreeRun(launchers, tree, reason);
  });

  test('the engine cannot list its tools: the run goes ahead briefing-only and names the reason', async () => {
    const tree = treeOf(snap);
    tree.defaulted = true;
    const launchers = fakes.scriptedLaunchers(fakes.happyScript('r1'));
    const { exitCode } = await runCouncil(base(tree), deps(launchers, { listEngineToolIdsFn: jest.fn(async () => null) }));
    expect(exitCode).toBe(0);
    expectNoTreeRun(launchers, tree, "the run's engine did not list its tools");
  });

  // #307 council r2 item 4: `agent` on a review run used to be a tree conflict the no-tree run then passed. The engine now
  // refuses it on any review run, so the no-tree attempt refuses too: that refusal is the run's error, the copy is
  // released, and no tree notice prints (the module's "it also refuses" branch).
  test('a caller refusal that is not about the copy (agent on a review run): the no-tree run refuses too, and that is the error', async () => {
    const tree = treeOf(snap);
    tree.defaulted = true;
    const launchers = fakes.scriptedLaunchers(fakes.happyScript('r1'));
    const { exitCode, run } = await runCouncil(base(tree, { agent: 'Plan' }), deps(launchers));
    expect(exitCode).toBe(1);
    expect(run.error.code).toBe('BAD_ARGS');
    expect(run.error.message).toContain('agent is not available on a review run');
    expect(tree.released).toBe(1);
    expect(notices).toEqual([]);
    expect(launchers.calls).toHaveLength(0);
  });

  test('a usable default tree is not dropped', async () => {
    const tree = treeOf(snap);
    tree.defaulted = true;
    const launchers = fakes.scriptedLaunchers(fakes.happyScript('r1'));
    // Judges typed off: the point here is that the seats' default copy stands; a default-on judge run would also notice the missing council-judge.
    const { exitCode } = await runCouncil(base(tree, { treeJudges: false }), deps(launchers, { listEngineAgentsFn: agentsFor(['glob', 'grep', 'read']) }));
    expect(exitCode).toBe(0);
    expect(runState.readRun(runDir).tree).toEqual({ source: 'working-tree', files: 4, bytes: 99, scope: 'tracked' }); // `defaulted` is not recorded
    expect(notices).toEqual([]);
    expect(runState.readRun(runDir)).not.toHaveProperty('treeSkipped'); // #307 step 3b
    expect(tree.released).toBe(0); // the CLI's around() releases it
  });

  // #307 step 3b. Named mutant FALLBACKUNRECORDED (tree-fallback.js: delete the two lines that set and checkpoint treeSkipped).
  test('a fallback leaves the notice reason in run.json as treeSkipped, with no path', async () => {
    const tree = treeOf(path.join(tmp, 'gone'));
    tree.defaulted = true;
    const launchers = fakes.scriptedLaunchers(fakes.happyScript('r1'));
    const { exitCode } = await runCouncil(base(tree), deps(launchers));
    expect(exitCode).toBe(0);
    const rec = runState.readRun(runDir).treeSkipped;
    expect(rec).toEqual({ reason: 'the copy has no usable folder' });
    expect(notices[0]).toContain(`(${rec.reason})`);
    // The recorded field, not the whole record (run.json holds options.outDir, a path under tmp, by design): the reason is
    // the notice's own, and names no copy folder (tree-snapshot.js :: PREFIX).
    expect(/was skipped \((.*)\), so the seats/.exec(notices[0])[1]).toBe(rec.reason);
    expect(rec.reason).not.toContain(require('../../src/council/tree-snapshot').PREFIX);
    expect(rec.reason).not.toContain(tmp);
    const Ajv2020 = require('ajv/dist/2020');
    const schema = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'schemas', 'council-run.schema.json'), 'utf8'));
    const validate = new Ajv2020({ strict: false }).compile(schema);
    expect(validate(runState.readRun(runDir))).toBe(true);
    expect(validate({ ...runState.readRun(runDir), treeSkipped: { reason: 'x'.repeat(401) } })).toBe(false);
  });
});

describe('a typed tree is still refused at the engine door', () => {
  test.each([
    ['no usable folder', () => treeOf(path.join(tmp, 'gone')), 'needs tree.dir'],
    ['a .git above the copy', () => { fs.mkdirSync(path.join(tmp, '.git')); return treeOf(snap); }, 'holds .git'],
  ])('%s', async (_n, make, reason) => {
    const launchers = fakes.scriptedLaunchers(fakes.happyScript('r1'));
    const { exitCode, run } = await runCouncil(base(make()), deps(launchers));
    expect(exitCode).toBe(1);
    expect(run.error.message).toContain(reason);
    expect(launchers.calls).toHaveLength(0);
    expect(notices).toEqual([]);
  });

  test('the engine cannot list its tools', async () => {
    const launchers = fakes.scriptedLaunchers(fakes.happyScript('r1'));
    const { exitCode, run } = await runCouncil(base(treeOf(snap)), deps(launchers, { listEngineToolIdsFn: jest.fn(async () => null) }));
    expect(exitCode).toBe(1);
    expect(run.error.message).toContain('a tree run gives its seats read, glob and grep on the copy');
    expect(notices).toEqual([]);
  });
});

/**
 * Council round 2 A1 (controller ruling): ANY engine-door refusal of an untyped default tree falls back when the SAME
 * gate passes for the run with no tree, decided by running it again; a refusal that persists without the tree is the
 * run's error (the no-tree one), with no tree notice. Named mutant DEFAULTRENDERABORTS (tree-fallback.js: add
 * `&& gate.toolsUnlisted` to the fallback condition): the render-mismatch, tool-output and declared-id rows redden.
 */
describe('council round 2 A1: any engine-door refusal of a default tree', () => {
  const TREE_TOOLS = ['glob', 'grep', 'read'];
  const seatRules = (tools, extra = []) => [
    { permission: '*', pattern: '*', action: 'deny' },
    ...tools.map((id) => ({ permission: id, pattern: '*', action: 'allow' })),
    ...(tools.includes('read') ? ['*.env', '*.env.*', '*.envrc'].map((p) => ({ permission: 'read', pattern: p, action: 'deny' })) : []),
    ...extra,
  ];
  const listing = (seat) => ([{ name: 'council-seat', mode: 'primary', permission: seat },
    { name: 'council-support', mode: 'primary', permission: [{ permission: '*', pattern: '*', action: 'deny' }] }]);
  // A trusted project's opencode.json adding an external_directory key under council-seat (the shape this PR made reachable).
  const WIDEN = { permission: 'external_directory', pattern: '/elsewhere/*', action: 'allow' };
  const TOOL_OUTPUT = { permission: 'external_directory', pattern: '/home/u/.local/share/opencode/tool-output/*', action: 'allow' };
  /** The engine renders the seat as registered (tree tools while the copy is held), plus `extra` where `where(dir)` says. */
  const lister = (tree, extra, where) => jest.fn(async (_s, dir) => listing(seatRules(tree.released ? [] : TREE_TOOLS, where(dir) ? [extra] : [])));

  test.each([
    ['a render mismatch only at the copy', WIDEN, "an opencode.json the engine loaded gives amicus's council-seat agent an external_directory entry that allows or asks (external_directory[/elsewhere/*]=allow"],
    ['a re-added tool-output allow only at the copy', TOOL_OUTPUT, 'the engine re-added'],
  ])('%s: falls back, notice once, copy released, seats briefing-only', async (_n, extra, reason) => {
    const tree = treeOf(snap);
    tree.defaulted = true;
    const launchers = fakes.scriptedLaunchers(fakes.happyScript('r1'));
    const { exitCode } = await runCouncil(base(tree), deps(launchers, { listEngineAgentsFn: lister(tree, extra, (d) => d === snap) }));
    expect(exitCode).toBe(0);
    expectNoTreeRun(launchers, tree, reason);
    expect(notices[0]).not.toContain('--agent Plan'); // a typed run's advice is not the skipped notice's reason
  });

  // Council round 3 C3: the notice names each refusal's own short reason, chosen beside its sentence; never the sentence
  // cut down ("amicus refused the run", "Nothing was launched." and the typed run's advice stay out). Named mutant
  // TRIMMEDREASON (tree-fallback.js :: refusalReason returns the message minus `Error: `): both rows redden.
  const tail = '), so the seats have no read access this run and see the briefing only; pass --tree to make the copy a hard requirement, or --no-tree to silence this notice.';
  const head = 'Notice: the working-tree copy a review run makes by default was skipped (';
  test.each([
    ['render mismatch', WIDEN, "an opencode.json the engine loaded gives amicus's council-seat agent an external_directory entry that allows or asks (external_directory[/elsewhere/*]=allow is allowed after the wildcard deny)"],
    ['tool output', TOOL_OUTPUT, "the engine re-added access to its tool-output folder for amicus's council-seat agent, so that agent would not be confined to the copy"],
  ])('the %s notice, word for word', async (_n, extra, reason) => {
    const tree = treeOf(snap);
    tree.defaulted = true;
    const launchers = fakes.scriptedLaunchers(fakes.happyScript('r1'));
    const { exitCode } = await runCouncil(base(tree), deps(launchers, { listEngineAgentsFn: lister(tree, extra, (d) => d === snap) }));
    expect(exitCode).toBe(0);
    expect(notices).toEqual([`${head}${reason}${tail}`]);
    expect(notices[0]).not.toMatch(/refused|nothing was launched|--agent Plan|--no-trust-project-config/i);
  });

  test('the engine does not declare a tree tool: falls back (the no-tree seats hold no tools)', async () => {
    const tree = treeOf(snap);
    tree.defaulted = true;
    const launchers = fakes.scriptedLaunchers(fakes.happyScript('r1'));
    const { exitCode } = await runCouncil(base(tree), deps(launchers, { listEngineToolIdsFn: jest.fn(async () => ['grep', 'read']) }));
    expect(exitCode).toBe(0);
    expectNoTreeRun(launchers, tree, "(the run's engine does not declare glob)");
  });

  test('a mismatch that persists without the tree: refused with the no-tree refusal, no tree notice', async () => {
    const tree = treeOf(snap);
    tree.defaulted = true;
    const launchers = fakes.scriptedLaunchers(fakes.happyScript('r1'));
    const agents = lister(tree, WIDEN, () => true);
    const { exitCode, run } = await runCouncil(base(tree), deps(launchers, { listEngineAgentsFn: agents }));
    expect(exitCode).toBe(1);
    expect(run.error.message).toContain(`directory ${runDir})`); // the no-tree run's first folder, not the copy
    expect(run.error.message).toContain('Nothing was launched.');
    expect(launchers.calls).toHaveLength(0);
    expect(notices).toEqual([]);
    expect(tree.released).toBe(1);
    expect(runState.readRun(runDir)).not.toHaveProperty('tree');
    // Exactly two gates: the tree's (refused at the run folder) and the no-tree one (refused there too); never a third.
    expect(agents.mock.calls.map((c) => c[1])).toEqual([runDir, runDir]);
  });

  test('a typed tree with a mismatch at the copy is refused, nothing dropped', async () => {
    const tree = treeOf(snap);
    const launchers = fakes.scriptedLaunchers(fakes.happyScript('r1'));
    const { exitCode, run } = await runCouncil(base(tree), deps(launchers, { listEngineAgentsFn: lister(tree, WIDEN, (d) => d === snap) }));
    expect(exitCode).toBe(1);
    expect(run.error.message).toContain(`directory ${snap})`);
    expect(launchers.calls).toHaveLength(0);
    expect(notices).toEqual([]);
    expect(tree.released).toBe(0);
  });
});
