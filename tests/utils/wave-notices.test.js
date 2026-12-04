// tests/utils/wave-notices.test.js
'use strict';

/** A wave document (utils/result-schema.js :: buildWaveResult) carries its own notices, then this process's. */
const P = require('../../src/utils/process-notices');
const { buildWaveResult } = require('../../src/utils/result-schema');

afterEach(() => { P.resetProcessNotices(); });

test('a wave document carries its own notices, then this process\'s', () => {
  expect(buildWaveResult({ waveId: 'w1', notices: ['leg notice'] }).notices).toEqual(['leg notice']);
  P.recordProcessNotice('Notice: z.');
  expect(buildWaveResult({ waveId: 'w1', notices: ['leg notice'] }).notices).toEqual(['leg notice', 'z.']);
  expect(buildWaveResult({ waveId: 'w1' }).notices).toEqual(['z.']);
});

// GREEN at base (preservation): a wave document always has the array.
test('nothing to carry: a wave document still has an empty notices array', () => {
  expect(buildWaveResult({ waveId: 'w1' }).notices).toEqual([]);
});
