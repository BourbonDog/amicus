'use strict';
/**
 * The resolver's per-call memo (src/utils/fence-memo.js) lasts exactly one reader call: it is closed
 * when withFenceMemo's function returns, or when the promise it returned settles. A timer or a promise
 * continuation created inside the call carries the memo along (AsyncLocalStorage), and a CLOSED memo
 * answers nothing and stores nothing, so such a continuation sees the tree as it is when it runs.
 * Model filesystem only; every real filesystem call is refused.
 */
const { installFsTouchSpy } = require('../helpers/fs-touch-spy');
const { modelFs } = require('../helpers/model-fs');
const { withFenceMemo, currentFenceMemo } = require('../../src/utils/fence-memo');
const { fenceRunDir } = require('../../src/utils/path-fence');

const realpaths = (m) => m.calls.filter(([op]) => op === 'realpath').length;

describe('a continuation created inside withFenceMemo does not keep the memo', () => {
  let spy;
  beforeEach(() => { spy = installFsTouchSpy(['']); });
  afterEach(() => { spy.uninstall(); jest.useRealTimers(); });

  test('a timer started inside a synchronous call: after the call returns it sees no memo, and a changed tree', async () => {
    const m = modelFs('linux', { '/p': 'dir', '/p/r1': 'dir' });
    const fence = () => fenceRunDir('/p', '/p/r1', { fs: m.fs, platform: 'linux' });
    let later;
    const first = withFenceMemo(() => {
      setTimeout(() => { later = { memo: currentFenceMemo(), r: fence() }; }, 0);
      return fence();
    });
    expect(first.ok).toBe(true);
    m.set('/p/r1/run.json', { link: '/elsewhere' });
    await new Promise((resolve) => { setTimeout(resolve, 5); });
    expect(later.memo).toBeNull();
    expect(later.r).toEqual({ ok: false, reason: 'escapes', link: 'run.json' });
    expect(realpaths(m)).toBe(2);
  });

  test('an interval started inside an async call: every tick after the promise settled asks the filesystem again', async () => {
    const m = modelFs('linux', { '/p': 'dir', '/p/r1': 'dir' });
    const fence = () => fenceRunDir('/p', '/p/r1', { fs: m.fs, platform: 'linux' });
    const ticks = [];
    let timer;
    await withFenceMemo(async () => {
      fence();
      await Promise.resolve();
      timer = setInterval(() => { ticks.push(fence().ok); }, 1);
    });
    await new Promise((resolve) => { setTimeout(resolve, 10); });
    m.set('/p/r1/run.json', { link: '/elsewhere' });
    const n = ticks.length;
    await new Promise((resolve) => { setTimeout(resolve, 10); });
    clearInterval(timer);
    expect(ticks.slice(n)).toContain(false);
  });

  // Measured: jest's fake timers run a callback from the test's own context, so AsyncLocalStorage does not
  // carry the store into it. The leak is checked on the memo object itself: one a continuation holds is
  // closed once the call is over, and a closed memo neither answers nor stores.
  test('with fake timers: a memo a timer holds is closed once the call returns, and remembers nothing', () => {
    jest.useFakeTimers();
    const m = modelFs('linux', { '/p': 'dir', '/p/r1': 'dir' });
    let held = null; const answers = [];
    withFenceMemo(() => {
      held = currentFenceMemo();
      setTimeout(() => { for (let i = 0; i < 2; i++) { answers.push(fenceRunDir('/p', '/p/r1', { fs: m.fs, platform: 'linux', memo: held }).ok); } }, 1000);
    });
    jest.advanceTimersByTime(1000);
    expect(held.closed).toBe(true);
    expect(answers).toEqual([true, true]);
    expect(realpaths(m)).toBe(2); // asked twice: the closed memo stored nothing
    expect(held.lstat.size + held.list.size + held.real.size + held.readlink.size).toBe(0);
  });

  test('within the call the memo still answers (control)', async () => {
    const m = modelFs('linux', { '/p': 'dir', '/p/r1': 'dir' });
    const fence = () => fenceRunDir('/p', '/p/r1', { fs: m.fs, platform: 'linux' });
    await withFenceMemo(async () => {
      fence();
      await new Promise((resolve) => { setTimeout(resolve, 1); });
      expect(currentFenceMemo()).not.toBeNull();
      fence();
    });
    expect(realpaths(m)).toBe(1);
  });
});
