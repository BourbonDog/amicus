// tests/council/briefings-debate.test.js
'use strict';
const fs = require('fs');
const path = require('path');
const d = require('../../src/council/briefings-debate');
const s2 = require('../../src/council/briefings-stage2');
const { codeOnly } = require('../helpers/code-only');

const DATE = '2026-07-19';

describe('DEBATE_NO_TOOLS_PREAMBLE', () => {
  test('is the verbatim no-tools preamble', () => {
    expect(d.DEBATE_NO_TOOLS_PREAMBLE).toBe(
      'Do NOT use any tools or read any files; everything is in this message; ' +
      'begin immediately with the JSON block.'
    );
  });
});

describe('buildDefenseBrief (spec §5.3a)', () => {
  const brief = d.buildDefenseBrief({ date: DATE, findings: [
    { id: 'A1', claim: 'The retry loop is infinite.', severity: 'major',
      peerVerdicts: ['dispute', 'dispute', 'agree'],
      disputeReasons: ['the backoff caps at 5 attempts', 'guarded by a flag'] },
  ] });
  test('opens with the no-tools preamble and the date line', () => {
    expect(brief.split('\n')[0]).toBe(d.DEBATE_NO_TOOLS_PREAMBLE);
    expect(brief).toContain("Today's date is 2026-07-19.");
  });
  test('names the three verbs and the strict responses contract', () => {
    expect(brief).toContain('DEFEND');
    expect(brief).toContain('AMEND');
    expect(brief).toContain('WITHDRAW');
    expect(brief).toContain('"responses"');
    expect(brief).toContain('"action": "defend"');
    expect(brief).toContain('"action": "amend"');
    expect(brief).toContain('"action": "withdraw"');
    expect(brief).toContain('Every listed finding id must appear exactly once');
  });
  test('lists the finding, the REAL peer split and the anonymized reasons, no judge identities', () => {
    expect(brief).toContain('A1');
    expect(brief).toContain('The retry loop is infinite.');
    expect(brief).toContain('the backoff caps at 5 attempts');
    expect(brief).toContain('Peer verdicts (anonymized): 2 dispute, 1 agree, 0 neutral.');
    for (const w of ['gemini', 'gpt', 'deepseek', 'Review A', 'judge']) {
      expect(brief.toLowerCase()).not.toContain(w.toLowerCase());
    }
  });
  test('with no captured reasons it reports the real split, never a filler reason', () => {
    const bare = d.buildDefenseBrief({ date: DATE, findings: [
      { id: 'B2', claim: 'Typo remains.', severity: 'nit',
        peerVerdicts: ['dispute', 'neutral'], disputeReasons: [] },
    ] });
    expect(bare).toContain('Peer verdicts (anonymized): 1 dispute, 0 agree, 1 neutral.');
    expect(bare).toContain('No written dispute reasons were captured');
    expect(bare).not.toContain('Peers disputed it for:');
    expect(bare).not.toContain('a peer disputed this finding');
  });
});

describe('buildRevoteBundle (spec §5.3b)', () => {
  // Group A (M4), RED-at-HEAD: a re-vote leg is a fresh session, so the contract defines the vote it names.
  test('the re-vote contract defines unverifiable, after the line that lists the votes and before the id rule', () => {
    const { JUDGE_UNVERIFIABLE_RULE } = require('../../src/council/unchecked');
    const c = d.REVOTE_CONTRACT;
    expect(c).toContain(JUDGE_UNVERIFIABLE_RULE);
    expect(c.indexOf(JUDGE_UNVERIFIABLE_RULE)).toBeGreaterThan(c.indexOf('agree | dispute | neutral | unverifiable.'));
    expect(c.indexOf(JUDGE_UNVERIFIABLE_RULE)).toBeLessThan(c.indexOf('Every listed finding id must appear exactly once.'));
    for (const intent of [undefined, 'task']) {
      expect(d.buildRevoteBundle({ date: DATE, intent, findings: [{ id: 'A1', claim: 'c', severity: 'major', argument: 'a' }] })).toContain(JUDGE_UNVERIFIABLE_RULE);
    }
  });
  const bundle = d.buildRevoteBundle({ date: DATE, findings: [
    { id: 'A1', claim: 'Corrected claim.', severity: 'major', amended: true, argument: 'narrowed to the retry path' },
    { id: 'B2', claim: 'Typo remains.', severity: 'nit', amended: false, argument: 'still reproduces on line 4' },
  ] });
  test('opens with the preamble + date and carries the revotes contract', () => {
    expect(bundle.split('\n')[0]).toBe(d.DEBATE_NO_TOOLS_PREAMBLE);
    expect(bundle).toContain("Today's date is 2026-07-19.");
    expect(bundle).toContain('"revotes"');
    expect(bundle).toContain('agree | dispute | neutral');
    expect(bundle).toContain('Every listed finding id must appear exactly once');
  });
  test('marks amended findings and carries the raiser defense', () => {
    expect(bundle).toContain('AMENDED');
    expect(bundle).toContain('Corrected claim.');
    expect(bundle).toContain('narrowed to the retry path');
  });
});

describe('repair prompts', () => {
  test('defense repair quotes errors and demands only the JSON block', () => {
    const t = d.buildDefenseRepairPrompt({ errors: [{ code: 'BAD_RESPONSES', detail: 'responses must be an array' }] });
    expect(t.startsWith('Do NOT use any tools')).toBe(true);
    expect(t).toContain('BAD_RESPONSES: responses must be an array');
    expect(t).toContain('"responses"');
  });
  test('revote repair quotes errors and demands only the JSON block', () => {
    const t = d.buildRevoteRepairPrompt({ errors: [{ code: 'NOT_PARSEABLE', detail: 'x' }] });
    expect(t).toContain('NOT_PARSEABLE: x');
    expect(t).toContain('"revotes"');
  });

  // ---- #257 R-X34: TWO ARMS, NOT THREE ----
  // R-X29 added a third `repair()` arm for a PROMOTED previous answer ("written
  // in the reasoning channel … answer afresh"). Owner decision A′ withdrew the
  // case that reached it: a promoted leg is never repaired at all — its one
  // bounded retry is a RELAUNCH with the original briefing (run-debate.js and
  // run-debate-revote.js, pinned in tests/council/run-debate.test.js). With no
  // caller, the arm was dead prompt text that could only ever be reached by a
  // future mistake, so it is gone and the two arms that were always right are
  // pinned byte-identical below — unchanged by either ruling.
  const ERRORS = [{ code: 'REASONING_ONLY', detail: 'answered only in its reasoning channel' }];
  const EMPTY_TAIL = 'Do not invent a position to satisfy the schema: say so in your output.';

  test('#257 R-X34: the two arms are byte-identical — the empty arm', () => {
    for (const [build, kind] of [[d.buildDefenseRepairPrompt, 'defense'],
      [d.buildRevoteRepairPrompt, 're-vote']]) {
      const t = build({ errors: ERRORS });
      expect(t).toContain(`Your previous ${kind} response was empty — there is no prior text `
        + 'to correct. ' + EMPTY_TAIL);
      expect(t).not.toContain('written in the reasoning channel');
    }
  });

  test('#257 R-X34: the two arms are byte-identical — the verbatim arm', () => {
    const prior = 'I defend A1 in prose, with no json block.';
    expect(d.buildDefenseRepairPrompt({ errors: ERRORS, defense: prior })).toContain(
      '--- YOUR PREVIOUS DEFENSE (verbatim — this is the text to correct) ---\n'
      + prior + '\n--- END OF YOUR PREVIOUS DEFENSE ---');
    expect(d.buildRevoteRepairPrompt({ errors: ERRORS, revote: prior })).toContain(
      '--- YOUR PREVIOUS RE-VOTE (verbatim — this is the text to correct) ---\n'
      + prior + '\n--- END OF YOUR PREVIOUS RE-VOTE ---');
  });

  // A SOURCE pin, not a behavioural one: the withdrawn arm was only ever
  // reachable through an argument no caller passes any more, so no call to the
  // two builders can red its return. Reading the module text is what makes
  // pasting the arm back a test failure rather than a silent re-landing.
  // NAMED MUTANT — ARMREADDED-DEBATE: restore the `promoted === true ? … :`
  // ternary in briefings-debate.js's `repair()`. Reds this test, nothing else.
  // #257 R-X41 (B1): a source-text NEGATIVE pin inspects CODE, not comments —
  // the module's own header legitimately quotes this withdrawn phrase while
  // explaining R-X34/R-X29, and the phrase surviving there (line-wrapped or
  // not) is documentation, not the arm reappearing. codeOnly() strips
  // comments before the check so only an actual re-added ternary (real code,
  // never stripped) can still fail it.
  test('#257 R-X34: the reasoning-channel arm is GONE from the source, not merely uncalled', () => {
    const src = fs.readFileSync(
      path.join(__dirname, '..', '..', 'src', 'council', 'briefings-debate.js'), 'utf-8');
    expect(codeOnly(src)).not.toContain('written in the reasoning channel');
    // The one empty-arm sentence survives, in one spelling, as the only `absent` case.
    expect(src).toContain('response was empty — there is no prior text to correct.');
  });
});

describe('buildDebateAddendum (spec §5.3c)', () => {
  const section = d.buildDebateAddendum({ outcomes: [
    { id: 'A1', originalClaim: 'orig', action: 'amended', amendedClaim: 'new',
      priorVerdicts: { gpt: 'dispute', qwen: 'neutral' }, revotes: { gpt: 'agree', qwen: 'agree' } },
    { id: 'B2', originalClaim: 'b', action: 'withdrawn', amendedClaim: null,
      priorVerdicts: {}, revotes: {} },
  ] });
  test('names the section and reports actions + before→after', () => {
    expect(section).toContain('Debate round outcomes');
    expect(section).toContain('A1');
    expect(section).toContain('amended');
    expect(section).toContain('new');
    expect(section).toContain('gpt: dispute → agree');
    expect(section).toContain('withdrawn');
  });
  test('uses each judge\'s REAL prior verdict, never an assumed dispute', () => {
    expect(section).toContain('qwen: neutral → agree');   // qwen never disputed A1
    expect(section).not.toContain('qwen: dispute');
    expect(section).toContain('Re-vote changes: none');
  });
  // Named mutant "REASONRAW": print the reason without collapsing its whitespace; reddens this test.
  test('a re-vote reason follows its vote on one line; a judge without one prints as before', () => {
    const one = { id: 'A1', originalClaim: 'orig', action: 'defended', amendedClaim: null,
      priorVerdicts: { gpt: 'dispute', qwen: 'dispute', glm: 'dispute' }, revotes: { gpt: 'agree', qwen: 'dispute', glm: 'neutral' } };
    const head = '--- Debate round outcomes ---\n\n- A1: "orig" → defended\n  Re-vote changes: ';
    expect(d.buildDebateAddendum({ outcomes: [{ ...one, revoteReasons: { gpt: ' The cap\n\n is  real. ', qwen: 'Still untested.' } }] }))
      .toBe(head + 'gpt: dispute → agree ("The cap is real."); qwen: dispute → dispute ("Still untested."); glm: dispute → neutral');
    const bare = head + 'gpt: dispute → agree; qwen: dispute → dispute; glm: dispute → neutral';
    expect(d.buildDebateAddendum({ outcomes: [one] })).toBe(bare);
    expect(d.buildDebateAddendum({ outcomes: [{ ...one, revoteReasons: {} }] })).toBe(bare);
  });
});

// v4.9 W7 T-C (ruling V2) — the debate twins. `intent` rides on each builder's
// args object: 'task' composes the task frame, ANYTHING ELSE (absent included)
// composes the review frame byte-identically (fail-closed, the same shape as
// briefings.js's Stage-1 dispatchers).
//
// The four frame texts below are LITERALS, never imports: a pin that reads the
// constant it is pinning cannot notice that constant changing. Both directions
// are pinned — the task frame present under 'task' AND absent under review, the
// review frame present under review AND absent under 'task'.
//
// ⚠️ PR #200 round-3 finding C4: the two TASK frames were written fresh and
// dropped the review frames' CALIBRATION INCENTIVES — the sentences that tell a
// raiser an unsupported repeat is weaker than a withdrawal, and a judge that
// changing a verdict is good judging. Those are not review-specific: they are
// what stop a task debate from rewarding stubbornness on both sides. Restored
// as claim-worded twins (the defense one swaps "anything" for "any claim"; the
// re-vote one is mode-neutral and is reused VERBATIM), pinned by the exact-text
// assemblies below. Named mutant DEBATEINCENTIVEDROP: delete the trailing
// sentence from either task frame in src/council/briefings-debate.js.
const REVIEW_DEFENSE_FRAME =
  'You reviewed an artifact and raised the findings below. Peer reviewers ' +
  '(anonymous) disputed them for the stated reasons. For EACH finding decide: ' +
  'DEFEND it with evidence, AMEND it with corrected replacement text, or WITHDRAW ' +
  'it. Withdraw anything you cannot defend with evidence — an unsupported repeat ' +
  'of the original claim is weaker than a withdrawal.';
const TASK_DEFENSE_FRAME =
  'You produced an answer and declared the claims below as load-bearing. Peer ' +
  'analysts (anonymous) disputed them. For each claim: defend it with your ' +
  'strongest argument, amend it if the dispute exposed a real flaw, or withdraw it. ' +
  'Withdraw any claim you cannot defend with evidence — an unsupported repeat ' +
  'of the original claim is weaker than a withdrawal.';
const REVIEW_REVOTE_FRAME =
  'You previously adjudicated findings on this artifact and disputed at least ' +
  'one of those below. The (anonymous) raiser has now responded. Re-adjudicate ' +
  'ONLY the findings listed, in light of each response. Changing your verdict ' +
  'when the defense is convincing is good judging, not weakness; so is holding ' +
  'your dispute when it isn\'t.';
const TASK_REVOTE_FRAME =
  'You previously adjudicated claims from this bench\'s answers and disputed at ' +
  'least one of those below. The raiser has now responded. Re-vote each claim: ' +
  'agree / dispute / neutral / unverifiable. Changing your verdict ' +
  'when the defense is convincing is good judging, not weakness; so is holding ' +
  'your dispute when it isn\'t.';

describe('debate task twins (v4.9 W7 T-C, ruling V2)', () => {
  const DEF_FINDINGS = [
    { id: 'A1', claim: 'The retry loop is infinite.', severity: 'major',
      peerVerdicts: ['dispute', 'dispute', 'agree'],
      disputeReasons: ['the backoff caps at 5 attempts'] },
  ];
  const RV_FINDINGS = [
    { id: 'A1', claim: 'Corrected claim.', severity: 'major', amended: true,
      argument: 'narrowed to the retry path' },
  ];
  // The rendered finding blocks, spelled out: V11 says the block renderers are
  // ONE vocabulary across both intents, so the same literal has to appear in the
  // task assembly and the review assembly below.
  const DEF_BLOCK = [
    '- A1 [major]: The retry loop is infinite.',
    '  Peer verdicts (anonymized): 2 dispute, 1 agree, 0 neutral.',
    '  Peers disputed it for:',
    '    - the backoff caps at 5 attempts',
  ].join('\n');
  const RV_BLOCK = [
    '- A1 [major] **AMENDED**: Corrected claim.',
    '  Raiser\'s response: narrowed to the retry path',
  ].join('\n');
  const DATED = `Today's date is ${DATE}.`;

  test('REVIEW defense brief (intent absent) is byte-identical to the pre-W7 assembly', () => {
    expect(d.buildDefenseBrief({ findings: DEF_FINDINGS, date: DATE })).toBe(
      [d.DEBATE_NO_TOOLS_PREAMBLE, DATED, REVIEW_DEFENSE_FRAME, DEF_BLOCK,
        d.DEFENSE_CONTRACT].join('\n\n'));
  });

  test('TASK defense brief swaps ONLY the frame — same preamble, date, block, contract', () => {
    expect(d.buildDefenseBrief({ findings: DEF_FINDINGS, date: DATE, intent: 'task' })).toBe(
      [d.DEBATE_NO_TOOLS_PREAMBLE, DATED, TASK_DEFENSE_FRAME, DEF_BLOCK,
        d.DEFENSE_CONTRACT].join('\n\n'));
  });

  test('REVIEW re-vote bundle (intent absent) is byte-identical to the pre-W7 assembly', () => {
    expect(d.buildRevoteBundle({ findings: RV_FINDINGS, date: DATE })).toBe(
      [d.DEBATE_NO_TOOLS_PREAMBLE, DATED, REVIEW_REVOTE_FRAME, RV_BLOCK,
        d.REVOTE_CONTRACT].join('\n\n'));
  });

  test('TASK re-vote bundle swaps ONLY the frame — same preamble, date, block, contract', () => {
    expect(d.buildRevoteBundle({ findings: RV_FINDINGS, date: DATE, intent: 'task' })).toBe(
      [d.DEBATE_NO_TOOLS_PREAMBLE, DATED, TASK_REVOTE_FRAME, RV_BLOCK,
        d.REVOTE_CONTRACT].join('\n\n'));
  });

  test('the frames are disjoint in BOTH directions, on both builders', () => {
    const dTask = d.buildDefenseBrief({ findings: DEF_FINDINGS, date: DATE, intent: 'task' });
    const dRev = d.buildDefenseBrief({ findings: DEF_FINDINGS, date: DATE });
    expect(dTask).not.toContain('You reviewed an artifact');
    expect(dRev).not.toContain('You produced an answer');
    const rTask = d.buildRevoteBundle({ findings: RV_FINDINGS, date: DATE, intent: 'task' });
    const rRev = d.buildRevoteBundle({ findings: RV_FINDINGS, date: DATE });
    expect(rTask).not.toContain('adjudicated findings on this artifact');
    expect(rRev).not.toContain('adjudicated claims from this bench');
  });

  test('anything that is not the exact string \'task\' composes the review brief', () => {
    const dRev = d.buildDefenseBrief({ findings: DEF_FINDINGS, date: DATE });
    const rRev = d.buildRevoteBundle({ findings: RV_FINDINGS, date: DATE });
    for (const intent of [undefined, null, '', 'review', 'Task', 'TASK', 'tasks', 0, true]) {
      expect(d.buildDefenseBrief({ findings: DEF_FINDINGS, date: DATE, intent })).toBe(dRev);
      expect(d.buildRevoteBundle({ findings: RV_FINDINGS, date: DATE, intent })).toBe(rRev);
    }
  });

  test('a dateless brief still forks on intent (the date line is optional, the frame is not)', () => {
    const dTask = d.buildDefenseBrief({ findings: DEF_FINDINGS, intent: 'task' });
    expect(dTask).not.toContain('Today\'s date is');
    expect(dTask).toContain(TASK_DEFENSE_FRAME);
    const rTask = d.buildRevoteBundle({ findings: RV_FINDINGS, intent: 'task' });
    expect(rTask).not.toContain('Today\'s date is');
    expect(rTask).toContain(TASK_REVOTE_FRAME);
  });

  // The plan's "repair prompts ride the shared repair() — verify, don't fork".
  // Both repair builders carry the CONTRACT and no frame at all, so there is
  // nothing intent-shaped in them to fork; this pin reds if one ever grows a frame.
  test('repair prompts ride the shared repair() — frame-neutral in both intents', () => {
    const errors = [{ code: 'BAD_RESPONSES', detail: 'responses must be an array' }];
    const def = d.buildDefenseRepairPrompt({ errors, defense: 'prior text' });
    const rv = d.buildRevoteRepairPrompt({ errors, revote: 'prior text' });
    for (const t of [def, rv]) {
      expect(t).not.toContain('You reviewed an artifact');
      expect(t).not.toContain('You produced an answer');
      expect(t).not.toContain('You previously adjudicated');
    }
    expect(def).toContain(d.DEFENSE_CONTRACT);
    expect(rv).toContain(d.REVOTE_CONTRACT);
  });
});

describe('date-stamp on Stage-2 / chair briefings (spec §4.3)', () => {
  test('buildJudgeBundle prepends the date when given', () => {
    const bundle = s2.buildJudgeBundle({
      reviews: [{ label: 'Review A', text: 'a' }], findings: [{ id: 'A1', severity: 'nit', claim: 'c' }], date: DATE,
    });
    expect(bundle).toContain("Today's date is 2026-07-19.");
    expect(bundle.split('\n')[0]).toBe(s2.JUDGE_NO_TOOLS_PREAMBLE); // preamble is still line 1
  });
  test('buildJudgeBundle without a date is unchanged (v4.0 back-compat)', () => {
    const bundle = s2.buildJudgeBundle({
      reviews: [{ label: 'Review A', text: 'a' }], findings: [{ id: 'A1', severity: 'nit', claim: 'c' }],
    });
    expect(bundle).not.toContain("Today's date is");
  });
  test('buildChairPacket prepends the date when given', () => {
    const packet = s2.buildChairPacket({
      reviews: [{ model: 'deepseek', text: 'x' }], rankings: [], adjudications: [],
      tierCounts: { Confirmed: 0, Contested: 0, Singleton: 0, Disputed: 0 }, date: DATE,
    });
    expect(packet).toContain("Today's date is 2026-07-19.");
  });
});

// #307 step 4, Task 8: the `tree` option. With the judges reading the copy, the debate brief and bundle open with
// DEBATE_TREE_PREAMBLE in place of the no-tools preamble and are otherwise the same bytes; `tree` absent or not
// exactly true is today's output. The preamble text is a LITERAL (a pin that imports the constant cannot see it change).
describe('buildDefenseBrief / buildRevoteBundle `tree` (#307 step 4 Task 8)', () => {
  const TREE_PREAMBLE = 'Your working folder is a copy of the project under review. You may open files in it with read, glob and grep to check a claim, and you have no other tools. If you cannot check a claim, say so in your reason; a file missing from the copy is not proof that it does not exist. When you have finished checking, answer with the JSON block.';
  const DF = [{ id: 'A1', claim: 'The retry loop is infinite.', severity: 'major', peerVerdicts: ['dispute'], disputeReasons: ['caps at 5'] }];
  const RF = [{ id: 'A1', claim: 'Corrected claim.', severity: 'major', argument: 'narrowed', action: 'amend', amended: true }];
  const swapped = (text) => TREE_PREAMBLE + text.slice(d.DEBATE_NO_TOOLS_PREAMBLE.length);

  test('the preamble is one line of plain ASCII, exactly the briefed text', () => {
    const { DEBATE_TREE_PREAMBLE } = require('../../src/council/briefings-judge-tree');
    expect(DEBATE_TREE_PREAMBLE).toBe(TREE_PREAMBLE);
    expect(DEBATE_TREE_PREAMBLE).toMatch(/^[\x20-\x7e]+$/); // eslint-disable-line no-control-regex
  });

  test.each([undefined, 'task'])('tree: true (intent %s) changes ONLY the first part, on both builders', (intent) => {
    const base = { date: DATE, intent };
    const defence = d.buildDefenseBrief({ ...base, findings: DF });
    const revote = d.buildRevoteBundle({ ...base, findings: RF });
    expect(d.buildDefenseBrief({ ...base, findings: DF, tree: true })).toBe(swapped(defence));
    expect(d.buildRevoteBundle({ ...base, findings: RF, tree: true })).toBe(swapped(revote));
    expect(d.buildDefenseBrief({ ...base, findings: DF, tree: true }).startsWith(TREE_PREAMBLE + '\n\n')).toBe(true);
  });

  test('tree absent, false or not exactly true is today\'s output', () => {
    const defence = d.buildDefenseBrief({ date: DATE, findings: DF });
    const revote = d.buildRevoteBundle({ date: DATE, findings: RF });
    for (const tree of [undefined, false, null, 0, 1, 'true']) {
      expect(d.buildDefenseBrief({ date: DATE, findings: DF, tree })).toBe(defence);
      expect(d.buildRevoteBundle({ date: DATE, findings: RF, tree })).toBe(revote);
    }
    expect(defence.startsWith(d.DEBATE_NO_TOOLS_PREAMBLE)).toBe(true);
  });

  test('the repair builders are unchanged: no-tools text, no tree wording, whatever the run does', () => {
    const errors = [{ code: 'X', detail: 'y' }];
    expect(d.buildDefenseRepairPrompt({ errors, defense: 'prior' })).not.toContain('working folder');
    expect(d.buildRevoteRepairPrompt({ errors, revote: 'prior' })).not.toContain('working folder');
    expect(d.buildDefenseRepairPrompt({ errors, defense: 'prior' }).startsWith('Do NOT use any tools or read any files')).toBe(true);
  });
});
