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
    expect(normalizeUnchecked('  the callee in x.js \u001b[31m ')).toBe('the callee in x.js');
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

// #307 B3: the reader helpers.
describe('reader helpers', () => {
  const u = require('../../src/council/unchecked');
  test('basisText: a/d/n exactly, /u only from 1', () => {
    expect(u.basisText({ a: 1, d: 0, n: 1 })).toBe('a1/d0/n1');
    expect(u.basisText({ a: 1, d: 0, n: 1, u: 0 })).toBe('a1/d0/n1');
    expect(u.basisText({ a: 1, d: 0, n: 1, u: 2 })).toBe('a1/d0/n1/u2');
  });
  test('uncheckedCount ignores absent, zero, negative and non-numeric counts', () => {
    expect([undefined, {}, { Unchecked: 0 }, { Unchecked: -1 }, { Unchecked: '2' }, { Unchecked: NaN }].map(u.uncheckedCount)).toEqual([0, 0, 0, 0, 0, 0]);
    expect(u.uncheckedCount({ Unchecked: 3 })).toBe(3);
  });
  test('uncheckedLine re-normalizes; uncheckedField is {} for a non-sentence', () => {
    expect(u.uncheckedLine({ unchecked: 'a\nb' })).toBe('Could not check: a b');
    expect(u.uncheckedLine({})).toBeNull();
    expect(u.uncheckedField({ unchecked: 5 })).toEqual({});
    expect(u.uncheckedField({ unchecked: ' x ' })).toEqual({ unchecked: 'x' });
  });
  test('hasUnverifiableVote reads the model cells', () => {
    expect(u.hasUnverifiableVote([{ byJudge: { gpt: 'agree' } }])).toBe(false);
    expect(u.hasUnverifiableVote([{ byJudge: { gpt: 'agree' } }, { byJudge: { gpt: 'unverifiable' } }])).toBe(true);
    expect(u.hasUnverifiableVote(undefined)).toBe(false);
  });
});
