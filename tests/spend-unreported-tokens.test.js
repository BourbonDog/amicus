// tests/spend-unreported-tokens.test.js
'use strict';

/**
 * Lane sp5 fix round 1 (owner decision 2026-12-03): `amicus spend` buckets say WHEN no row
 * reported a token count. A bucket is "reported" iff at least one of its rows has a positive
 * count; old rows that stored the engine's all-zero placeholder count as not reported. An
 * unreported bucket prints a dash in the human table and carries `tokens: null` in the JSON and
 * in the MCP `amicus_spend` doc; a bucket with reported rows sums them exactly as before.
 *
 * Named mutants, one exact edit each, MEASURED red sets (files run: this one, cli-handlers-spend,
 * cli-handlers-spend-query, spend-unknown-rows, mcp-spend, schemas-live; all others stay green):
 *  - BUCKETSEEDBYMODEL (cli-handlers-spend.js :: aggregateSpend):
 *    `byModelMap.set(model, { model, amount: 0, tokens: null,` -> `tokens: { input: 0, output: 0,
 *    reasoning: 0, cacheRead: 0, cacheWrite: 0 },`. Red: 'byModel: reported bucket sums its
 *    reported rows...', 'human table: a dash for the unreported bucket...', '--json carries tokens:
 *    null on the unreported bucket', 'MCP amicus_spend carries the same null buckets...'.
 *  - BUCKETSEEDTOTAL (cli-handlers-spend.js :: aggregateSpend): `const total = { amount: 0, tokens:
 *    null,` -> zero object. Red: 'total is null only when no row anywhere reported', 'MCP
 *    amicus_spend carries the same null buckets...', and tests/schemas-live.test.js 'buckets accept
 *    tokens: null or an object, and nothing else'.
 *  - BUCKETSEEDGROUPS (spend-query.js :: groupRows): `map.set(key, { key, amount: 0, tokens: null,`
 *    -> zero object. Red: 'groups: same rule per group', '--json carries tokens: null...', 'MCP
 *    amicus_spend carries the same null buckets...'.
 *  - BUCKETSEEDWASTED (spend-query.js :: computeWasted): `const out = { amount: 0, tokens: null,` ->
 *    zero object. Red: 'wasted: null when no failed row reported, summed otherwise', 'MCP
 *    amicus_spend carries the same null buckets...'.
 *  - BUCKETRENDERCELL (cli-handlers-spend.js :: renderHuman): the cell
 *    `m.tokens ? `${m.tokens.input}/${m.tokens.output}` : '—'` -> prints counts for a null bucket.
 *    Red: 'human table: a dash for the unreported bucket, numbers for the reported one...'.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { handleSpend, aggregateSpend } = require('../src/cli-handlers-spend');
const { groupRows, computeWasted } = require('../src/spend-query');
const { SPEND_LEDGER_FILE, SPEND_LEDGER_SCHEMA_VERSION } = require('../src/utils/spend-ledger');

const REAL = { input: 10, output: 3, reasoning: 0, cacheRead: 0, cacheWrite: 0 };
const ZEROS = { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 };
const UNKNOWN = { amount: null, currency: 'USD', source: 'unknown' };
const row = (model, tokens, extra = {}) => ({
  schemaVersion: SPEND_LEDGER_SCHEMA_VERSION, ts: '2026-12-01T00:00:00.000Z', taskId: 't', waveId: null,
  model, mode: 'headless', status: 'complete', tokens, cost: UNKNOWN, ...extra,
});

describe('aggregateSpend / groupRows / computeWasted: a bucket with no reporting row has tokens null', () => {
  const rows = [
    row('m/a', REAL, { cost: { amount: 0.002, currency: 'USD', source: 'reported' } }),
    row('m/a', null), row('m/a', ZEROS),
    row('m/b', null), row('m/b', ZEROS),
    row('m/c', REAL, { status: 'error' }), row('m/d', ZEROS, { status: 'error' }),
  ];

  test('byModel: reported bucket sums its reported rows; placeholder and null rows add nothing', () => {
    const { byModel } = aggregateSpend(rows);
    expect(byModel.find((m) => m.model === 'm/a').tokens).toEqual(REAL);
    expect(byModel.find((m) => m.model === 'm/b').tokens).toBeNull();
  });

  test('total is null only when no row anywhere reported', () => {
    expect(aggregateSpend(rows).total.tokens).toEqual({ ...REAL, input: 20, output: 6 });
    expect(aggregateSpend([row('m/b', null), row('m/b', ZEROS)]).total.tokens).toBeNull();
    expect(aggregateSpend([]).total.tokens).toBeNull();
  });

  test('groups: same rule per group', () => {
    const g = groupRows(rows, 'model');
    expect(g.find((x) => x.key === 'm/a').tokens).toEqual(REAL);
    expect(g.find((x) => x.key === 'm/b').tokens).toBeNull();
  });

  test('wasted: null when no failed row reported, summed otherwise', () => {
    expect(computeWasted(rows).tokens).toEqual(REAL);
    expect(computeWasted([row('m/d', ZEROS, { status: 'error' }), row('m/b', null, { status: 'error' })]).tokens).toBeNull();
    expect(computeWasted([row('m/b', null)]).tokens).toBeNull();
  });
});

describe('amicus spend output', () => {
  let dir;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spend-unrep-')); });
  const run = async (args, rows) => {
    fs.writeFileSync(path.join(dir, SPEND_LEDGER_FILE), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
    const out = []; const orig = process.stdout.write;
    process.stdout.write = (s) => { out.push(s); return true; };
    try { await handleSpend({ _: ['spend'], ...args }, { dir, readApiKeyValues: () => ({}), now: () => Date.now() }); }
    finally { process.stdout.write = orig; }
    return out.join('');
  };
  const rows = [
    row('m/a', REAL, { cost: { amount: 0.002, currency: 'USD', source: 'reported' } }),
    row('m/a', null), row('m/b', null), row('m/b', ZEROS),
  ];

  test('human table: a dash for the unreported bucket, numbers for the reported one, cost cells unchanged', async () => {
    const out = await run({}, rows);
    const a = out.split('\n').find((l) => l.startsWith('m/a'));
    const b = out.split('\n').find((l) => l.startsWith('m/b'));
    expect(a).toMatch(/\b10\/3\b/);
    expect(b).toContain('—');
    expect(b).not.toMatch(/0\/0/);
    expect(b).toMatch(/\s\?\s/); // the cost cell for an unpriced bucket keeps its existing `?`
    expect(out).not.toMatch(/null|NaN|undefined/);
    // column alignment: both token cells end at the same column
    expect(a.indexOf('10/3') + 4).toBe(b.indexOf('—') + 1);
  });

  test('--json carries tokens: null on the unreported bucket', async () => {
    const doc = JSON.parse(await run({ json: true }, rows));
    expect(doc.byModel.find((m) => m.model === 'm/b').tokens).toBeNull();
    expect(doc.byModel.find((m) => m.model === 'm/a').tokens).toEqual(REAL);
    expect(doc.groups.find((g) => g.key === 'm/b').tokens).toBeNull();
  });
});

describe('MCP amicus_spend carries the same null buckets', () => {
  test('byModel, groups, total and wasted tokens are null when no row reported', () => {
    const { buildSpendResult } = require('../src/mcp-spend');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spend-unrep-mcp-'));
    const rows = [row('m/b', null), row('m/b', ZEROS, { status: 'error' })];
    fs.writeFileSync(path.join(dir, SPEND_LEDGER_FILE), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
    const doc = JSON.parse(buildSpendResult({}, { dir }).content[0].text);
    expect(doc.total.tokens).toBeNull();
    expect(doc.byModel[0].tokens).toBeNull();
    expect(doc.groups[0].tokens).toBeNull();
    expect(doc.wasted.tokens).toBeNull();
  });
});
