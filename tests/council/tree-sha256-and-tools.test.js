// tests/council/tree-sha256-and-tools.test.js
'use strict';

/**
 * #307 step 3a, final wave m4 + m8.
 * - m4: a SHA-256 repository's 64-hex commit id is accepted wherever a 40-hex one is: the coverage read-back
 *   (coverage-tree.js :: sanitizeTree) and the `tree` object of both schemas. Named mutant SHA1ONLY.
 * - m8: a tree run's coverage line names the seats' real tools (a --tools webfetch tree run names webfetch).
 */

const fs = require('fs');
const path = require('path');
const Ajv2020 = require('ajv/dist/2020');
const { sanitizeTree } = require('../../src/council/coverage-tree');
const { buildCoverage, coverageLine } = require('../../src/council/coverage');

const SHA1 = 'a'.repeat(40);
const SHA256 = 'b'.repeat(64);

/** The `tree` sub-schema of a schema file, found by walking it. */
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

describe('m4: a 64-hex commit id', () => {
  test('sanitizeTree keeps a 40- and a 64-hex commit and drops other widths', () => {
    for (const commit of [SHA1, SHA256]) {
      expect(sanitizeTree({ source: 'ref', ref: 'HEAD', commit, files: 1, bytes: 1 })).toEqual({ source: 'ref', ref: 'HEAD', commit, files: 1, bytes: 1 });
    }
    for (const commit of ['a'.repeat(41), 'a'.repeat(63), 'a'.repeat(65), `${'a'.repeat(63)}g`]) {
      expect(sanitizeTree({ source: 'ref', commit, files: 1, bytes: 1 })).toBeNull();
    }
  });

  test.each(['council-run.schema.json', 'council-verdict.schema.json'])('%s accepts both widths and no other', (file) => {
    const t = treeSchema(file);
    expect(t).not.toBeNull();
    const validate = new Ajv2020({ strict: false }).compile(t);
    for (const commit of [SHA1, SHA256]) { expect(validate({ source: 'ref', commit, files: 1, bytes: 1 })).toBe(true); }
    for (const commit of ['a'.repeat(41), 'a'.repeat(63), 'a'.repeat(65)]) { expect(validate({ source: 'ref', commit, files: 1, bytes: 1 })).toBe(false); }
  });
});

describe('m8: the coverage line of a tree run names the seats\' real tools', () => {
  const tree = { dir: '/x', source: 'working-tree', files: 2, bytes: 3, withheld: {}, release: () => {} };
  test('glob, grep, read plus an opted-in webfetch', () => {
    const c = buildCoverage({ briefing: 'abc', seatTools: ['glob', 'grep', 'read', 'webfetch'], seatToolsLocal: true, tree }, null);
    expect(coverageLine(c)).toContain('(working tree, 2 files, 3 bytes) with glob, grep, read, webfetch; briefing 3 bytes');
  });
  test('a tree whose details did not validate names them too', () => {
    const c = buildCoverage({ briefing: 'abc', seatTools: ['glob', 'grep', 'read', 'websearch'], seatToolsLocal: true, tree }, null);
    expect(coverageLine({ ...c, tree: { source: 'nowhere', files: 1, bytes: 1 } }))
      .toContain('seats could read a copy of the repository (details unavailable) with glob, grep, read, websearch;');
  });
});
