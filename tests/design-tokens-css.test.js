const fs = require('fs');
const path = require('path');

const CSS = fs.readFileSync(
  path.join(__dirname, '..', 'src', 'design', 'tokens.css'),
  'utf8'
);

describe('src/design/tokens.css', () => {
  it('has a single :root block', () => {
    const roots = CSS.match(/:root\s*\{/g) || [];
    expect(roots.length).toBe(1);
  });

  it('uses the clay/gold accents, never Spectrum violet/lime', () => {
    expect(CSS).toMatch(/--accent:\s*#d97757/);
    expect(CSS).toMatch(/--accent-2:\s*#e8b24a/);
    expect(CSS.toLowerCase()).not.toContain('#8b5cf6'); // violet-500
    expect(CSS.toLowerCase()).not.toContain('#a3e635'); // lime-400
    expect(CSS.toLowerCase()).not.toContain('#7c3aed'); // violet-600
  });

  it('uses the neutral-black ramp (site canonical), never plum/void', () => {
    expect(CSS).toMatch(/--bg:\s*#0a0a0a/);
    expect(CSS).toMatch(/--surface-1:\s*#111113/);
    expect(CSS).toMatch(/--border:\s*#222225/);
    expect(CSS).toMatch(/--text-1:\s*#f5f5f3/);
    expect(CSS.toLowerCase()).not.toContain('#0c0a14'); // plum-bg
    expect(CSS.toLowerCase()).not.toContain('#08070d'); // void-bg
  });

  it('keeps provider anthropic clay fixed', () => {
    expect(CSS).toMatch(/--pv-anthropic:\s*#D97757/i);
  });

  it('declares @font-face for Outfit and IBM Plex Mono with relative ttf urls', () => {
    expect(CSS).toMatch(/@font-face/);
    expect(CSS).toMatch(/font-family:\s*'Outfit'/);
    expect(CSS).toMatch(/font-family:\s*'IBM Plex Mono'/);
    expect(CSS).toMatch(/url\('\.\/fonts\/Outfit-400\.ttf'\)\s*format\('truetype'\)/);
    expect(CSS).toMatch(/url\('\.\/fonts\/IBMPlexMono-400\.ttf'\)\s*format\('truetype'\)/);
  });

  it('retains the council light-ground tier palette + ink', () => {
    expect(CSS).toMatch(/--tier-confirmed:\s*#d7ead0/);
    expect(CSS).toMatch(/--tier-confirmed-ink:\s*#15803d/);
    expect(CSS).toMatch(/--tier-disputed-ink:\s*#a21caf/);
  });
});

describe('#307: the Unchecked tier token pair', () => {
  const { tokenCss } = require('../src/design/tokens');
  const css = tokenCss();
  const lum = (h) => {
    const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
      .map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
  test('declares a background and an ink, with at least 4.5:1 between them', () => {
    const bg = css.match(/--tier-unchecked:\s*(#[0-9a-f]{6})/)[1];
    const ink = css.match(/--tier-unchecked-ink:\s*(#[0-9a-f]{6})/)[1];
    expect([bg, ink]).toEqual(['#f3f2ee', '#44403c']);
    expect(ratio(bg, ink)).toBeGreaterThanOrEqual(4.5);
  });
  test('differs from the four existing tier backgrounds', () => {
    const bg = css.match(/--tier-unchecked:\s*(#[0-9a-f]{6})/)[1];
    for (const t of ['confirmed', 'contested', 'disputed', 'singleton']) {
      expect(css.match(new RegExp(`--tier-${t}:\\s*(#[0-9a-f]{6})`))[1]).not.toBe(bg);
    }
  });
  test('the workspace stylesheet colours tr.tier-Unchecked with the pair', () => {
    const wsCss = require('fs').readFileSync(require('path').join(__dirname, '..', 'electron', 'workspace-ui', 'workspace.css'), 'utf-8');
    expect(wsCss).toContain('tr.tier-Unchecked td { background: var(--tier-unchecked); color: var(--tier-unchecked-ink); }');
  });
});
