// tests/utils/monotonic-clock.test.js
'use strict';

/**
 * src/utils/monotonic-clock.js :: anchoredClock (ruling R13, council finding C2 on PR 355): engine preparation's
 * default clock. Both of its sources are injected fakes here, so no real clock is read.
 */
const { anchoredClock } = require('../../src/utils/monotonic-clock');

describe('anchoredClock (R13)', () => {
  const W0 = 1765000000000; // a wall time in ms since the epoch

  test('starts at the wall time and advances with the monotonic clock only: a wall clock set back an hour moves it not at all', () => {
    let wall = W0;
    let mono = 5000.25; // performance.now's kind of reading: ms since some origin, fractional
    const now = anchoredClock({ wall: () => wall, mono: () => mono });
    const readings = [now()];
    mono += 1000;
    readings.push(now());
    wall -= 3600000; // the wall clock is set back an hour
    readings.push(now());
    mono += 2000;
    wall += 10; // and drifts on from there
    readings.push(now());
    expect(readings).toEqual([W0, W0 + 1000, W0 + 1000, W0 + 3000]);
    for (let i = 1; i < readings.length; i += 1) { expect(readings[i]).toBeGreaterThanOrEqual(readings[i - 1]); }
  });

  test('whole milliseconds, as Date.now gives them, and never lower than an earlier reading', () => {
    let mono = 0.4;
    const now = anchoredClock({ wall: () => W0, mono: () => mono });
    const readings = [];
    for (const step of [0.3, 0.2, 0.6, 0, 1.9, 0.05]) {
      mono += step;
      readings.push(now());
    }
    expect(readings.every(Number.isInteger)).toBe(true);
    expect(readings).toEqual([...readings].sort((a, b) => a - b));
    expect(readings[readings.length - 1]).toBe(W0 + 3); // 3.05 ms elapsed, rounded down
  });

  test('the wall clock is read once, when the clock is made', () => {
    const wall = jest.fn(() => W0);
    let mono = 10;
    const now = anchoredClock({ wall, mono: () => mono });
    mono += 50;
    now();
    now();
    expect(wall).toHaveBeenCalledTimes(1);
    expect(now()).toBe(W0 + 50);
  });

  test('defaults: Date.now anchors it and performance.now advances it', () => {
    jest.spyOn(Date, 'now').mockReturnValue(W0);
    let mono = 100;
    jest.spyOn(performance, 'now').mockImplementation(() => mono);
    try {
      const now = anchoredClock();
      Date.now.mockReturnValue(W0 - 3600000);
      mono += 250;
      expect(now()).toBe(W0 + 250);
    } finally {
      jest.restoreAllMocks();
    }
  });
});
