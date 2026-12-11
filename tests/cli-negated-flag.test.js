// tests/cli-negated-flag.test.js
'use strict';

/**
 * #307 follow-up: a negated flag (`--no-tree`, `--no-tree-judges`) takes no value or a true word; a false word, any other
 * inline value and a true or false word after a space (the parser marks it in `__spacedValues`, cli.js) are refused,
 * each with its own sentence.
 *
 * Named mutant NEGFALSEACCEPTED (src/cli-negated-flag.js): drop the false-word branch; reddens the false-word rows here.
 */

const { negatedFlag, TRUE_WORD, FALSE_WORD } = require('../src/cli-negated-flag');

const sentences = { bad: 'B', spaced: 'S', falseValue: (v) => `F:${v}` };

describe('negatedFlag', () => {
  test.each([
    [{}, { on: false }],
    [{ x: true }, { on: true }],
    [{ x: 'YES' }, { on: true }],
    [{ x: ['1', 'on'] }, { on: true }],
    [{ x: 'false' }, { on: false, refusal: 'F:false' }],
    [{ x: 'banana' }, { on: false, refusal: 'B' }],
    [{ x: true, __spacedValues: new Set(['x']) }, { on: false, refusal: 'S' }],
    [{ x: ['true', 'no'] }, { on: false, refusal: 'F:no' }],
  ])('%j gives %j', (args, expected) => {
    expect(negatedFlag(args, 'x', sentences)).toEqual(expected);
  });

  test('the words are the ones --tree reads', () => {
    expect(TRUE_WORD.source).toBe('^(true|1|yes|on|y)$');
    expect(FALSE_WORD.source).toBe('^(false|0|no|off|n)$');
  });
});
