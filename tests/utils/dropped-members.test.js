// tests/utils/dropped-members.test.js
'use strict';

/**
 * ONE home for "seat <member> was not seated" (src/utils/dropped-members.js).
 * council/run-degrade.js :: noteDroppedMembers builds its degrade record's
 * `what` from droppedMemberWhat; the fanout surfaces print droppedMemberLine
 * (tests/fanout-council-dropped.test.js, tests/mcp-fanout-council-dropped.test.js).
 *
 * Named mutant ONEHOME (run-degrade.js re-spells the sentence inline:
 * `what: droppedMemberWhat(dm),` -> `what: \`seat ${dm.member} was not seated\`,`):
 * RED "takes its `what` from the leaf" below; the unmocked wording test stays
 * green (the inline spelling is identical today, which is exactly why the
 * sentinel test exists).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

afterEach(() => { jest.dontMock('../../src/utils/dropped-members'); jest.resetModules(); });

describe('dropped-members: the sentence', () => {
  test('droppedMemberWhat names the seat', () => {
    const { droppedMemberWhat } = require('../../src/utils/dropped-members');
    expect(droppedMemberWhat({ member: 'gpt-pro' })).toBe('seat gpt-pro was not seated');
  });

  test('droppedMemberLine is "<what> — <reason>", the shape formatDegrade prints', () => {
    const { droppedMemberLine } = require('../../src/utils/dropped-members');
    expect(droppedMemberLine({ member: 'gemini-pro', reason: 'resolved id is not present in the cached model catalog' }))
      .toBe('seat gemini-pro was not seated — resolved id is not present in the cached model catalog');
  });
});

describe('council/run-degrade.js :: noteDroppedMembers', () => {
  function run(dropped) {
    const { createDegradeSink, noteDroppedMembers } = require('../../src/council/run-degrade');
    const runDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dropped-members-'));
    const lines = [];
    try {
      const sink = createDegradeSink({ runDir, degraded: { value: false }, write: (s) => lines.push(s) });
      noteDroppedMembers(sink, dropped);
      return { lines, what: sink.all().map((r) => r.what) };
    } finally { fs.rmSync(runDir, { recursive: true, force: true }); }
  }

  test('takes its `what` from the leaf (a sentinel proves the sentence is not re-spelled inline)', () => {
    jest.resetModules();
    jest.doMock('../../src/utils/dropped-members', () => ({ droppedMemberWhat: (dm) => `SENTINEL(${dm.member})`, droppedMemberReason: (dm) => dm.reason }));
    const out = run([{ member: 'gpt-pro', reason: 'r' }]);
    expect(out.what).toEqual(['SENTINEL(gpt-pro)']);
    expect(out.lines[0]).toBe('Notice: SENTINEL(gpt-pro) — r. the bench is smaller than the preset requested; the run will exit degraded (2).\n');
  });

  test('unmocked, the printed notice is byte-identical to what the sink printed before the extraction', () => {
    const out = run([{ member: 'gpt-pro', reason: 'r' }]);
    expect(out.lines).toEqual(['Notice: seat gpt-pro was not seated — r. the bench is smaller than the preset requested; the run will exit degraded (2).\n']);
  });
});
