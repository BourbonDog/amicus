/**
 * Keeps the site's privacy page and PRIVACY.md in step: same effective date,
 * and the Web search, Page reader and Engine preparation sections, the short version's two bullets on the web, the local-model paragraph and the engine session data bullet say the same thing in both.
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const md = fs.readFileSync(path.join(root, 'PRIVACY.md'), 'utf8').replace(/\r\n/g, '\n');
const html = fs.readFileSync(path.join(root, 'site', 'privacy.html'), 'utf8').replace(/\r\n/g, '\n');

const collapse = (s) => s.replace(/\s+/g, ' ').trim();

describe('privacy policy pages', () => {
  test('the two effective dates are equal', () => {
    const mdDate = /^\*\*Effective date: (.+?)\*\*$/m.exec(md);
    const siteDate = /Effective date: ([^<]+)</.exec(html);
    expect(mdDate).not.toBeNull();
    expect(siteDate).not.toBeNull();
    expect(siteDate[1].trim()).toBe(mdDate[1].trim());
    expect(mdDate[1].trim()).toBe('December 29, 2026');
  });

  test("the engine's session data bullet is PRIVACY.md's", () => {
    const mdItem = /^- \*\*The engine's session data\*\*([\s\S]*?)(?=^- )/m.exec(md);
    const siteItem = /<li><strong>The engine's session data<\/strong>([\s\S]*?)<\/li>/.exec(html);
    expect(mdItem).not.toBeNull();
    expect(siteItem).not.toBeNull();
    expect(collapse(siteItem[1].replace(/<[^>]*>/g, ''))).toBe(collapse(mdItem[1].replace(/`/g, '')));
  });

  test('the bullet points at the OPENCODE_DB of the time, not of today', () => {
    expect(collapse(md)).toContain('which any other OpenCode on your machine also uses, or in the file your `OPENCODE_DB` named when the session was made.');
  });

  test("the site has an Engine preparation section between Update checks and Children's privacy", () => {
    const headings = [...html.matchAll(/<h2>(.*?)<\/h2>/g)].map((m) => m[1]);
    const i = headings.indexOf('Engine preparation');
    expect(i).toBeGreaterThan(-1);
    expect(headings[i - 1]).toBe('Update checks');
    expect(headings[i + 1]).toBe("Children's privacy");
  });

  const siteWords = (s) => collapse(s.replace(/<[^>]*>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'));
  const mdWords = (s) => collapse(s.replace(/<https?:\/\/([^>]+)>/g, '$1').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/^- /gm, '').replace(/\*\*/g, '').replace(/`/g, ''));

  test.each([['Web search'], ['Page reader']])("the %s section's text is PRIVACY.md's", (name) => {
    const siteSection = new RegExp(`<h2>${name}</h2>([\\s\\S]*?)<h2>`).exec(html);
    const mdSection = new RegExp(`^## ${name}\\n([\\s\\S]*?)^## `, 'm').exec(md);
    expect(siteSection).not.toBeNull();
    expect(mdSection).not.toBeNull();
    expect(siteWords(siteSection[1])).toBe(mdWords(mdSection[1]));
  });

  test.each([['Council task runs with a hosted model'], ['When a web page a council seat opens']])("the short version's bullet '%s ...' is PRIVACY.md's", (start) => {
    const site = [...html.matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => siteWords(m[1])).filter((t) => t.startsWith(start));
    const own = [...md.matchAll(/^- ([\s\S]*?)(?=\n- |\n\n)/gm)].map((m) => mdWords(m[1])).filter((t) => t.startsWith(start));
    expect(site).toHaveLength(1);
    expect(site).toEqual(own);
  });

  test("the paragraph on local models is PRIVACY.md's", () => {
    const sitePart = /<p>(If you use a <strong>local<\/strong>[\s\S]*?)<\/p>/.exec(html);
    const mdPart = /^(If you use a \*\*local\*\*[\s\S]*?)\n\n/m.exec(md);
    expect(sitePart).not.toBeNull();
    expect(mdPart).not.toBeNull();
    expect(siteWords(sitePart[1])).toBe(mdWords(mdPart[1]));
  });

  test("its text is PRIVACY.md's", () => {
    const siteSection = /<h2>Engine preparation<\/h2>([\s\S]*?)<h2>/.exec(html);
    const mdSection = /^## Engine preparation\n([\s\S]*?)^## /m.exec(md);
    expect(siteSection).not.toBeNull();
    expect(mdSection).not.toBeNull();
    const siteText = collapse(siteSection[1].replace(/<[^>]*>/g, ''));
    const mdText = collapse(mdSection[1].replace(/\*\*/g, '').replace(/`/g, ''));
    expect(siteText).toBe(mdText);
  });
});
