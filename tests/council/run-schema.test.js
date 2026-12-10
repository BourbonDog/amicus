// tests/council/run-schema.test.js
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const Ajv2020 = require('ajv/dist/2020');
const { runCouncil } = require('../../src/council/run');
const { scriptedLaunchers, happyScript, baseOptions, mkLeg, okWave } =
  require('./helpers/fake-launchers');

let tmp;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'council-schema-')); });
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

const SCHEMA = JSON.parse(fs.readFileSync(
  path.join(__dirname, '..', '..', 'schemas', 'council-run.schema.json'), 'utf-8'));
const deps = (launchers) => ({
  launchers, appendRunFn: jest.fn(), statsFn: () => [], installSignalAbortFn: () => () => {},
});
const validate = new Ajv2020({ strict: false }).compile(SCHEMA);

describe('run.json validates against schemas/council-run.schema.json (Plan A contract)', () => {
  test('happy-path manifest validates', async () => {
    const { run } = await runCouncil(baseOptions(tmp), deps(scriptedLaunchers(happyScript())));
    const ok = validate(run);
    if (!ok) { throw new Error('schema errors: ' + JSON.stringify(validate.errors, null, 2)); }
    expect(run.schemaVersion).toBe(2);
    expect(run.type).toBe('council-run');
  });

  test('degraded (quorum-error) manifest validates too', async () => {
    const script = {
      'abc123-s1': () => okWave([mkLeg('gemini', '', 'error'), mkLeg('gpt', '', 'error'),
        mkLeg('qwen', '', 'error')], 1, 'error'),
    };
    const { run } = await runCouncil(baseOptions(tmp), deps(scriptedLaunchers(script)));
    const ok = validate(run);
    if (!ok) { throw new Error('schema errors: ' + JSON.stringify(validate.errors, null, 2)); }
    expect(run.status).toBe('error');
    expect(run.error).toEqual(expect.objectContaining({ code: expect.any(String), message: expect.any(String) }));
  });

  // #307 follow-up (item 12): the schema's top is open, so it accepted any `error`; it now says what the writers write.
  // Named mutant "ERRORUNTYPED": make the `error` property `{}`; reddens this test.
  test('the error field: an object or null validates; a string, or an object without code and message, does not', async () => {
    const { run } = await runCouncil(baseOptions(tmp), deps(scriptedLaunchers(happyScript())));
    expect(validate({ ...run, error: null })).toBe(true);
    expect(validate({ ...run, error: 'x' })).toBe(false);
    expect(validate({ ...run, error: { message: 'm' } })).toBe(false);
    expect(validate({ ...run, error: { code: 'BAD_ARGS', message: 'm', tree: true, extra: 1 } })).toBe(true);
    expect(validate({ ...run, error: { code: 'BAD_ARGS', message: 'm', tree: false } })).toBe(false);
  });

  test('the seed and task keys validate, and a wrong type does not', async () => {
    const { run } = await runCouncil(baseOptions(tmp), deps(scriptedLaunchers(happyScript())));
    expect(validate(run)).toBe(true);
    expect(typeof run.pid).toBe('number');
    expect(typeof run.createdAt).toBe('string');
    expect(validate({ ...run, pid: 'x' })).toBe(false);
    expect(validate({ ...run, createdAt: 5 })).toBe(false);
    expect(validate({ ...run, intent: 'review' })).toBe(false);
    expect(validate({ ...run, intent: 'task', seatTools: ['webfetch'], agentOverride: 'Plan' })).toBe(true);
    expect(validate({ ...run, seatTools: 'webfetch' })).toBe(false);
    expect(validate({ ...run, agentOverride: 5 })).toBe(false);
    const withWaves = (deadWaves) => ({ ...run, stages: [{ ...run.stages[0], deadWaves }, ...run.stages.slice(1)] });
    expect(validate(withWaves([{ waveId: 'w-s1', models: ['gpt'], seats: [{ id: 'gpt' }], reason: 'r', partial: true }]))).toBe(true);
    expect(validate(withWaves('x'))).toBe(false);
    expect(validate(withWaves([{ models: ['gpt'] }]))).toBe(false);
  });

  // v4.5 Wave 2 (post-HOLD chip, task-23-report.md Anomaly 1): a --council
  // preset resolution that drops a catalog-absent member must reach run.json
  // as an additive `droppedMembers` array — the handler (cli-handlers-council-
  // run.js / mcp-council-run.js) computes this BEFORE calling runCouncil and
  // threads it through options.droppedMembers; run-state.js's initCouncilRun
  // seed is the one place that decides whether it lands in the doc.
  test('droppedMembers (Wave 2 chip) survives to the terminal run doc and validates against the bumped schema', async () => {
    const droppedMembers = [
      { member: 'deepseek', reason: 'resolved id is not present in the cached model catalog' },
    ];
    const { run } = await runCouncil(
      baseOptions(tmp, { droppedMembers }), deps(scriptedLaunchers(happyScript())));
    const ok = validate(run);
    if (!ok) { throw new Error('schema errors: ' + JSON.stringify(validate.errors, null, 2)); }
    expect(run.droppedMembers).toEqual(droppedMembers);
  });

  test('droppedMembers is absent (never an empty array) on run.json when nothing was dropped', async () => {
    const { run } = await runCouncil(baseOptions(tmp), deps(scriptedLaunchers(happyScript())));
    const ok = validate(run);
    if (!ok) { throw new Error('schema errors: ' + JSON.stringify(validate.errors, null, 2)); }
    expect('droppedMembers' in run).toBe(false);
  });

  test('droppedMembers is absent even when options.droppedMembers is explicitly an empty array', async () => {
    const { run } = await runCouncil(
      baseOptions(tmp, { droppedMembers: [] }), deps(scriptedLaunchers(happyScript())));
    expect('droppedMembers' in run).toBe(false);
  });

  // v4.7 F8 (D13): --tag on `council run` — same additive, absent-not-null
  // seed contract as droppedMembers/pack above, threaded end-to-end through
  // the real runCouncil -> run-state.js initCouncilRun seed.
  test('options.tag survives to the terminal run doc and validates against the schema', async () => {
    const { run } = await runCouncil(
      baseOptions(tmp, { tag: 'sprint-42' }), deps(scriptedLaunchers(happyScript())));
    const ok = validate(run);
    if (!ok) { throw new Error('schema errors: ' + JSON.stringify(validate.errors, null, 2)); }
    expect(run.tag).toBe('sprint-42');
  });

  test('tag is absent (not null) on run.json when --tag was not passed', async () => {
    const { run } = await runCouncil(baseOptions(tmp), deps(scriptedLaunchers(happyScript())));
    const ok = validate(run);
    if (!ok) { throw new Error('schema errors: ' + JSON.stringify(validate.errors, null, 2)); }
    expect('tag' in run).toBe(false);
  });

  // Local copy: tests/schemas-degrades-lockstep.test.js has the same helper but
  // is a test file and exports nothing.
  const stripDesc = (node) => JSON.parse(JSON.stringify(node, (k, v) => (k === 'description' ? undefined : v)));

  test('the schema declares the v4.8 seats + criticSeat shape (the schema is open, so an ajv pass proves nothing)', () => {
    expect(stripDesc(SCHEMA.properties.criticSeat)).toEqual({ type: ['string', 'null'] });
    expect(stripDesc(SCHEMA.properties.seats)).toEqual({
      type: ['array', 'null'],
      items: {
        type: 'object',
        required: ['id', 'alias', 'role', 'position'],
        properties: {
          id: { type: 'string' }, alias: { type: 'string' }, role: { type: 'string' },
          lens: { type: ['string', 'null'] }, position: { type: 'integer' },
        },
      },
    });
    expect(SCHEMA.required).not.toContain('seats');
  });
});
