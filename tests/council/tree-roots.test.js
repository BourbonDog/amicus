'use strict';

/**
 * #307 step 3b, Task 2: council/tree-roots.js. Named mutant ROOTSFAILOPEN (outsideRoots returns false for an empty
 * list): "an empty list allows nothing" reddens.
 */

const fs = require('fs');
const path = require('path');
const { tempRoot } = require('../helpers/temp-root');
const { parseTreeRoots, outsideRoots, OUTSIDE_ROOTS_REASON, OUTSIDE_ROOTS_REMEDY } = require('../../src/council/tree-roots');

test('parseTreeRoots', () => {
  expect(parseTreeRoots(undefined)).toEqual({ ok: true, roots: null });
  expect(parseTreeRoots(null)).toEqual({ ok: true, roots: null });
  expect(parseTreeRoots('[]')).toEqual({ ok: true, roots: [] });
  const abs = path.resolve(path.join(path.sep, 'some', 'folder'));
  expect(parseTreeRoots(JSON.stringify([abs]))).toEqual({ ok: true, roots: [abs] });
  for (const bad of ['', 'x', '{}', '["rel/path"]', '[1]', '[""]', true, ['a'], 5]) {
    const r = parseTreeRoots(bad);
    expect(r.ok).toBe(false);
    expect(r.message).toContain('--tree-roots');
    expect(r.message).not.toContain('rel/path');
  }
});

describe('outsideRoots', () => {
  let tmp;
  beforeEach(() => {
    tmp = tempRoot('tree-roots-');
    fs.mkdirSync(path.join(tmp, 'a', 'b'), { recursive: true });
    fs.mkdirSync(path.join(tmp, 'c'));
    fs.mkdirSync(path.join(tmp, 'a-two'));
  });
  afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

  test('the top itself and a folder below a root are inside; a parent and a sibling are outside', () => {
    const roots = [path.join(tmp, 'a')];
    expect(outsideRoots(path.join(tmp, 'a'), roots)).toBe(false);
    expect(outsideRoots(path.join(tmp, 'a', 'b'), roots)).toBe(false);
    expect(outsideRoots(tmp, roots)).toBe(true);
    expect(outsideRoots(path.join(tmp, 'c'), roots)).toBe(true);
    expect(outsideRoots(path.join(tmp, 'a-two'), roots)).toBe(true); // a name that merely starts the same is not inside
  });

  test('an empty list allows nothing', () => {
    expect(outsideRoots(path.join(tmp, 'a'), [])).toBe(true);
  });

  test('any one of several roots is enough', () => {
    expect(outsideRoots(path.join(tmp, 'c'), [path.join(tmp, 'a'), path.join(tmp, 'c')])).toBe(false);
  });
});

test('the reason and remedy sentences', () => {
  expect(OUTSIDE_ROOTS_REASON('/x/y')).toBe("the repository's top folder (/x/y) is not inside a folder amicus reads over MCP");
  expect(OUTSIDE_ROOTS_REASON('/x\u001b[31m')).not.toContain('\u001b');
  expect(OUTSIDE_ROOTS_REMEDY).toBe('open that folder in the MCP client or add it to AMICUS_PROJECT_ROOTS');
});
