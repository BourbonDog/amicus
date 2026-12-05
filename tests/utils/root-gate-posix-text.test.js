'use strict';
/**
 * isInsideByText (src/utils/root-gate.js) on POSIX: `path` is POSIX path here on every host, so the POSIX
 * rule runs on Windows too. A `..\` climb is only a file name to POSIX path functions; the text rule still
 * refuses it, as Windows does.
 */
jest.mock('path', () => jest.requireActual('path').posix);

const { isInsideByText } = require('../../src/utils/root-gate');

test('POSIX path functions read a backslash climb as a name inside the folder (the condition under test)', () => {
  const p = require('path');
  expect(p.relative('/proj', p.resolve('/proj', '..\\..\\x'))).toBe('..\\..\\x');
});

test.each([['..\\..\\192.0.2.6\\x'], ['a\\..\\..\\x'], ['..'], ['../x'], ['a/../../x']])('POSIX: %p is refused by its text', (rel) => {
  expect(isInsideByText('/proj', rel)).toBe(false);
});

test.each([['src/a.js'], ['src/../src/a.js'], ['a\\b.js'], ['..name'], ['dir/..name']])('POSIX: %p stays inside', (rel) => {
  expect(isInsideByText('/proj', rel)).toBe(true);
});
