'use strict';
const fs = require('fs');
const path = require('path');
const read = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf-8');

describe('the shipped model notes are one page of measured facts (issue 380)', () => {
  const notes = read('skills/second-opinion/MODEL-NOTES.md');
  const bullets = notes.split('\n').filter(line => line.startsWith('- '));

  it('starts with the marker the installer looks for', () => {
    expect(notes.startsWith('<!-- amicus-shipped-notes')).toBe(true);
  });
  it('carries the fingerprint of its own text, or an upgrade would keep it as the user\'s', () => {
    const lf = notes.replace(/\r/g, '');
    const unsigned = lf.replace(/^(<!-- amicus-shipped-notes sha256=)[0-9a-f]{64}/, '$1');
    const actual = require('crypto').createHash('sha256').update(unsigned).digest('hex');
    if (!lf.startsWith(`<!-- amicus-shipped-notes sha256=${actual}:`)) {
      throw new Error(`The page changed. Set the value in the first line of skills/second-opinion/MODEL-NOTES.md to sha256=${actual}`);
    }
  });
  it('is at most 4,500 characters', () => {
    expect(notes.length).toBeLessThanOrEqual(4500);
  });
  it('names every model by its full vendor/model id', () => {
    const fullId = /`[a-z0-9-]+\/[a-z0-9.-]+`/g;
    const family = /kimi|glm|qwen|gemini|gpt|deepseek|grok|mistral|minimax|claude|haiku|opus|sonnet|muse|inkling/i;
    expect(bullets.filter(b => b.match(fullId)).length).toBeGreaterThan(5);
    expect(bullets.filter(b => family.test(b.replace(fullId, '')))).toEqual([]);
  });
  it('holds the briefing sentence and the two rules for any council', () => {
    expect(notes).toContain('"This is your only turn. Your complete review must be in this response. '
      + 'If you run low on room, stop reading and write it from what you have."');
    expect(notes).toContain('Agreement is not proof');
    expect(notes).toMatch(/Free-tier models/);
  });
  it('dropped the old rules and the changelog', () => {
    expect(notes).not.toMatch(/Global operating rules|Lessons changelog|Per-model notes|NO_OUTPUT_BACKSTOP/);
  });
  it('stays WS-3: reliability numbers come from the ledger, not from a table here', () => {
    expect(notes).not.toMatch(/\| model \| runs \| avg street-cred/);
    expect(notes).toMatch(/amicus council stats/);
  });
});

describe('the texts that describe the model notes (issue 380)', () => {
  const skill = read('skills/second-opinion/SKILL.md');
  const stage6 = skill.slice(skill.indexOf('### Stage 6'), skill.indexOf('## Key mechanics'));

  it('SKILL.md has both files read before a launch', () => {
    const start = skill.indexOf('**Before launching any model');
    const para = skill.slice(start, skill.indexOf('**Transport rule', start));
    expect(para).toContain('`MODEL-NOTES.md`');
    expect(para).toContain('`model-notes.md`');
    expect(para).toContain('`notesFile`');
    expect(para).toContain('contradict each other about the same kind of run');
    expect(para).toContain('"Config directory" line of `amicus doctor`');
    expect(para).toContain('`amicus_guide`');
  });
  it('Stage 6 starts from the lessons of the run and writes only the user\'s file', () => {
    expect(stage6).toContain('`lessons`');
    expect(stage6).toContain('`notesFile`');
    expect(stage6).toMatch(/never edit the shipped page/i);
    expect(stage6).toMatch(/Write approved notes \*\*only\*\* to that file[^.]*create it if it is missing/);
    expect(stage6).toMatch(/without a leading `openrouter\/`\), the date and the number of runs/);
    expect(stage6).toContain('_tmp-proposed-model-notes-update.md');
    expect(stage6).toMatch(/explicit approval/i);
  });
  it.each(['SKILL.md', 'COUNCIL-DESIGN.md', 'MANUAL-ORCHESTRATION.md'])('%s no longer calls the shipped page the user\'s file', f => {
    expect(read(`skills/second-opinion/${f}`)).not.toMatch(/installed only if missing|never overwrit|machine-local|Stage-6 MODEL-NOTES/i);
  });
  it('both files say that the route is not part of a model ID', () => {
    expect(read('skills/second-opinion/MODEL-NOTES.md')).toContain('leading `openrouter/`');
    expect(skill.slice(0, skill.indexOf('**Transport rule'))).toContain('leading `openrouter/`');
  });
  it('the design and the manual path name both files', () => {
    expect(read('skills/second-opinion/COUNCIL-DESIGN.md')).toContain("Approved notes go only to the user's `model-notes.md`, never to the shipped page.");
    expect(read('skills/second-opinion/MANUAL-ORCHESTRATION.md')).toContain("the shipped `MODEL-NOTES.md` and the user's own `model-notes.md`");
  });
  it('publishing.md compares the user\'s notes with the page at release time', () => {
    const pub = read('docs/publishing.md');
    expect(pub).toMatch(/## Release checklist/);
    const step1 = pub.split('\n').find(line => line.startsWith('1. **Model notes'));
    expect(step1).toContain('~/.config/amicus/model-notes.md');
    expect(step1).toContain('4,500 characters');
    expect(step1).toContain('sha256=');
    expect(step1).toMatch(/council-review/);
    expect(pub).toMatch(/plugin\.json/);
  });
});
