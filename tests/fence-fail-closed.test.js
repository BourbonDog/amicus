'use strict';
/**
 * Fail closed (src/utils/fence-resolver.js): a filesystem the resolver does not recognise is a refusal,
 * never "nothing to check". This file replaces `fs` WITHOUT lstatSync and readdirSync, as about twenty
 * test files once did (they now complete their mocks with tests/helpers/fs-mock-complete.js): the
 * sessions path is refused instead of passed unexamined. The paths are fake local ones.
 */
jest.mock('fs', () => ({ ...jest.requireActual('fs'), lstatSync: undefined, readdirSync: undefined }));
const { getSessionDir, sessionsPathRefusal } = require('../src/session-manager');

test('with no lstat or listing to look with, the sessions path is refused, not passed', () => {
  expect(sessionsPathRefusal('/fail-closed/proj', 'abc')).toMatch(/which amicus does not follow/);
  expect(() => getSessionDir('/fail-closed/proj', 'abc')).toThrow(/which amicus does not follow/);
});
