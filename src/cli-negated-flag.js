/**
 * @module cli-negated-flag
 * A negated boolean flag (`--no-tree`, `--no-tree-judges`) that parseArgs hands over with its inline value
 * (cli.js INLINE_VALUE_BOOLEANS): bare or a true word is the flag; a false word is refused (a negated flag turned
 * off by a value reads as a double negative, so the caller names the positive flag instead); any other inline value,
 * and a true or false word written after a space, is refused too (any other word after a space is not the flag's: it
 * stays a stray word). The words are the ones `--tree` reads (cli-council-run-tree.js).
 */

'use strict';

const TRUE_WORD = /^(true|1|yes|on|y)$/i;
const FALSE_WORD = /^(false|0|no|off|n)$/i;

/**
 * @param {object} args parsed arguments (a plain object with no `__spacedValues` is read as having none)
 * @param {string} key the flag's name without the dashes
 * @param {{bad: string, spaced: string, falseValue: (value: string) => string}} sentences the flag's own refusals
 * @returns {{on: boolean, refusal?: string}}
 */
function negatedFlag(args, key, sentences) {
  const raw = args[key];
  if (raw === undefined || raw === null || raw === false) { return { on: false }; }
  const s = args.__spacedValues;
  if (s && typeof s.has === 'function' && s.has(key)) { return { on: false, refusal: sentences.spaced }; }
  const values = [].concat(raw);
  const isTrue = (v) => v === true || (typeof v === 'string' && TRUE_WORD.test(v));
  const isFalse = (v) => typeof v === 'string' && FALSE_WORD.test(v);
  if (values.some((v) => !isTrue(v) && !isFalse(v))) { return { on: false, refusal: sentences.bad }; }
  const falseWord = values.find(isFalse);
  // Named mutant "NEGFALSEACCEPTED": delete the next line (a false word reads as on); reddens tests/cli-negated-flag.test.js "{"x":"false"} gives {"on":false,"refusal":"F:false"}" and tests/cli-council-run-judges.test.js "a false word on a negated flag is refused and runCouncil never runs".
  if (falseWord !== undefined) { return { on: false, refusal: sentences.falseValue(falseWord) }; }
  return { on: true };
}

module.exports = { negatedFlag, TRUE_WORD, FALSE_WORD };
