// tests/cli-council-run-flags.test.js
'use strict';

/**
 * v4.1 Task 8 — `--debate` / `--claude-review` / `--no-cost-gate` on the
 * `amicus council run` CLI surface: parse (cli.js) + forward (the handler).
 */

const fs = require('fs');
const path = require('path');
const { tempRoot } = require('./helpers/temp-root');

jest.mock('../src/council/run', () => ({ runCouncil: jest.fn() }));
const { runCouncil } = require('../src/council/run');
const { parseArgs } = require('../src/cli');
const { handleCouncilRun } = require('../src/cli-handlers-council-run');

let tmp; let out; let err; let briefingFile; let reviewFile;
beforeEach(() => {
  tmp = tempRoot('cli-council-flags-');
  briefingFile = path.join(tmp, 'briefing.md');
  fs.writeFileSync(briefingFile, 'Review this.');
  reviewFile = path.join(tmp, 'review-claude.md');
  fs.writeFileSync(reviewFile, 'Claude prose.\n');
  out = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
  err = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
  runCouncil.mockReset();
  runCouncil.mockResolvedValue({ exitCode: 0, run: { runId: 'r', status: 'complete', exitCode: 0 } });
});
afterEach(() => {
  out.mockRestore(); err.mockRestore();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const argsBase = (extra = {}) => ({
  _: ['council', 'run'], json: true, cwd: tmp,
  'prompt-file': briefingFile, models: 'gemini,gpt,qwen', ...extra,
});
const stdout = () => out.mock.calls.map((c) => c[0]).join('');

describe('parseArgs registers --debate as a boolean flag', () => {
  // RED-PHASE NOTE: an UNREGISTERED `--flag` sitting at the END of argv (or in
  // front of another `--flag`) already parses as `true` today — parseArgs falls
  // through to `result[key] = true` when `next` is missing or starts with `--`.
  // A test shaped that way can never fail. The contract that actually needs
  // guarding is: the parsed value is a BOOLEAN, and the FOLLOWING TOKEN is not
  // consumed as the flag's value. Both assertions fail before `isBooleanFlag`
  // learns 'debate'.
  test('--debate is boolean and does not swallow the next token', () => {
    const args = parseArgs(['council', 'run', '--debate', 'extra']);
    expect(args.debate).toBe(true);          // before: 'extra' (a string)
    expect(args._).toContain('extra');       // before: eaten as --debate's value
  });

  test('--debate does not swallow a following --prompt-file value', () => {
    const args = parseArgs(['council', 'run', '--debate', 'briefing.md', '--models', 'a,b']);
    expect(args.debate).toBe(true);
    expect(args.models).toBe('a,b');
    expect(args._).toContain('briefing.md');
  });
});

describe('council run forwards the three v4.1 flags into runCouncil options', () => {
  test('--debate / --claude-review / --no-cost-gate all reach runCouncil', async () => {
    const code = await handleCouncilRun(argsBase({
      'claude-review': reviewFile, debate: true, 'no-cost-gate': true,
    }));
    expect(code).toBe(0);
    expect(runCouncil).toHaveBeenCalledTimes(1);
    const opts = runCouncil.mock.calls[0][0];
    expect(opts.debate).toBe(true);
    expect(opts.noCostGate).toBe(true);
    expect(path.isAbsolute(opts.claudeReviewFile)).toBe(true);
    expect(opts.claudeReviewFile).toBe(reviewFile);
  });

  test('a relative --claude-review is resolved to an absolute path', async () => {
    await handleCouncilRun(argsBase({ 'claude-review': './rel/review.md' }));
    const opts = runCouncil.mock.calls[0][0];
    expect(opts.claudeReviewFile).toBe(path.resolve('./rel/review.md'));
  });

  // #307 B4. RED-at-HEAD: the option did not exist. The engine validates the file (council/coverage.js
  // :: prepareCoverage), so the handler only resolves the path, as it does for --claude-review.
  test('--coverage is resolved to an absolute path and passed as coverageFile; omitted it is null', async () => {
    await handleCouncilRun(argsBase({ coverage: './rel/cov.json' }));
    expect(runCouncil.mock.calls[0][0].coverageFile).toBe(path.resolve('./rel/cov.json'));
    runCouncil.mockClear();
    await handleCouncilRun(argsBase());
    expect(runCouncil.mock.calls[0][0].coverageFile).toBeNull();
  });
  test('--coverage is a known flag that takes a value', () => {
    const { getKnownFlags } = require('../src/utils/known-flags');
    expect(getKnownFlags().has('coverage')).toBe(true);
    const args = parseArgs(['council', 'run', '--coverage', 'c.json', '--debate']);
    expect(args.coverage).toBe('c.json');
    expect(args.debate).toBe(true);
  });

  // Additive contract: a run passing NONE of the new flags must produce the
  // same engine options a v4.0 run produced (debate off, gate on, no file).
  test('omitting the flags leaves debate/noCostGate false and claudeReviewFile null', async () => {
    await handleCouncilRun(argsBase());
    const opts = runCouncil.mock.calls[0][0];
    expect(opts.debate).toBe(false);
    expect(opts.noCostGate).toBe(false);
    expect(opts.claudeReviewFile).toBeNull();
  });
});

// v4.3 Task 3 (spec §7.1): councilName threading — the preset name reaches
// runCouncil() when launched via --council <preset>, and stays null (never
// fabricated) when launched via --models.
describe('council run threads councilName (v4.3 Task 3, spec §7.1)', () => {
  test('--council <preset> threads the preset name into runCouncil options', async () => {
    // budget's bench includes the 'deepseek' alias (the default chair) — pick
    // an explicit chair outside it so this doesn't trip the bench/chair guard.
    const args = argsBase({ council: 'budget', chair: 'opus' });
    delete args.models;
    const code = await handleCouncilRun(args);
    expect(code).toBe(0);
    const opts = runCouncil.mock.calls[0][0];
    expect(opts.councilName).toBe('budget');
  });

  test('--models with no preset leaves councilName null', async () => {
    const code = await handleCouncilRun(argsBase());
    expect(code).toBe(0);
    const opts = runCouncil.mock.calls[0][0];
    expect(opts.councilName).toBeNull();
  });

  // The internal --council-name passthrough (mcp-council-run.js spawns the
  // CLI child with an already-expanded --models list, never --council) is
  // the ONLY way the preset name reaches this process in that path.
  test('the internal --council-name passthrough also threads the preset name (MCP spawn path)', async () => {
    const code = await handleCouncilRun(argsBase({ 'council-name': 'nightly-council' }));
    expect(code).toBe(0);
    const opts = runCouncil.mock.calls[0][0];
    expect(opts.councilName).toBe('nightly-council');
  });

  // Task 4 review fix: the passthrough is user-supplied/unbounded/unvalidated
  // (unlike a real --council <preset>, catalog-validated upstream) and lands
  // verbatim in the spend ledger's councilName column — exactly the dimension
  // --group-by council reads. Trim, drop control/non-printable chars, cap 64.
  test('the --council-name passthrough is sanitized (control chars stripped, capped at 64 chars)', async () => {
    const base = 'nightly-council';
    // Control chars (including \x00/\x1F/\x7F and internal whitespace like \t,
    // all in \x00-\x1F) are stripped; leading/trailing whitespace is trimmed
    // AFTER stripping; length is capped at 64.
    const dirty = `  ${base}\x00\x1F\x7F${'x'.repeat(100)}  `;
    const code = await handleCouncilRun(argsBase({ 'council-name': dirty }));
    expect(code).toBe(0);
    const opts = runCouncil.mock.calls[0][0];
    const expected = (base + 'x'.repeat(100)).slice(0, 64);
    expect(opts.councilName).toBe(expected);
    expect(opts.councilName.length).toBe(64);
    expect(opts.councilName).not.toMatch(/[\x00-\x1F\x7F]/);
  });

  // A real preset must still outrank the passthrough (precedence unchanged).
  test('a catalog --council preset still outranks a dirty --council-name passthrough', async () => {
    const args = argsBase({ council: 'budget', chair: 'opus', 'council-name': 'ignored\x00junk' });
    delete args.models;
    const code = await handleCouncilRun(args);
    expect(code).toBe(0);
    const opts = runCouncil.mock.calls[0][0];
    expect(opts.councilName).toBe('budget');
  });
});

// v4.6 Plan 4 Task 4b: the internal `--dropped-members` MCP→child passthrough
// — same precedent as --council-name (mcp-council-run.js spawns the CLI child
// with an already-expanded --models list, never --council, so the child's own
// resolveBench never resolves any drops for itself). Internal flag: malformed
// input means an amicus bug, not a user typo, so resolveBench fails loud
// rather than silently defaulting to [].
describe('the internal --dropped-members MCP→child passthrough (v4.6 Plan 4 Task 4b)', () => {
  test('a valid JSON array of {member, reason} threads through to runCouncil options', async () => {
    const json = JSON.stringify([{ member: 'vendorx/ghost', reason: 'not present in the cached model catalog' }]);
    const code = await handleCouncilRun(argsBase({ 'dropped-members': json }));
    expect(code).toBe(0);
    const opts = runCouncil.mock.calls[0][0];
    expect(opts.droppedMembers).toEqual([
      { member: 'vendorx/ghost', reason: 'not present in the cached model catalog' },
    ]);
  });

  test('absent --dropped-members leaves droppedMembers empty (unchanged default)', async () => {
    const code = await handleCouncilRun(argsBase());
    expect(code).toBe(0);
    expect(runCouncil.mock.calls[0][0].droppedMembers).toEqual([]);
  });

  test.each([
    ['not valid JSON at all', 'not-json{{{'],
    ['valid JSON but not an array', '{"member":"x","reason":"y"}'],
    ['an array of non-objects', '["x","y"]'],
    ['an array with a missing reason', '[{"member":"x"}]'],
    ['an array with a non-string member', '[{"member":1,"reason":"y"}]'],
  ])('malformed --dropped-members (%s) fails loud: BAD_ARGS naming the flag, no spawn', async (_name, raw) => {
    const code = await handleCouncilRun(argsBase({ 'dropped-members': raw }));
    expect(code).toBe(1);
    expect(runCouncil).not.toHaveBeenCalled();
    const doc = JSON.parse(out.mock.calls[0][0]);
    expect(doc.type).toBe('error');
    expect(doc.error.code).toBe('BAD_ARGS');
    expect(doc.error.message).toMatch(/--dropped-members/);
  });
});

// v4.5 Wave 2 (post-HOLD chip, task-23-report.md Anomaly 1): the live repro
// found `--council <preset>` silently dropping a member (whose alias resolves
// to a catalog-absent id) with ZERO signal reaching `--json`/MCP callers —
// only a stderr-only human-mode notice. resolveBench's droppedMembers (from
// resolveCouncilMembers) must thread into runCouncil's options so the engine
// can record them on run.json (see tests/council/run-schema.test.js for the
// engine-side proof that they land there and survive to the terminal doc).
//
// Sandboxed against AMICUS_CONFIG_DIR — unlike the 'budget'-based describe
// block above, which is resilient to (and never exercises) whatever this
// machine's real catalog/config actually contains.
describe('council run threads droppedMembers into runCouncil options (Wave 2 chip)', () => {
  let cfgDir; let prevConfigDir;
  beforeEach(() => {
    prevConfigDir = process.env.AMICUS_CONFIG_DIR;
    cfgDir = tempRoot('council-drop-cfg-');
    process.env.AMICUS_CONFIG_DIR = cfgDir;
    const { saveConfig } = require('../src/utils/config');
    // Two raw provider/model ids (need no alias) + one alias whose resolved id
    // will be absent from the seeded catalog below — mirrors the live repro's
    // shape (2 survivors, 1 dropped) without depending on any real alias table.
    saveConfig({
      aliases: { 'catalog-ghost': 'vendorx/ghost-model' },
      councils: { droppy: ['vendorx/model-a', 'vendorx/model-b', 'catalog-ghost'] },
    });
    fs.writeFileSync(path.join(cfgDir, 'model-catalog.json'), JSON.stringify({
      schemaVersion: 2, fetchedAt: Date.now(),
      models: [{ id: 'vendorx/model-a' }, { id: 'vendorx/model-b' }], // omits ghost-model
    }));
  });
  afterEach(() => {
    if (prevConfigDir === undefined) { delete process.env.AMICUS_CONFIG_DIR; }
    else { process.env.AMICUS_CONFIG_DIR = prevConfigDir; }
    fs.rmSync(cfgDir, { recursive: true, force: true });
  });

  test('a --council preset that drops a catalog-absent member threads droppedMembers (ref+reason) into runCouncil options', async () => {
    const args = argsBase({ council: 'droppy', chair: 'opus' });
    delete args.models;
    const code = await handleCouncilRun(args);
    expect(code).toBe(0);
    const opts = runCouncil.mock.calls[0][0];
    expect(opts.droppedMembers).toEqual([
      { member: 'catalog-ghost', reason: expect.any(String) },
    ]);
  });

  test('a --council preset with nothing dropped threads an empty droppedMembers (no false positives)', async () => {
    // Widen the catalog so all three members resolve — nothing dropped.
    fs.writeFileSync(path.join(cfgDir, 'model-catalog.json'), JSON.stringify({
      schemaVersion: 2, fetchedAt: Date.now(),
      models: [{ id: 'vendorx/model-a' }, { id: 'vendorx/model-b' }, { id: 'vendorx/ghost-model' }],
    }));
    const args = argsBase({ council: 'droppy', chair: 'opus' });
    delete args.models;
    const code = await handleCouncilRun(args);
    expect(code).toBe(0);
    const opts = runCouncil.mock.calls[0][0];
    expect(opts.droppedMembers).toEqual([]);
  });

  test('--models (no preset) leaves droppedMembers empty — no resolution ever ran', async () => {
    const code = await handleCouncilRun(argsBase());
    expect(code).toBe(0);
    const opts = runCouncil.mock.calls[0][0];
    expect(opts.droppedMembers).toEqual([]);
  });

  // Surface (b) from the wave-2 brief: the --json envelope IS the run doc
  // runCouncil resolved — no separate serialization path to keep in sync.
  // Once run.json carries droppedMembers (engine side, proved in
  // tests/council/run-schema.test.js), this rides for free through the same
  // `JSON.stringify(run, ...)` call every other run.json field already takes.
  test('the --json envelope carries whatever droppedMembers runCouncil resolved onto the run doc', async () => {
    runCouncil.mockResolvedValue({
      exitCode: 0,
      run: {
        runId: 'r', status: 'complete', exitCode: 0,
        droppedMembers: [{ member: 'catalog-ghost', reason: 'not present in the cached model catalog' }],
      },
    });
    const args = argsBase({ council: 'droppy', chair: 'opus' });
    delete args.models;
    const code = await handleCouncilRun(args);
    expect(code).toBe(0);
    const printed = JSON.parse(out.mock.calls[0][0]);
    expect(printed.droppedMembers).toEqual([
      { member: 'catalog-ghost', reason: 'not present in the cached model catalog' },
    ]);
  });

  // v4.6 Plan 4 Task 4: the bare, --json-blind stderr Notice this same fixture
  // used to print in human mode is gone — superseded by the sink's per-member
  // announcement (which fires inside runCouncil, mocked away in this suite).
  // Nothing else about this path changed: droppedMembers still threads through.
  test('human mode: the old "Notice: dropped unavailable council member(s)" line is GONE', async () => {
    const args = argsBase({ council: 'droppy', chair: 'opus', json: false });
    delete args.models;
    const code = await handleCouncilRun(args);
    expect(code).toBe(0);
    const stderrText = err.mock.calls.map(c => c[0]).join('');
    expect(stderrText).not.toMatch(/Notice: dropped unavailable council member/);
    const opts = runCouncil.mock.calls[0][0];
    expect(opts.droppedMembers).toEqual([
      { member: 'catalog-ghost', reason: expect.any(String) },
    ]);
  });

  // v4.6 Plan 4 Task 4b — THE PARITY PIN: an MCP-shaped invocation (bare
  // --models + the internal --dropped-members passthrough mcp-council-run.js
  // now spawns) must drive runCouncil with the SAME droppedMembers option a
  // real --council <preset> CLI invocation produces for an identical drop.
  // This is the exact disparity task-4-report.md's Concerns section flagged:
  // CLI exit 2 vs MCP exit 0 on the same preset dropping the same member.
  test('an MCP-shaped invocation (--models + --dropped-members) matches the CLI --council preset path', async () => {
    // Path A: a real --council <preset> CLI invocation.
    const presetArgs = argsBase({ council: 'droppy', chair: 'opus' });
    delete presetArgs.models;
    await handleCouncilRun(presetArgs);
    const presetDropped = runCouncil.mock.calls[0][0].droppedMembers;
    expect(presetDropped).toEqual([{ member: 'catalog-ghost', reason: expect.any(String) }]);

    // Path B: an MCP-shaped invocation — bare --models plus the internal
    // passthrough carrying the SAME drop list mcp-council-run.js would have
    // produced for this preset (mirrors how the MCP parent forwards it).
    runCouncil.mockClear();
    const mcpShapedArgs = argsBase({
      models: 'vendorx/model-a,vendorx/model-b',
      'dropped-members': JSON.stringify(presetDropped),
    });
    await handleCouncilRun(mcpShapedArgs);
    const mcpDropped = runCouncil.mock.calls[0][0].droppedMembers;

    expect(mcpDropped).toEqual(presetDropped);
  });
});

describe('valueless and dash-leading value flags (v4.7 PR6)', () => {
  // These flags reached runCouncil as `true`, as a NaN, or as a path escaping
  // the project — the CLI had no containment fence where MCP has isPathInside.
  const bad = [
    ['out-dir', true, /--out-dir requires a value/],
    ['out-dir', '-x', /--out-dir cannot start with '-'/],
    ['claude-review', true, /--claude-review requires a value/],
    ['coverage', true, /--coverage requires a value/],   // #307
    ['run-id', true, /--run-id requires a value/],
    ['timeout', true, /--timeout requires a number/],
    ['timeout', 'abc', /--timeout requires a number/],
  ];
  for (const [flag, value, re] of bad) {
    it(`rejects --${flag} ${JSON.stringify(value)}`, async () => {
      const args = { ...argsBase(), [flag]: value, __explicit: new Set([flag]) };
      const code = await handleCouncilRun(args);
      expect(code).toBe(1);
      // The assertion that actually goes RED: the handler writes nothing to disk,
      // so a leak check would be vacuous. Prove the engine was never reached.
      expect(runCouncil).not.toHaveBeenCalled();
      expect(JSON.parse(stdout()).error.message).toMatch(re);
    });
  }

  it('rejects an --out-dir that escapes the project', async () => {
    const args = { ...argsBase(), 'out-dir': path.join('..', '..', 'escape'), __explicit: new Set(['out-dir']) };
    expect(await handleCouncilRun(args)).toBe(1);
    expect(runCouncil).not.toHaveBeenCalled();
    expect(JSON.parse(stdout()).error.message).toMatch(/must stay inside the project/);
  });

  it('still accepts a normal --out-dir', async () => {
    const args = { ...argsBase(), 'out-dir': 'my-run', __explicit: new Set(['out-dir']) };
    await handleCouncilRun(args);
    expect(runCouncil).toHaveBeenCalled();
  });
});

// D-04 (SL-4): an --out-dir already holding ANOTHER run's run.json is refused
// before the engine. runCouncil is mocked, so the handler writes nothing: "the
// engine was never reached" and "the old record is byte-identical" are what go
// RED at 1851a6eb, where the run proceeded (and the real engine merged).
describe('an --out-dir already in use (D-04, SL-4)', () => {
  const seedRun = (dir, body) => {
    fs.mkdirSync(dir, { recursive: true });
    const p = path.join(dir, 'run.json');
    fs.writeFileSync(p, typeof body === 'string' ? body : JSON.stringify(body));
    return p;
  };

  it('refuses a folder holding another run\'s run.json, naming that run, and leaves the record untouched', async () => {
    const dir = path.join(tmp, 'old-run');
    const p = seedRun(dir, { runId: 'oldrun01', status: 'complete', exitCode: 0, pid: 4242 });
    const before = fs.readFileSync(p, 'utf-8');
    const code = await handleCouncilRun(argsBase({ 'out-dir': 'old-run' }));
    expect(code).toBe(1);
    expect(runCouncil).not.toHaveBeenCalled();
    const doc = JSON.parse(stdout());
    expect(doc.error.code).toBe('BAD_ARGS');
    expect(doc.error.message).toBe(`Error: '${dir}' already holds run oldrun01's run.json — a new run there would merge into that record`);
    expect(doc.error.hint).toBe('pass an --out-dir with no run.json in it, or move the old run\'s folder aside first');
    expect(fs.readFileSync(p, 'utf-8')).toBe(before);
  });

  it('refuses a reused --run-id whose default folder holds that id\'s earlier run (a pid is recorded)', async () => {
    const dir = path.join(tmp, 'council-feedc0de');
    seedRun(dir, { runId: 'feedc0de', status: 'error', pid: 4242 });
    expect(await handleCouncilRun(argsBase({ 'run-id': 'feedc0de' }))).toBe(1);
    expect(runCouncil).not.toHaveBeenCalled();
    expect(JSON.parse(stdout()).error.message).toContain(`'${dir}' already holds run feedc0de's run.json`);
    expect(JSON.parse(stdout()).error.hint).toBe('pass a fresh --run-id, or none (one is generated), or another --out-dir');
  });

  // The owner's tightening of D-04: the same runId is this run's own only as a LIVE pre-seed
  // (no pid, status 'running', no completedAt). A dead one (aborted, crashed, spawn-failed, or
  // any record with completedAt) is refused, and a reused --run-id's refusal names its own fix.
  // Named mutants STATUSIGNORED, COMPLETEDIGNORED and PIDONLYEXEMPT (measured at 6481731) are
  // recorded in tests/council/run-state.test.js beside the predicate's dead-record rows; the
  // three tests below are among their killers.
  it('refuses a reused --run-id over that id\'s aborted record with no pid, naming a fresh --run-id as the fix', async () => {
    const dir = path.join(tmp, 'council-feedc0de');
    const p = seedRun(dir, { schemaVersion: 2, type: 'council-run', runId: 'feedc0de', status: 'aborted', exitCode: 143, stages: [] });
    const before = fs.readFileSync(p, 'utf-8');
    expect(await handleCouncilRun(argsBase({ 'run-id': 'feedc0de' }))).toBe(1);
    expect(runCouncil).not.toHaveBeenCalled();
    const doc = JSON.parse(stdout());
    expect(doc.error.code).toBe('BAD_ARGS');
    expect(doc.error.message).toBe(`Error: '${dir}' already holds run feedc0de's run.json — that run id is already in use there, so a new run would merge into its record`);
    expect(doc.error.hint).toBe('pass a fresh --run-id, or none (one is generated), or another --out-dir');
    expect(fs.readFileSync(p, 'utf-8')).toBe(before);
  });

  it('refuses a reused --run-id over that id\'s crashed record (status error, completedAt set)', async () => {
    const dir = path.join(tmp, 'council-feedc0de');
    seedRun(dir, { schemaVersion: 2, type: 'council-run', runId: 'feedc0de', status: 'error', stages: [],
      completedAt: '2026-09-28T00:00:00.000Z', error: { code: 'INTERNAL', message: 'Council engine process exited unexpectedly' } });
    expect(await handleCouncilRun(argsBase({ 'run-id': 'feedc0de' }))).toBe(1);
    expect(runCouncil).not.toHaveBeenCalled();
    expect(JSON.parse(stdout()).error.message).toContain(`'${dir}' already holds run feedc0de's run.json — that run id is already in use there`);
  });

  it('refuses a reused --run-id over a record still marked running but with completedAt set', async () => {
    seedRun(path.join(tmp, 'council-feedc0de'), { schemaVersion: 2, type: 'council-run', runId: 'feedc0de', status: 'running', stages: [],
      completedAt: '2026-09-28T00:00:00.000Z' });
    expect(await handleCouncilRun(argsBase({ 'run-id': 'feedc0de' }))).toBe(1);
    expect(runCouncil).not.toHaveBeenCalled();
    expect(JSON.parse(stdout()).error.hint).toBe('pass a fresh --run-id, or none (one is generated), or another --out-dir');
  });

  it('refuses an unreadable run.json without naming a run', async () => {
    seedRun(path.join(tmp, 'junk'), '{ "runId": "abc", trunc');
    expect(await handleCouncilRun(argsBase({ 'out-dir': 'junk' }))).toBe(1);
    expect(runCouncil).not.toHaveBeenCalled();
    expect(JSON.parse(stdout()).error.message).toContain('already holds a run.json that is not a readable run record');
  });

  it('never echoes a runId outside the task-id grammar', async () => {
    seedRun(path.join(tmp, 'odd'), { runId: 'x\u001b[31m\nFORGED', pid: 1 });
    expect(await handleCouncilRun(argsBase({ 'out-dir': 'odd' }))).toBe(1);
    const msg = JSON.parse(stdout()).error.message;
    expect(msg).toContain('not a readable run record');
    expect(msg).not.toContain('FORGED');
  });

  it('the human-mode refusal goes to stderr, with the fix as its hint line', async () => {
    seedRun(path.join(tmp, 'old-run'), { runId: 'oldrun01', pid: 4242 });
    const args = argsBase({ 'out-dir': 'old-run' });
    args.json = false;
    expect(await handleCouncilRun(args)).toBe(1);
    const e = err.mock.calls.map((c) => String(c[0])).join('');
    expect(e).toContain("already holds run oldrun01's run.json");
    expect(e).toContain('  → pass an --out-dir with no run.json in it');
  });

  // Named mutant PRESEEDREFUSED: council/run-state.js :: otherRunInDir loses the line that
  // exempts this run's own MCP pre-seed (the same runId, no pid). MEASURED 2026-09-28 at
  // 6335210 over tests/council/run-state.test.js, this file and tests/mcp-council-run.test.js:
  // RED 3 of 132: "this run's own MCP pre-seed (same runId, no pid)" (run-state.test.js) ·
  // "accepts this run's own MCP pre-seed: the same runId and no pid yet"
  // (cli-council-run-flags.test.js) · "the MCP door's own child accepts its parent's pre-seed
  // (the two doors agree)" (cli-council-run-flags.test.js).
  // ⚠️ PRESEEDREFUSED RE-RUN (2026-09-28, at 6481731), because its guarded line changed: the
  // owner's tightening made the exemption `!rec.pid && rec.status === 'running' &&
  // !rec.completedAt`, and this mutant now drops that whole line. Same three files: RED 3 of
  // 142, the same three tests: "this run's own MCP pre-seed (same runId, no pid)"
  // (run-state.test.js) · this test, at `expect(runCouncil).toHaveBeenCalled()` · "the MCP
  // door's own child accepts its parent's pre-seed (the two doors agree)", at its
  // `toBe(0)`; tests/mcp-council-run.test.js stays 39/39 green, as before.
  it('accepts this run\'s own MCP pre-seed: the same runId and no pid yet', async () => {
    seedRun(path.join(tmp, 'X'), { schemaVersion: 2, type: 'council-run', runId: 'feedc0de', status: 'running', stages: [] });
    await handleCouncilRun(argsBase({ 'run-id': 'feedc0de', 'out-dir': 'X' }));
    expect(runCouncil).toHaveBeenCalled();
  });

  // Named mutant DIRNONEMPTY: council/run-state.js :: otherRunInDir treats any non-empty
  // directory as taken instead of keying on run.json. MEASURED 2026-09-28 at 6335210 over the
  // same three files: RED 3 of 132: "no directory, or a directory with no run.json, is free"
  // (run-state.test.js) · "accepts a folder holding other files but no run.json (the CI and
  // skill shapes)" (cli-council-run-flags.test.js) · "an outDir holding a briefing but no
  // run.json still launches (the skill's run-folder shape)" (mcp-council-run.test.js).
  it('accepts a folder holding other files but no run.json (the CI and skill shapes)', async () => {
    const dir = path.join(tmp, 'council-run');
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'briefing.md'), 'brief');
    fs.writeFileSync(path.join(dir, 'opencode.json'), '{}');
    await handleCouncilRun(argsBase({ 'out-dir': 'council-run' }));
    expect(runCouncil).toHaveBeenCalled();
  });

  it('the MCP door\'s own child accepts its parent\'s pre-seed (the two doors agree)', async () => {
    const { handleCouncilRunTool } = require('../src/mcp-council-run');
    let argv = null;
    const res = await handleCouncilRunTool({ briefingFile, models: ['gemini', 'gpt', 'qwen'] }, tmp, {
      spawnFn: (a) => { argv = a; },
      clientName: 'cowork',
      autoOpen: { decide: () => ({ open: false, reason: 'test' }), launch: () => ({}) },
    });
    expect(res.isError).toBeUndefined();
    expect(argv).not.toBeNull();
    expect(await handleCouncilRun(parseArgs(argv))).toBe(0);
    expect(runCouncil).toHaveBeenCalled();
  });
});

// v4.9 W5.2 (spec §5.3, ruling V5/V9 neighborhood): `--intent` on the council
// run CLI surface — emit-when-'task': the options object handed to runCouncil
// carries intent:'task' or NO intent key at all. 'review' is the default
// spelled out and is never materialized (review runs carry no intent anywhere).
describe("--intent on council run (v4.9 W5.2, emit-when-'task')", () => {
  test("--intent task threads intent:'task' into runCouncil options", async () => {
    const code = await handleCouncilRun(argsBase({ intent: 'task' }));
    expect(code).toBe(0);
    expect(runCouncil.mock.calls[0][0].intent).toBe('task');
  });

  test('--intent review is the default spelled out: NO intent key on options', async () => {
    const code = await handleCouncilRun(argsBase({ intent: 'review' }));
    expect(code).toBe(0);
    expect('intent' in runCouncil.mock.calls[0][0]).toBe(false);
  });

  test('absent --intent: NO intent key on options', async () => {
    const code = await handleCouncilRun(argsBase());
    expect(code).toBe(0);
    expect('intent' in runCouncil.mock.calls[0][0]).toBe(false);
  });

  test('--intent bogus fails BAD_ARGS pre-spend, hint naming the two values', async () => {
    const code = await handleCouncilRun(argsBase({ intent: 'bogus' }));
    expect(code).toBe(1);
    expect(runCouncil).not.toHaveBeenCalled();
    const doc = JSON.parse(stdout());
    expect(doc.error.code).toBe('BAD_ARGS');
    expect(doc.error.message).toMatch(/--intent/);
    expect(doc.error.hint).toMatch(/review/);
    expect(doc.error.hint).toMatch(/task/);
  });

  test('bare --intent (parseArgs boolean true) also fails BAD_ARGS pre-spend', async () => {
    const code = await handleCouncilRun(argsBase({ intent: true }));
    expect(code).toBe(1);
    expect(runCouncil).not.toHaveBeenCalled();
    expect(JSON.parse(stdout()).error.code).toBe('BAD_ARGS');
  });

  // The usage text IS the flag registry (utils/known-flags derives from it) —
  // without the cli.js usage line, bin/amicus.js rejects `--intent` as an
  // unknown flag before this handler ever runs. Same pin shape as --tag's in
  // tests/utils/known-flags.test.js.
  test("'intent' is a known flag (registered via the council run usage block)", () => {
    const { getKnownFlags } = require('../src/utils/known-flags');
    expect(getKnownFlags().has('intent')).toBe(true);
  });
});

describe('council run --tools / --agent (spec 2026-09-11 §4): accepted, validated, forwarded', () => {
  test('--tools parses as a value flag and reaches runCouncil as a de-duplicated id array', async () => {
    const args = parseArgs(['council', 'run', '--tools', 'read, Grep,read', '--models', 'a,b']);
    expect(args.tools).toBe('read, Grep,read');
    const code = await handleCouncilRun(argsBase({ tools: 'read, Grep,read' }));
    expect(code).toBe(0);
    expect(runCouncil.mock.calls[0][0].tools).toEqual(['read', 'grep']);
  });
  // B6 (ruling P2-R35): a repeated `--tools a --tools b` — or any caller that
  // builds args directly with an array, MCP-input style — is joined before
  // parseToolsFlag instead of losing every value but the last. Order is
  // INSERTION order (parseToolsFlag's own `[...new Set(...)]` dedup, matching
  // the sibling test above), not sorted.
  test('a repeated --tools (args.tools arriving as an array) is joined and forwarded (B6)', async () => {
    const code = await handleCouncilRun(argsBase({ tools: ['read', 'grep'] }));
    expect(code).toBe(0);
    expect(runCouncil.mock.calls[0][0].tools).toEqual(['read', 'grep']);
  });
  test('an empty or malformed --tools is BAD_ARGS before runCouncil', async () => {
    for (const bad of ['', ' , ', 'read,../x']) {
      runCouncil.mockClear();
      const code = await handleCouncilRun(argsBase({ tools: bad }));
      expect(code).toBe(1);
      expect(runCouncil).not.toHaveBeenCalled();
    }
  });
  test('--agent accepts Plan/Build case-insensitively, forwards normalized, and refuses anything else', async () => {
    let code = await handleCouncilRun(argsBase({ intent: 'task', agent: 'build' }));
    expect(code).toBe(0);
    expect(runCouncil.mock.calls[0][0].agent).toBe('Build');
    runCouncil.mockClear();
    code = await handleCouncilRun(argsBase({ intent: 'task', agent: 'plan' }));
    expect(code).toBe(0);
    expect(runCouncil.mock.calls[0][0].agent).toBe('Plan');
    runCouncil.mockClear();
    out.mockClear();
    code = await handleCouncilRun(argsBase({ intent: 'task', agent: 'Chat' }));
    expect(code).toBe(1);
    expect(runCouncil).not.toHaveBeenCalled();
    expect(JSON.parse(stdout()).error.hint).toBe(
      'Chat is not supported headless; omit --agent to run seats on the council agents');
  });
  test('neither key is present on the options when the flags are absent (emit-when-set)', async () => {
    await handleCouncilRun(argsBase({}));
    const opts = runCouncil.mock.calls[0][0];
    expect('tools' in opts).toBe(false);
    expect('agent' in opts).toBe(false);
  });
  test('a local tool lets --out-dir sit outside the project (runCouncil applies the placement rule); a remote tool keeps the v4.7 fence', async () => {
    const outside = tempRoot('council-out-');
    let code = await handleCouncilRun(argsBase({ tools: 'read', 'out-dir': outside }));
    expect(code).toBe(0);
    expect(runCouncil.mock.calls[0][0].runDir).toBe(outside);
    runCouncil.mockClear();
    code = await handleCouncilRun(argsBase({ tools: 'webfetch', 'out-dir': outside }));
    expect(code).toBe(1);
    expect(runCouncil).not.toHaveBeenCalled();
    fs.rmSync(outside, { recursive: true, force: true });
  });
  // D-04 (SL-4): the local-tool relaxation skips only the placement fence, never the
  // in-use check. An outside --out-dir reused run after run is where a second run would
  // otherwise merge into the first one's run.json.
  // Named mutant LOCALSKIPSINUSE: cli-council-run-tools.js :: checkCouncilRunTools skips the
  // in-use check whenever a local tool relaxed the placement fence (`if (other &&
  // !wantsLocalTool)`). MEASURED 2026-09-28 at 52de867 over this file alone, applied alone
  // and restored by byte copy: RED 1 of 62: "a local tool relaxes the placement fence, not
  // D-04: an outside --out-dir holding another run's run.json is refused", at
  // `expect(code).toBe(1)` (received 0).
  // ⚠️ RE-RUN, NEVER RENUMBER (house rule, tests/council/chair-packet-seat-mutants.js).
  test('a local tool relaxes the placement fence, not D-04: an outside --out-dir holding another run\'s run.json is refused', async () => {
    const outside = tempRoot('council-out-inuse-');
    try {
      fs.writeFileSync(path.join(outside, 'run.json'), JSON.stringify({ runId: 'oldrun01', pid: 4242 }));
      const code = await handleCouncilRun(argsBase({ tools: 'read', 'out-dir': outside }));
      expect(code).toBe(1);
      expect(runCouncil).not.toHaveBeenCalled();
      expect(JSON.parse(stdout()).error.message).toContain("already holds run oldrun01's run.json");
    } finally {
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });

  // council #247 round 5 (P2-R51, D4): an --agent run has no local tool of
  // its own (--agent + --tools is refused outright above), so the ordinary
  // v4.7 out-dir fence still applies to it — an outside run directory would
  // put the --agent leg's own working directory outside the tree it must
  // read, and the engine's `external_directory` default (`ask`) is a prompt
  // a headless leg can never answer.
  test('--agent build with an out-of-project --out-dir and no --tools is still fenced (D4)', async () => {
    const outside = tempRoot('council-agent-fence-out-');
    const code = await handleCouncilRun(argsBase({ intent: 'task', agent: 'build', 'out-dir': outside }));
    expect(code).toBe(1);
    expect(runCouncil).not.toHaveBeenCalled();
    expect(JSON.parse(stdout()).error.message).toMatch(/--out-dir must stay inside the project/);
    fs.rmSync(outside, { recursive: true, force: true });
  });
  // Ruling P2-R28 (supersedes P2-R25 / the old AGENTFENCELEAK guard): --tools
  // and --agent are now refused together before the out-dir fence is ever
  // consulted — --agent is the escape hatch (no council agents, no
  // allowlist), so a computed tools-based agent never exists to relax the
  // fence for in the first place.
  test('--agent combined with --tools is refused: they cannot be combined (A3)', async () => {
    const outside = tempRoot('council-agent-out-');
    const code = await handleCouncilRun(argsBase({ intent: 'task', agent: 'build', tools: 'read', 'out-dir': outside }));
    expect(code).toBe(1);
    expect(runCouncil).not.toHaveBeenCalled();
    expect(JSON.parse(stdout()).error.message).toMatch(/cannot be combined/);
    fs.rmSync(outside, { recursive: true, force: true });
  });

  // B2/D6: todowrite never touches the tree, so — unlike read/grep/glob/bash —
  // it does NOT relax the out-dir fence; a --tools todowrite run keeps the
  // ordinary v4.7 in-project rule.
  test('--tools todowrite does not relax the out-dir fence (B2/D6: it is not local)', async () => {
    const outside = tempRoot('council-todowrite-out-');
    const code = await handleCouncilRun(argsBase({ tools: 'todowrite', 'out-dir': outside }));
    expect(code).toBe(1);
    expect(runCouncil).not.toHaveBeenCalled();
    expect(JSON.parse(stdout()).error.message).toMatch(/--out-dir must stay inside the project/);
    fs.rmSync(outside, { recursive: true, force: true });
  });

  // D5: the CLI house style for an unset option is `agent: null`, never an
  // invalid override and never --agent's own skip-the-council-agents branch.
  test('agent: null is treated as absent (D5): not refused, no agent forwarded', async () => {
    const code = await handleCouncilRun(argsBase({ agent: null }));
    expect(code).toBe(0);
    const opts = runCouncil.mock.calls[0][0];
    expect('agent' in opts).toBe(false);
  });

  // council #247 round 5 (P2-R51, B3): `tools: null` is the CLI house style
  // for an unset option too, mirroring `agent: null` above — and matching
  // runCouncil's own preflight, which already treats it as absent.
  test('tools: null is treated as absent (B3): not refused, no toolIds forwarded', async () => {
    const code = await handleCouncilRun(argsBase({ tools: null }));
    expect(code).toBe(0);
    const opts = runCouncil.mock.calls[0][0];
    expect('tools' in opts).toBe(false);
  });

  // A1/D2/C2 (round 6, P2-R55): bash sits outside every fence (run directory,
  // home, network); the CLI names that in a Notice on stderr whenever a
  // caller opts it in. read gets its OWN Notice (the .env/.env.*/.envrc
  // fence, and a reminder that every OTHER secret is still readable) —
  // never bash's, and vice versa.
  test('A1/D2/C2: --tools bash prints its own Notice; --tools read prints its own, not bash\'s', async () => {
    const outside = tempRoot('council-bash-out-');
    let code = await handleCouncilRun(argsBase({ tools: 'bash', 'out-dir': outside }));
    expect(code).toBe(0);
    expect(err.mock.calls.some((c) => c[0].includes('Notice: --tools bash'))).toBe(true);
    // P2-R48 (A4): the Notice names the concrete consequence — this run's own
    // label map and reviews on disk are reachable, so bench anonymity and
    // independence do not hold under bash.
    const noticeLine = err.mock.calls.map((c) => c[0]).find((line) => line.includes('Notice: --tools bash'));
    expect(noticeLine).toContain('anonymity');
    expect(err.mock.calls.some((c) => c[0].includes('--tools read opens'))).toBe(false);
    err.mockClear();
    runCouncil.mockClear();
    code = await handleCouncilRun(argsBase({ tools: 'read', 'out-dir': outside }));
    expect(code).toBe(0);
    expect(err.mock.calls.some((c) => c[0].includes('Notice: --tools bash'))).toBe(false);
    const readNotice = err.mock.calls.map((c) => c[0]).find((line) => line.includes('--tools read opens'));
    expect(readNotice).toBeDefined();
    fs.rmSync(outside, { recursive: true, force: true });
  });

  // council #247 round 6 (P2-R55, C2): the read Notice names the exact fence
  // (.env/.env.*/.envrc) and asks the caller to keep every OTHER secret out,
  // naming .npmrc as an example; a remote tool like webfetch gets no read
  // Notice at all.
  test('P2-R55 C2: --tools read prints a Notice naming .npmrc; --tools webfetch prints none', async () => {
    const outside = tempRoot('council-read-notice-out-');
    let code = await handleCouncilRun(argsBase({ tools: 'read', 'out-dir': outside }));
    expect(code).toBe(0);
    const notice = err.mock.calls.map((c) => c[0]).find((line) => line.includes('--tools read opens'));
    expect(notice).toContain('.npmrc');
    err.mockClear();
    runCouncil.mockClear();
    code = await handleCouncilRun(argsBase({ tools: 'webfetch' }));
    expect(code).toBe(0);
    expect(err.mock.calls.some((c) => c[0].includes('--tools read opens'))).toBe(false);
    fs.rmSync(outside, { recursive: true, force: true });
  });

  // council #247 round 6 (P2-R55, C8a): a non-string --agent (schema-bypass,
  // MCP-input style) must render as its JSON, not the bare, unreadable
  // `[object Object]`; a genuine string still renders bare.
  test('P2-R55 C8a: a non-string agent value is JSON-stringified in the refusal; a string still renders bare', async () => {
    let code = await handleCouncilRun(argsBase({ intent: 'task', agent: { x: 1 } }));
    expect(code).toBe(1);
    expect(JSON.parse(stdout()).error.message).toContain('{"x":1}');
    out.mockClear();
    code = await handleCouncilRun(argsBase({ intent: 'task', agent: 'Chat' }));
    expect(code).toBe(1);
    expect(JSON.parse(stdout()).error.message).toContain("got 'Chat'");
  });

  // council #247 round 5 (P2-R50, B2/D5/C2): grep/glob search the whole tree
  // with no per-file fence either (grep returns .env contents, glob lists
  // .env names) — the CLI names that in a Notice too, naming whichever id(s)
  // were opted in (both together as `grep/glob`); a remote id like webfetch
  // gets neither.
  test('P2-R50: --tools grep/glob print a Notice naming the id(s) and .env; webfetch does not', async () => {
    const outside = tempRoot('council-grepglob-out-');
    let code = await handleCouncilRun(argsBase({ tools: 'grep', 'out-dir': outside }));
    expect(code).toBe(0);
    let notice = err.mock.calls.map((c) => c[0]).find((line) => line.includes('--tools grep search'));
    expect(notice).toContain('.env contents');
    err.mockClear();
    runCouncil.mockClear();

    code = await handleCouncilRun(argsBase({ tools: 'glob', 'out-dir': outside }));
    expect(code).toBe(0);
    notice = err.mock.calls.map((c) => c[0]).find((line) => line.includes('--tools glob search'));
    expect(notice).toBeDefined();
    err.mockClear();
    runCouncil.mockClear();

    code = await handleCouncilRun(argsBase({ tools: 'grep,glob', 'out-dir': outside }));
    expect(code).toBe(0);
    notice = err.mock.calls.map((c) => c[0]).find((line) => line.includes('--tools grep/glob search'));
    expect(notice).toBeDefined();
    err.mockClear();
    runCouncil.mockClear();

    // Re-review of round 5: bash and grep opted in together print BOTH
    // Notices — a later if/else-if tidy-up must not drop one silently.
    code = await handleCouncilRun(argsBase({ tools: 'bash,grep', 'out-dir': outside }));
    expect(code).toBe(0);
    expect(err.mock.calls.some((c) => c[0].includes('Notice: --tools bash'))).toBe(true);
    expect(err.mock.calls.some((c) => c[0].includes('--tools grep search'))).toBe(true);
    err.mockClear();
    runCouncil.mockClear();

    code = await handleCouncilRun(argsBase({ tools: 'webfetch' }));
    expect(code).toBe(0);
    expect(err.mock.calls.some((c) => c[0].includes('--tools grep') || c[0].includes('--tools glob'))).toBe(false);
    fs.rmSync(outside, { recursive: true, force: true });
  });

  // Ruling P2-R41b (A4, round 3): --agent Build is edit-capable over the run
  // directory (unlike the council agents' fenced allowlist) — the CLI names
  // that in a Notice on stderr whenever a caller opts into it. council #247
  // round 5 (P2-R50, D3): --agent Plan now gets its OWN Notice too (every
  // leg — judges and the chair included — can read, search and run
  // commands), but never Build's, and Build never gets Plan's.
  test("P2-R41b/P2-R50 D3: --agent Build prints its own Notice; --agent Plan prints its own, not Build's", async () => {
    let code = await handleCouncilRun(argsBase({ intent: 'task', agent: 'build' }));
    expect(code).toBe(0);
    expect(err.mock.calls.some((c) => c[0].includes('Notice: --agent Build'))).toBe(true);
    expect(err.mock.calls.some((c) => c[0].includes('Notice: --agent Plan'))).toBe(false);
    err.mockClear();
    runCouncil.mockClear();
    code = await handleCouncilRun(argsBase({ intent: 'task', agent: 'plan' }));
    expect(code).toBe(0);
    expect(err.mock.calls.some((c) => c[0].includes('Notice: --agent Build'))).toBe(false);
    const planNotice = err.mock.calls.map((c) => c[0]).find((line) => line.includes('Notice: --agent Plan'));
    expect(planNotice).toContain('judges and the chair');
  });
});
