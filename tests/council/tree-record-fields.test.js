// tests/council/tree-record-fields.test.js
'use strict';

/**
 * #307 step 3a, council round 1: the two fields the tree record gained.
 * - C2 `missing`: committed files of a ref copy whose content the clone does not have (a partial clone). Emitted
 *   only when non-zero, by seat-dir.js :: treeRecord; kept by coverage-tree.js :: sanitizeTree; named on the
 *   coverage line; accepted by both schemas.
 */

const fs = require('fs');
const path = require('path');
const Ajv2020 = require('ajv/dist/2020');
const { sanitizeTree } = require('../../src/council/coverage-tree');
const { buildCoverage, coverageLine } = require('../../src/council/coverage');
const { treeRecord } = require('../../src/council/seat-dir');

function treeSchema(file) {
  const doc = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'schemas', file), 'utf8'));
  let found = null;
  const walk = (o) => {
    if (!o || typeof o !== 'object' || found) { return; }
    if (o.tree && o.tree.properties && o.tree.properties.commit) { found = o.tree; return; }
    Object.values(o).forEach(walk);
  };
  walk(doc);
  return found;
}

const C = 'c'.repeat(40);

describe('C2: missing', () => {
  const refTree = (missing) => ({ dir: '/x', source: 'ref', ref: 'HEAD', commit: C, files: 2, bytes: 3, withheld: { missing }, release: () => {} });

  test('treeRecord carries a non-zero missing count and nothing for zero or none', () => {
    expect(treeRecord(refTree(2))).toEqual({ source: 'ref', ref: 'HEAD', commit: C, files: 2, bytes: 3, missing: 2 });
    expect(treeRecord(refTree(0))).not.toHaveProperty('missing');
    expect(treeRecord({ ...refTree(0), withheld: {} })).not.toHaveProperty('missing');
  });

  test('sanitizeTree keeps a positive count and drops a record with a bad one', () => {
    expect(sanitizeTree({ source: 'ref', commit: C, files: 1, bytes: 1, missing: 3 })).toEqual({ source: 'ref', commit: C, files: 1, bytes: 1, missing: 3 });
    for (const missing of [0, -1, 1.5, '2', null]) {
      expect(sanitizeTree({ source: 'ref', commit: C, files: 1, bytes: 1, missing })).toBeNull();
    }
  });

  test('the coverage line names the missing files', () => {
    const c = buildCoverage({ briefing: 'abc', seatTools: ['glob', 'grep', 'read'], seatToolsLocal: true, tree: refTree(2) }, null);
    expect(c.tree.missing).toBe(2);
    expect(coverageLine(c)).toContain('(ref HEAD, 2 files, 3 bytes, 2 missing from the clone) with glob, grep, read;');
  });

  test.each(['council-run.schema.json', 'council-verdict.schema.json'])('%s accepts missing >= 1 only', (file) => {
    const validate = new Ajv2020({ strict: false }).compile(treeSchema(file));
    expect(validate({ source: 'ref', commit: C, files: 1, bytes: 1, missing: 1 })).toBe(true);
    expect(validate({ source: 'ref', commit: C, files: 1, bytes: 1, missing: 0 })).toBe(false);
  });
});

/** Every `tree` schema in the file (run.json has two: the top-level record and coverage.tree). */
function treeSchemas(file) {
  const doc = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'schemas', file), 'utf8'));
  const found = [];
  const walk = (o) => {
    if (!o || typeof o !== 'object') { return; }
    if (o.tree && o.tree.properties && o.tree.properties.commit) { found.push(o.tree); }
    Object.values(o).forEach(walk);
  };
  walk(doc);
  return found;
}

// Council round 1 D4 on PR 326: files left out as not regular files (withheld['not-a-file']) are recorded as notRegular.
// Named mutants: NOTREGULARUNRECORDED (seat-dir.js :: treeRecord), NOTREGULARDROPPED (coverage-tree.js :: sanitizeTree).
describe('D4: notRegular', () => {
  const wt = (n) => ({ dir: '/x', source: 'working-tree', scope: 'tracked', files: 2, bytes: 3, withheld: { 'not-a-file': n }, release: () => {} });

  test('treeRecord carries a non-zero count and nothing for zero or none', () => {
    expect(treeRecord(wt(1))).toEqual({ source: 'working-tree', scope: 'tracked', files: 2, bytes: 3, notRegular: 1 });
    expect(treeRecord(wt(0))).not.toHaveProperty('notRegular');
    expect(treeRecord({ ...wt(0), withheld: {} })).not.toHaveProperty('notRegular');
  });

  test('sanitizeTree keeps a positive count and drops a record with a bad one', () => {
    const t = { source: 'working-tree', files: 1, bytes: 1 };
    expect(sanitizeTree({ ...t, notRegular: 2 })).toEqual({ ...t, notRegular: 2 });
    for (const notRegular of [0, -1, 1.5, '2', null]) { expect(sanitizeTree({ ...t, notRegular })).toBeNull(); }
  });

  test('the coverage record survives a read-back with and without it; the coverage line is unchanged', () => {
    const { sanitizeCoverage } = require('../../src/council/coverage');
    const opts = (n) => ({ briefing: 'abc', seatTools: ['glob', 'grep', 'read'], seatToolsLocal: true, tree: wt(n) });
    const withIt = buildCoverage(opts(1), null);
    const without = buildCoverage(opts(0), null);
    expect(withIt.tree.notRegular).toBe(1);
    expect(without.tree).not.toHaveProperty('notRegular');
    expect(sanitizeCoverage(JSON.parse(JSON.stringify(withIt))).tree).toEqual(withIt.tree);
    expect(sanitizeCoverage(JSON.parse(JSON.stringify(without))).tree).toEqual(without.tree);
    expect(coverageLine(withIt)).toBe(coverageLine(without));
  });

  test.each(['council-run.schema.json', 'council-verdict.schema.json'])('%s accepts notRegular >= 1 only, in every tree record', (file) => {
    const schemas = treeSchemas(file);
    expect(schemas.length).toBe(file === 'council-run.schema.json' ? 2 : 1);
    for (const s of schemas) {
      const validate = new Ajv2020({ strict: false }).compile(s);
      expect(validate({ source: 'working-tree', files: 1, bytes: 1, notRegular: 1 })).toBe(true);
      expect(validate({ source: 'working-tree', files: 1, bytes: 1, notRegular: 0 })).toBe(false);
    }
  });
});
