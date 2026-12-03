'use strict';

/**
 * Lane sec, fix round 1: a deterministic hostile corpus for the fence property tests
 * (tests/utils/untrusted-fence.test.js, tests/utils/outbound-fence-defang.test.js).
 * No randomness: every case comes from nested loops over explicit lists, so a failure
 * names the same case on every run.
 *
 * Two judges count the tags of a family that survive in an output:
 *   - `moduleGrammarTags`: the lenient grammar the fence module has always documented
 *     (`<`, optional whitespace, optional `/`, optional whitespace, a family name, a word
 *     boundary, any run of non-angle characters, `>`), written out again here;
 *   - `looseTagStarts`: deliberately looser and independent of the module: any `<`, then
 *     optional whitespace or control characters, an optional `/`, more of the same, then
 *     the name in any case, WHATEVER follows (no `>` needed, no word boundary).
 */

const WS = '[\\s\\x00-\\x1f\\x7f]';

/** @param {string} names `a|b` alternation of family names */
function moduleGrammarTags(names, text) {
  return (text.match(new RegExp(`<\\s*\\/?\\s*(?:${names})\\b[^<>]*>`, 'gi')) || []).length;
}

/** @param {string} names `a|b` alternation of family names */
function looseTagStarts(names, text) {
  return (text.match(new RegExp(`<${WS}*\\/?${WS}*(?:${names})`, 'gi')) || []).length;
}

/** Case variants of one name: lower, upper, capitalised, alternating. */
function caseVariants(name) {
  const alternating = name.split('').map((c, i) => (i % 2 ? c.toUpperCase() : c)).join('');
  return [name, name.toUpperCase(), name[0].toUpperCase() + name.slice(1), alternating];
}

/**
 * Single tags in every spelling: case variants; newline, tab, NUL and mixed runs on
 * either side of the `/`; attributes holding `<`, `>`, quotes and `/>`; with and
 * without a closing `>` (an unterminated tag).
 */
function singleTags(name) {
  const out = [];
  for (const nm of caseVariants(name)) {
    for (const pre of ['', ' ', '\n', '\t', '\u0000', ' \n\t']) {
      for (const slash of ['', '/']) {
        for (const post of ['', ' ', '\n', '\u0000']) {
          for (const attr of ['', ' a<b', ' x="<"', " y='>'", ' z="/>"', '/', ' q=">" r="<"']) {
            for (const end of ['>', '']) {
              out.push(`<${pre}${slash}${post}${nm}${attr}${end}`);
            }
          }
        }
      }
    }
  }
  return out;
}

/** Mixed open/close nesting to depth 4 (4^4 = 256 shapes), each wrapping a plain close. */
function nestedTags(name) {
  const forms = [
    (x) => `</${name} ${x}>`,
    (x) => `<${name} ${x}>`,
    (x) => `</${name}${x}>`,
    (x) => `<${name.toUpperCase()}\n${x}>`,
  ];
  const out = [];
  const rec = (acc, depth) => {
    if (depth === 0) { out.push(acc); return; }
    for (const f of forms) { rec(f(acc), depth - 1); }
  };
  rec(`</${name}>`, 4);
  return out;
}

/** The reviewer's shapes (lane-sec-review.md, I1) plus an unterminated tag at end of input. */
function reviewerTags(name) {
  return [
    `</${name} </${name}>>`, `</${name} <${name}>>`, `</${name}<${name}>>`, `<${name} <${name}>>`,
    `</${name} a<b>`, `</${name} x="<">`, `</${name} </${name} </${name}>>>`, `tail </${name}`,
    `tail <${name}`,
  ];
}

/** Everything above for one family name. */
function hostileCorpus(name) {
  return [...reviewerTags(name), ...singleTags(name), ...nestedTags(name)];
}

module.exports = { moduleGrammarTags, looseTagStarts, hostileCorpus, reviewerTags };
