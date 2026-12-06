// tests/council/unchecked.test.js
'use strict';
const {
  UNCHECKED_TIER, UNVERIFIABLE, MAX_UNCHECKED_CHARS, normalizeUnchecked,
} = require('../../src/council/unchecked');

describe('unchecked.js names', () => {
  test('the three constants carry the values the rest of the plan relies on', () => {
    expect(UNCHECKED_TIER).toBe('Unchecked');
    expect(UNVERIFIABLE).toBe('unverifiable');
    expect(MAX_UNCHECKED_CHARS).toBe(300);
  });
});

describe('normalizeUnchecked', () => {
  test('a plain sentence comes back as it went in', () => {
    expect(normalizeUnchecked('the callee in x.js was not in the excerpt')).toBe('the callee in x.js was not in the excerpt');
  });
  test('control characters are stripped (ESC included) and whitespace is collapsed and trimmed', () => {
    expect(normalizeUnchecked('  the callee in x.js \u001b[31m ')).toBe('the callee in x.js [31m');
    expect(normalizeUnchecked('a\u0000b\u007fc\u009fd')).toBe('abcd');
    expect(normalizeUnchecked('one\n\ntwo\t\tthree\r\nfour')).toBe('one two three four');
  });
  test('the result is cut to MAX_UNCHECKED_CHARS', () => {
    expect(normalizeUnchecked('x'.repeat(5000))).toHaveLength(MAX_UNCHECKED_CHARS);
    expect(normalizeUnchecked('y'.repeat(MAX_UNCHECKED_CHARS))).toHaveLength(MAX_UNCHECKED_CHARS);
  });
  test.each([
    [true], [false], [5], [null], [undefined], [{}], [['x']], [''], ['   '], ['\u001b\u0000\n'],
  ])('%p is null', (value) => {
    expect(normalizeUnchecked(value)).toBeNull();
  });
});
