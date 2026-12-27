// tests/council/judge-notes.test.js
'use strict';
// Issue 378: the chair read the judges' votes and never what they wrote with them. These pin the notes from the
// judge's reply (judgeProse), through judgeResults[], to the section in chair-packet.md. Mutants: src/council/judge-notes.js,
// src/council/chair-packet-file.js, src/council/run-stage2-judge.js and src/council/briefings-chair.js name theirs.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { JUDGE_NOTES_CAP_CHARS, judgeProse, judgeNotesSection } = require('../../src/council/judge-notes');
const { lastJsonBlock } = require('../../src/council/findings');
const chair = require('../../src/council/briefings-chair');
const chairTask = require('../../src/council/briefings-chair-task');
const { runCouncil } = require('../../src/council/run');
const { review, judgeOut, mkLeg, okWave, scriptedLaunchers, happyScript, baseOptions, debateScriptMap } =
  require('./helpers/fake-launchers');

const F = '```';
const VOTES = '{"ranking":["Review A"],"adjudications":[]}';
const block = (body) => `${F}json\n${body}\n${F}`;

describe('judgeProse: the reply without its votes block', () => {
  test('prose before a trailing block', () => {
    expect(judgeProse(`A1: agree, but untested.\n\n${block(VOTES)}\n`)).toBe('A1: agree, but untested.');
  });
  test('prose after the block is kept too', () => {
    expect(judgeProse(`Before.\n\n${block(VOTES)}\n\nAfter: one caveat.\n`)).toBe('Before.\n\nAfter: one caveat.');
  });
  test('only the block: empty', () => {
    expect(judgeProse(`\n${block(VOTES)}\n`)).toBe('');
  });
  test('no block: the whole text, trimmed', () => {
    expect(judgeProse('  Just words.\n')).toBe('Just words.');
  });
  test.each([[undefined], [null], [{ text: 'x' }]])('not a string (%p): empty', (v) => {
    expect(judgeProse(v)).toBe('');
  });
  test('a block whose own text quotes a code fence is removed whole', () => {
    const body = JSON.stringify({ ranking: [`uses ${F}js fences`] });
    expect(judgeProse(`Before.\n${block(body)}\nAfter.`)).toBe('Before.\n\nAfter.');
  });
  test('an earlier quoted block stays: only the block that is counted goes', () => {
    const quoted = block('{"example": 1}');
    expect(judgeProse(`Review A shows:\n${quoted}\nand it is wrong.\n\n${block(VOTES)}`))
      .toBe(`Review A shows:\n${quoted}\nand it is wrong.`);
  });
  test('a broken block after the good one: the good one goes, because it is the one counted', () => {
    const broken = block('{"ranking": [');
    expect(judgeProse(`Before.\n${block(VOTES)}\n${broken}`)).toBe(`Before.\n\n${broken}`);
  });
  test('a block closed on its last line, and one with an indented or longer closing fence', () => {
    expect(judgeProse(`Before.\n${F}json\n${VOTES}${F}\nAfter.`)).toBe('Before.\n\nAfter.');
    expect(judgeProse(`Before.\n${F}json\n${VOTES}\n  ${F}\nAfter.`)).toBe('Before.\n\nAfter.');
    expect(judgeProse(`Before.\n${F}\`json\n${VOTES}\n${F}\`\nAfter.`)).toBe('Before.\n\nAfter.');
  });
  test('an unreadable block is still the block, and lastJsonBlock still returns its body', () => {
    const text = `Before.\n${block('{"ranking": [')}`;
    expect(lastJsonBlock(text)).toBe('{"ranking": [\n');
    expect(judgeProse(text)).toBe('Before.');
  });
  // Named mutant "NOTESINSIDEROW": drop the rows half of blockHoldsMore. The rows are from a real judge's reply.
  test('reasons inside the adjudication rows: the whole reply, block included', () => {
    const real = block(`{
  "ranking": ["Review C", "Review A"],
  "adjudications": [
    {
      "id": "A2",
      "verdict": "agree",
      "reasoning": "GitHub PR descriptions do not securely attribute specific checkbox ticks to specific users; any user with write access can edit the PR body and check the box."
    },
    { "id": "A3", "verdict": "agree" }
  ]
}`);
    expect(judgeProse(`\n${real}\n`)).toBe(real);
    expect(judgeProse(`Before.\n\n${real}\n\nAfter.\n`)).toBe(`Before.\n\n${real}\n\nAfter.`);
  });
  // Named mutant "NOTESINSIDETOP": drop the top-level half of blockHoldsMore.
  test('a key beside the ranking and the votes: the whole reply too', () => {
    const noted = block('{"ranking":["Review A"],"adjudications":[{"id":"A1","verdict":"agree"}],"caveats":"A1 is untested."}');
    expect(judgeProse(`${noted}\n`)).toBe(noted);
  });
  test('only votes, in any shape a judge may send, stay out', () => {
    for (const body of ['{"ranking":["Review A"],"adjudications":[{"id":"A1","verdict":"agree"}]}', '{"ranking":["Review A"]}',
      '{"adjudications":[null]}', '{"adjudications":{"A1":"agree"}}', 'null', '[1]', '"x"']) {
      expect(judgeProse(`Before.\n${block(body)}`)).toBe('Before.');
    }
  });
});

const labels = { labelMap: { 'Review A': 'glm', 'Review B': 'gpt' }, seatMap: { 'Review B': 'gpt#1' } };
const HEAD = "--- JUDGES' NOTES (what each judge wrote with its votes) ---";
const INTRO = 'Any votes above are the count; these notes are the reasons. A caveat in a judge\'s notes matters even when that '
  + 'judge voted agree. The judges knew the reviews only by letter: Review A = glm, Review B = gpt#1.';
const DEBATED = ' They were written before the debate below; a later re-vote changes the vote, not these notes.';
const noteOf = (text) => judgeNotesSection({ judgeNotes: [{ judge: 'glm', text }], labels })[2];

const AGAIN = ' (its votes were asked for again: the votes above are the ones counted, and these notes may stop part-way)';

describe('judgeNotesSection: the exact section', () => {
  test('heading, introduction with the letters, one block per judge', () => {
    expect(judgeNotesSection({ judgeNotes: [{ judge: 'glm', text: 'I agree with A1, but it is untested.' }], labels }).join('\n\n'))
      .toBe(`${HEAD}\n\n${INTRO}\n\n--- Notes by glm ---\nI agree with A1, but it is untested.`);
  });
  test('after a debate the introduction says when the notes were written', () => {
    expect(judgeNotesSection({ judgeNotes: [{ judge: 'glm', text: 'x' }], labels, debated: true })[1]).toBe(INTRO + DEBATED);
  });
  test('two seats on one model: each judge is named by its seat id', () => {
    const parts = judgeNotesSection({ labels, judgeNotes: [
      { judge: 'gpt', seat: 'gpt#1', text: 'first' }, { judge: 'gpt', seat: 'gpt#2', text: 'second' }] });
    expect(parts.slice(2)).toEqual(['--- Notes by gpt#1 ---\nfirst', '--- Notes by gpt#2 ---\nsecond']);
  });
  test('a judge whose votes were asked for again is marked in its heading', () => {
    const parts = judgeNotesSection({ labels, judgeNotes: [{ judge: 'glm', text: 'x', askedAgain: true }, { judge: 'gpt', text: 'y' }] });
    expect(parts.slice(2)).toEqual([`--- Notes by glm${AGAIN} ---\nx`, '--- Notes by gpt ---\ny']);
  });
  test('a judge with no notes gets no heading', () => {
    const parts = judgeNotesSection({ labels, judgeNotes: [{ judge: 'glm', text: '' }, { judge: 'gpt', text: 'kept' }] });
    expect(parts.slice(2)).toEqual(['--- Notes by gpt ---\nkept']);
  });
  test('no judge with notes, or no list at all: no section', () => {
    expect(judgeNotesSection({ labels, judgeNotes: [{ judge: 'glm', text: '' }] })).toEqual([]);
    expect(judgeNotesSection({ labels, judgeNotes: [] })).toEqual([]);
    expect(judgeNotesSection({})).toEqual([]);
  });
  test('exactly the cap is not cut; one more is, and says so', () => {
    expect(JUDGE_NOTES_CAP_CHARS).toBe(25000);
    expect(noteOf('a'.repeat(25000))).toBe(`--- Notes by glm ---\n${'a'.repeat(25000)}`);
    expect(noteOf('a'.repeat(25001)))
      .toBe(`--- Notes by glm ---\n${'a'.repeat(25000)}\n[notes cut to fit: 25000 of 25001 characters shown]`);
  });
  test('the cut never leaves half of a surrogate pair', () => {
    expect(noteOf(`${'a'.repeat(24999)}\u{1F600}tail`))
      .toBe(`--- Notes by glm ---\n${'a'.repeat(24999)}\n[notes cut to fit: 24999 of 25005 characters shown]`);
  });
});

describe('buildChairPacket: where the section goes', () => {
  const base = {
    reviews: [{ model: 'glm', text: 'Review text.' }], rankings: [{ judge: 'glm', order: ['glm'] }],
    adjudications: [{ findingId: 'A1', judge: 'glm', verdict: 'agree' }], tierCounts: { Confirmed: 1 }, date: '2026-12-27',
    findings: [{ id: 'A1', sameModelCorroboration: true }],
  };
  const R8 = '--- SAME-MODEL CORROBORATION (R8) ---';
  const middle = ['Deterministic tier counts (peers-only cascade): {"Confirmed":1}',
    '--- STAGE-1 REVIEWS (de-anonymized) ---', '--- Review by glm ---\nReview text.',
    '--- PEER RANKINGS (judge: order, best first) ---', 'glm: ["glm"]',
    '--- PER-FINDING ADJUDICATIONS ---', 'A1 — glm: agree', R8,
    'These findings were agreed only by a seat running the SAME model as the raiser: A1. Their tier reflects concurrence '
      + 'between two generations of one model, not independent support. Weigh them accordingly.'];
  const before = {
    review: [`${chair.CHAIR_NO_TOOLS_LEAD}verdict.`, "Today's date is 2026-12-27.", chair.CHAIR_TASK, ...middle,
      chair.VERDICT_SCALE_ADDENDUM],
    task: [`${chair.CHAIR_NO_TOOLS_LEAD}answer.`, "Today's date is 2026-12-27.", chairTask.TASK_CHAIR_SYNTHESIS, ...middle,
      chairTask.TASK_CONCURRENCE_CAVEAT, chairTask.ANSWER_SCALE_ADDENDUM],
  };
  test.each(['review', 'task'])('%s: without judgeNotes the packet is what it was', (intent) => {
    expect(chair.buildChairPacket({ ...base, intent })).toBe(before[intent].join('\n\n'));
  });
  test.each(['review', 'task'])('%s: with judgeNotes the section sits between the votes and the R8 block', (intent) => {
    const parts = before[intent].slice();
    parts.splice(parts.indexOf(R8), 0, HEAD, INTRO + DEBATED, '--- Notes by glm ---\nMy caveat.');
    expect(chair.buildChairPacket({ ...base, intent, labels, debated: true, judgeNotes: [{ judge: 'glm', text: 'My caveat.' }] }))
      .toBe(parts.join('\n\n'));
  });
});

describe('a whole run: the notes reach chair-packet.md', () => {
  let tmp;
  beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'judge-notes-')); });
  afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

  const RANK = ['Review A', 'Review B', 'Review C'];
  const VOTE = [{ id: 'A1', verdict: 'agree' }, { id: 'B1', verdict: 'agree' }, { id: 'C1', verdict: 'agree' }];
  /** A valid judge reply with its own sentence in front of the votes. */
  const reply = (sentence) => judgeOut(RANK, VOTE).replace('Judged.', sentence);
  const run = async (script, options = {}) => {
    const launchers = scriptedLaunchers(script);
    const { exitCode } = await runCouncil(baseOptions(tmp, options), { launchers, appendRunFn: jest.fn(),
      statsFn: () => [], installSignalAbortFn: () => () => {} });
    const dir = options.runDir || path.join(tmp, 'council-abc123');
    const read = (f) => fs.readFileSync(path.join(dir, f), 'utf-8');
    return { exitCode, launchers, packet: read('chair-packet.md'), read };
  };
  /** The happy script with the judge wave replaced. */
  const withJudges = (legs, extra = {}) => ({ ...happyScript(), 'abc123-s2': () => okWave(legs()), ...extra });
  const others = () => [mkLeg('gpt', reply('gpt wrote this.')), mkLeg('qwen', reply('qwen wrote this.'))];

  test.each([['review', {}, 'VERDICT: Ship it'], ['task', { intent: 'task' }, 'ANSWER: Converged']])(
    'a %s run: every judge\'s sentence, the letters, and no votes block', async (_n, options, line) => {
      const { packet, launchers, read } = await run(withJudges(
        () => [mkLeg('gemini', reply('I agree with A1, but nobody tested it.')), ...others()],
        { 'abc123-ch1': () => okWave([mkLeg('deepseek', `Synthesis.\n\n${line}`)]) }), options);
      expect(packet).toContain('Review A = gemini, Review B = gpt, Review C = qwen.\n\n'
        + '--- Notes by gemini ---\nI agree with A1, but nobody tested it.\n\n--- Notes by gpt ---\ngpt wrote this.\n\n'
        + '--- Notes by qwen ---\nqwen wrote this.\n\n');
      expect(packet).not.toContain('"adjudications"');
      expect(launchers.calls.find(c => c.waveId === 'abc123-ch1').prompt).toBe(packet);
      for (const f of ['tally-input.json', 'tally.json', 'verdict.json']) { expect(read(f)).not.toContain('nobody tested it'); }
    });

  test('no judge wrote notes: no section, and the run goes on', async () => {
    const only = (m) => mkLeg(m, reply(''));
    const { packet, exitCode } = await run(withJudges(() => [only('gemini'), only('gpt'), only('qwen')]));
    expect(exitCode).toBe(0);
    expect(packet).not.toContain("JUDGES' NOTES");
  });

  // The counted votes come from a later reply here, so the block the judge first wrote is not theirs: it stays, with any reasons in it.
  test.each([
    ['is incomplete', '{"ranking": ["Review A"]}'],
    ['does not parse and holds a reason', '{"ranking": ["Review A"], "adjudications": [{"id": "A1", "verdict": "agree", "reasoning": "nobody tested it",}]}'],
    ['holds a reason on a ranking entry', '{"ranking": [{"label": "Review A", "why": "nobody tested it"}], "adjudications": []}'],
  ])('a repaired judge whose block %s: its own reply whole, marked', async (_n, body) => {
    const own = `My own reasons.\n\n${block(body)}`;
    const { packet, exitCode } = await run(withJudges(() => [mkLeg('gemini', `${own}\n`), ...others()],
      { 'abc123-q1': () => okWave([mkLeg('gemini', reply('Here is the corrected block.'))]) }));
    expect(exitCode).toBe(0);
    expect(packet).toContain(`--- Notes by gemini${AGAIN} ---\n${own}\n\n--- Notes by gpt ---`);
    expect(packet).not.toContain('Here is the corrected block.');
  });

  const promoted = (summary) => ({ ...mkLeg('gemini', summary), promoted: true });
  test('a judge that answered only in its reasoning channel: the relaunch\'s notes, never the reasoning', async () => {
    const { packet } = await run(withJudges(() => [promoted(reply('secret deliberation')), ...others()],
      { 'abc123-q1': () => okWave([mkLeg('gemini', reply('The relaunch wrote this.'))]) }));
    expect(packet).toContain('--- Notes by gemini ---\nThe relaunch wrote this.\n\n');
    expect(packet).not.toContain('secret deliberation');
  });

  test('a relaunch that then needed a repair: the relaunch\'s notes, as in judge-gemini.md', async () => {
    const { packet, read } = await run(withJudges(() => [promoted('secret deliberation'), ...others()], {
      'abc123-q1': () => okWave([mkLeg('gemini', 'The relaunch wrote this, without votes.')]),
      'abc123-q2': () => okWave([mkLeg('gemini', reply('Repair words.'))]) }));
    expect(packet).toContain(`--- Notes by gemini${AGAIN} ---\nThe relaunch wrote this, without votes.\n\n`);
    expect(packet).not.toContain('Repair words.');
    expect(read('judge-gemini.md')).toBe('The relaunch wrote this, without votes.');
  });

  test('a judge whose votes do not count passes on no notes', async () => {
    const { packet } = await run(withJudges(() => [mkLeg('gemini', 'Words without votes.'), ...others()], {
      'abc123-q1': () => okWave([mkLeg('gemini', 'still none')]), 'abc123-q2': () => okWave([mkLeg('gemini', 'still none')]) }));
    expect(packet).not.toContain('Words without votes.');
    expect(packet).not.toContain('--- Notes by gemini ---');
    expect(packet).toContain('--- Notes by gpt ---');
  });

  test('two seats on one model: notes and letters carry the seat ids the rankings use', async () => {
    const { packet } = await run(withJudges(
      () => [mkLeg('gemini', reply('first twin')), mkLeg('gemini', reply('second twin')), mkLeg('gpt', reply('gpt wrote this.'))]),
    { models: ['gemini', 'gemini', 'gpt'] });
    expect(packet).toContain('Review A = gemini#1, Review B = gemini#2, Review C = gpt.\n\n'
      + '--- Notes by gemini#1 ---\nfirst twin\n\n--- Notes by gemini#2 ---\nsecond twin\n\n--- Notes by gpt ---');
    expect(packet).toContain('gemini#2: ["gemini#1","gemini#2","gpt"]');
  });

  test('a debated run says the notes came first; a run without a debate does not', async () => {
    const script = debateScriptMap();
    const debated = await run(script, { runId: 'r', runDir: path.join(tmp, 'council-r'), debate: true });
    expect(debated.packet).toContain(`Review C = qwen.${DEBATED}\n\n--- Notes by gemini ---\nJudged.`);
    // The re-vote reasons go to the chair with the changed votes, and into no tally or verdict file.
    expect(debated.packet).toContain('\n  Re-vote changes: gpt: dispute → agree ("defense convincing"); qwen: dispute → dispute ("still unsupported")');
    for (const f of ['tally-input.json', 'tally.json', 'verdict.json']) { expect(debated.read(f)).not.toContain('defense convincing'); }
    expect(JSON.parse(debated.read('debate.json')).revotes).toEqual([
      { judge: 'gpt', id: 'A1', verdict: 'agree', reason: 'defense convincing', applied: true },
      { judge: 'qwen', id: 'A1', verdict: 'dispute', reason: 'still unsupported', applied: true }]);
    const plain = await run(happyScript());
    expect(plain.packet).toContain("JUDGES' NOTES");
    expect(plain.packet).not.toContain('written before the debate');
  });

  test('a Claude review is the last letter in the key', async () => {
    const claudeReviewFile = path.join(tmp, 'claude.md');
    fs.writeFileSync(claudeReviewFile, review('claude'));
    const { packet } = await run(happyScript(), { claudeReviewFile });
    expect(packet).toContain('only by letter: Review A = gemini, Review B = gpt, Review C = qwen, Review D = claude.\n\n');
  });
});
