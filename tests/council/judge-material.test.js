// tests/council/judge-material.test.js
'use strict';
// Owner ruling 2026-12-06 (after the first council round on PR #315): the material a REVIEW judge is
// shown is capped at JUDGE_MATERIAL_CAP_CHARS, the cut is the last line inside the fence, and it is
// announced (a `judge-material-cut` info note) and recorded (coverage parts[0].judgeMaterial).
// RED at HEAD: everything in "judgeMaterial", "the bundle", "the note", "coverage". GREEN at HEAD
// (preservation, proved by a named mutant): "under the cap ... byte-identical" and "a record without
// judgeMaterial prints what it printed".
const fb = require('../../src/council/briefing-fence');
const s2 = require('../../src/council/briefings-stage2');
const { judgeMaterialCutNote } = require('../../src/council/judge-material-note');
const { makeDegrade, DEGRADE_CHANNELS } = require('../../src/utils/degrade');
const cov = require('../../src/council/coverage');

const CAP = 300000;
const REVIEWS = [{ label: 'Review A', text: 'A says x.' }];
const FINDINGS = [{ id: 'A1', severity: 'major', claim: 'c1' }];
const bundle = (briefing) => s2.buildJudgeBundle({ reviews: REVIEWS, findings: FINDINGS, date: '2026-12-06', briefing });
const FENCE_CLOSE = '</council_briefing>';

describe('judgeMaterial', () => {
  test('the cap is 300000', () => { expect(fb.JUDGE_MATERIAL_CAP_CHARS).toBe(CAP); });

  test('under the cap, and exactly at it: the whole trimmed text, not cut', () => {
    expect(fb.judgeMaterial('  abc \n')).toEqual({ text: 'abc', shown: 3, total: 3, cut: false });
    const exact = 'x'.repeat(CAP);
    expect(fb.judgeMaterial(exact)).toEqual({ text: exact, shown: CAP, total: CAP, cut: false });
    expect(fb.judgeMaterial(undefined)).toEqual({ text: '', shown: 0, total: 0, cut: false });
    expect(fb.judgeMaterial(42)).toEqual({ text: '', shown: 0, total: 0, cut: false });
  });

  test('one over the cap with a newline in the last 2000: cut at the last newline at or before the cap', () => {
    const head = 'y'.repeat(CAP - 100);
    const text = `${head}\nlast line kept?\n${'z'.repeat(500)}`;
    const m = fb.judgeMaterial(text);
    expect(m.cut).toBe(true);
    expect(m.text).toBe(`${head}\nlast line kept?`);
    expect(m.shown).toBe(m.text.length);
    expect(m.total).toBe(text.length);
  });

  test('no newline in the last 2000 characters before the cap: cut exactly at the cap', () => {
    const text = `a\n${'q'.repeat(CAP + 50)}`;
    const m = fb.judgeMaterial(text);
    expect(m.shown).toBe(CAP);
    expect(m.text).toBe(text.slice(0, CAP));
  });

  test('a newline exactly 2000 characters before the cap is used; one 2001 before is not', () => {
    const near = `${'n'.repeat(CAP - 2000)}\n${'m'.repeat(CAP)}`; // newline at index CAP-2000: inside the window
    expect(fb.judgeMaterial(near).shown).toBe(CAP - 2000);
    const far = `${'n'.repeat(CAP - 2001)}\n${'m'.repeat(CAP)}`;
    expect(fb.judgeMaterial(far).shown).toBe(CAP);
  });

  test('never cuts inside a surrogate pair', () => {
    const text = `${'a'.repeat(CAP - 1)}\u{1F600}${'b'.repeat(10)}`; // the pair straddles the cap
    const m = fb.judgeMaterial(text);
    expect(m.shown).toBe(CAP - 1);
    const lastUnit = m.text.charCodeAt(m.text.length - 1);
    expect(lastUnit >= 0xd800 && lastUnit <= 0xdbff).toBe(false);
  });

  test('the notice line is plain integers, no separators', () => {
    expect(fb.cutNotice({ shown: 299000, total: 1234567 }))
      .toBe('[material cut to fit: 299000 of 1234567 characters shown; the rest was not shown to you]');
  });
});

describe('the bundle', () => {
  // Named mutant "CAPIGNORED": judgeMaterial returns the whole text and cut:false; reddens tests/council/judge-material.test.js "over the cap the fence closes on the notice line".
  // Named mutant "NOTICEOUTSIDEFENCE": push the notice after fenceWith(...) instead of inside; reddens tests/council/judge-material.test.js "over the cap the fence closes on the notice line".
  // Named mutant "CAPALWAYSNOTICE": append the notice whatever `cut` says; reddens tests/council/judge-material.test.js "under the cap and exactly at it the bundle has no notice line".
  test('over the cap the fence closes on the notice line, and the shown text is the decision judgeMaterial made', () => {
    const text = `${'l\n'.repeat(CAP)}`;
    const m = fb.judgeMaterial(text);
    const out = bundle(text);
    expect(out.endsWith(`\n${fb.cutNotice(m)}\n${FENCE_CLOSE}`)).toBe(true);
    expect(out.split('[material cut to fit:').length - 1).toBe(1);
    expect(out).toContain(`\n\n${m.text}\n${fb.cutNotice(m)}\n${FENCE_CLOSE}`);
    expect(out.length).toBeLessThan(CAP + 5000);
  });

  test('under the cap and exactly at it the bundle has no notice line', () => {
    const exact = 'x'.repeat(CAP);
    expect(bundle(exact)).not.toContain('[material cut to fit');
    expect(bundle(exact).endsWith(`${exact}\n${FENCE_CLOSE}`)).toBe(true);
    expect(bundle('short')).not.toContain('[material cut to fit');
  });

  test('a briefing under the cap builds exactly the bundle the branch built before (pinned in briefings-stage2-material.test.js, BASELINE); here the fenced tail', () => {
    const out = bundle('function f() {}');
    expect(out.endsWith('<council_briefing purpose="background_reference_only">\n' + s2.MATERIAL_FENCE_LEAD_IN + '\n\nfunction f() {}\n</council_briefing>')).toBe(true);
  });
});

describe('the note', () => {
  test('the channel is registered and the record is kind info, in the house voice', () => {
    expect(DEGRADE_CHANNELS.has('judge-material-cut')).toBe(true);
    const rec = makeDegrade(judgeMaterialCutNote({ shown: 299000, total: 1234567 }));
    expect(rec.kind).toBe('info');
    expect(rec.channel).toBe('judge-material-cut');
    expect(rec.what).toBe('review judges were shown part of the material');
    expect(rec.why).toBe('the briefing is 1234567 characters and the judge bundle carries at most 300000');
    expect(rec.effect).toBe('judges could check findings against the first 299000 characters only; findings about the rest may be voted unverifiable');
    expect(rec.remedy).toBe('send a smaller briefing, or split the review');
  });
});

describe('coverage', () => {
  const base = (parts, extra = {}) => ({ access: 'briefing-only', tools: { seats: [], judges: [] }, parts, ...extra });
  const part = (m) => ({ briefingBytes: 5, ...(m ? { judgeMaterial: m } : {}) });

  test('buildCoverage: a review run with a briefing records what the judges were shown; an empty briefing records nothing', () => {
    const c = cov.buildCoverage({ briefing: 'abc' }, null);
    expect(c.parts[0].judgeMaterial).toEqual({ shown: 3, total: 3 });
    expect('judgeMaterial' in cov.buildCoverage({ briefing: '' }, null).parts[0]).toBe(false);
    expect('judgeMaterial' in cov.buildCoverage({ briefing: '  ' }, null).parts[0]).toBe(false);
    const big = cov.buildCoverage({ briefing: 'x'.repeat(CAP + 10) }, null);
    expect(big.parts[0].judgeMaterial).toEqual({ shown: CAP, total: CAP + 10 });
  });

  test('buildCoverage: a task run shows the judges the whole briefing', () => {
    const c = cov.buildCoverage({ briefing: 'x'.repeat(CAP + 10), intent: 'task' }, null);
    expect(c.parts[0].judgeMaterial).toEqual({ shown: CAP + 10, total: CAP + 10 });
  });

  test('the line ends with "; judges: no tools, material prepared for judges in full" when all of it is prepared', () => {
    expect(cov.coverageLine(base([part({ shown: 3, total: 3 })])))
      .toBe('Coverage: not declared; the council saw the briefing only (5 bytes); seats: no tools; judges: no tools, material prepared for judges in full');
  });

  test('and "material prepared for judges: N of M characters" (thousands grouped) when it was cut', () => {
    expect(cov.coverageLine(base([part({ shown: 299000, total: 1234567 })])))
      .toBe('Coverage: not declared; the council saw the briefing only (5 bytes); seats: no tools; judges: no tools, material prepared for judges: 299,000 of 1,234,567 characters');
  });

  test('a record without judgeMaterial prints exactly what it printed', () => {
    expect(cov.coverageLine(base([part(null)])))
      .toBe('Coverage: not declared; the council saw the briefing only (5 bytes); seats: no tools; judges: no tools');
  });

  test('todowrite is not a web tool: the briefing-only wording, tools still listed after seats:', () => {
    const c = base([{ briefingBytes: 5, shown: { bytes: 1, files: 1 }, total: { bytes: 2, files: 2 } }], { tools: { seats: ['todowrite'], judges: [] } });
    expect(cov.coverageLine(c)).toBe('Coverage: briefing only, 5 bytes; shown 1 of 2 bytes and 1 of 2 files; seats: todowrite; judges: no tools');
    const w = base([{ briefingBytes: 5, shown: { bytes: 1, files: 1 }, total: { bytes: 2, files: 2 } }], { tools: { seats: ['todowrite', 'webfetch'], judges: [] } });
    expect(cov.coverageLine(w)).toContain('briefing plus web tools');
    const u = base([part(null)], { tools: { seats: ['todowrite'], judges: [] } });
    expect(cov.coverageLine(u)).toBe('Coverage: not declared; the council saw the briefing only (5 bytes); seats: todowrite; judges: no tools');
    const ws = base([part(null)], { tools: { seats: ['websearch'], judges: [] } });
    expect(cov.coverageLine(ws)).toContain('the briefing and what its web tools fetched');
  });

  test.each([
    [{ shown: -1, total: 3 }], [{ shown: 4, total: 3 }], [{ shown: 1.5, total: 3 }], [{ shown: 1 }], ['x'], [null],
  ])('sanitizeCoverage drops a record whose judgeMaterial is %j', (m) => {
    expect(cov.sanitizeCoverage(base([{ briefingBytes: 5, judgeMaterial: m }]))).toBeNull();
  });

  test('sanitizeCoverage keeps a valid judgeMaterial and copies only its two numbers', () => {
    const k = cov.sanitizeCoverage(base([{ briefingBytes: 5, judgeMaterial: { shown: 2, total: 3, extra: 'x' } }]));
    expect(k.parts[0].judgeMaterial).toEqual({ shown: 2, total: 3 });
  });

  test.each([
    ['shown bytes over total', { shown: { bytes: 5, files: 1 }, total: { bytes: 4, files: 2 } }],
    ['shown files over total', { shown: { bytes: 1, files: 3 }, total: { bytes: 4, files: 2 } }],
    ['shown without total', { shown: { bytes: 1, files: 1 } }],
    ['total without shown', { total: { bytes: 1, files: 1 } }],
  ])('sanitizeCoverage drops a record with %s', (_n, pair) => {
    expect(cov.sanitizeCoverage(base([{ briefingBytes: 5, ...pair }]))).toBeNull();
    expect(cov.coverageLine(base([{ briefingBytes: 5, ...pair }]))).toBeNull();
  });

  test('sanitizeCoverage keeps shown equal to total', () => {
    expect(cov.sanitizeCoverage(base([{ briefingBytes: 5, shown: { bytes: 4, files: 2 }, total: { bytes: 4, files: 2 } }]))).not.toBeNull();
  });
});
