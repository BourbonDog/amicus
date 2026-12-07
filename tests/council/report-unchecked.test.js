// tests/council/report-unchecked.test.js
'use strict';
// #307 B3: the Unchecked tier, the `u` vote count, the `unverifiable` vote and a
// finding's `unchecked` text in both report formats. RED-at-HEAD: every test in
// "a three-finding verdict". GREEN-at-HEAD (preservation): "no Unchecked finding",
// guarded by the named mutant UNCHECKEDROWALWAYS in src/council/report-md.js and
// report-html.js, and by the existing snapshots and exact-string pins, which
// are unedited.
const { tally } = require('../../src/council/tally');
const { buildVerdict } = require('../../src/council/verdict');
const { buildReport, toModel, TIER_ORDER, SYMBOL } = require('../../src/council/report');
const { uncheckedInput, MARK } = require('./fixtures/unchecked-input');
const avInput = require('./fixtures/av-receiver-input');

const verdict = () => buildVerdict(tally(uncheckedInput()), []);
const md = (v) => buildReport({ verdict: v }, { format: 'md' });
const html = (v) => buildReport({ verdict: v }, { format: 'html' });

describe('the vocabulary', () => {
  test('TIER_ORDER places Unchecked between Contested and Confirmed; the vote has a symbol', () => {
    expect(TIER_ORDER).toEqual(['Disputed', 'Contested', 'Unchecked', 'Confirmed', 'Singleton']);
    expect(SYMBOL.unverifiable).toBe('?');
  });
});

describe('a three-finding verdict (Confirmed, Unchecked by vote, Unchecked by mark)', () => {
  test('the model carries unchecked on the marked finding only, and basis.u on the voted one', () => {
    const m = toModel(verdict());
    const byId = Object.fromEntries(m.findings.map(f => [f.id, f]));
    expect(byId.U2.unchecked).toBe(MARK);
    expect('unchecked' in byId.C1).toBe(false);
    expect('unchecked' in byId.U1).toBe(false);
    expect(byId.U1.basis).toEqual({ a: 0, d: 0, n: 0, u: 2 });
  });

  test('markdown: tier row, section, basis, the mark on its own line, the ? cells and the legend', () => {
    const out = md(verdict());
    expect(out).toContain('| Contested | 0 |\n| Unchecked | 2 |\n| Confirmed | 1 |');
    expect(out).toContain('### Unchecked\n- **U1** (minor, raiser gemini) — a0/d0/n0/u2\n- **U2** (nit, raiser gemini) — a2/d0/n0\n  Could not check: `' + MARK + '`\n');
    expect(out).toContain('| U1 | minor | gemini |  * | ? | ? | Unchecked |  |');
    expect(out).toContain('– neutral · ? unverifiable ·');
    expect(out.indexOf('### Unchecked')).toBeLessThan(out.indexOf('### Confirmed'));
  });

  test('markdown report matches its snapshot', () => {
    expect(md(verdict())).toMatchSnapshot();
  });

  test('html: tier row, unchecked colour, escaped mark, ? legend', () => {
    const out = html(verdict());
    expect(out).toContain('<tr><td>Unchecked</td><td>2</td></tr>');
    expect(out).toContain('background:var(--tier-unchecked)');
    expect(out).toContain('color:var(--tier-unchecked-ink)');
    expect(out).toContain('Could not check: the caller in &lt;b&gt;x.js&lt;/b&gt; was not shown');
    expect(out).not.toContain('<b>x.js</b>');
    expect(out).toContain('? unverifiable');
  });

  test('html tokens: the Unchecked pair is declared beside the other four', () => {
    const out = html(verdict());
    expect(out).toContain('--tier-unchecked: #f3f2ee');
    expect(out).toContain('--tier-unchecked-ink: #44403c');
  });

  test('a hand-written mark with a newline and a fence cannot forge markdown structure', () => {
    const v = verdict();
    v.findings.find(f => f.id === 'U2').unchecked = 'ok\n```\n## Forged heading';
    const out = md(v);
    expect(out).toContain("  Could not check: `ok ''' ## Forged heading`\n");
    expect(out).not.toContain('\n## Forged heading');
  });
});

describe('no Unchecked finding: nothing about the tier appears', () => {
  const v = buildVerdict(tally(avInput), []);
  test('no Unchecked row, section, legend entry or Could-not-check line in either format', () => {
    for (const out of [md(v), html(v)]) {
      expect(out).not.toContain('Unchecked');
      expect(out).not.toContain('unverifiable');
      expect(out).not.toContain('Could not check');
    }
  });
  test('the HTML body names no Unchecked tier colour (the inlined token file still declares the pair)', () => {
    const body = html(v).split('</style>')[1];
    expect(body).not.toContain('tier-unchecked');
    expect(html(v)).toContain('--tier-unchecked: #f3f2ee');
  });
  test('the basis text is exactly a/d/n with no u', () => {
    expect(md(v)).toMatch(/— a\d+\/d\d+\/n\d+(?!\/u)/);
    expect(md(v)).not.toMatch(/\/u\d/);
  });
  test('the model has no unchecked key on any finding', () => {
    expect(toModel(v).findings.some(f => 'unchecked' in f)).toBe(false);
  });
  test('a tierCounts of Unchecked: 0 renders no row (the count must be at least 1)', () => {
    const w = { ...v, tierCounts: { ...v.tierCounts, Unchecked: 0 } };
    expect(md(w)).not.toContain('Unchecked');
    expect(html(w)).not.toContain('Unchecked');
  });
});

describe('one predicate for the row and the section: a count OR an Unchecked finding', () => {
  // RED-at-HEAD: the row was keyed on tierCounts alone, the section on the findings.
  const handWritten = () => {
    const v = verdict();
    const { Unchecked, ...rest } = v.tierCounts; // eslint-disable-line no-unused-vars
    return { ...v, tierCounts: rest, findings: v.findings.filter(f => f.id !== 'U1') };
  };
  test('markdown: no count, one Unchecked finding: the row prints 1 and the section renders', () => {
    const out = md(handWritten());
    expect(out).toContain('| Unchecked | 1 |');
    expect(out).toContain('### Unchecked');
  });
  test('html: no count, one Unchecked finding: the row prints 1', () => {
    expect(html(handWritten())).toContain('<tr><td>Unchecked</td><td>1</td></tr>');
  });
  test('a declared count still wins over the finding count', () => {
    expect(md(verdict())).toContain('| Unchecked | 2 |');
  });
});

// Owner ruling 2026-12-06: a mark two peers lifted keeps its note, under a label that says it is the raiser's, about the time it wrote it.
// RED at HEAD: the note read "Could not check:" under every tier.
describe('a lifted mark (meta.judgeMaterial, two agreeing peers)', () => {
  const lifted = () => {
    const input = uncheckedInput();
    input.meta.judgeMaterial = true;
    return buildVerdict(tally(input), []);
  };
  const NOTE = "Raiser's note (could not check at the time): ";

  test('the finding is Confirmed, keeps its string in verdict.json, and the markdown prints the raiser-note label', () => {
    const v = lifted();
    const u2 = v.findings.find(f => f.id === 'U2');
    expect(u2.tier).toBe('Confirmed');
    expect(u2.unchecked).toBe(MARK);
    const out = md(v);
    expect(out).toContain('### Confirmed\n- **C1** (major, raiser gemini) — a2/d0/n0\n- **U2** (nit, raiser gemini) — a2/d0/n0\n  ' + NOTE + '`' + MARK + '`\n');
    expect(out).not.toContain('Could not check: `' + MARK);
  });

  test('html escapes the note under the raiser-note label', () => {
    const out = html(lifted());
    expect(out).toContain(NOTE + 'the caller in &lt;b&gt;x.js&lt;/b&gt; was not shown');
    expect(out).not.toContain('<b>x.js</b>');
  });

  test('without the flag the same finding is Unchecked and keeps the plain label', () => {
    expect(md(verdict())).toContain('  Could not check: `' + MARK + '`\n');
    expect(md(verdict())).not.toContain("Raiser's note");
  });
});

// Owner-approved (task B10): report.md prints the raiser's note as literal text, the way the PR comment does.
describe('the note in report.md is a code span', () => {
  const withNote = (note) => { const v = verdict(); v.findings.find(f => f.id === 'U2').unchecked = note; return md(v); };
  test('the note in report.md is a code span: a hostile note is inert', () => {
    const out = withNote('![x](http://evil/p.png) [click](http://evil) `tick` <img src=x onerror=1>');
    expect(out).toContain("  Could not check: `![x](http://evil/p.png) [click](http://evil) 'tick' <img src=x onerror=1>`\n");
    // the only backticks on the line are the span's own two
    const line = out.split('\n').find(l => l.startsWith('  Could not check:'));
    expect(line.split('`').length - 1).toBe(2);
  });
  test('a plain note line is pinned exactly, label outside the span', () => {
    expect(withNote('the config value')).toContain('\n  Could not check: `the config value`\n');
  });
  test('the lifted label stays outside the span too', () => {
    const input = uncheckedInput(); input.meta.judgeMaterial = true;
    expect(md(buildVerdict(tally(input), []))).toContain("  Raiser's note (could not check at the time): `" + MARK + '`\n');
  });
});
