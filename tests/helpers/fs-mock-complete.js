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

/**
 * A stand-in for src/utils/run-file-read.js in a test that replaces `fs` with a model whose readFileSync serves
 * fake session paths by name: each read goes to the test's own (mocked) fs.readFileSync, and "if present" is
 * that fs's existsSync, as the readers asked before they went through the helper. The helper itself (link and
 * hard-link refusal, O_NOFOLLOW, the descriptor check) is covered on real trees and a model io in
 * tests/session-file-readers.test.js; a test using this stand-in covers only its own module's logic. Use it as:
 *   jest.mock('../src/utils/run-file-read', () => require('./helpers/fs-mock-complete').readHelperThroughFs());
 * @returns {object}
 */
function readHelperThroughFs() {
  const fs = require('fs'); // the test's mocked fs
  const read = (f, enc = 'utf-8') => (enc === null ? fs.readFileSync(f) : fs.readFileSync(f, enc));
  const ifPresent = (f, enc = 'utf-8') => {
    if (!fs.existsSync(f)) { return null; }
    try { return read(f, enc); } catch (err) { if (err && err.code === 'ENOENT') { return null; } throw err; }
  };
  // readRecordForWrite: as the readers asked before (existsSync, then a read); the helper's refusal is not modelled here.
  return { readSessionFile: read, readRunFile: read, readSessionFileIfPresent: ifPresent, readRecordForWrite: (f) => ifPresent(f), resetReadNotices: () => {} };
}

module.exports = { completeFsMock, readHelperThroughFs };
