// tests/fanout-council-dropped-early-exit.test.js
'use strict';

/**
 * `fanout --council <name> --json` with a dropped member, when the run fails
 * before a normal wave. Driven through `cli-handlers-fanout.js :: handleFanout`
 * and the REAL `sidecar/fanout.js :: runFanout`; only the council expansion,
 * the router and the one failure point are stubbed. Nothing launches.
 *
 * - server never started (`errorWave`): the error WAVE document already has a
 *   `notices` array; the dropped-member sentence rides it (stdout).
 * - validation error and budget refusal (`failPre`): the JSON on stdout is the
 *   error envelope (`utils/error-doc.js :: buildErrorDoc`), whose top-level
 *   `notices` array carries the sentence (lane mcp-followups); stderr stays
 *   empty, as for a wave, and stdout stays that one valid JSON document.
 *
 * Named mutants, MEASURED 2026-12-03:
 *  ERRWAVE (fanout.js errorWave: `status: 'error', notices })` -> `status:
 *           'error' })`): RED (1) "server never started ...".
 *  PREFAIL (fanout.js failPre: `notices: options.councilNotices` dropped from
 *           its buildErrorDoc call): RED (2) "validation error ...", "budget refusal ...".
 */
jest.mock('child_process', () => ({ spawn: jest.fn(() => ({ pid: 4242, unref: jest.fn() })) }));

const fs = require('fs');
const os = require('os');
const path = require('path');

const REASON = 'resolved id is not present in the cached model catalog';
const LINE = `seat deepseek was not seated — ${REASON}`;
const SRC = path.resolve(__dirname, '../src');
const M = {
  config: path.join(SRC, 'utils/config'),
  route: path.join(SRC, 'utils/route-launch'),
  validate: path.join(SRC, 'sidecar/fanout-validate'),
  budget: path.join(SRC, 'sidecar/fanout-budget'),
  session: path.join(SRC, 'sidecar/session-utils'),
};

let tmp; let project; let out; let err; const spies = [];
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fanout-early-'));
  project = fs.mkdtempSync(path.join(os.tmpdir(), 'fanout-early-proj-'));
  process.env.AMICUS_CONFIG_DIR = tmp;
  out = ''; err = '';
  spies.push(jest.spyOn(process.stdout, 'write').mockImplementation((s) => { out += String(s); return true; }));
  spies.push(jest.spyOn(process.stderr, 'write').mockImplementation((s) => { err += String(s); return true; }));
  spies.push(jest.spyOn(console, 'log').mockImplementation((...a) => { out += `${a.join(' ')}\n`; }));
  spies.push(jest.spyOn(console, 'error').mockImplementation((...a) => { err += `${a.join(' ')}\n`; }));
});
afterEach(() => {
  while (spies.length) { spies.pop().mockRestore(); }
  delete process.env.AMICUS_CONFIG_DIR;
  fs.rmSync(tmp, { recursive: true, force: true }); fs.rmSync(project, { recursive: true, force: true });
  for (const m of Object.values(M)) { jest.dontMock(m); }
  jest.resetModules();
});

function load(failure) {
  jest.resetModules();
  jest.doMock(M.config, () => ({
    ...jest.requireActual(M.config),
    resolveCouncilMembers: () => ({ models: ['openai/a', 'openai/b'], dropped: ['deepseek'], droppedMembers: [{ member: 'deepseek', reason: REASON }] }),
  }));
  jest.doMock(M.route, () => ({
    resolveRouteForLaunch: async ({ model }) => ({ kind: 'resolved', executableId: model, gateway: 'direct', provenance: {} }),
  }));
  if (failure === 'validation') {
    jest.doMock(M.validate, () => ({ ...jest.requireActual(M.validate), validateFanoutModels: async () => ({ error: 'Error: forced validation failure', code: 'BAD_ARGS' }) }));
  }
  if (failure === 'budget') {
    jest.doMock(M.budget, () => ({ ...jest.requireActual(M.budget), preflightBudget: () => ({ ok: false, message: 'Error: budget gate refused the wave', hint: 'forced' }) }));
  }
  if (failure === 'server') {
    jest.doMock(M.session, () => ({ ...jest.requireActual(M.session), startOpenCodeServer: async () => { throw new Error('forced: no server'); } }));
  }
  return require('../src/cli-handlers-fanout').handleFanout;
}

const ARGS = () => ({ prompt: 'p', council: 'trio', json: true, cwd: project, 'no-cost-gate': true });

describe('fanout --council --json: the dropped-member sentence survives an early exit', () => {
  test('validation error: stdout is the error envelope, carrying the sentence in notices; nothing on stderr', async () => {
    const code = await load('validation')(ARGS());
    expect(code).toBe(1);
    const doc = JSON.parse(out);
    expect(doc).toMatchObject({ type: 'error', error: { code: 'BAD_ARGS', message: 'Error: forced validation failure' } });
    expect(doc.notices).toEqual([LINE]);
    expect(err).toBe('');
  });

  test('budget refusal: stdout is the error envelope, carrying the sentence in notices; nothing on stderr', async () => {
    const code = await load('budget')({ ...ARGS(), 'no-cost-gate': false });
    expect(code).toBe(1);
    const doc = JSON.parse(out);
    expect(doc).toMatchObject({ type: 'error', error: { code: 'BUDGET_EXCEEDED' } });
    expect(doc.notices).toEqual([LINE]);
    expect(err).toBe('');
  });

  test('server never started: the error wave carries the sentence in notices (stdout), nothing on stderr', async () => {
    const code = await load('server')(ARGS());
    expect(code).toBe(1);
    const doc = JSON.parse(out);
    expect(doc).toMatchObject({ type: 'wave', status: 'error' });
    expect(doc.notices).toEqual([LINE]);
    expect(err).toBe('');
  });
});
