'use strict';
const fs = require('fs');
const path = require('path');
const { mustMatch } = require('./helpers/docs-extract');
const raw = fs.readFileSync(path.join(__dirname, '..', 'skills', 'second-opinion', 'SKILL.md'), 'utf-8').replace(/\r\n/g, '\n');

describe('second-opinion SKILL.md frontmatter (B27)', () => {
  const fm = mustMatch(raw, /^---\n([\s\S]*?)\n---/, 'skills/second-opinion/SKILL.md frontmatter block')[1];
  const desc = mustMatch(fm, /description: >\n([\s\S]*)$/, 'skills/second-opinion/SKILL.md frontmatter description field')[1]
    .split('\n').map(l => l.trim()).join(' ').trim();

  it('frontmatter description fits the 1024-char skill-list limit', () => {
    expect(desc.length).toBeLessThan(1024);
  });
  it('the NOT boundary is present and names the sidecar skill', () => {
    expect(desc).toMatch(/NOT/);
    expect(desc).toMatch(/sidecar skill/);
  });
  it('key trigger phrases are present', () => {
    expect(desc).toMatch(/second opinion/i);
    expect(desc).toMatch(/council review/i);
    expect(desc).toMatch(/multi-model review/);
  });
  it('name is unchanged', () => {
    expect(fm).toMatch(/^name: second-opinion\s*$/m);
  });
});

describe('second-opinion SKILL.md amicus_wait guidance (B16)', () => {
  it('transport-rule MCP tool list includes amicus_council_run and amicus_wait', () => {
    const transportRule = mustMatch(raw, /\*\*Transport rule[\s\S]*?(?:\n[ \t]*\n|$)/, 'skills/second-opinion/SKILL.md transport rule paragraph')[0];
    expect(transportRule).toContain('amicus_wait');
    // v4.1 §4.9: the fast path's MCP transport is amicus_council_run, so the
    // rule that tells a plugin-only install what to use must name it.
    expect(transportRule).toContain('amicus_council_run');
  });

  it('Cowork/no-Bash path recommends amicus_wait, with amicus_status as fallback', () => {
    const coworkSection = mustMatch(raw, /\*\*Cowork \/ no-Bash environments:\*\*[\s\S]*?(?:\n[ \t]*\n|$)/, 'skills/second-opinion/SKILL.md Cowork/no-Bash paragraph')[0];
    expect(coworkSection).toContain('amicus_council_run');
    expect(coworkSection).toContain('amicus_wait');
    expect(coworkSection).toContain('amicus_status');
    expect(coworkSection.indexOf('amicus_wait')).toBeLessThan(coworkSection.indexOf('amicus_status'));
  });
});

describe('second-opinion SKILL.md reads the same repository copy over both transports (#307 step 3b)', () => {
  it('no longer says an MCP-started review is briefing-only by default', () => {
    expect(raw).not.toMatch(/MCP-started one does not/);
    expect(raw).not.toMatch(/Over MCP a review is briefing-only/);
    expect(raw).not.toMatch(/a review started with the MCP tool does not/);
    expect(raw).not.toMatch(/or you use\s+the MCP tool, say/);
  });

  it('the transport rule says the two transports read the same material by default', () => {
    const rule = mustMatch(raw, /\*\*Transport rule[\s\S]*?(?:\n[ \t]*\n|$)/, 'transport rule paragraph')[0];
    expect(rule).toMatch(/same copy/);
    expect(rule).toContain('AMICUS_PROJECT_ROOTS');
    expect(rule).toContain('--tree-from');
  });

  // Scoped to the disclosure paragraph (final wave F7): the transport rule names both flags too, so a whole-file check
  // would pass with the disclosure's own mapping gone.
  it('the disclosure maps "briefing only" to --no-tree on the CLI and tree: "none" over MCP', () => {
    const para = mustMatch(raw, /\*\*Say what the seats can read[\s\S]*?(?:\n[ \t]*\n|$)/, 'disclosure paragraph')[0];
    expect(para).toMatch(/briefing only, add `--no-tree` to the launch command, or pass `tree: "none"` to `amicus_council_run`/);
    expect(para).toMatch(/the copy is made if the folder rule allows it/);
  });

  it('says the pre-launch sentence exactly once', () => {
    const sentence = 'Never launch a review in a repository without having said this.';
    expect(raw.split(sentence).length - 1).toBe(1);
  });

  it('tells the agent to read tree from amicus_status or amicus_wait before presenting findings', () => {
    const para = mustMatch(raw, /\*\*After launch over MCP[\s\S]*?(?:\n[ \t]*\n|$)/, 'after-launch MCP paragraph')[0];
    expect(para).toContain('amicus_status');
    expect(para).toContain('amicus_wait');
    expect(para).toContain('`tree`');
    expect(para).toContain('skipped');
    expect(para).toMatch(/before presenting any finding/);
    expect(para).toMatch(/briefing-only/);
  });
});
