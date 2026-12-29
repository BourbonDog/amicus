// tests/council/task-record.test.js
'use strict';
// Issue 380: task runs are kept out of the reliability ledger, so what each seat DID in them has a record of its own.
// The config folder is a temp one per test.
const fs = require('fs');
const os = require('os');
const path = require('path');
const Ajv2020 = require('ajv/dist/2020');
const { appendTaskRows, taskStats, TASK_FILE } = require('../../src/council/task-record');
const { deriveReliability, buildStatsDoc, LEDGER_FILE } = require('../../src/council/ledger');
const { evaluateSeatPromotion } = require('../../src/council/doctor-seat-promotion');
const { handleCouncil } = require('../../src/cli-handlers-council');
const { runCouncil } = require('../../src/council/run');
const { mkLeg, okWave, review, judgeOut, scriptedLaunchers, happyScript, baseOptions } = require('./helpers/fake-launchers');

const fact = (model, over = {}) => ({ model, delivered: true, retried: false, conformance: 'clean', ...over });
const web = { searches: { ok: 1, failed: 0 }, pagesOpened: 2, cited: 3, citedNotOpened: 1 };

let dir;
let previous;
beforeEach(() => {
  previous = process.env.AMICUS_CONFIG_DIR;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'task-record-'));
  process.env.AMICUS_CONFIG_DIR = dir;
});
afterEach(() => {
  if (previous === undefined) { delete process.env.AMICUS_CONFIG_DIR; } else { process.env.AMICUS_CONFIG_DIR = previous; }
  fs.rmSync(dir, { recursive: true, force: true });
});

const file = () => path.join(dir, TASK_FILE);
const add = (runId, ...facts) => appendTaskRows({ runId, date: '2026-12-29', facts });
const validate = new Ajv2020({ strict: false }).compile(require('../../schemas/council-stats.schema.json'));

async function stats(json) {
  const spy = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
  try {
    await handleCouncil({ _: ['council', 'stats'], json });
    return spy.mock.calls.map(c => c[0]).join('');
  } finally { spy.mockRestore(); }
}

describe('the record', () => {
  test('one line per seat fact, with the run and its date', () => {
    add('r1', fact('m', web));
    expect(JSON.parse(fs.readFileSync(file(), 'utf-8'))).toEqual({ schemaVersion: 1, runId: 'r1', date: '2026-12-29', ...fact('m', web) });
  });

  test('the config folder is made private to the user, by this record and by the two ledgers', () => {
    const mkdir = jest.spyOn(fs, 'mkdirSync');
    try {
      add('r1', fact('m'));
      require('../../src/council/ledger').appendRun({ meta: { runId: 'r1' }, runStats: [], streetCred: [], findings: [] });
      require('../../src/utils/spend-ledger').appendSpend({ taskId: 't', usage: {} });
      expect(mkdir.mock.calls).toEqual([1, 2, 3].map(() => [dir, { recursive: true, mode: 0o700 }]));
    } finally { mkdir.mockRestore(); }
  });

  test('two runs of one model add up', () => {
    add('r1', fact('m', { conformance: 'repaired', retried: true, ...web }));
    add('r2', fact('m', { delivered: false, conformance: 'none' }));
    expect(taskStats()).toEqual([{ model: 'm', runs: 2, lowN: true, seats: 2, delivered: 1, retried: 1,
      conformance: { repaired: 1, none: 1 }, pagesOpened: 2, cited: 3, citedNotOpened: 1 }]);
  });

  test('one model under two bench names is one row: rows are grouped by model, not by alias', () => {
    add('r1', fact('v/m', { alias: 'm' }), fact('v/m', { alias: 'm-old' }));
    expect(taskStats().map(r => [r.model, r.seats])).toEqual([['v/m', 2]]);
  });

  test('twins in one run are one run and two seats; three runs are not low-N', () => {
    add('r1', fact('m', { seat: 'm#1' }), fact('m', { seat: 'm#2' }));
    expect(taskStats()[0]).toMatchObject({ runs: 1, seats: 2, lowN: true });
    add('r2', fact('m'));
    add('r3', fact('m'));
    expect(taskStats()[0]).toMatchObject({ runs: 3, seats: 4, lowN: false });
  });

  test('the web sums cover only rows that have them, and are null when none has', () => {
    add('r1', fact('m'), fact('n'));
    add('r2', fact('m', web));
    add('r3', fact('m', web));
    const [m, n] = taskStats();
    expect(m).toMatchObject({ pagesOpened: 4, cited: 6, citedNotOpened: 2 });
    expect(n).toMatchObject({ pagesOpened: null, cited: null, citedNotOpened: null });
  });

  test('a torn last line does not swallow the next row', () => {
    fs.writeFileSync(file(), '{"model":"torn');
    add('r1', fact('m'));
    expect(taskStats().map(r => [r.model, r.seats])).toEqual([['m', 1]]);
  });

  test('a line that is not an object, or has no string model, is skipped', () => {
    fs.writeFileSync(file(), ['nonsense', 'null', '7', '"x"', '[]', '{}', '{"model":5}', '{"model":"m","runId":"r1"}'].join('\n') + '\n');
    expect(taskStats().map(r => r.model)).toEqual(['m']);
  });

  test('chair choice and seat promotion see nothing of it', () => {
    for (const runId of ['r1', 'r2', 'r3']) { add(runId, fact('m', { delivered: false, promoted: true })); }
    expect(deriveReliability()).toEqual([]);
    expect(evaluateSeatPromotion({ getConfigDir: () => dir }).message).toBe('no council runs on the ledger yet');
  });

  test('only the run that writes it and the two stats surfaces load the module', () => {
    const src = path.join(__dirname, '..', '..', 'src');
    const users = fs.readdirSync(src, { recursive: true }).map(String).filter(f => f.endsWith('.js'))
      .filter(f => /require\('[^']*task-record'\)/.test(fs.readFileSync(path.join(src, f), 'utf-8')))
      .map(f => f.replace(/\\/g, '/')).sort();
    expect(users).toEqual(['cli-handlers-council.js', 'council/run-finish.js', 'mcp-server.js']);
  });
});

describe('council stats', () => {
  const REVIEW_EMPTY = 'No council runs recorded yet.\n'
    + '(reliability history comes from review runs; task runs never write rows here)\n';

  test('with no file: no taskRuns key, and the text is what it was, byte for byte', async () => {
    expect(await stats(false)).toBe(REVIEW_EMPTY);
    expect(JSON.parse(await stats(true))).toEqual(buildStatsDoc([]));
    expect(JSON.parse(await stats(true))).not.toHaveProperty('taskRuns');
  });

  test('with only task runs: the first line does not deny them, and the table follows', async () => {
    add('r1', fact('gemini', web), fact('gemini', { delivered: false, retried: true }), fact('a-model-with-a-long-name'));
    expect(await stats(false)).toBe('No council review runs recorded yet.\n'
      + '(reliability history comes from review runs; task runs never write rows here)\n'
      + '\nTask runs (what each seat did; no peer ranking, and not counted above)\n'
      + 'model                    runs  delivered  retried  cited  not opened\n'
      + 'gemini                      1        1/2        1      3           1\n'
      + 'a-model-with-a-long-name    1        1/1        0      —           —\n');
  });

  test('with review runs too: the first table is unchanged and the second comes after it', async () => {
    const row = { runId: 'r0', model: 'alpha', streetCredPeersOnly: 1, confirmRate: 1, factErrorRate: 0, conformance: 'clean' };
    fs.writeFileSync(path.join(dir, LEDGER_FILE), JSON.stringify(row) + '\n');
    const before = await stats(false);
    add('r1', fact('m'));
    const after = await stats(false);
    expect(after.startsWith(before + '\nTask runs (')).toBe(true);
  });

  test('CLI JSON and the MCP tool give the same rows, and the document matches its schema', async () => {
    add('r1', fact('m', web));
    add('r2', fact('n'));
    const doc = JSON.parse(await stats(true));
    expect(doc.taskRuns).toEqual(taskStats());
    expect(validate(doc) || validate.errors).toBe(true);
    expect(validate({ ...doc, taskRuns: [{ model: 'm' }] })).toBe(false);
    const text = (await require('../../src/mcp-server').handlers.amicus_council_stats({}, dir)).content[0].text;
    expect(JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1))).toEqual(doc);
  });
});

describe('a record that cannot be read', () => {
  const row = { runId: 'r0', model: 'alpha', streetCredPeersOnly: 1, confirmRate: 1, factErrorRate: 0, conformance: 'clean' };
  const NOTICE = 'Notice: the task-run record could not be read (EISDIR), so task runs are not listed\n';
  async function both(json) {
    const spy = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try { return { out: await stats(json), err: spy.mock.calls.map(c => c[0]).join('') }; } finally { spy.mockRestore(); }
  }
  const mcp = async () => {
    const res = await require('../../src/mcp-server').handlers.amicus_council_stats({}, dir);
    const text = res.content[0].text;
    return { isError: res.isError, doc: JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)) };
  };

  test('the review numbers still show: CLI text, CLI JSON and the MCP tool', async () => {
    fs.writeFileSync(path.join(dir, LEDGER_FILE), JSON.stringify(row) + '\n');
    const before = await stats(false);
    fs.mkdirSync(file());
    expect(await both(false)).toEqual({ out: before, err: NOTICE });
    const { out, err } = await both(true);
    const doc = JSON.parse(out);
    expect(err).toBe(NOTICE);
    expect(doc).toMatchObject({ models: [{ model: 'alpha' }], taskRunsError: 'EISDIR' });
    expect(doc).not.toHaveProperty('taskRuns');
    expect(validate(doc) || validate.errors).toBe(true);
    expect(validate({ ...doc, taskRunsError: 5 })).toBe(false);
    expect(await mcp()).toEqual({ isError: undefined, doc });
  });

  test('with an empty ledger the first line claims nothing about task runs', async () => {
    fs.mkdirSync(file());
    expect((await both(false)).out.split('\n')[0]).toBe('No council review runs recorded yet.');
  });
});

describe('what is read is checked', () => {
  test('only the known conformance values are counted, and only whole numbers of zero or more are added', () => {
    add('r1', fact('m', { conformance: '__proto__', cited: -4, pagesOpened: 1.5, citedNotOpened: '3' }));
    add('r2', fact('m', { conformance: 'toString', cited: 2 }));
    add('r3', fact('m', { conformance: 'clean' }));
    const [m] = taskStats();
    expect(m.conformance).toEqual({ clean: 1 });
    expect([m.cited, m.pagesOpened, m.citedNotOpened]).toEqual([2, null, null]);
  });

  test('the schema takes no negative or fractional count and no other conformance value', async () => {
    add('r1', fact('m', web));
    const doc = JSON.parse(await stats(true));
    const [row] = doc.taskRuns;
    for (const bad of [{ cited: -1 }, { pagesOpened: 0.5 }, { runs: -1 }, { conformance: { other: 1 } }]) {
      expect(validate({ ...doc, taskRuns: [{ ...row, ...bad }] })).toBe(false);
    }
  });

  test('a model name cannot break the review table either', async () => {
    const row = { runId: 'r0', model: 'bad\u001b[31m\u202e\u200b\u{E0041}\nname', streetCredPeersOnly: 1, confirmRate: 1, factErrorRate: 0, conformance: 'clean' };
    fs.writeFileSync(path.join(dir, LEDGER_FILE), JSON.stringify(row) + '\n');
    const text = await stats(false);
    expect(text.split('\n')).toHaveLength(3);
    for (const c of ['\u001b', '\u202e', '\u200b', '\u{E0041}']) { expect(text).not.toContain(c); }
  });

  test('two long names that differ at the end stay two names in the review table', async () => {
    const names = ['a', 'b'].map(end => 'v/' + 'x'.repeat(110) + end);
    fs.writeFileSync(path.join(dir, LEDGER_FILE), names.map(model => JSON.stringify({ runId: 'r0', model, streetCredPeersOnly: 1, confirmRate: 1, factErrorRate: 0, conformance: 'clean' }) + '\n').join(''));
    const text = await stats(false);
    for (const n of names) { expect(text).toContain(n + ' '); }
  });

  test('a model name cannot break the table', async () => {
    add('r1', fact('bad\u001b[31m\u202e\u200b\u{E0041}\nname' + 'x'.repeat(300)));
    const lines = (await stats(false)).split('\n');
    expect(lines.at(-2)).toMatch(/^badname|^bad name/);
    expect(lines.at(-2).length).toBeLessThan(160);
    for (const c of ['\u001b', '\u202e', '\u200b', '\u{E0041}']) { expect(lines.join('\n')).not.toContain(c); }
  });
});

test('in JSON a model name keeps its value, with invisible characters written as escapes: CLI and MCP', async () => {
  const name = 'bad\u202ename';
  add('r1', fact(name));
  const mcp = (await require('../../src/mcp-server').handlers.amicus_council_stats({}, dir)).content[0].text;
  for (const text of [await stats(true), mcp]) {
    expect(text).not.toContain('\u202e');
    expect(JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)).taskRuns[0].model).toBe(name);
  }
});

describe('a whole run', () => {
  let tmp;
  beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'task-record-run-')); });
  afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

  async function run(script, over) {
    const spy = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      // No appendRunFn: the real ledger append, into the temp config folder.
      const result = await runCouncil(baseOptions(tmp, over), { launchers: scriptedLaunchers(script), statsFn: () => [], installSignalAbortFn: () => () => {} });
      return { result, stderr: spy.mock.calls.map(c => c[0]).join('') };
    } finally { spy.mockRestore(); }
  }
  const task = () => ({ ...happyScript(), 'abc123-ch1': () => okWave([mkLeg('deepseek', 'Synthesis.\n\nANSWER: Converged')]) });
  const seatsOfRecord = () => taskStats().map(r => [r.model, r.runs, r.seats, r.delivered]);

  test('a task run writes this record and nothing to the reliability ledger', async () => {
    const { result } = await run(task(), { intent: 'task' });
    expect(result.exitCode).toBe(0);
    expect(seatsOfRecord()).toEqual(['gemini', 'gpt', 'qwen'].map(m => [m, 1, 1, 1]));
    expect(fs.existsSync(path.join(dir, LEDGER_FILE))).toBe(false);
    expect(JSON.parse(fs.readFileSync(file(), 'utf-8').split('\n')[0])).toMatchObject({ runId: 'abc123', date: '2026-07-19' });
  });

  test('a seat whose second attempt left nothing is under the model of its first, with its bench name beside it', async () => {
    const votes = judgeOut(['Review A', 'Review B'], [{ id: 'A1', verdict: 'agree' }, { id: 'B1', verdict: 'agree' }]);
    await run({ ...task(),
      'abc123-s1': o => okWave(o.models.map(m => (m === 'gemini' ? { ...mkLeg(m, '', 'error'), model: 'v/gemini' } : mkLeg(m, review(m))))),
      'abc123-s1r1': () => okWave([], 1, 'error'),
      'abc123-s2': o => okWave(o.models.map(m => mkLeg(m, votes))) }, { intent: 'task' });
    const [first] = fs.readFileSync(file(), 'utf-8').split('\n').map(l => l && JSON.parse(l));
    expect(first).toEqual({ schemaVersion: 1, runId: 'abc123', date: '2026-07-19', model: 'v/gemini', alias: 'gemini', delivered: false, retried: false, conformance: 'none' });
    expect(seatsOfRecord()).toEqual([['v/gemini', 1, 1, 0], ['gpt', 1, 1, 1], ['qwen', 1, 1, 1]]);
  });

  test('a review run writes nothing here', async () => {
    await run(happyScript(), {});
    expect(fs.existsSync(path.join(dir, LEDGER_FILE))).toBe(true);
    expect(fs.existsSync(file())).toBe(false);
  });

  test('a task run with lenses is recorded too', async () => {
    const votes = judgeOut(['Review A', 'Review B', 'Review C'], [{ id: 'A1', verdict: 'agree' }]);
    await run({ ...task(),
      'abc123-l1': () => okWave([mkLeg('gemini', review('gemini'))]),
      'abc123-l2': () => okWave([mkLeg('gpt', review('gpt'))]),
      'abc123-l3': () => okWave([mkLeg('qwen', review('qwen'))]),
      'abc123-s2': () => okWave(['gemini', 'gpt', 'qwen'].map(m => mkLeg(m, votes))) },
    { intent: 'task', lenses: ['security', 'performance', 'ux'] });
    expect(seatsOfRecord()).toEqual(['gemini', 'gpt', 'qwen'].map(m => [m, 1, 1, 1]));
  });

  test('a record that cannot be written prints a Notice and does not fail the run', async () => {
    fs.mkdirSync(file());
    const { result, stderr } = await run(task(), { intent: 'task' });
    expect(result.exitCode).toBe(0);
    expect(stderr).toContain('Notice: council task-run record not written: ');
  });

  test('facts that cannot be worked out print a Notice for the lessons and one for the record, and do not fail the run', async () => {
    let run2;
    jest.isolateModules(() => {
      jest.doMock('../../src/council/run-lessons', () => ({ seatFactsOf: () => { throw new Error('bad row'); }, lessonsOf: () => [] }));
      run2 = require('../../src/council/run').runCouncil;
    });
    jest.dontMock('../../src/council/run-lessons');
    const spy = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      const { exitCode, run: doc } = await run2(baseOptions(tmp, { intent: 'task' }), { launchers: scriptedLaunchers(task()), statsFn: () => [], installSignalAbortFn: () => () => {} });
      const stderr = spy.mock.calls.map(c => c[0]).join('');
      expect([exitCode, doc.status]).toEqual([0, 'complete']);
      expect(stderr).toContain('Notice: council lessons not written: bad row\n');
      expect(stderr).toContain('Notice: council task-run record not written: the facts about its seats could not be worked out\n');
      expect(fs.existsSync(file())).toBe(false);
    } finally { spy.mockRestore(); }
  });
});
