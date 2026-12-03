'use strict';
/**
 * council/run-text.js: a council run's own strings with control and bidi characters taken out. An
 * ordinary string comes back as the SAME string (byte-identical output); one holding a control or bidi
 * character goes through utils/text-sanitize.js :: collapseExcerpt with no length cap.
 */
const { runText, sanitizeRunText } = require('../../src/council/run-text');

// eslint-disable-next-line no-control-regex
const CONTROL_OR_BIDI = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\u200e\u200f\u061c]/;

describe('runText', () => {
  test.each([
    ['running'], ['stage1'], ['two  spaces'], ['  leading and trailing  '], ['x'.repeat(500)],
    ['C:\\Users\\me\\proj\\council-a1'], ['ünïcödé 名前 emoji 🙂'], [''],
  ])('returns the ordinary string %p unchanged', (s) => {
    expect(runText(s)).toBe(s);
  });

  test.each([
    ['ESC/CSI', 'a\u001b[2J\u001b[31mb', 'ab'],
    ['OSC-8 hyperlink', 'a\u001b]8;;https://192.0.2.1/\u0007link\u001b]8;;\u0007b', 'alinkb'],
    ['CR LF', 'line1\r\nFAKE: line2', 'line1 FAKE: line2'],
    ['NUL', 'a\u0000b', 'a b'],
    ['tab', 'a\tb', 'a b'],
    ['RIGHT-TO-LEFT OVERRIDE', 'abc\u202etxt.exe', 'abctxt.exe'],
    ['isolates and marks', 'a\u2066b\u2069c\u200ed\u061ce', 'abcde'],
  ])('sanitizes %s', (_label, input, expected) => {
    expect(runText(input)).toBe(expected);
  });

  test('does not cap a long string', () => {
    const long = `${'y'.repeat(400)}\r\n${'z'.repeat(400)}`;
    expect(runText(long)).toBe(`${'y'.repeat(400)} ${'z'.repeat(400)}`);
  });

  test.each([[12345], [null], [undefined], [true], [{ a: '\u001b' }]])('returns the non-string %p as is', (v) => {
    expect(runText(v)).toBe(v);
  });
});

describe('sanitizeRunText', () => {
  test('an ordinary document comes back deep-equal, every string identical', () => {
    const doc = { taskId: 'r1', status: 'running', stages: [{ name: 'stage1', status: 'complete', waveId: 'w1' }],
      legsTotal: 2, usage: { cost: { amount: 0.25 } }, reason: 'X:  two spaces', degrades: [], runDir: 'C:\\p\\council-r1', exitCode: null };
    const out = sanitizeRunText(doc);
    expect(out).toEqual(doc);
    expect(out.stages[0].name).toBe(doc.stages[0].name);
  });

  test('every string at every depth, keys included, loses its control and bidi characters', () => {
    const H = '\u001b[31m\r\n\u202e';
    const out = sanitizeRunText({ [`k${H}`]: `v${H}`, list: [`a${H}`, { deep: { deeper: `d${H}` } }] });
    expect(CONTROL_OR_BIDI.test(JSON.stringify(out).replace(/\\[nrt]/g, ''))).toBe(false);
    expect(JSON.stringify(out)).not.toContain('\\u001b');
    expect(Object.keys(out)).toEqual(['k', 'list']);
  });

  test('a runDir holding such a character becomes null, never a different path', () => {
    expect(sanitizeRunText({ runDir: 'C:\\p\\r\u202eun' })).toEqual({ runDir: null });
    expect(sanitizeRunText({ runDir: 'C:\\p\\run' })).toEqual({ runDir: 'C:\\p\\run' });
  });

  test('a __proto__ key stays an own property and does not change the copy\'s prototype', () => {
    const out = sanitizeRunText(JSON.parse('{"__proto__": {"polluted": "yes"}, "a": "b"}'));
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
    expect(out.polluted).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(out, '__proto__')).toBe(true);
  });

  test('a value deeper than 32 levels becomes null instead of recursing', () => {
    let deep = 'leaf';
    for (let i = 0; i < 40; i++) { deep = [deep]; }
    let node = sanitizeRunText(deep);
    let depth = 0;
    while (Array.isArray(node)) { node = node[0]; depth++; }
    expect(node).toBeNull();
    expect(depth).toBe(32);
  });
});
