'use strict';

// Council round 1 on PR 387, C5: the hint of a stored key. Named mutant "SHORTSHOWN" (env-raw-store.js :: maskKey).
const { maskKey } = require('../src/utils/env-raw-store');

test.each([
  ['', ''],
  ['abcd', '••••'],
  ['abcdefgh', 'abcd••••'],
  ['abcdefghijkl', 'abcdefgh••••'],
  ['a'.repeat(40), `aaaaaaaa${'•'.repeat(12)}`],
])('the hint of %j is %j: never the whole key', (key, hint) => {
  expect(maskKey(key)).toBe(hint);
});
