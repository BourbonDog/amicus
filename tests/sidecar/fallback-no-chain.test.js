// tests/sidecar/fallback-no-chain.test.js
'use strict';

/**
 * Review I1 (release 4.22.0): with fallback on (`--fallback` or `fallbacks.enabled`), a leg that fails on a capacity
 * signal (rate limit or overload) but has no fallback chain used to fail with no word: runLegWithFallback broke out of
 * its loop and wrote no event, no `fallback` field and no `fallbackSkipped` record. It now leaves one record on the leg,
 * `fallbackSkipped` with no candidates and a `noChain` block, whose notice names why and the fallbacks.chains key that
 * would give the leg a chain. The leg still fails as before. A fan-out wave prints the notice as a `Notice:` line; a
 * council raises it as a note (tests/council/fallback-skipped-note.test.js).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { runLegWithFallback } = require('../../src/sidecar/fanout-leg');
const { createEventTail, EVENTS_FILE } = require('../../src/observe/events');
const { getSessionDir } = require('../../src/session-manager');

const QWEN_CODER = 'openrouter/qwen/qwen3-coder-next';
const CHEAP = 'openrouter/qwen/qwen-cheap';
const NOTICE = `no fallback chain for leg g1-1 (${QWEN_CODER}, failed on rate-limit): its id names no single tier; ` +
  `set one in fallbacks.chains under "${QWEN_CODER}", or under "qwen" for every qwen model without its own key`;

let projects = [];
afterEach(() => { for (const p of projects) { fs.rmSync(p, { recursive: true, force: true }); } projects = []; });

/** runLegWithFallback on a qwen-coder leg whose first attempt fails with `error`; any substitute completes. */
async function run({ fallback = {}, error = 'HTTP 429 Too Many Requests' } = {}) {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'fb-nochain-'));
  projects.push(project);
  const runOnce = jest.fn(async ({ model }) => (model === QWEN_CODER
    ? { legId: 'g1-1', status: 'error', model, reason: error }
    : { legId: 'g1-1', status: 'complete', model }));
  const doc = await runLegWithFallback({
    leg: { model: QWEN_CODER, modelInput: 'qwen-coder' }, legId: 'g1-1', waveId: 'g1', project,
    fallback: { enabled: true, maxSubstitutions: 2, chains: {}, ...fallback }, catalog: [], maxCostPerMtok: 60,
  }, { runOnce, resolveRoute: async ({ model }) => ({ kind: 'resolved', executableId: model, gateway: 'openrouter' }), spendDir: project });
  const events = createEventTail(path.join(getSessionDir(project, 'g1'), EVENTS_FILE)).poll();
  return { doc, runOnce, events };
}

describe('a capacity-failed leg with fallback on and no chain says so', () => {
  test('one record on the leg: no candidates, why, the keys, and a notice naming them; the leg still fails', async () => {
    const { doc, runOnce, events } = await run();
    expect(runOnce).toHaveBeenCalledTimes(1);
    expect(doc.status).toBe('error');
    expect(doc.model).toBe(QWEN_CODER);
    expect(doc.fallback).toBeUndefined();
    expect(events.some((e) => e.event === 'leg-fallback')).toBe(false);
    expect(doc.fallbackSkipped).toEqual({ gateway: 'auto', candidates: [],
      noChain: { model: QWEN_CODER, why: 'its id names no single tier', keys: [QWEN_CODER, 'qwen'] }, notice: NOTICE });
  });

  test('an overload reads the same, with its own class', async () => {
    const { doc } = await run({ error: 'HTTP 503 Service Unavailable: overloaded' });
    expect(doc.fallbackSkipped.notice).toBe(NOTICE.replace('failed on rate-limit', 'failed on overload'));
  });

  test('a chain keyed by the alias the user typed is not read, so the note still names the keys that are', async () => {
    const { doc, runOnce } = await run({ fallback: { chains: { 'qwen-coder': [CHEAP] } } });
    expect(runOnce).toHaveBeenCalledTimes(1);
    expect(doc.fallbackSkipped.notice).toBe(NOTICE);
  });
});

describe('no note when the leg would not have fallen back anyway', () => {
  test('fallback off', async () => {
    const { doc } = await run({ fallback: { enabled: false } });
    expect(doc.status).toBe('error');
    expect('fallbackSkipped' in doc).toBe(false);
  });

  test('a failure that is not a capacity signal (auth)', async () => {
    const { doc } = await run({ error: 'HTTP 401 Unauthorized' });
    expect(doc.status).toBe('error');
    expect('fallbackSkipped' in doc).toBe(false);
  });

  test('maxSubstitutions 0', async () => {
    const { doc } = await run({ fallback: { maxSubstitutions: 0 } });
    expect('fallbackSkipped' in doc).toBe(false);
  });
});

describe('a chain set under a key deriveChain reads is used (guards)', () => {
  test.each([[QWEN_CODER], ['qwen']])('keyed by %s: the substitute runs, and there is no note', async (key) => {
    const { doc, runOnce } = await run({ fallback: { chains: { [key]: [CHEAP] } } });
    expect(runOnce).toHaveBeenCalledTimes(2);
    expect(runOnce.mock.calls[1][0].model).toBe(CHEAP);
    expect(doc.status).toBe('complete');
    expect(doc.fallback).toMatchObject({ from: QWEN_CODER, reason: 'rate-limit', attempts: 1 });
    expect('fallbackSkipped' in doc).toBe(false);
  });
});
