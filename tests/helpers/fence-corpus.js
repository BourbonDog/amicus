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
 *   - `looseTagStarts`: INDEPENDENT of the module (fix round 2, re-review R1-M1): it reads
 *     the text the way an aggressive normalizing reader might. It strips every Unicode
 *     control, format, nonspacing or enclosing mark and separator character (Cc, Cf, Mn,
 *     Me, Z: whitespace, zero-width characters, bidi marks, tag characters, variation
 *     selectors), applies NFKC (so full-width and other compatibility forms of `<`, `/`
 *     and letters become ASCII), lower-cases, strips again (lower-casing can add a
 *     combining mark), and only then counts `<`, an optional `/`, and the name, WHATEVER
 *     follows (no `>` needed, no word boundary).
 */

// The judge's OWN strip set, written here and never imported from the module (lane sec final
// round, re-review R2-M1): the five general categories, every Default_Ignorable_Code_Point
// (Hangul fillers, unassigned ignorable ranges), and blank-rendering characters outside both:
// the braille blank U+2800 and, listed again on purpose, the four Hangul fillers.
const IGNORABLE_ALL = /[\p{Cc}\p{Cf}\p{Mn}\p{Me}\p{Z}\p{Default_Ignorable_Code_Point}\u{2800}\u{115f}\u{1160}\u{3164}\u{ffa0}]/gu;

/** @param {string} names `a|b` alternation of family names */
function moduleGrammarTags(names, text) {
  return (text.match(new RegExp(`<\\s*\\/?\\s*(?:${names})\\b[^<>]*>`, 'gi')) || []).length;
}

/** The normalizing reader's view of a text. */
function normalizedView(text) {
  return text.replace(IGNORABLE_ALL, '').normalize('NFKC').toLowerCase().replace(IGNORABLE_ALL, '');
}

/** @param {string} names `a|b` alternation of family names */
function looseTagStarts(names, text) {
  return (normalizedView(text).match(new RegExp(`<\\/?(?:${names})`, 'g')) || []).length;
}

/**
 * Invisible and look-alike characters (re-review R1-M1), one or more per class, written as
 * JS escapes: C0 and C1 controls; format characters (soft hyphen, ALM, Mongolian vowel
 * separator, zero-width space / non-joiner / joiner, LRM, RLO, word joiner, BOM, a tag
 * character); nonspacing marks (combining acute, CGJ, VS16, an ideographic variation
 * selector); an enclosing mark; separators (NBSP, em space, line separator, ideographic space).
 */
const INVISIBLES = [
  '\u0000', '\u0007', '\u001b', '\u007f', '\u0085', '\u009b',
  '\u{ad}', '\u{61c}', '\u{180e}', '\u{200b}', '\u{200c}', '\u{200d}', '\u{200e}', '\u{202e}', '\u{2060}', '\u{feff}', '\u{e0020}',
  '\u{301}', '\u{34f}', '\u{fe0f}', '\u{e0100}',
  '\u{20dd}',
  '\u{a0}', '\u{2003}', '\u{2028}', '\u{3000}',
  // Final round (re-review R2-M1): blank-rendering characters outside the five categories:
  // the Hangul fillers (Lo, default-ignorable), the braille blank (So), and unassigned
  // default-ignorable code points.
  '\u{115f}', '\u{1160}', '\u{3164}', '\u{ffa0}', '\u{2800}', '\u{2065}', '\u{fff0}', '\u{e0080}',
];

/** NFKC look-alikes: `<` (small and full-width), `/` (full-width), and a name's letters. */
const LT_FORMS = ['<', '\u{fe64}', '\u{ff1c}'];
const SLASH_FORMS = ['/', '\u{ff0f}'];
const fullWidth = (s) => s.replace(/[!-~]/g, (c) => String.fromCodePoint(c.codePointAt(0) + 0xfee0));
const mathBold = (s) => s.replace(/[a-z]/g, (c) => String.fromCodePoint(0x1d41a + c.charCodeAt(0) - 97));

/**
 * Every invisible injected at every position of a tag (between `<` and `/`, between `/` and
 * the name, between each pair of the name's letters), in an open and a close; plus every
 * opener and slash look-alike with the name plain, full-width, mathematical bold and upper-case.
 */
function unicodeTags(name) {
  const out = [];
  for (const inv of INVISIBLES) {
    out.push(`<${inv}/${name}>`, `</${inv}${name}>`, `<${inv}${name}>`);
    for (let i = 1; i < name.length; i++) {
      const spread = `${name.slice(0, i)}${inv}${name.slice(i)}`;
      out.push(`</${spread}>`, `<${spread} x="1">`);
    }
    out.push(`<${inv}/${inv}${name.split('').join(inv)}${inv}>`);
  }
  for (const lt of LT_FORMS) {
    for (const slash of [...SLASH_FORMS, '']) {
      for (const nm of [name, fullWidth(name), mathBold(name), name.toUpperCase()]) {
        out.push(`${lt}${slash}${nm}>`, `${lt}${slash}${nm}`);
      }
    }
  }
  return out;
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
  return [...reviewerTags(name), ...singleTags(name), ...nestedTags(name), ...unicodeTags(name)];
}

module.exports = {
  moduleGrammarTags, looseTagStarts, normalizedView, hostileCorpus, reviewerTags, unicodeTags, INVISIBLES,
};
