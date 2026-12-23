'use strict';

/**
 * Audit finding 9 (b): what a run's subagents spent (`usage.subtree`) never reached the spend
 * ledger, and usage.cost excludes it by design, so `amicus spend` left those dollars out.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { usageFromResult } = require('../src/utils/pricing');
const { appendSpend, readSpendRows, SPEND_LEDGER_FILE } = require('../src/utils/spend-ledger');
const { finalizeSpendForReopen } = require('../src/sidecar/reopen-spend');
const { handleSpend, aggregateSpend } = require('../src/cli-handlers-spend');
const { groupRows, computeWasted } = require('../src/spend-query');
const { buildSpendResult } = require('../src/mcp-spend');

const MODEL = 'openrouter/a/b';
const tokens = (input, output) => ({ input, output, reasoning: 0, cacheRead: 0, cacheWrite: 0 });
const usd = (amount) => ({ amount, currency: 'USD', source: amount === null ? 'unknown' : 'reported' });
const OWN = { tokens: tokens(100, 50), costReported: 0.1 };
const WALK = { sessions: 2, tokens: tokens(10, 5), costReported: 0.25, unknown: false };
const SUBTREE = { sessions: 2, tokens: tokens(10, 5), cost: usd(0.25) };

const dirs = [];
function tmp() { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'spend-subtree-')); dirs.push(d); return d; }
afterAll(() => { for (const d of dirs) { fs.rmSync(d, { recursive: true, force: true }); } });

describe('usageFromResult: the one reading of a run result', () => {
  test('a walked subtree is attached beside the own cost, never folded into it', () => {
    expect(usageFromResult(MODEL, { usage: OWN, subtree: WALK, subagentToolCalls: 1 }))
      .toEqual({ tokens: OWN.tokens, cost: usd(0.1), subtree: SUBTREE });
  });

  test.each([
    ['the walk could not account for the subtree', { subtree: { ...WALK, unknown: true } }, true],
    ['the walk accounted for it: the tool-call count is ignored', { subtree: { ...WALK, unknown: false }, subagentToolCalls: 3 }, undefined],
    ['no walk, and a subagent was called', { subagentToolCalls: 1 }, true],
    ['no walk, no subagent', {}, undefined],
    ['tools were still live at the settle ceiling', { subtree: WALK, toolSettleTimedOut: true }, true],
  ])('subtreeUnknown: %s', (_name, extra, expected) => {
    expect(usageFromResult(MODEL, { usage: OWN, ...extra }).subtreeUnknown).toBe(expected);
  });

  test('no result, or a result with no usage, is null', () => {
    expect(usageFromResult(MODEL, null)).toBeNull();
    expect(usageFromResult(MODEL, { error: 'x' })).toBeNull();
  });
});

describe('the ledger row carries the subtree', () => {
  test('continue/resume put it on the record and on the row', () => {
    const dir = tmp();
    const metadata = { taskId: 't1' };
    finalizeSpendForReopen({ taskId: 't1', model: MODEL, mode: 'headless', op: 'resume', status: 'complete',
      project: '/p', metadata, result: { usage: OWN, subtree: WALK, subagentToolCalls: 1 } }, { dir });
    expect(metadata.usage.subtree).toEqual(SUBTREE);
    const [row] = readSpendRows(dir);
    expect(row.cost).toEqual(usd(0.1));
    expect(row.subtree).toEqual(SUBTREE);
  });

  test('a run with no subagents writes no such key', () => {
    const dir = tmp();
    appendSpend({ taskId: 't2', model: MODEL, mode: 'headless', usage: { tokens: tokens(1, 1), cost: usd(0.1) } }, { dir });
    expect(readSpendRows(dir)[0]).not.toHaveProperty('subtree');
  });
});

const row = (extra) => ({ schemaVersion: 1, ts: '2026-12-01T00:00:00.000Z', taskId: 'r', waveId: null, model: 'm/a', mode: 'headless',
  tokens: tokens(100, 50), cost: usd(0.1), op: 'start', status: 'complete', project: '/p', gateway: 'direct', tag: null, ...extra });

describe('the totals include what subagents spent, and say how much', () => {
  const rows = [
    row({ subtree: SUBTREE }),
    row({ model: 'm/b', status: 'error', op: 'leg', subtree: SUBTREE }),
    row({}),
    row({ subtreeUnknown: true, subtree: { sessions: 1, tokens: null, cost: usd(null) } }), // walked, not priced
  ];

  test('total, per model, per group and wasted', () => {
    const { total, byModel } = aggregateSpend(rows);
    expect(total.amount).toBeCloseTo(0.9, 10);
    expect(total.subtreeCost).toBeCloseTo(0.5, 10);
    expect(total).toMatchObject({ runs: 4, unpricedRows: 0, unattributedSubtreeRows: 1 });
    expect(total.tokens).toEqual(tokens(400, 200)); // tokens stay the runs' own
    expect(byModel.find((m) => m.model === 'm/a').amount).toBeCloseTo(0.55, 10);
    expect(byModel.find((m) => m.model === 'm/a').subtreeCost).toBeCloseTo(0.25, 10);

    const leg = groupRows(rows, 'op').find((g) => g.key === 'leg');
    expect(leg.amount).toBeCloseTo(0.35, 10);
    expect(leg.subtreeCost).toBeCloseTo(0.25, 10);

    const wasted = computeWasted(rows);
    expect(wasted.amount).toBeCloseTo(0.35, 10);
    expect(wasted.subtreeCost).toBeCloseTo(0.25, 10);
    expect(wasted.byStatus.error.amount).toBeCloseTo(0.35, 10);
    expect(wasted.byStatus.error.subtreeCost).toBeCloseTo(0.25, 10);
  });

  test('a run whose own cost is unknown still contributes its measured subtree', () => {
    const { total } = aggregateSpend([row({ cost: usd(null), subtree: SUBTREE })]);
    expect(total).toMatchObject({ amount: 0.25, subtreeCost: 0.25, unpricedRows: 1 });
  });

  test('old rows, with no subtree field, total as before', () => {
    const old = [row({}), row({ cost: usd(0.3) }), row({ subtreeUnknown: true }), row({ cost: usd(null) })];
    const { total } = aggregateSpend(old);
    expect(total.amount).toBeCloseTo(0.5, 10);
    expect(total).toMatchObject({ subtreeCost: 0, unpricedRows: 1, unattributedSubtreeRows: 1 });
  });
});

describe('the CLI and the MCP tool agree', () => {
  let write; let out;
  beforeEach(() => { out = ''; write = jest.spyOn(process.stdout, 'write').mockImplementation((s) => { out += s; return true; }); });
  afterEach(() => { write.mockRestore(); });
  const deps = (dir) => ({ dir, readApiKeyValues: () => ({}) });
  function ledger(rows) {
    const dir = tmp();
    fs.writeFileSync(path.join(dir, SPEND_LEDGER_FILE), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
    return dir;
  }

  test('same totals, groups and wasted; the raw row shows the subtree', async () => {
    const dir = ledger([row({ subtree: SUBTREE }), row({ status: 'error', subtree: SUBTREE }), row({})]);
    await handleSpend({ _: ['spend'], json: true, rows: true, 'group-by': 'op' }, deps(dir));
    const cli = JSON.parse(out);
    const mcp = JSON.parse(buildSpendResult({ rows: true, groupBy: 'op' }, { dir }).content[0].text);
    expect(cli.total.amount).toBeCloseTo(0.8, 10);
    expect(cli.total.subtreeCost).toBeCloseTo(0.5, 10);
    expect(cli.rows[0].subtree).toEqual(SUBTREE);
    for (const k of ['total', 'byModel', 'groups', 'wasted', 'rows']) { expect(mcp[k]).toEqual(cli[k]); }
  });

  test('the table names the subagent share, and only when there is one', async () => {
    await handleSpend({ _: ['spend'] }, deps(ledger([row({ subtree: SUBTREE })])));
    expect(out).toContain('Total: $0.3500 across 1 run(s)\n');
    expect(out).toContain('$0.2500 of the total was spent by subagents (child sessions).\n');
    out = '';
    await handleSpend({ _: ['spend'] }, deps(ledger([row({})])));
    expect(out).not.toContain('subagents');
  });

  test('a model whose only known cost is its subagents\' shows that figure, not "?"', async () => {
    await handleSpend({ _: ['spend'] }, deps(ledger([row({ cost: usd(null), subtree: SUBTREE })])));
    expect(out).toContain('Total: $0.2500 across 1 run(s)\n');
    expect(out).toContain('1 unpriced row(s)');
  });
});
