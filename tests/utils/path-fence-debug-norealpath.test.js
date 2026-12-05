'use strict';
/**
 * path-fence.js :: isRealpathContained's opt-in diagnostic (AMICUS_DEBUG_FENCE=1) judges its arguments
 * through the resolver, never through Node's realpath: a target may come from a file (fence-resolver.js,
 * contract point 3). Local temp paths only.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { tempRoot } = require('../helpers/temp-root'); // canonical temp roots (8.3 names expanded)
const { isRealpathContained } = require('../../src/utils/path-fence');
const { logger } = require('../../src/utils/logger');

afterEach(() => { jest.restoreAllMocks(); delete process.env.AMICUS_DEBUG_FENCE; });

test('the diagnostic never calls realpath, and still reports an unresolved target', () => {
  const dir = tempRoot('fence-debug-');
  try {
    fs.mkdirSync(path.join(dir, 'sub'));
    const warn = jest.spyOn(logger, 'warn').mockImplementation(() => {});
    const rpn = jest.spyOn(fs.realpathSync, 'native');
    const rp = jest.spyOn(fs, 'realpathSync');
    process.env.AMICUS_DEBUG_FENCE = '1';
    isRealpathContained(dir, [dir, 'sub', '..', 'sub'].join(path.sep));
    expect(rp).not.toHaveBeenCalled();
    expect(rpn).not.toHaveBeenCalled();
    expect(warn.mock.calls.map((c) => c[1].arg)).toEqual(['targetRealPath']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
