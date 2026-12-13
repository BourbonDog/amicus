/**
 * A clock that never goes back, for an engine preparation's budgets (ruling R13, BACKLOG B-CL-32 (a)).
 * It is engine-prepare.js :: context's default `now`, so every budget and duration of a preparation (its deadline,
 * each lock wait, npm's own limit in engine-prepare-folder.js :: superviseNpm) is measured on it. A wall clock set
 * back during the preparation no longer gives a later folder fresh time. Its readings are the wall time when it was
 * made plus the monotonic time elapsed since. Dates are not taken from it: the failure record's `at` and its 24 h
 * back-off (R13.1) and the stage's `since` (R13.2), which other processes and mcp-engine-prepare.js :: startedSince
 * compare with wall-clock times, use the wall clock (context's `wall`). A record dated by this clock after the wall
 * clock was set back would be ignored as future-dated, and the back-off would not engage.
 */
'use strict';

/**
 * Make a clock anchored now: wall() once, then mono()'s advance added to it, in whole milliseconds (rounded down, as
 * Date.now gives them). Its readings never decrease while mono() does not.
 * @param {{wall?: () => number, mono?: () => number}} [sources] wall: ms since the epoch (default Date.now); mono: a
 *   monotonic reading in ms (default performance.now)
 * @returns {() => number}
 */
function anchoredClock({ wall = () => Date.now(), mono = () => performance.now() } = {}) {
  const base = wall();
  const start = mono();
  return () => Math.floor(base + (mono() - start));
}

module.exports = { anchoredClock };
