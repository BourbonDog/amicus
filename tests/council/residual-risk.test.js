'use strict';

/**
 * Issue 378: a task chair could write "RESIDUAL RISK: none" over votes nobody
 * could verify. `council/residual-risk.js` says so in an info note.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { saysNoResidualRisk, residualRiskNote } = require('../../src/council/residual-risk');
const { makeDegrade } = require('../../src/utils/degrade');
const chair = require('../../src/council/briefings-chair');
const { runCouncil } = require('../../src/council/run');
const { scriptedLaunchers, happyScript, baseOptions, judgeOut, mkLeg, okWave } =
  require('./helpers/fake-launchers');

// The first two shapes are copied from two real task runs; the last two are the
// other ways real chairs write the section.
const ONE_LINE = 'RESIDUAL RISK: none — no load-bearing claim was disputed.';
const HEADING_THEN_LINE = '## RESIDUAL RISK\n\nRESIDUAL RISK: none — no load-bearing claim was disputed.\n\n'
  + 'One unchecked item, not load-bearing to the decision: the exact current OneDrive/M365 Personal storage allotment.';
const HEADING_THEN_LIST = '## RESIDUAL RISK\n\n- The restore has never been tested.\n- Price is from memory.';
const HEADING_THEN_PROSE = '## RESIDUAL RISK\n\nThe answer still depends on a restore nobody has tested.';

describe('saysNoResidualRisk', () => {
  test.each([
    ['the one-line form', ONE_LINE],
    ['a heading followed by that line', HEADING_THEN_LINE],
    ['bold, with the word on the next line', '**Residual Risk**\n\nNone.'],
    ['a repeated heading with a bare none', '## RESIDUAL RISK\n\n**RESIDUAL RISK:** none'],
    // Named mutant "RISKSPLURAL": drop the `s?`; reddens tests/council/residual-risk.test.js "%s is read as none".
    ['the plural, on one line', 'RESIDUAL RISKS: none.'],
    ['the plural, repeated under a heading', '## RESIDUAL RISK\n\nRESIDUAL RISKS: none'],
    // Named mutant "NONEOFLINES": `\s` for the lookahead's space and tab; reddens tests/council/residual-risk.test.js "%s is read as none".
    ['"None", then a new paragraph that starts with "Of"', 'RESIDUAL RISK: None\n\nOf the claims, A1 could not be verified.'],
  ])('%s is read as none', (_n, text) => {
    expect(saysNoResidualRisk(`Synthesis.\n\n${text}\n\nANSWER: Converged`)).toBe(true);
  });

  // Named mutant "NONEOF": drop the `(?![ \t*_]+of\b)` lookahead; reddens tests/council/residual-risk.test.js "%s is not read as none".
  test.each([
    ['a heading followed by a list', HEADING_THEN_LIST],
    ['a heading followed by prose', HEADING_THEN_PROSE],
    ['"None of the disputed claims…"', '## RESIDUAL RISK\n\nNone of the disputed claims were resolved.'],
    ['"**None** of the disputed claims…"', '## RESIDUAL RISK\n\n**None** of the disputed claims were resolved.'],
    ['"none" elsewhere in the text', 'None of this is new. There are none.\n\n## RESIDUAL RISK\n\nThe price.'],
    ['a word that only starts with none', 'RESIDUAL RISK: nonetheless, the price is open.'],
    ['no chair text', null],
    ['an empty string', ''],
  ])('%s is not read as none', (_n, text) => {
    expect(saysNoResidualRisk(text)).toBe(false);
  });
});

describe('residualRiskNote', () => {
  const finding = (id, verdicts, tier = 'Confirmed') => ({
    id, tier, adjudications: verdicts.map((verdict, i) => ({ judge: `j${i}`, verdict })),
  });
  const record = { findings: [
    finding('A1', ['agree', 'unverifiable', 'agree']),
    finding('B1', ['agree', 'agree']),
    finding('C2', ['neutral'], 'Unchecked'),
  ] };
  const clean = { findings: [finding('B1', ['agree', 'agree', 'dispute'], 'Contested')] };
  const note = (over) => residualRiskNote({ intent: 'task', chairText: ONE_LINE, record, ...over });

  // Named mutant "UNVERIFIABLEIGNORED": filter on the Unchecked tier alone; reddens this test.
  // Named mutant "UNCHECKEDIGNORED": filter on the vote alone; reddens this test.
  test('names the claims with an unverifiable vote or in tier Unchecked, in record order', () => {
    expect(note()).toEqual({
      kind: 'info', channel: 'residual-risk-none',
      what: 'the chair reported no residual risk',
      why: 'could not be verified: A1, C2',
      effect: 'check those claims yourself before relying on the answer',
    });
    expect(() => makeDegrade(note())).not.toThrow();
  });

  // Named mutant "REVIEWTOO": drop the intent check; reddens this test.
  // Named mutant "EMPTYNOTE": drop the `open.length === 0` return; reddens this test.
  test('null for a review run, clean votes, a chair that did not say none, and no chair text', () => {
    expect(note({ intent: 'review' })).toBeNull();
    expect(note({ intent: undefined })).toBeNull();
    expect(note({ record: clean })).toBeNull();
    expect(note({ chairText: HEADING_THEN_LIST })).toBeNull();
    expect(note({ chairText: null })).toBeNull();
  });
});

describe('through the driver', () => {
  let tmp;
  beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'council-risk-')); });
  afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

  const run = async (b1) => {
    const script = happyScript();
    const votes = (b) => [{ id: 'A1', verdict: 'agree' }, { id: 'B1', verdict: b }, { id: 'C1', verdict: 'agree' }];
    const order = ['Review A', 'Review B', 'Review C'];
    script['abc123-s2'] = () => okWave([mkLeg('gemini', judgeOut(order, votes(b1))),
      mkLeg('gpt', judgeOut(order, votes('agree'))), mkLeg('qwen', judgeOut(order, votes('agree')))]);
    script['abc123-ch1'] = () => okWave([mkLeg('deepseek', `Synthesis.\n\n${ONE_LINE}\n\nANSWER: Converged`)]);
    const res = await runCouncil(baseOptions(tmp, { intent: 'task' }), { launchers: scriptedLaunchers(script),
      appendRunFn: jest.fn(), statsFn: () => [], installSignalAbortFn: () => () => {} });
    const read = (f) => fs.readFileSync(path.join(tmp, 'council-abc123', f), 'utf-8');
    return { ...res, verdict: JSON.parse(read('verdict.json')), html: read('report.html') };
  };
  const mine = (v) => (v.degrades || []).filter(d => d.channel === 'residual-risk-none');

  // Named mutant "NOTEAFTERVERDICT": make the note after writeVerdictFiles in run-finish.js; reddens this test.
  test('the note reaches verdict.json and the report\'s Notes, and the exit code does not move', async () => {
    const { exitCode, verdict, html } = await run('unverifiable');
    expect(exitCode).toBe(0);
    expect(mine(verdict)).toHaveLength(1);
    expect(mine(verdict)[0].why).toBe('could not be verified: B1');
    expect(html.slice(html.indexOf('Notes'))).toContain('could not be verified: B1');
    expect(html).not.toContain('What was lost');
  });

  test('clean votes: no note', async () => {
    const { exitCode, verdict } = await run('agree');
    expect(exitCode).toBe(0);
    expect(mine(verdict)).toEqual([]);
  });
});

// The new closing rule is task-only.
test('the review chair templates are byte-identical to before issue 378', () => {
  const sha = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);
  expect([sha(chair.CHAIR_TASK), sha(chair.CHAIR_TASK_NO_FINDINGS)]).toEqual(['0df2bcd28fb601db', '01e94a9be76468d6']);
});
