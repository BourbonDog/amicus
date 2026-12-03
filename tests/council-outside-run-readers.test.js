'use strict';
/**
 * #281: from the LAUNCH directory a council run whose directory is outside the project stays
 * refused (the fence is unchanged), but the CLI's not-found now names where the run lives:
 * `status`, `abort`, `watch` and `list`, human and --json. The pointer's runDir is a string anyone
 * who can write the project tree can plant, so these tests also plant hostile values and read what
 * reaches stdout/stderr, and record fs to show no reader stats, reads or writes the out-dir to
 * build the message. The MCP tools' text lives in src/mcp-server.js (another lane this wave): it is
 * pinned here as UNCHANGED, echoing nothing of the out-dir.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const runState = require('../src/council/run-state');
const { outsideRunHint, MAX_DIR_CHARS } = require('../src/council/outside-run-hint');

let root; let project; let outside;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'outside-readers-'));
  project = path.join(root, 'proj');
  fs.mkdirSync(project);
  outside = path.join(root, 'out-run');
});
afterEach(() => {
  jest.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

/** The launch directory's view of an outside run: run.json in `outside`, pointer under `project` only. */
function seedOutside(runId) {
  runState.initRun(outside, {
    schemaVersion: 2, type: 'council-run', runId, status: 'running', stages: [],
    bench: ['gemini', 'gpt'], chair: 'deepseek', options: { outDir: outside }, usage: null,
    createdAt: new Date().toISOString(),
  });
  runState.writePointer(project, runId, outside);
}
const hintFor = (runId, runDir = outside) => outsideRunHint(project, runId, { runDir });

/** Run fn with stdout/stderr/console captured and process.exit turned into a throw. */
async function capture(fn) {
  const out = []; const err = [];
  const spies = [
    jest.spyOn(process.stdout, 'write').mockImplementation((s) => { out.push(String(s)); return true; }),
    jest.spyOn(process.stderr, 'write').mockImplementation((s) => { err.push(String(s)); return true; }),
    jest.spyOn(console, 'log').mockImplementation((...a) => { out.push(`${a.join(' ')}\n`); }),
    jest.spyOn(console, 'error').mockImplementation((...a) => { err.push(`${a.join(' ')}\n`); }),
    jest.spyOn(process, 'exit').mockImplementation((c) => { throw Object.assign(new Error('exited'), { exitCode: c }); }),
  ];
  let code;
  try { code = await fn(); } catch (e) {
    if (e.message !== 'exited') { throw e; }
    code = e.exitCode;
  } finally { for (const s of spies) { s.mockRestore(); } }
  return { code, out: out.join(''), err: err.join('') };
}

const status = (id, extra = {}) => require('../src/cli-handlers-status').handleStatus({ _: ['status', id], cwd: project, ...extra });
const abort = (id, extra = {}) => require('../src/cli-handlers-abort').handleAbort({ _: ['abort', id], cwd: project, ...extra });
const watch = (id, extra = {}) => require('../src/cli-handlers-watch').handleWatch({ _: ['watch', id], project, ...extra });
const list = (extra = {}) => require('../src/sidecar/read').listSidecars({ project, ...extra });

describe('status from the launch directory', () => {
  test('human: the not-found line, then the outside-run hint in the arrow style', async () => {
    seedOutside('st281h');
    const { code, err } = await capture(() => status('st281h'));
    expect(code).toBe(1);
    expect(err).toContain('Session st281h not found in project');
    expect(err).toContain(`  → ${hintFor('st281h')}\n`);
  });

  test('--json: error.hint carries the outside-run hint; the message is unchanged', async () => {
    seedOutside('st281j');
    const { code, out } = await capture(() => status('st281j', { json: true }));
    expect(code).toBe(1);
    const doc = JSON.parse(out);
    expect(doc.error.code).toBe('BAD_SESSION');
    expect(doc.error.message).toContain('Session st281j not found in project');
    expect(doc.error.hint).toBe(hintFor('st281j'));
  });

  // GREEN at base (preservation). Named mutant NOPTRHINT reddens it.
  test('an id with no pointer gets no hint (human and --json)', async () => {
    const human = await capture(() => status('none281'));
    expect(human.err).not.toContain('→');
    const json = await capture(() => status('none281', { json: true }));
    expect(JSON.parse(json.out).error.hint).toBeNull();
  });
});

describe('abort from the launch directory', () => {
  test('human: not found, then the hint; run.json is byte-identical', async () => {
    seedOutside('ab281h');
    const before = fs.readFileSync(path.join(outside, 'run.json'), 'utf-8');
    const { code, err } = await capture(() => abort('ab281h'));
    expect(code).toBe(1);
    expect(err).toContain('Session ab281h not found\n');
    expect(err).toContain(`  → ${hintFor('ab281h')}\n`);
    expect(fs.readFileSync(path.join(outside, 'run.json'), 'utf-8')).toBe(before);
  });

  test('--json: error.hint carries the hint; run.json is byte-identical', async () => {
    seedOutside('ab281j');
    const before = fs.readFileSync(path.join(outside, 'run.json'), 'utf-8');
    const { code, out } = await capture(() => abort('ab281j', { json: true }));
    expect(code).toBe(1);
    expect(JSON.parse(out).error.hint).toBe(hintFor('ab281j'));
    expect(fs.readFileSync(path.join(outside, 'run.json'), 'utf-8')).toBe(before);
  });
});

describe('watch from the launch directory', () => {
  test('--json: the BAD_SESSION hint is the outside-run hint', async () => {
    seedOutside('wa281j');
    const { code, out } = await capture(() => watch('wa281j', { json: true }));
    expect(code).toBe(1);
    const doc = JSON.parse(out);
    expect(doc.error.code).toBe('BAD_SESSION');
    expect(doc.error.hint).toBe(hintFor('wa281j'));
  });

  // GREEN at base (preservation): every other unknown id keeps the generic hint.
  test('an unknown id with no pointer keeps the generic --project hint', async () => {
    const { out } = await capture(() => watch('none281', { json: true }));
    expect(JSON.parse(out).error.hint).toBe('Pass --project if the run was launched elsewhere.');
  });
});

describe('list from the launch directory', () => {
  test('human: the listing names where the outside run lives', async () => {
    seedOutside('li281h');
    const { out } = await capture(() => list());
    expect(out).toContain(`council runs: ${hintFor('li281h')}`);
  });

  test('--json: the note goes to stderr and stdout stays the JSON rows', async () => {
    seedOutside('li281j');
    const { out, err } = await capture(() => list({ json: true }));
    expect(err).toContain(`council runs: ${hintFor('li281j')}`);
    expect(out).not.toContain('li281j');
  });

  test('several outside runs: the first is named and the rest counted', async () => {
    seedOutside('li281a');
    runState.writePointer(project, 'li281b', path.join(root, 'out-run-b'));
    const { out } = await capture(() => list());
    expect(out).toContain('(+1 more outside this project)');
  });
});

describe('a hostile runDir reaches stdout/stderr only sanitized, and MCP echoes none of it', () => {
  const HOSTILE = () => `${outside}\u001b[31mRED\u001b[0m\u0007\nFAKE: aborted OK‮evil/${'a'.repeat(5000)}`;
  /** A pointer only: the hostile directory never exists, and nothing may need it to. */
  const plant = (runId) => runState.writePointer(project, runId, HOSTILE());
  const BAD = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f‪-‮⁦-⁩]/;

  test('status human: one hint line, no escape/control/bidi characters, the path capped', async () => {
    plant('ho281s');
    const { err } = await capture(() => status('ho281s'));
    expect(err).not.toMatch(BAD);
    const lines = err.split('\n').filter(Boolean);
    expect(lines).toHaveLength(2);
    expect(lines[1].startsWith('  → council run ho281s was launched here')).toBe(true);
    expect(lines[1]).toContain('FAKE: aborted OK');
    const quoted = /--cwd "([^"]*)"/.exec(lines[1])[1];
    expect(quoted.length).toBeLessThanOrEqual(MAX_DIR_CHARS);
  });

  test('status --json and abort --json: error.hint is the sanitized sentence', async () => {
    plant('ho281j');
    const s = await capture(() => status('ho281j', { json: true }));
    const a = await capture(() => abort('ho281j', { json: true }));
    for (const doc of [JSON.parse(s.out), JSON.parse(a.out)]) {
      expect(doc.error.hint).toBe(hintFor('ho281j', HOSTILE()));
      expect(doc.error.hint).not.toMatch(BAD);
    }
  });

  test('abort human: the hint line carries no escape/control/bidi characters', async () => {
    plant('ho281a');
    const { err } = await capture(() => abort('ho281a'));
    expect(err).toContain('  → council run ho281a was launched here');
    expect(err.replace(/\n/g, '')).not.toMatch(BAD);
  });

  // GREEN at base: MCP's text is unchanged here (Deferred to the follow-up on top of lane fr), and
  // it must not echo the out-dir. Named mutant LAUNCHFENCEOPEN reddens it (the payload carries runDir).
  test('MCP amicus_status and amicus_abort results echo nothing of the out-dir', async () => {
    seedOutside('mc281');
    const { handlers } = require('../src/mcp-server');
    for (const res of [await handlers.amicus_status({ taskId: 'mc281' }, project),
      await handlers.amicus_abort({ taskId: 'mc281' }, project)]) {
      const text = res.content.map((c) => c.text).join('\n');
      expect(res.isError).toBe(true);
      expect(text).not.toContain(outside);
    }
  });
});

// GREEN at base and after: building the message must not touch the out-dir. realpathSync is not
// recorded: the fence (utils/path-fence.js :: containsOnDisk) resolves the runDir to REFUSE it,
// unchanged by this lane. Named mutant HINTSTATS (Task 1) reddens it.
describe('no reader stats, reads or writes the out-dir to build its message', () => {
  const METHODS = ['statSync', 'lstatSync', 'readFileSync', 'existsSync', 'readdirSync', 'openSync',
    'writeFileSync', 'mkdirSync', 'renameSync', 'rmSync', 'unlinkSync', 'appendFileSync', 'accessSync'];
  test('status, abort, watch and list from the launch directory', async () => {
    seedOutside('fs281');
    const spies = METHODS.map((m) => jest.spyOn(fs, m));
    try {
      await capture(() => status('fs281'));
      await capture(() => abort('fs281'));
      await capture(() => watch('fs281', { json: true }));
      await capture(() => list());
      const touched = [];
      spies.forEach((s, i) => { for (const c of s.mock.calls) { if (String(c[0]).startsWith(outside)) { touched.push([METHODS[i], String(c[0])]); } } });
      expect(touched).toEqual([]);
    } finally { for (const s of spies) { s.mockRestore(); } }
  });
});
