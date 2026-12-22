'use strict';

/**
 * Audit finding 9 (a): a headless amicus_start that runs inside the MCP server recorded no spend:
 * no ledger row and no metadata.usage. Drives the REAL handler through the shared-server branch
 * with the seams tests/mcp-server-wait-wiring.test.js uses.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

jest.mock('../src/utils/route-launch', () => ({
  resolveRouteForLaunch: jest.fn(async ({ model }) => ({
    kind: 'resolved', gateway: 'openrouter', executableId: model, provenance: {},
  })),
}));

const MODEL = 'openrouter/a/b';
const tokens = (input, output) => ({ input, output, reasoning: 0, cacheRead: 0, cacheWrite: 0 });
const OWN = { tokens: tokens(200, 80), costReported: 0.02 };

describe('in-server amicus_start records what the run cost (audit finding 9a)', () => {
  let project; let ledgerDir; let prevConfigDir;

  beforeEach(() => {
    project = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-start-spend-'));
    ledgerDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-start-spend-ledger-'));
    prevConfigDir = process.env.AMICUS_CONFIG_DIR;
    process.env.AMICUS_CONFIG_DIR = ledgerDir;
  });

  afterEach(() => {
    if (prevConfigDir === undefined) { delete process.env.AMICUS_CONFIG_DIR; } else { process.env.AMICUS_CONFIG_DIR = prevConfigDir; }
    for (const dir of [project, ledgerDir]) { fs.rmSync(dir, { recursive: true, force: true }); }
    for (const m of ['../src/sidecar/session-utils', '../src/opencode-client', '../src/sidecar/context-builder',
      '../src/prompt-builder', '../src/headless', '../src/mcp-notices', 'child_process']) { jest.dontMock(m); }
    jest.resetModules();
  });

  /** One headless start whose run resolves to `result`: the record, the ledger rows and what was launched. */
  async function start(result, { input = {}, noticeThrows = false } = {}) {
    const seen = {};
    await jest.isolateModulesAsync(async () => {
      jest.doMock('../src/sidecar/session-utils', () => ({
        ...jest.requireActual('../src/sidecar/session-utils'),
        startOpenCodeServer: jest.fn(async () => ({ server: { url: 'http://127.0.0.1:0', goPid: null, close: jest.fn() }, client: {} })),
      }));
      jest.doMock('../src/opencode-client', () => ({
        ...jest.requireActual('../src/opencode-client'), createSession: jest.fn(async () => 'ses_1'),
      }));
      jest.doMock('../src/sidecar/context-builder', () => ({
        ...jest.requireActual('../src/sidecar/context-builder'), buildContext: jest.fn(() => null),
      }));
      jest.doMock('../src/prompt-builder', () => ({
        ...jest.requireActual('../src/prompt-builder'), buildPrompts: jest.fn(() => ({ system: 'sys', userMessage: 'user' })),
      }));
      seen.runHeadless = jest.fn(async () => result);
      jest.doMock('../src/headless', () => ({ ...jest.requireActual('../src/headless'), runHeadless: seen.runHeadless }));
      seen.spawn = jest.fn(() => ({ pid: 12345, unref: jest.fn() }));
      jest.doMock('child_process', () => ({ ...jest.requireActual('child_process'), spawn: seen.spawn }));
      if (noticeThrows) {
        let calls = 0;
        jest.doMock('../src/mcp-notices', () => ({
          projectConfigNotice: () => { calls += 1; if (calls === 1) { throw new Error('notice failed'); } return { fields: {}, blocks: [] }; },
        }));
      }
      const { handlers } = require('../src/mcp-server');
      const res = await handlers.amicus_start({ prompt: 'p', noUi: true, model: MODEL, ...input }, project);
      const { taskId } = JSON.parse(res.content[0].text);
      for (let i = 0; i < 6; i++) { await new Promise((r) => setImmediate(r)); }
      seen.taskId = taskId;
      seen.meta = JSON.parse(fs.readFileSync(path.join(project, '.claude', 'amicus_sessions', taskId, 'metadata.json'), 'utf-8'));
      seen.rows = require('../src/utils/spend-ledger').readSpendRows(ledgerDir);
    });
    return seen;
  }

  test('a complete run writes metadata.usage and exactly one attributed ledger row', async () => {
    const seen = await start({ completed: true, summary: 'done', usage: OWN, finish: 'stop', variant: 'low' }, { input: { tag: 'sprint42' } });
    expect(seen.spawn).not.toHaveBeenCalled();
    expect(seen.meta.status).toBe('complete');
    expect(seen.meta.usage).toEqual({ tokens: OWN.tokens, cost: { amount: 0.02, currency: 'USD', source: 'reported' } });
    expect(seen.rows).toHaveLength(1);
    expect(seen.rows[0]).toMatchObject({
      taskId: seen.taskId, waveId: null, model: MODEL, mode: 'headless', op: 'start', status: 'complete',
      project, gateway: 'openrouter', tag: 'sprint42', finish: 'stop', variant: 'low',
      tokens: OWN.tokens, cost: { amount: 0.02, currency: 'USD', source: 'reported' },
    });
  });

  test.each([
    ['error', 'error', { completed: false, summary: '', error: 'provider died' }],
    ['timed-out', 'timeout', { completed: false, timedOut: true, summary: 'part' }],
    ['aborted', 'aborted', { completed: false, aborted: true, summary: 'part' }],
  ])('a run that ended %s is recorded too', async (metaStatus, rowStatus, result) => {
    const seen = await start({ ...result, usage: OWN });
    expect(seen.meta.status).toBe(metaStatus);
    expect(seen.meta.usage.cost.amount).toBe(0.02);
    expect(seen.rows).toHaveLength(1);
    expect(seen.rows[0]).toMatchObject({ op: 'start', status: rowStatus });
  });

  test('what its subagents spent is on the record and on the row', async () => {
    const seen = await start({ completed: true, summary: 'done', usage: OWN,
      subagentToolCalls: 1, subtree: { sessions: 1, tokens: tokens(10, 5), costReported: 0.4, unknown: false } });
    const subtree = { sessions: 1, tokens: tokens(10, 5), cost: { amount: 0.4, currency: 'USD', source: 'reported' } };
    expect(seen.meta.usage.subtree).toEqual(subtree);
    expect(seen.meta.usage).not.toHaveProperty('subtreeUnknown');
    expect(seen.rows[0].subtree).toEqual(subtree);
  });

  test('a result with no usage writes neither', async () => {
    const seen = await start({ completed: false, summary: '', error: 'never started' });
    expect(seen.meta.status).toBe('error');
    expect(seen.meta).not.toHaveProperty('usage');
    expect(seen.rows).toHaveLength(0);
  });

  test('the fallback child is never launched on top of a run that already started (one run, one row)', async () => {
    const seen = await start({ completed: true, summary: 'done', usage: OWN }, { noticeThrows: true });
    expect(seen.spawn).toHaveBeenCalledTimes(1); // the shared branch failed, so the child has the task...
    expect(seen.runHeadless).not.toHaveBeenCalled(); // ...and nothing is running it here as well
    expect(seen.rows).toHaveLength(0); // the child writes its own
  });
});
