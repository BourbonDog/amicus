'use strict';

/**
 * Completes a PARTIAL `jest.mock('fs', factory)` with the four functions the path resolver reads
 * (src/utils/fence-resolver.js :: FENCE_FS_KEYS: realpathSync, lstatSync, readlinkSync, readdirSync),
 * taken from the real fs, for each one the factory did not provide. The resolver fails closed on a
 * filesystem it does not recognise (a missing function, a stat without isSymbolicLink), so a test that
 * replaces `fs` and reaches a session dir must give it real answers for these; the paths such tests use
 * are local (their own temp dir, or a fake absolute path that does not exist). Only the mock's setup
 * changes; every function the factory mocks stays mocked. Use it INSIDE the factory:
 *   jest.mock('fs', () => require('./helpers/fs-mock-complete').completeFsMock({ ... }));
 * @param {object} partial the factory's own mock object
 * @returns {object}
 */
function completeFsMock(partial) {
  const real = jest.requireActual('fs');
  const out = { ...partial };
  for (const key of ['realpathSync', 'lstatSync', 'readlinkSync', 'readdirSync']) {
    if (typeof out[key] !== 'function') { out[key] = real[key]; }
  }
  return out;
}

module.exports = { completeFsMock };
