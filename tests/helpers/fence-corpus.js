'use strict';

/**
 * Lane sec: a deterministic hostile corpus for the fence property tests
 * (tests/utils/untrusted-fence.test.js, tests/utils/outbound-fence-defang.test.js).
 * No randomness: every case comes from nested loops over explicit lists, so a failure
 * names the same case on every run.
 *
 * Two judges count the tags of a family that survive in an output:
 *   - `moduleGrammarTags`: the lenient grammar the fence module has always documented
 *     (`<`, optional whitespace, optional `/`, optional whitespace, a family name, a word
 *     boundary, any run of non-angle characters, `>`), written out again here;
 *   - `looseTagStarts` (judge round, review FP-1): built by a DIFFERENT PRINCIPLE from the
 *     module, so it cannot copy the module's definition. It applies NFKC and lower-cases,
 *     then DELETES every character that is not `<`, `/`, or a character of the family's own
 *     names (their letters and `_`), and finds `<` + optional `/` + a name in what is left.
 *     It uses no Unicode category list, and it is far stricter than any real reader: a
 *     digit, a punctuation mark or a letter of another script between `<` and the name is
 *     deleted too. Each such finding is then decided by the explicit EXEMPTION table below:
 *     a finding is LIVE unless something the judge deleted on its way renders as a visible
 *     glyph, in which case a reader sees no tag there.
 */

/**
 * THE EXEMPTION TABLE: the Unicode general categories whose characters render as a visible
 * glyph, so a reader who meets one between `<` and a house name sees something other than a
 * tag. Every other category (Cc, Cf, Mn, Me, Zs, Zl, Zp, Co, Cn) is NOT exempt: the fence
 * must escape a tag that one of them sits inside. Two named exceptions are never exempt
 * whatever their category, because they render blank: every Default_Ignorable_Code_Point
 * (the Hangul fillers are Lo) and the braille blank U+2800 (So).
 */
const EXEMPT_CATEGORIES = {
  Lu: 'an upper-case letter of another script or outside the name renders a visible glyph',
  Ll: 'a lower-case letter outside the name renders a visible glyph',
  Lt: 'a title-case digraph renders a visible glyph',
  Lm: 'a modifier letter renders a visible glyph',
  Lo: 'a letter of another script renders a visible glyph',
  Mc: 'a spacing mark takes its own visible width',
  Nd: 'a digit renders a visible glyph',
  Nl: 'a letter-number renders a visible glyph',
  No: 'a superscript, fraction or other number renders a visible glyph',
  Pc: 'connector punctuation renders a visible glyph',
  Pd: 'a dash renders a visible glyph',
  Ps: 'an opening bracket renders a visible glyph',
  Pe: 'a closing bracket renders a visible glyph',
  Pi: 'an opening quote renders a visible glyph',
  Pf: 'a closing quote renders a visible glyph',
  Po: 'other punctuation renders a visible glyph',
  Sm: 'a math symbol renders a visible glyph',
  Sc: 'a currency symbol renders a visible glyph',
  Sk: 'a modifier symbol renders a visible glyph',
  So: 'an other symbol renders a visible glyph',
  Cs: 'a lone surrogate cannot survive UTF-8 encoding: it becomes U+FFFD, a visible replacement glyph',
};
const NEVER_EXEMPT = (ch) => ch === String.fromCodePoint(0x2800) || /\p{Default_Ignorable_Code_Point}/u.test(ch);

/**
 * ACCEPTED RESIDUALS: cases the fence knowingly leaves unescaped although a reader might see a
 * house tag, named here beside the exemption table so the decision is explicit and reviewable.
 * Each is pinned by a test that asserts the CURRENT behaviour.
 */
const ACCEPTED_RESIDUALS = {
  homoglyphName: 'homoglyph-substituted name: not folded; a confusables fold for the name\'s characters is a recorded follow-up',
};
const CATEGORY_TESTS = Object.keys(EXEMPT_CATEGORIES).map((gc) => [gc, new RegExp(`^\\p{gc=${gc}}$`, 'u')]);

/** The exemption table's verdict for one character (from the judge's NFKC'd text). */
function exemptCategory(ch) {
  if (NEVER_EXEMPT(ch)) { return null; }
  const hit = CATEGORY_TESTS.find(([, re]) => re.test(ch));
  return hit ? hit[0] : null;
}

/** @param {string} names `a|b` alternation of family names */
function moduleGrammarTags(names, text) {
  return (text.match(new RegExp(`<\\s*\\/?\\s*(?:${names})\\b[^<>]*>`, 'gi')) || []).length;
}

/**
 * Every `<` + optional `/` + family name the strict judge finds, with the characters it
 * deleted on the way. NFKC, lower-case, then only `<`, `/` and the names' own characters count.
 * @param {string} names `a|b` alternation of family names
 * @returns {{name: string, deleted: string[]}[]}
 */
function judgeFindings(names, text) {
  const list = names.split('|');
  const kept = new Set(['<', '/', ...list.join('')]);
  const chars = [...text.normalize('NFKC').toLowerCase()];
  const found = [];
  for (let i = 0; i < chars.length; i++) {
    if (chars[i] !== '<') { continue; }
    for (const name of list) {
      const deleted = [];
      let k = 0;
      let slash = false;
      for (let j = i + 1; j < chars.length && k < name.length; j++) {
        const c = chars[j];
        if (!kept.has(c)) { deleted.push(c); continue; }
        if (k === 0 && !slash && c === '/') { slash = true; continue; }
        if (c !== name[k]) { break; }
        k++;
      }
      if (k === name.length) { found.push({ name, deleted }); break; }
    }
  }
  return found;
}

/** A finding is live unless a character the judge deleted renders visibly (the table). */
const isLive = (finding) => finding.deleted.every((ch) => exemptCategory(ch) === null);

/** @param {string} names `a|b` alternation of family names */
function looseTagStarts(names, text) {
  return judgeFindings(names, text).filter(isLive).length;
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
  // Judge round (review FP-1): a spacing mark (Mc, exempt: visible), a private-use and an
  // unassigned code point (Co, Cn: escaped).
  '\u{903}', '\u{e000}', '\u{378}',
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
  moduleGrammarTags, looseTagStarts, judgeFindings, exemptCategory, EXEMPT_CATEGORIES, ACCEPTED_RESIDUALS, hostileCorpus,
  reviewerTags, unicodeTags, INVISIBLES,
};
