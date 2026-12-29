// tests/mcp-council-status.test.js
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const runState = require('../src/council/run-state');

let tmp; let handlers;
beforeEach(() => {
  jest.resetModules();
  process.env.AMICUS_WAIT_POLL_INTERVAL_MS = '25';
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-cstatus-'));
  handlers = require('../src/mcp-server').handlers;
});
afterEach(() => {
  delete process.env.AMICUS_WAIT_POLL_INTERVAL_MS;
  fs.rmSync(tmp, { recursive: true, force: true });
  jest.resetModules();
});

function seedRun(status = 'running', extra = {}) {
  const runDir = path.join(tmp, 'council-abc123');
  runState.initRun(runDir, {
    schemaVersion: 2, type: 'council-run', runId: 'abc123', status,
    stages: [
      { name: 'stage1', status: 'complete', waveId: 'abc123-s1', project: runDir },
      { name: 'stage2', status: status === 'running' ? 'running' : 'complete', waveId: 'abc123-s2', project: path.join(runDir, '_scratch') },
    ],
    bench: ['gemini', 'gpt'], chair: 'deepseek', critic: null, lenses: null, labelMap: null,
    options: { outDir: runDir }, usage: null, pid: process.pid,
    createdAt: new Date().toISOString(), ...extra,
  });
  runState.writePointer(tmp, 'abc123', runDir);
  return runDir;
}
/** Seed a running run whose ONLY stage is the given stage1 entry. */
function seedStage1(stage, extra = {}) {
  const runDir = path.join(tmp, 'council-abc123');
  runState.initRun(runDir, {
    schemaVersion: 2, type: 'council-run', runId: 'abc123', status: 'running',
    stages: [{ name: 'stage1', status: 'running', project: runDir, ...stage }],
    bench: ['gemini', 'gpt', 'qwen'], chair: 'deepseek', critic: null, lenses: null,
    labelMap: null, options: { outDir: runDir }, usage: null, pid: process.pid,
    createdAt: new Date().toISOString(), ...extra,
  });
  runState.writePointer(tmp, 'abc123', runDir);
  return runDir;
}

/** Write a wave record plus one leg per given status. */
function seedWaveLegs(project, waveId, legStatuses) {
  const dir = (id) => path.join(project, '.claude', 'amicus_sessions', id);
  const legs = legStatuses.map((_, i) => `${waveId}-${i + 1}`);
  fs.mkdirSync(dir(waveId), { recursive: true });
  fs.writeFileSync(path.join(dir(waveId), 'metadata.json'), JSON.stringify({
    taskId: waveId, type: 'wave', status: 'running', legs,
  }));
  legs.forEach((leg, i) => {
    fs.mkdirSync(dir(leg), { recursive: true });
    fs.writeFileSync(path.join(dir(leg), 'metadata.json'), JSON.stringify({
      taskId: leg, status: legStatuses[i],
    }));
  });
}

const parse = (r) => JSON.parse(r.content[0].text);

describe('amicus_status on council runIds (pointer resolution)', () => {
  test('running council run: stage progression + type council-run', async () => {
    seedRun('running');
    const res = await handlers.amicus_status({ taskId: 'abc123' }, tmp);
    const body = parse(res);
    expect(body.type).toBe('council-run');
    expect(body.status).toBe('running');
    expect(body.currentStage).toBe('stage2');
    expect(body.stages.map(s => s.name)).toEqual(['stage1', 'stage2']);
    expect(body).toHaveProperty('elapsed');
    expect(body).toHaveProperty('version');
  });

  test('wave/leg rollup one level above wave→legs when the active stage wave exists', async () => {
    const runDir = seedRun('running');
    const scratch = path.join(runDir, '_scratch');
    const waveDir = path.join(scratch, '.claude', 'amicus_sessions', 'abc123-s2');
    fs.mkdirSync(waveDir, { recursive: true });
    fs.writeFileSync(path.join(waveDir, 'metadata.json'), JSON.stringify({
      taskId: 'abc123-s2', type: 'wave', status: 'running', legs: ['abc123-s2-1', 'abc123-s2-2'],
    }));
    for (const [leg, status] of [['abc123-s2-1', 'complete'], ['abc123-s2-2', 'running']]) {
      const d = path.join(scratch, '.claude', 'amicus_sessions', leg);
      fs.mkdirSync(d, { recursive: true });
      fs.writeFileSync(path.join(d, 'metadata.json'), JSON.stringify({ taskId: leg, status }));
    }
    const body = parse(await handlers.amicus_status({ taskId: 'abc123' }, tmp));
    expect(body.legsTotal).toBe(2);
    expect(body.legsComplete).toBe(1);
  });

  test('lens stage1 rolls up legs across its per-lens sub-waves', async () => {
    // Lens mode has no seat wave at all — the rollup must sum the sub-waves.
    const runDir = seedStage1({ waveIds: ['abc123-l1', 'abc123-l2'] },
      { lenses: ['security', 'performance'], bench: ['gemini', 'gpt'] });
    seedWaveLegs(runDir, 'abc123-l1', ['complete']);
    seedWaveLegs(runDir, 'abc123-l2', ['running']);
    const body = parse(await handlers.amicus_status({ taskId: 'abc123' }, tmp));
    expect(body.legsTotal).toBe(2);
    expect(body.legsComplete).toBe(1);
  });

  test('critic solo legs are counted alongside the seat wave', async () => {
    const runDir = seedStage1(
      { waveId: 'abc123-s1', waveIds: ['abc123-s1', 'abc123-c1'] }, { critic: 'qwen' });
    seedWaveLegs(runDir, 'abc123-s1', ['complete', 'complete']);
    seedWaveLegs(runDir, 'abc123-c1', ['running']);
    const body = parse(await handlers.amicus_status({ taskId: 'abc123' }, tmp));
    expect(body.legsTotal).toBe(3);      // 2 seats + the critic
    expect(body.legsComplete).toBe(2);
  });

  // Issue 380. run.json is a file in the project, so its lessons are checked like the rest of it.
  describe('lessons', () => {
    const lesson = { model: 'gpt', kind: 'pages-not-opened', text: 'cited 5 addresses, 5 of them with no record that it opened them' };
    const statusWith = async (state, extra) => { seedRun(state, extra); return parse(await handlers.amicus_status({ taskId: 'abc123' }, tmp)); };

    test('an ended run with lessons: the list and the notes file', async () => {
      const body = await statusWith('partial', { lessons: [lesson] });
      expect(body.lessons).toEqual([lesson]);
      expect(body.notesFile).toBe(require('../src/utils/user-notes-path').userNotesPath());
    });

    test('amicus_wait returns the same two fields for an ended run', async () => {
      seedRun('complete', { lessons: [lesson] });
      const body = parse(await handlers.amicus_wait({ taskId: 'abc123', timeoutMs: 1000 }, tmp));
      expect(body).toMatchObject({ status: 'complete', timedOut: false, lessons: [lesson], notesFile: require('../src/utils/user-notes-path').userNotesPath() });
    });

    test.each([
      ['a run.json from an older release', 'complete', {}],
      ['a list with nothing usable', 'complete', { lessons: [{ ...lesson, kind: 'other' }, { ...lesson, text: 5 }] }],
      ['no list at all', 'complete', { lessons: 'x' }],
    ])('%s: the notes file only', async (_name, state, extra) => {
      const body = await statusWith(state, extra);
      expect(body).not.toHaveProperty('lessons');
      expect(body.notesFile).toBe(require('../src/utils/user-notes-path').userNotesPath());
    });

    test('a running run: neither field', async () => {
      const body = await statusWith('running', { lessons: [lesson] });
      expect(body).not.toHaveProperty('lessons');
      expect(body).not.toHaveProperty('notesFile');
    });

    test('with no home folder set there is no notes file, and the rest of the status is there', async () => {
      const names = ['AMICUS_CONFIG_DIR', 'HOME', 'USERPROFILE'];
      const before = names.map(n => process.env[n]);
      let body;
      try {
        names.forEach(n => { delete process.env[n]; });
        body = await statusWith('complete', { lessons: [lesson] });
      } finally { names.forEach((n, i) => { if (before[i] !== undefined) { process.env[n] = before[i]; } }); }
      expect(body).toMatchObject({ status: 'complete', lessons: [lesson] });
      expect(body).not.toHaveProperty('notesFile');
    });

    test('control characters in a stored lesson do not reach the reader', async () => {
      const body = await statusWith('complete', { lessons: [{ ...lesson, text: 'a\u001b[31mb\nc\u202ed' }] });
      // eslint-disable-next-line no-control-regex
      expect(body.lessons[0].text).not.toMatch(/[\u0000-\u001f\u202e]/);
    });
  });

  test('council- prefixed id resolves too', async () => {
    seedRun('running');
    const body = parse(await handlers.amicus_status({ taskId: 'council-abc123' }, tmp));
    expect(body.runId).toBe('abc123');
  });

  test('unknown id still returns the not-found error', async () => {
    const res = await handlers.amicus_status({ taskId: 'deadbeef' }, tmp);
    expect(res.isError).toBe(true);
  });

  test('crash detection: running run.json with a dead pid flips to error', async () => {
    seedRun('running', { pid: 999999999 });
    const body = parse(await handlers.amicus_status({ taskId: 'abc123' }, tmp));
    expect(body.status).toBe('error');
    expect(body.reason).toContain('exited unexpectedly');
  });

  // Issue 328: the child records its refusal and exits between this call's read of run.json and its probe of the pid.
  // Named mutant "NOREREAD" (mcp-council-awareness.js: drop the second readRun); reddens this test.
  test('a refusal recorded just before the dead pid is probed is the reason, and the file is not rewritten', async () => {
    const runDir = path.join(tmp, 'council-abc123');
    runState.initRun(runDir, {
      schemaVersion: 2, type: 'council-run', runId: 'abc123', status: 'running', stages: [],
      bench: ['a', 'b'], chair: 'a', options: { outDir: runDir }, usage: null, createdAt: new Date().toISOString(),
    });
    runState.writePointer(tmp, 'abc123', runDir);
    runState.writeSpawnPid(runDir, 999999999);
    let recorded = null;
    const kill = jest.spyOn(process, 'kill').mockImplementation(() => {
      if (recorded === null) {
        require('../src/council/launch-refusal').recordRefusal(runDir, 'abc123', { code: 'BAD_ARGS', message: 'Error: the child said why' });
        recorded = fs.readFileSync(path.join(runDir, 'run.json'), 'utf8');
      }
      throw Object.assign(new Error('gone'), { code: 'ESRCH' });
    });
    let body;
    try { body = parse(await handlers.amicus_status({ taskId: 'abc123' }, tmp)); } finally { kill.mockRestore(); }
    expect(body).toMatchObject({ status: 'error', exitCode: 1, reason: 'BAD_ARGS: Error: the child said why' });
    expect(fs.readFileSync(path.join(runDir, 'run.json'), 'utf8')).toBe(recorded);
  });

  // Task 5 fix round 1. A dead pid marks the run crashed only when run.json could be read again, still says running and
  // still names the pid that was probed. Named mutants (mcp-council-awareness.js): STALEFALLBACK (use the first record
  // when the second read fails), ANYPID (drop the pid comparison).
  describe('the record changes between the first read and the dead pid', () => {
    /** One amicus_status call; `change(runDir)` runs when the dead pid is probed, then the next run.json read fails if `busy`. */
    async function statusWhile(change, { busy = false } = {}) {
      const runDir = seedRun('running', { pid: 999999999 });
      const reader = require('../src/utils/run-file-read');
      const realRead = reader.readRunFile;
      let failNext = false; let after;
      jest.spyOn(reader, 'readRunFile').mockImplementation((file, ...rest) => {
        if (failNext && path.basename(file) === 'run.json') { failNext = false; throw Object.assign(new Error('busy'), { code: 'EBUSY' }); }
        return realRead(file, ...rest);
      });
      const at = path.join(runDir, 'run.json');
      const now = () => (fs.existsSync(at) ? fs.readFileSync(at, 'utf8') : null);
      jest.spyOn(process, 'kill').mockImplementation((pid) => {
        if (pid !== 999999999) { return true; }
        change(at);
        after = now();
        failNext = busy;
        throw Object.assign(new Error('gone'), { code: 'ESRCH' });
      });
      try {
        const body = parse(await handlers.amicus_status({ taskId: 'abc123' }, tmp));
        return { body, untouched: now() === after, readFailed: busy && !failNext };
      } finally { jest.restoreAllMocks(); }
    }
    const rewrite = (patch) => (at) => fs.writeFileSync(at, JSON.stringify({ ...JSON.parse(fs.readFileSync(at, 'utf8')), ...patch }));

    test.each([
      ['a recorded refusal', { status: 'error', exitCode: 1, error: { code: 'BAD_ARGS', message: 'why' } }],
      ['a complete run', { status: 'complete', exitCode: 0 }],
    ])('the second read fails once over %s: nothing is written, the next poll decides', async (_name, patch) => {
      const r = await statusWhile(rewrite(patch), { busy: true });
      expect(r).toMatchObject({ untouched: true, readFailed: true, body: { status: 'running' } });
      expect(parse(await handlers.amicus_status({ taskId: 'abc123' }, tmp)).status).toBe(patch.status);
    });

    test('a record that vanished gets no stub written', async () => {
      expect((await statusWhile((at) => fs.unlinkSync(at))).untouched).toBe(true);
    });

    test('a record that now names a different, live pid is not marked crashed', async () => {
      const r = await statusWhile(rewrite({ pid: process.pid }));
      expect(r).toMatchObject({ untouched: true, body: { status: 'running' } });
    });
  });
});

describe('amicus_status on council runIds: Surface C (Task 9 — view:live + read-time leg usage)', () => {
  test('a running council run carries view:live; a terminal one does not', async () => {
    seedRun('running');
    const running = parse(await handlers.amicus_status({ taskId: 'abc123' }, tmp));
    expect(running.view).toBe('live');

    jest.resetModules();
    handlers = require('../src/mcp-server').handlers;
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-cstatus-'));
    seedRun('complete');
    const terminal = parse(await handlers.amicus_status({ taskId: 'abc123' }, tmp));
    expect('view' in terminal).toBe(false);
  });

  test('active-stage seat legs with seeded progress.usage roll up into payload.usage (A8: progress.json only)', async () => {
    const { writeProgress } = require('../src/sidecar/progress');
    const runDir = seedRun('running');
    const scratch = path.join(runDir, '_scratch');
    seedWaveLegs(scratch, 'abc123-s2', ['running', 'running']);
    // Seed usage on ONE of the two seat legs; the other has no progress.json —
    // it must contribute nothing (N3), not throw and not zero out the rollup.
    const legDir = path.join(scratch, '.claude', 'amicus_sessions', 'abc123-s2-1');
    writeProgress(legDir, 'receiving', {
      usage: { tokens: { input: 40, output: 10, reasoning: 0, cacheRead: 0, cacheWrite: 0 }, costReported: 0.03 },
    });
    const body = parse(await handlers.amicus_status({ taskId: 'abc123' }, tmp));
    expect(body.usage.cost.amount).toBeCloseTo(0.03, 5);
    expect(body.usage.tokens.input).toBe(40);
  });

  test('no sub-wave has flushed usage yet -> no usage key on the payload (N3, not a zeroed rollup)', async () => {
    seedRun('running');
    const body = parse(await handlers.amicus_status({ taskId: 'abc123' }, tmp));
    expect('usage' in body).toBe(false);
  });
});

// #307 step 3b: the tree field (council/tree-outcome.js :: treeStatusOf), and the CLI's tree flags said as MCP inputs.
/** The MCP handler's own pre-seed: running, no pid, no seats (mcp-council-run.js). */
function seedPreSeed(extra = {}) {
  const runDir = path.join(tmp, 'council-abc123');
  runState.initRun(runDir, {
    schemaVersion: 2, type: 'council-run', runId: 'abc123', status: 'running', stages: [],
    bench: ['gemini', 'gpt'], chair: 'deepseek', critic: null, lenses: null, labelMap: null,
    options: { outDir: runDir }, usage: null, createdAt: new Date().toISOString(), ...extra,
  });
  runState.writePointer(tmp, 'abc123', runDir);
  return runDir;
}

describe('the tree field of a council run (amicus_status and amicus_wait)', () => {
  const statusOf = async () => parse(await handlers.amicus_status({ taskId: 'abc123' }, tmp));
  const waitOf = async () => parse(await handlers.amicus_wait({ taskId: 'abc123', timeoutMs: 1000 }, tmp));

  test('a recorded skip is skipped, with its reason in MCP wording', async () => {
    seedRun('complete', { treeSkipped: { reason: 'no copy was made; pass --tree to include untracked files, or --no-tree' } });
    for (const body of [await statusOf(), await waitOf()]) {
      expect(body.tree).toEqual({ state: 'skipped', reason: 'no copy was made; pass tree: "working" to include untracked files, or tree: "none"' });
    }
  });

  test('a recorded copy is copied, with its files and bytes', async () => {
    seedRun('complete', { tree: { source: 'working-tree', scope: 'tracked', files: 3, bytes: 120 } });
    for (const body of [await statusOf(), await waitOf()]) {
      expect(body.tree).toEqual({ state: 'copied', source: 'working-tree', scope: 'tracked', files: 3, bytes: 120 });
    }
  });

  test('a fresh pre-seed is pending', async () => {
    seedPreSeed();
    expect((await statusOf()).tree).toEqual({ state: 'pending' });
  });

  test('a finished run with neither record is none', async () => {
    seedRun('complete');
    expect((await waitOf()).tree).toEqual({ state: 'none' });
  });

  // Named mutant REASONCLIWORDING (mcp-council-awareness.js: drop mcpTreeWording on payload.reason).
  test('a pre-seed a refused copy ended (recordTreeRefusal) gives its sentence in MCP wording as the reason', async () => {
    const runDir = seedPreSeed();
    const { emptyRefusal } = require('../src/council/tree-default-text');
    const written = require('../src/council/tree-outcome').recordTreeRefusal(runDir, 'abc123', { code: 'BAD_ARGS', message: `Error: ${emptyRefusal('--tree')}` });
    expect(written).toBe(true);
    for (const body of [await statusOf(), await waitOf()]) {
      expect(body.status).toBe('error');
      expect(body.reason).toBe(`BAD_ARGS: Error: ${emptyRefusal('tree: "working"')}`);
      expect(body.reason).not.toContain('--tree');
      expect(body.tree).toEqual({ state: 'none' });
    }
  });

  // Named mutants HINTCLIWORDING (the hint not reworded) and JOINEDTHENWORDED (the two reworded as one string: a remedy
  // clause cut off at the message's end is then no longer at the end).
  test('a refused copy\'s hint follows its message, each in MCP wording', async () => {
    seedRun('error', { error: { code: 'BAD_ARGS', message: 'Error: no git, or use --tree-from…', hint: 'pass --no-tree', tree: true } });
    for (const body of [await statusOf(), await waitOf()]) {
      expect(body.reason).toBe('BAD_ARGS: Error: no git… → pass tree: "none"');
    }
  });

  test('any other error\'s hint follows its message in its own words', async () => {
    seedRun('error', { error: { code: 'BAD_ARGS', message: 'Error: no', hint: 'pick one outside --models, --tree' } });
    expect((await statusOf()).reason).toBe('BAD_ARGS: Error: no → pick one outside --models, --tree');
  });

  // Council round 1 D3 on PR 326. Named mutant REWORDEVERYERROR (mcp-council-awareness.js: drop the `error.tree` test).
  test('an error the tree step did not record keeps its words, even one that holds --tree', async () => {
    const message = 'the engine refused its argv: --tree --no-tree --tree-ref';
    seedRun('error', { error: { code: 'INTERNAL', message } });
    for (const body of [await statusOf(), await waitOf()]) {
      expect(body.reason).toBe(`INTERNAL: ${message}`);
    }
  });

  // Council round 1 D4 on PR 326: files left out as not regular files are counted in the copied state.
  test('a copy that left out files that are not regular files says how many; one with none has no such key', async () => {
    seedRun('complete', { tree: { source: 'working-tree', scope: 'tracked', files: 3, bytes: 120, notRegular: 1 } });
    for (const body of [await statusOf(), await waitOf()]) {
      expect(body.tree).toEqual({ state: 'copied', source: 'working-tree', scope: 'tracked', files: 3, bytes: 120, notRegular: 1 });
    }
  });

  // Council round 1 D6 on PR 326. Named mutant COPIEDWITHOUTSOURCE (tree-outcome.js :: treeStatusOf).
  test('a tree record with no source is not a copy', async () => {
    seedPreSeed({ tree: { requested: 'default' } });
    expect((await statusOf()).tree).toEqual({ state: 'pending' });
  });
});

describe('amicus_wait on council runIds', () => {
  test('resolves when run.json flips terminal on disk', async () => {
    const runDir = seedRun('running');
    const p = handlers.amicus_wait({ taskId: 'abc123', timeoutMs: 10000 }, tmp);
    setTimeout(() => {
      runState.checkpoint(runDir, { status: 'complete', exitCode: 0, completedAt: new Date().toISOString() });
    }, 150);
    const body = parse(await p);
    expect(body.type).toBe('council-run');
    expect(body.status).toBe('complete');
    expect(body.timedOut).toBe(false);
  }, 15000);
});
