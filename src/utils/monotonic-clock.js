/**
 * A clock that never goes back (ruling R13, BACKLOG B-CL-32 (a)): engine-prepare.js :: context's default clock, so
 * every budget of a preparation (its deadline, each lock wait, npm's own limit in engine-prepare-folder.js ::
 * superviseNpm) is measured on it. A wall clock set back during the preparation no longer gives a later folder fresh
 * time. Its readings are the wall time when it was made plus the monotonic time elapsed since, so a timestamp taken from
 * it (the failure record's `at`, a stage's `since`) stays wall-clock-like.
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
