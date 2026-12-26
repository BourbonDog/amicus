'use strict';

// Mock the OpenCode transport so the NON-injected runSingleAttempt test drives
// the real setup->finalize extraction against a canned runHeadless result (no
// server). The injected-runOnce tests below never call runHeadless, so the mock
// is inert for them.
jest.mock('../../src/headless', () => ({
  runHeadless: jest.fn(async () => ({
    summary: 'ok', completed: true,
    usage: { tokens: { input: 100, output: 40 }, costReported: 0.03 },
  })),
  waitForServer: jest.fn(async () => true),
}));

// Council #269 r1 (D3, glm): `clearAttemptFields` guarded its READ and not its WRITE, so an
// unwritable metadata.json turned a hygiene step into the death of the substitution about to
// run. `src/sidecar/fanout-leg.js` destructures `writeFileAtomic` at module load, so a
// `jest.spyOn` after the require would never be seen — the seam has to be the MODULE, mocked
// before it. Default: a straight passthrough, inert for every other test in this file.
let mockAtomicWriteFails = false;
jest.mock('../../src/utils/atomic-write', () => {
  const real = jest.requireActual('../../src/utils/atomic-write');
  return {
    writeFileAtomic: (...args) => {
      if (mockAtomicWriteFails && String(args[0]).endsWith('metadata.json')) {
        throw new Error('EACCES: permission denied, open \'metadata.json\'');
      }
      return real.writeFileAtomic(...args);
    },
  };
});

const fs = require('fs');
const os = require('os');
const path = require('path');
const { runLegWithFallback, runSingleAttempt } = require('../../src/sidecar/fanout-leg');
const { readSpendRows } = require('../../src/utils/spend-ledger');
const { createEventTail, EVENTS_FILE } = require('../../src/observe/events');

function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), 'fb-')); }

describe('runLegWithFallback (spec 6.2)', () => {
  test('a 429 on the primary substitutes the next chain model and records the swap', async () => {
    const project = tmp();
    let call = 0;
    // fake single-attempt runner: first (opus) 429s, second (sonnet) completes
    const fakeRunOnce = async ({ model }) => {
      call += 1;
      if (model === 'anthropic/claude-opus-5') {
        return { legId: 'w1-1', status: 'error', model, reason: 'HTTP 429 Too Many Requests',
          usage: { tokens: { input: 50, output: 0 }, cost: { amount: 0.01, source: 'reported' } } };
      }
      return { legId: 'w1-1', status: 'complete', model,
        usage: { tokens: { input: 100, output: 60 }, cost: { amount: 0.03, source: 'reported' } } };
    };
    const doc = await runLegWithFallback({
      leg: { model: 'anthropic/claude-opus-5', modelInput: 'opus' }, legId: 'w1-1', waveId: 'w1', project,
      fallback: { enabled: true, maxSubstitutions: 2, chains: {} },
      catalog: [{ id: 'anthropic/claude-opus-5' }, { id: 'anthropic/claude-sonnet-5' }, { id: 'anthropic/claude-haiku-5' }],
    }, {
      runOnce: fakeRunOnce,
      // DE-ROT (correction 3): RouteResult is keyed by `.kind`, not `.ok` — a
      // fake missing `.kind` breaks the loop immediately and no substitution
      // ever happens. Return the real shape.
      resolveRoute: async ({ model }) => ({ kind: 'resolved', executableId: model, gateway: 'direct' }),
      spendDir: project,
    });

    expect(call).toBe(2);
    expect(doc.status).toBe('complete');
    expect(doc.fallback).toMatchObject({ from: 'anthropic/claude-opus-5', reason: 'rate-limit' });
    expect(doc.attempts).toHaveLength(2);
    // usage summed across attempts (nothing hidden)
    expect(doc.usage.tokens.input).toBe(150);

    // two ledger rows: failed original + substitute
    const rows = readSpendRows(project);
    const orig = rows.find(r => r.model === 'anthropic/claude-opus-5');
    const sub = rows.find(r => r.substitutedFor === 'anthropic/claude-opus-5');
    expect(orig.status).toBe('error');
    expect(sub.attempt).toBe(1);
    expect(sub.model).toBe('anthropic/claude-sonnet-5');

    // leg-fallback event emitted into the wave dir
    const { getSessionDir } = require('../../src/session-manager');
    const evs = createEventTail(path.join(getSessionDir(project, 'w1'), EVENTS_FILE)).poll();
    expect(evs.some(e => e.event === 'leg-fallback' && e.toModel === 'anthropic/claude-sonnet-5')).toBe(true);
  });

  test('an auth failure never substitutes (chain untouched)', async () => {
    const project = tmp();
    let call = 0;
    const fakeRunOnce = async ({ model }) => { call += 1; return { legId: 'w1-1', status: 'error', model, reason: '401 invalid api key' }; };
    const doc = await runLegWithFallback({
      leg: { model: 'anthropic/claude-opus-5', modelInput: 'opus' }, legId: 'w1-1', waveId: 'w1', project,
      fallback: { enabled: true, maxSubstitutions: 2, chains: {} }, catalog: [{ id: 'anthropic/claude-opus-5' }],
    }, {
      runOnce: fakeRunOnce,
      resolveRoute: async (x) => ({ kind: 'resolved', executableId: x.model, gateway: 'direct' }),
      spendDir: project,
    });
    expect(call).toBe(1);            // no substitution attempt
    expect(doc.status).toBe('error');
    expect(doc.fallback).toBeUndefined();
  });

  // D16 (v4.7 F8): stampLegAttribution (fanout-wave-io.js) stamps `l.tag` onto
  // every leg before runLeg/runLegWithFallback ever sees it — recordAttemptSpend
  // (fanout-leg-fallback.js) must carry that tag onto EVERY attempt's row,
  // substitute included (not just the primary).
  test('a tagged leg carries the tag on every attempt row, substitute included', async () => {
    const project = tmp();
    let call = 0;
    const fakeRunOnce = async ({ model }) => {
      call += 1;
      if (model === 'anthropic/claude-opus-5') {
        return { legId: 'w1-1', status: 'error', model, reason: 'HTTP 429 Too Many Requests',
          usage: { tokens: { input: 50, output: 0 }, cost: { amount: 0.01, source: 'reported' } } };
      }
      return { legId: 'w1-1', status: 'complete', model,
        usage: { tokens: { input: 100, output: 60 }, cost: { amount: 0.03, source: 'reported' } } };
    };
    await runLegWithFallback({
      leg: { model: 'anthropic/claude-opus-5', modelInput: 'opus', tag: 'sprint42' }, legId: 'w1-1', waveId: 'w1', project,
      fallback: { enabled: true, maxSubstitutions: 2, chains: {} },
      catalog: [{ id: 'anthropic/claude-opus-5' }, { id: 'anthropic/claude-sonnet-5' }],
    }, {
      runOnce: fakeRunOnce,
      resolveRoute: async ({ model }) => ({ kind: 'resolved', executableId: model, gateway: 'direct' }),
      spendDir: project,
    });
    expect(call).toBe(2);
    const rows = readSpendRows(project);
    expect(rows).toHaveLength(2);
    for (const row of rows) { expect(row.tag).toBe('sprint42'); }
  });

  // #218 PR 3: recordAttemptSpend must carry the engine's `finish` (already on
  // `doc` by the time runSingleAttempt hands it back) onto the attempt's row,
  // emit-when-set — same convention as `tag` above, but omitted (not null)
  // when absent, matching appendSpend's linkage-field convention.
  test('a finish on the attempt doc threads onto its one spend row (#218 PR 3)', async () => {
    const project = tmp();
    const fakeRunOnce = async ({ model }) => ({ legId: 'w1-1', status: 'error', model, finish: 'length',
      usage: { tokens: { input: 100, output: 60 }, cost: { amount: 0.03, source: 'reported' } } });
    await runLegWithFallback({
      leg: { model: 'anthropic/claude-opus-5', modelInput: 'opus' }, legId: 'w1-1', waveId: 'w1', project,
      fallback: { enabled: true, maxSubstitutions: 2, chains: {} },
      catalog: [{ id: 'anthropic/claude-opus-5' }],
    }, {
      runOnce: fakeRunOnce,
      resolveRoute: async ({ model }) => ({ kind: 'resolved', executableId: model, gateway: 'direct' }),
      spendDir: project,
    });
    const rows = readSpendRows(project);
    expect(rows).toHaveLength(1);
    expect(rows[0].finish).toBe('length');
  });

  // #309 (B-CL-19): on the fallback path too, every attempt's row records the budget the leg's
  // engine handle states. Named mutant "FALLBACKNOBUDGET" (fanout-leg-fallback.js ::
  // runLegWithFallback: drop `server: args.server` from the recordAttemptSpend call): both rows lose it.
  test('every attempt row carries the budget its engine handle states, substitute included (#309)', async () => {
    const project = tmp();
    const fakeRunOnce = async ({ model }) => (model === 'anthropic/claude-opus-5'
      ? { legId: 'w1-1', status: 'error', model, reason: 'HTTP 429 Too Many Requests',
        usage: { tokens: { input: 50, output: 0 }, cost: { amount: 0.01, source: 'reported' } } }
      : { legId: 'w1-1', status: 'complete', model,
        usage: { tokens: { input: 100, output: 60 }, cost: { amount: 0.03, source: 'reported' } } });
    await runLegWithFallback({
      leg: { model: 'anthropic/claude-opus-5', modelInput: 'opus' }, legId: 'w1-1', waveId: 'w1', project,
      server: { url: 'http://127.0.0.1:9', outputBudget: 64000 },
      fallback: { enabled: true, maxSubstitutions: 2, chains: {} },
      catalog: [{ id: 'anthropic/claude-opus-5' }, { id: 'anthropic/claude-sonnet-5' }],
    }, {
      runOnce: fakeRunOnce,
      resolveRoute: async ({ model }) => ({ kind: 'resolved', executableId: model, gateway: 'direct' }),
      spendDir: project,
    });
    const rows = readSpendRows(project);
    expect(rows).toHaveLength(2);
    for (const row of rows) { expect(row.outputBudget).toBe(64000); }
  });

  test('an attempt doc without finish carries no finish key on its spend row (#218 PR 3)', async () => {
    const project = tmp();
    const fakeRunOnce = async ({ model }) => ({ legId: 'w1-1', status: 'complete', model,
      usage: { tokens: { input: 100, output: 60 }, cost: { amount: 0.03, source: 'reported' } } });
    await runLegWithFallback({
      leg: { model: 'anthropic/claude-opus-5', modelInput: 'opus' }, legId: 'w1-1', waveId: 'w1', project,
      fallback: { enabled: true, maxSubstitutions: 2, chains: {} },
      catalog: [{ id: 'anthropic/claude-opus-5' }],
    }, {
      runOnce: fakeRunOnce,
      resolveRoute: async ({ model }) => ({ kind: 'resolved', executableId: model, gateway: 'direct' }),
      spendDir: project,
    });
    const rows = readSpendRows(project);
    expect(rows).toHaveLength(1);
    expect('finish' in rows[0]).toBe(false);
  });

  // D16 convention pin: an untagged leg's attempt row carries tag:null.
  test('an untagged leg carries tag:null on its attempt row', async () => {
    const project = tmp();
    const fakeRunOnce = async ({ model }) => ({ legId: 'w1-1', status: 'complete', model,
      usage: { tokens: { input: 100, output: 60 }, cost: { amount: 0.03, source: 'reported' } } });
    await runLegWithFallback({
      leg: { model: 'anthropic/claude-opus-5', modelInput: 'opus' }, legId: 'w1-1', waveId: 'w1', project,
      fallback: { enabled: true, maxSubstitutions: 2, chains: {} },
      catalog: [{ id: 'anthropic/claude-opus-5' }],
    }, {
      runOnce: fakeRunOnce,
      resolveRoute: async ({ model }) => ({ kind: 'resolved', executableId: model, gateway: 'direct' }),
      spendDir: project,
    });
    const rows = readSpendRows(project);
    expect(rows).toHaveLength(1);
    expect('tag' in rows[0]).toBe(true);
    expect(rows[0].tag).toBeNull();
  });

  test('chain exhausted -> fails with the ORIGINAL error, attempts recorded', async () => {
    const project = tmp();
    const fakeRunOnce = async ({ model }) => ({ legId: 'w1-1', status: 'error', model, reason: '429 rate limit',
      usage: { tokens: { input: 10, output: 0 }, cost: { amount: 0.001, source: 'reported' } } });
    const doc = await runLegWithFallback({
      leg: { model: 'anthropic/claude-opus-5', modelInput: 'opus' }, legId: 'w1-1', waveId: 'w1', project,
      fallback: { enabled: true, maxSubstitutions: 1, chains: {} },
      catalog: [{ id: 'anthropic/claude-opus-5' }, { id: 'anthropic/claude-sonnet-5' }],
    }, {
      runOnce: fakeRunOnce,
      resolveRoute: async (x) => ({ kind: 'resolved', executableId: x.model, gateway: 'direct' }),
      spendDir: project,
    });
    expect(doc.status).toBe('error');
    expect(doc.attempts.length).toBe(2);   // primary + 1 substitution (capped)
  });

  // #251 item 1 (whole-branch review F3). A substitution re-runs in the SAME leg dir
  // under the SAME legId, and `writeLegPatch`'s read-merge-write drops only keys that
  // are `undefined` — so the dead attempt's per-attempt fields used to survive onto a
  // substitute that COMPLETED, and the wave doc then read as a leg the extension SAVED
  // (`status: 'complete'` + `backstop.extended: true`), which spec §5.2/R4 calls "the
  // direct count of legs the extension saved". The fixture is the REACHABLE shape of
  // that carry: a `NO_OUTPUT_BACKSTOP:` reason classifies as `other`
  // (`src/utils/error-classify.js :: isRetryable`) and never substitutes at all, so the
  // dead attempt here is a leg the extension SAVED (record on disk, `finish` stamped)
  // that then died on a capacity signal — the one path that both carries a `backstop`
  // record and reaches a substitution.
  //
  // Named mutant "STALEATTEMPTFIELDS" (src/sidecar/fanout-leg-fallback.js): delete the
  // `if (attempt > 0) { clearAttemptFields(legDir); }` line in runLegWithFallback's loop.
  test('a substituted attempt starts clean — the dead attempt\'s backstop/finish never ride it', async () => {
    const project = tmp();
    const { getSessionDir } = require('../../src/session-manager');
    const legDir = getSessionDir(project, 'w13-1');
    fs.mkdirSync(legDir, { recursive: true });
    const deadAttempt = {
      taskId: 'w13-1', model: 'anthropic/claude-opus-5', status: 'error',
      reason: 'NO_OUTPUT_BACKSTOP: no output, reasoning, or tool calls in 912s — the AMICUS_NO_OUTPUT_BACKSTOP_MS window (0 disables)',
      backstop: { windowMs: 480000, firedAtMs: 480722, status: 'busy', extended: true, extendedToMs: 912000 },
      finish: 'length',
    };
    fs.writeFileSync(path.join(legDir, 'metadata.json'), JSON.stringify(deadAttempt, null, 2));

    let call = 0;
    const fakeRunOnce = async ({ model }) => {
      call += 1;
      if (call === 1) { return { legId: 'w13-1', status: 'error', model, reason: 'HTTP 429 Too Many Requests' }; }
      return { legId: 'w13-1', status: 'complete', model, summary: 'ok' };
    };
    const doc = await runLegWithFallback({
      leg: { model: 'anthropic/claude-opus-5', modelInput: 'opus' }, legId: 'w13-1', waveId: 'w13', project,
      fallback: { enabled: true, maxSubstitutions: 2, chains: { 'anthropic/claude-opus-5': ['anthropic/claude-haiku-5'] } },
      catalog: [{ id: 'anthropic/claude-opus-5' }, { id: 'anthropic/claude-haiku-5' }],
    }, {
      runOnce: fakeRunOnce,
      resolveRoute: async (x) => ({ kind: 'resolved', executableId: x.model, gateway: 'direct' }),
      spendDir: project,
    });

    expect(call).toBe(2);                 // the substitute really ran
    expect(doc.status).toBe('complete');
    const meta = JSON.parse(fs.readFileSync(path.join(legDir, 'metadata.json'), 'utf-8'));
    expect('backstop' in meta).toBe(false);
    expect('finish' in meta).toBe(false);
    expect(meta.taskId).toBe('w13-1');    // only the per-attempt family goes
  });

  // Control for the pin above: the clear runs only for `attempt > 0`. With an EMPTY
  // chain no substitution happens, the leg keeps the one attempt it had, and its
  // record must survive untouched — a leg the backstop fired for still says so.
  test('no substitution, no clear — a single-attempt leg keeps its backstop record', async () => {
    const project = tmp();
    const { getSessionDir } = require('../../src/session-manager');
    const legDir = getSessionDir(project, 'w14-1');
    fs.mkdirSync(legDir, { recursive: true });
    const record = { windowMs: 480000, firedAtMs: 480722, status: 'busy', extended: true, extendedToMs: 912000 };
    fs.writeFileSync(path.join(legDir, 'metadata.json'),
      JSON.stringify({ taskId: 'w14-1', status: 'error', backstop: record, finish: 'length' }, null, 2));

    let call = 0;
    const fakeRunOnce = async ({ model }) => { call += 1; return { legId: 'w14-1', status: 'error', model, reason: 'HTTP 429 Too Many Requests' }; };
    const doc = await runLegWithFallback({
      leg: { model: 'anthropic/claude-opus-5', modelInput: 'opus' }, legId: 'w14-1', waveId: 'w14', project,
      fallback: { enabled: true, maxSubstitutions: 2, chains: { 'anthropic/claude-opus-5': [] } },
      catalog: [{ id: 'anthropic/claude-opus-5' }],
    }, {
      runOnce: fakeRunOnce,
      resolveRoute: async (x) => ({ kind: 'resolved', executableId: x.model, gateway: 'direct' }),
      spendDir: project,
    });

    expect(call).toBe(1);                 // no substitute ever ran
    expect(doc.fallback).toBeUndefined();
    const meta = JSON.parse(fs.readFileSync(path.join(legDir, 'metadata.json'), 'utf-8'));
    expect(meta.backstop).toEqual(record);
    expect(meta.finish).toBe('length');
  });

  // Council #269 r1 (D3, glm): the clear is HYGIENE for the attempt about to run, and its
  // own docblock already promised best-effort — but only the READ was guarded. An unwritable
  // metadata.json (a permissions change, a full disk, a Windows lock) therefore threw out of
  // `runLegWithFallback`'s loop and killed a substitution that had not even started. The
  // write is now inside its own try; the attempt's own patch follows and rewrites the file.
  test('an UNWRITABLE metadata.json cannot sink the substitution — clearAttemptFields writes best-effort', async () => {
    const project = tmp();
    const { getSessionDir } = require('../../src/session-manager');
    const legDir = getSessionDir(project, 'w15-1');
    fs.mkdirSync(legDir, { recursive: true });
    const record = { windowMs: 480000, firedAtMs: 480722, status: 'busy', extended: true, extendedToMs: 912000 };
    const deadAttempt = { taskId: 'w15-1', status: 'error', backstop: record, finish: 'length' };
    fs.writeFileSync(path.join(legDir, 'metadata.json'), JSON.stringify(deadAttempt, null, 2));

    let call = 0;
    const fakeRunOnce = async ({ model }) => {
      call += 1;
      if (call === 1) { return { legId: 'w15-1', status: 'error', model, reason: 'HTTP 429 Too Many Requests' }; }
      return { legId: 'w15-1', status: 'complete', model, summary: 'ok' };
    };
    // With an injected runOnce the ONLY metadata.json write in this flow is the clear's
    // (writeLegPatch lives in runSingleAttempt, which never runs here), so the veto below
    // hits exactly the call under test.
    mockAtomicWriteFails = true;
    let doc;
    try {
      doc = await runLegWithFallback({
        leg: { model: 'anthropic/claude-opus-5', modelInput: 'opus' }, legId: 'w15-1', waveId: 'w15', project,
        fallback: { enabled: true, maxSubstitutions: 2, chains: { 'anthropic/claude-opus-5': ['anthropic/claude-haiku-5'] } },
        catalog: [{ id: 'anthropic/claude-opus-5' }, { id: 'anthropic/claude-haiku-5' }],
      }, {
        runOnce: fakeRunOnce,
        resolveRoute: async (x) => ({ kind: 'resolved', executableId: x.model, gateway: 'direct' }),
        spendDir: project,
      });
    } finally {
      mockAtomicWriteFails = false;
    }

    expect(call).toBe(2);                 // the substitute really ran
    expect(doc.status).toBe('complete');  // …and the leg completed
    // The file is untouched: a refused write leaves what was there, exactly as an
    // unreadable one does. The attempt's own patch is what rewrites it in production.
    const meta = JSON.parse(fs.readFileSync(path.join(legDir, 'metadata.json'), 'utf-8'));
    expect(meta.backstop).toEqual(record);
  });

  // This is the ONLY test in this describe that does NOT inject `runOnce`.
  // Every test above passes its own `runOnce: fakeRunOnce`, and this file's
  // own header (:5) says outright that doing so makes the runHeadless mock
  // inert for them — they never reach the real `runSingleAttempt` (grep
  // confirms these are the only runLegWithFallback callers in the whole
  // suite, and all five inject runOnce). Leaving `runOnce` unset here falls
  // through to fanout-leg-fallback.js:160's default — the real
  // `runSingleAttempt`, driven by this file's module-level runHeadless mock —
  // so this is the only test that actually EXECUTES the claim T4.3's commit
  // made by construction: that `{ ...leg, model: currentModel }`
  // (fanout-leg-fallback.js:186) preserves `leg.seat` through the fallback
  // loop, reaching metadata.json through the SAME write site a plain leg
  // uses, with no second write site anywhere in the loop.
  test('a leg run with no injected runOnce (the real runSingleAttempt) still writes its seat to metadata.json', async () => {
    const project = tmp();
    // No mkdirSync here: runLegWithFallback itself defensively creates the
    // wave dir (fanout-leg-fallback.js:170) before the loop starts, unlike
    // the runSingleAttempt describe below, which calls runSingleAttempt
    // directly and so must create the wave dir itself.
    const doc = await runLegWithFallback({
      leg: { model: 'anthropic/claude-opus-5', modelInput: 'opus', seat: 'opus#2' },
      legId: 'w12-1', waveId: 'w12', project,
      fallback: { enabled: true, maxSubstitutions: 2, chains: {} },
      catalog: [{ id: 'anthropic/claude-opus-5' }],
      systemPrompt: 'sys', userMessage: 'task', timeoutMs: 60000, agent: 'build',
      client: {}, server: {}, quiet: true,
    }, { spendDir: project });

    expect(doc.status).toBe('complete');  // primary succeeds — no substitution, one attempt
    expect(doc.attempts).toHaveLength(1);

    const { getSessionDir } = require('../../src/session-manager');
    const meta = JSON.parse(fs.readFileSync(
      path.join(getSessionDir(project, 'w12-1'), 'metadata.json'), 'utf-8'));
    expect(meta.seat).toBe('opus#2');
  });

  // #372: headless.js returns this shape when the provider errored after the model had only reasoned.
  test('a leg rate-limited after it had only reasoned (an error, an empty summary) gets a substitute', async () => {
    const project = tmp();
    const { runHeadless } = require('../../src/headless');
    runHeadless.mockImplementationOnce(async () => ({
      summary: '', completed: false, timedOut: false, aborted: false, finish: 'stop', error: 'Rate limit exceeded: free-models-per-day',
      usage: { tokens: { input: 100, output: 0, reasoning: 900 }, costReported: 0.01 },
    }));
    const doc = await runLegWithFallback({
      leg: { model: 'anthropic/claude-opus-5', modelInput: 'opus' }, legId: 'w16-1', waveId: 'w16', project,
      fallback: { enabled: true, maxSubstitutions: 2, chains: {} },
      catalog: [{ id: 'anthropic/claude-opus-5' }, { id: 'anthropic/claude-sonnet-5' }],
      systemPrompt: 'sys', userMessage: 'task', timeoutMs: 60000, agent: 'build',
      client: {}, server: {}, quiet: true,
    }, { resolveRoute: async (x) => ({ kind: 'resolved', executableId: x.model, gateway: 'direct' }), spendDir: project });

    expect(doc.attempts.map((a) => [a.model, a.status])).toEqual([['anthropic/claude-opus-5', 'error'], ['anthropic/claude-sonnet-5', 'complete']]);
    expect(doc.fallback).toMatchObject({ from: 'anthropic/claude-opus-5', reason: 'rate-limit' });
    expect(doc.summary).toBe('ok');
  });
});

describe('runSingleAttempt (the real, non-injected setup->runHeadless->finalize extraction)', () => {
  test('runs a leg end-to-end with a mocked runHeadless, writes leg metadata, returns a run doc', async () => {
    const project = tmp();
    // fanout.js normally mkdir's the wave dir before any leg launches
    // (fanout.js step 2); replicate that here so emitLegStarted/
    // emitLegTerminal (which append into it) have somewhere to write.
    const { getSessionDir: getSessionDirSetup } = require('../../src/session-manager');
    fs.mkdirSync(getSessionDirSetup(project, 'w9'), { recursive: true });
    const doc = await runSingleAttempt({
      leg: { model: 'anthropic/claude-opus-5', modelInput: 'opus' },
      legId: 'w9-1', waveId: 'w9', project,
      systemPrompt: 'sys', userMessage: 'task', timeoutMs: 60000, agent: 'build',
      client: {}, server: {}, quiet: true,
    });

    // run document shape (buildRunResult) + fallback-classifier aliases
    expect(doc.type).toBe('run');
    expect(doc.status).toBe('complete');
    expect(doc.taskId).toBe('w9-1');
    expect(doc.legId).toBe('w9-1');        // exposed for the fallback loop
    expect(doc.reason).toBeNull();         // === doc.error; loop reads either
    expect(doc.usage.tokens.input).toBe(100);

    // the real extraction wrote the leg's metadata + initial context to disk
    const { getSessionDir } = require('../../src/session-manager');
    const legDir = getSessionDir(project, 'w9-1');
    const meta = JSON.parse(fs.readFileSync(path.join(legDir, 'metadata.json'), 'utf-8'));
    expect(meta.status).toBe('complete');
    expect(meta.parentWave).toBe('w9');
    expect(meta.modelInput).toBe('opus');
    expect(fs.existsSync(path.join(legDir, 'initial_context.md'))).toBe(true);
    expect(fs.readFileSync(path.join(legDir, 'summary.md'), 'utf-8')).toBe('ok');

    // runSingleAttempt does NOT append spend — that is the caller's job
    // (runLeg once; runLegWithFallback per attempt), so the ledger is untouched.
    expect(readSpendRows(project)).toEqual([]);

    // M9 (correction 1): the extraction must carry the leg-started/leg-terminal
    // emits forward — assert they land in the WAVE dir's events.jsonl.
    const waveEvents = createEventTail(path.join(getSessionDir(project, 'w9'), EVENTS_FILE)).poll();
    expect(waveEvents.some(e => e.event === 'leg-started' && e.legId === 'w9-1')).toBe(true);
    expect(waveEvents.some(e => e.event === 'leg-terminal' && e.legId === 'w9-1')).toBe(true);
  });

  // MUTANT SEATDROP (v4.8 R5 T4.3) — revert fanout-leg.js:101's write to drop
  // the `seat` key entirely:
  //   writeLegPatch(legDir, { parentWave: waveId, modelInput: leg.modelInput });
  // Hand-applied, measured, hand-reverted; `git diff --stat -- src/` was
  // empty (byte-identical to HEAD) after every revert.
  //
  // RE-MEASURED after the fallback test below (`runLegWithFallback (spec
  // 6.2)` describe, above) was added. Current red set (2, exactly):
  //   - 'writes the leg seat into metadata.json when the leg carries one
  //     (v4.8 R5)' (this describe, immediately below) — meta.seat undefined
  //     instead of 'opus#2'.
  //   - 'a leg run with no injected runOnce (the real runSingleAttempt)
  //     still writes its seat to metadata.json' (runLegWithFallback (spec
  //     6.2) describe, above) — the same failure shape, confirming that
  //     test genuinely enters this write site through the real
  //     runSingleAttempt rather than a stub, not just by construction.
  // Before that fallback test existed, this same mutant reded only the first
  // of the two (red set 1, recorded in commit 94fdb76b, superseded by this
  // comment). The seatless-leg pin that follows stays green under this
  // mutant in both measurements: it asserts ABSENCE, and the mutant never
  // adds a seat key either — that is the preservation half being vacuously
  // true under the mutant, not a coverage gap in this pin.
  test('writes the leg seat into metadata.json when the leg carries one (v4.8 R5)', async () => {
    const project = tmp();
    const { getSessionDir } = require('../../src/session-manager');
    fs.mkdirSync(getSessionDir(project, 'w10'), { recursive: true });
    await runSingleAttempt({
      leg: { model: 'anthropic/claude-opus-5', modelInput: 'opus', seat: 'opus#2' },
      legId: 'w10-1', waveId: 'w10', project,
      systemPrompt: 'sys', userMessage: 'task', timeoutMs: 60000, agent: 'build',
      client: {}, server: {}, quiet: true,
    });
    const meta = JSON.parse(fs.readFileSync(
      path.join(getSessionDir(project, 'w10-1'), 'metadata.json'), 'utf-8'));
    expect(meta.seat).toBe('opus#2');
  });

  test('a seatless leg leaves metadata.json without a seat key at all (v4.8 R5)', async () => {
    const project = tmp();
    const { getSessionDir } = require('../../src/session-manager');
    fs.mkdirSync(getSessionDir(project, 'w11'), { recursive: true });
    await runSingleAttempt({
      leg: { model: 'anthropic/claude-opus-5', modelInput: 'opus' },
      legId: 'w11-1', waveId: 'w11', project,
      systemPrompt: 'sys', userMessage: 'task', timeoutMs: 60000, agent: 'build',
      client: {}, server: {}, quiet: true,
    });
    const meta = JSON.parse(fs.readFileSync(
      path.join(getSessionDir(project, 'w11-1'), 'metadata.json'), 'utf-8'));
    expect('seat' in meta).toBe(false);
  });

  // v4.4 B4 — the two leg-level truth signals runHeadless now returns must reach
  // the leg's usage block and metadata.json, or they die with the process.
  test('a leg that made a SUBAGENT call is marked subtreeUnknown on its usage block', async () => {
    const project = tmp();
    const { getSessionDir } = require('../../src/session-manager');
    fs.mkdirSync(getSessionDir(project, 'w8'), { recursive: true });
    const { runHeadless } = require('../../src/headless');
    runHeadless.mockImplementationOnce(async () => ({
      summary: 'ok', completed: true, subagentToolCalls: 1,
      usage: { tokens: { input: 966589, output: 7228 }, costReported: 0.11210719 },
    }));

    const doc = await runSingleAttempt({
      leg: { model: 'openrouter/qwen/qwen3-coder-next', modelInput: 'qwen-coder' },
      legId: 'w8-1', waveId: 'w8', project,
      systemPrompt: 'sys', userMessage: 'task', timeoutMs: 60000, agent: 'build',
      client: {}, server: {}, quiet: true,
    });

    // The leg's OWN cost is a real reported figure — what is unknown is its subtree.
    expect(doc.usage.cost.source).toBe('reported');
    expect(doc.usage.cost.amount).toBeCloseTo(0.11210719, 10);
    expect(doc.usage.subtreeUnknown).toBe(true);
    const meta = JSON.parse(fs.readFileSync(path.join(getSessionDir(project, 'w8-1'), 'metadata.json'), 'utf-8'));
    expect(meta.usage.subtreeUnknown).toBe(true);
  });

  test('toolSettleTimedOut travels onto the leg metadata; a clean leg carries neither flag', async () => {
    const project = tmp();
    const { getSessionDir } = require('../../src/session-manager');
    fs.mkdirSync(getSessionDir(project, 'w7'), { recursive: true });
    const { runHeadless } = require('../../src/headless');
    runHeadless.mockImplementationOnce(async () => ({
      summary: 'partial', completed: true, toolSettleTimedOut: true,
      unsettledToolCalls: [{ id: 'p1', name: 'task', firstSeenAt: '2026-07-26T04:35:02.492Z' }],
      usage: { tokens: { input: 10, output: 5 }, costReported: 0.001 },
    }));
    await runSingleAttempt({
      leg: { model: 'openrouter/a/b', modelInput: 'a' }, legId: 'w7-1', waveId: 'w7', project,
      systemPrompt: 'sys', userMessage: 'task', timeoutMs: 60000, agent: 'build',
      client: {}, server: {}, quiet: true,
    });
    const meta = JSON.parse(fs.readFileSync(path.join(getSessionDir(project, 'w7-1'), 'metadata.json'), 'utf-8'));
    expect(meta.toolSettleTimedOut).toBe(true);
    expect(meta.status).toBe('complete'); // completed, not failed — fail loud, not closed
    // Its cost is a floor (live tool calls at the ceiling), so it must not read as exact.
    expect(meta.usage.subtreeUnknown).toBe(true);

    // …and the default mocked result (no flags) leaves both fields off entirely.
    fs.mkdirSync(getSessionDir(project, 'w6'), { recursive: true });
    await runSingleAttempt({
      leg: { model: 'openrouter/a/b', modelInput: 'a' }, legId: 'w6-1', waveId: 'w6', project,
      systemPrompt: 'sys', userMessage: 'task', timeoutMs: 60000, agent: 'build',
      client: {}, server: {}, quiet: true,
    });
    const clean = JSON.parse(fs.readFileSync(path.join(getSessionDir(project, 'w6-1'), 'metadata.json'), 'utf-8'));
    expect(clean.toolSettleTimedOut).toBeUndefined();
    expect(clean.toolSettleAborted).toBeUndefined();
    expect(clean.usage.subtreeUnknown).toBeUndefined();
  });

  test('LC-2: toolSettleAborted travels onto the leg metadata — including `false`', async () => {
    const project = tmp();
    const { getSessionDir } = require('../../src/session-manager');
    const { runHeadless } = require('../../src/headless');
    const base = {
      summary: 'partial', completed: true, toolSettleTimedOut: true,
      unsettledToolCalls: [{ id: 'p1', name: 'task', firstSeenAt: '2026-07-26T04:35:02.492Z' }],
      usage: { tokens: { input: 10, output: 5 }, costReported: 0.001 },
    };
    const run = async (legId, waveId, patch) => {
      fs.mkdirSync(getSessionDir(project, waveId), { recursive: true });
      runHeadless.mockImplementationOnce(async () => ({ ...base, ...patch }));
      await runSingleAttempt({
        leg: { model: 'openrouter/a/b', modelInput: 'a' }, legId, waveId, project,
        systemPrompt: 'sys', userMessage: 'task', timeoutMs: 60000, agent: 'build',
        client: {}, server: {}, quiet: true,
      });
      return JSON.parse(fs.readFileSync(path.join(getSessionDir(project, legId), 'metadata.json'), 'utf-8'));
    };

    expect((await run('w5-1', 'w5', { toolSettleAborted: true })).toolSettleAborted).toBe(true);
    // The load-bearing half: `false` means "we tried to stop the session and
    // could not — it may still be billing" and must NOT be dropped as falsy.
    const failed = await run('w4-1', 'w4', { toolSettleAborted: false });
    expect(failed.toolSettleAborted).toBe(false);
    expect(failed.status).toBe('complete'); // a failed abort never demotes the leg
  });

  test('a thrown setup still resolves to an error run doc (never rejects)', async () => {
    const project = tmp();
    const { runHeadless } = require('../../src/headless');
    runHeadless.mockImplementationOnce(async () => { throw new Error('server exploded'); });
    const doc = await runSingleAttempt({
      leg: { model: 'anthropic/claude-opus-5', modelInput: 'opus' },
      legId: 'w9-2', waveId: 'w9', project,
      systemPrompt: 'sys', userMessage: 'task', timeoutMs: 60000, agent: 'build',
      client: {}, server: {}, quiet: true,
    });
    expect(doc.status).toBe('error');
    expect(doc.reason).toMatch(/server exploded/);
  });
});

/**
 * #307 council r2, owner decision 13: a substitute is routed under the run's gateway setting,
 * the same value fanout-validate.js registered the chain candidates under. Before, the loop
 * resolved every substitute with `gatewayMode: undefined` (automatic), so a run on
 * `--gateway direct` could put a substitute on OpenRouter and the reverse.
 * Named mutant "FALLBACKGATEWAYDROPPED" (src/sidecar/fanout-leg-fallback.js): resolve the
 * substitute with `gatewayMode: undefined` again.
 */
describe('runLegWithFallback routes a substitute under the run\'s gateway setting', () => {
  const OPUS = 'anthropic/claude-opus-5';
  const SONNET = 'anthropic/claude-sonnet-5';
  const failFirst = async ({ model }) => (model === OPUS
    ? { legId: 'g1-1', status: 'error', model, reason: 'HTTP 429 Too Many Requests' }
    : { legId: 'g1-1', status: 'complete', model });
  const run = (extra, resolveRoute, runOnce = failFirst) => {
    const project = tmp();
    return runLegWithFallback({
      leg: { model: OPUS, modelInput: 'opus', ...(extra.leg || {}) }, legId: 'g1-1', waveId: 'g1', project,
      fallback: { enabled: true, maxSubstitutions: 2, chains: {}, ...(extra.fallback || {}) },
      catalog: [{ id: OPUS }, { id: SONNET }],
      ...(extra.gatewayMode !== undefined ? { gatewayMode: extra.gatewayMode } : {}),
      ...(extra.args || {}),
    }, { runOnce, resolveRoute, spendDir: project }).then((doc) => ({ doc, project }));
  };
  const A = 'anthropic/claude-a-unroutable';
  const B = 'anthropic/claude-b-routable';
  const byModel = (table) => jest.fn(async (r) => table[r.model]);
  const resolved = (gateway) => jest.fn(async (r) => ({ kind: 'resolved', executableId: r.model, gateway }));
  const unroutable = () => jest.fn(async () => ({ kind: 'error', reason: 'no_key_for_vendor' }));

  test.each(['direct', 'openrouter'])('a run on gateway %s resolves the substitute under it', async (mode) => {
    const resolveRoute = resolved(mode);
    const { doc } = await run({ gatewayMode: mode }, resolveRoute);
    expect(resolveRoute).toHaveBeenCalledTimes(1);
    expect(resolveRoute.mock.calls[0][0]).toMatchObject({ model: SONNET, gatewayMode: mode, source: 'fallback' });
    expect(doc.status).toBe('complete');
    expect(doc.model).toBe(SONNET);
    expect('fallbackSkipped' in doc).toBe(false);
  });

  test.each([[undefined], ['auto']])('an automatic run (gatewayMode %s) resolves the substitute exactly as before', async (mode) => {
    const resolveRoute = resolved('direct');
    const { doc } = await run({ gatewayMode: mode }, resolveRoute);
    expect(resolveRoute.mock.calls[0][0]).toEqual({ model: SONNET, gatewayMode: undefined, source: 'fallback',
      allowSelection: false, validateModel: false });
    expect(doc.model).toBe(SONNET);
    expect('fallbackSkipped' in doc).toBe(false);
  });

  test('a candidate that cannot be routed under the run\'s gateway is not launched, and the leg says so', async () => {
    const runOnce = jest.fn(failFirst);
    const { doc, project } = await run({ gatewayMode: 'direct' }, unroutable(), runOnce);
    expect(runOnce).toHaveBeenCalledTimes(1); // the primary only
    expect(doc.status).toBe('error');
    expect(doc.model).toBe(OPUS);
    expect(doc.fallback).toBeUndefined();
    // Fix round 1 (B-M1): the router's own reason rides the record and the sentence, so a typo in fallbacks.chains
    // is not described as a gateway problem alone.
    expect(doc.fallbackSkipped).toEqual({ gateway: 'direct', candidates: [{ model: SONNET, skip: 'not-routed', reason: 'no_key_for_vendor' }], notice:
      `the fallback substitute ${SONNET} for leg g1-1 (${OPUS}, failed on rate-limit) was not used: ${SONNET} could not be routed under the run's gateway setting (direct) (the router's reason: no_key_for_vendor), so no substitute ran for this leg` });
    const { getSessionDir } = require('../../src/session-manager');
    const evs = createEventTail(path.join(getSessionDir(project, 'g1'), EVENTS_FILE)).poll();
    expect(evs.some((e) => e.event === 'leg-fallback')).toBe(false);
  });

  test('a route failure with no reason of its own (the resolver threw): reason null, no reason clause', async () => {
    const { doc } = await run({ gatewayMode: 'direct' }, jest.fn(async () => { throw new Error('boom'); }));
    expect(doc.fallbackSkipped.candidates).toEqual([{ model: SONNET, skip: 'not-routed', reason: null }]);
    expect(doc.fallbackSkipped.notice).toBe(`the fallback substitute ${SONNET} for leg g1-1 (${OPUS}, failed on rate-limit) was not used: ${SONNET} could not be routed under the run's gateway setting (direct), so no substitute ran for this leg`);
  });

  // Fix round 1 (B-I2): the fan-out module writes nothing to stderr for this, council leg or not. A fan-out wave
  // carries the notice in `wave.notices`; a council raises its own degrade note from the leg doc
  // (src/council/fallback-skipped-note.js), so the CLI never prints it twice.
  test.each([[{}], [{ councilRunId: 'r1' }]])('the module writes nothing to stderr (leg %p)', async (legExtra) => {
    const spy = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      const { doc } = await run({ gatewayMode: 'openrouter', leg: legExtra }, unroutable());
      expect(doc.fallbackSkipped.notice).toMatch(/under the run's gateway setting \(openrouter\)/);
      expect(spy).not.toHaveBeenCalled();
    } finally { spy.mockRestore(); }
  });

  test('an automatic run that cannot route a candidate stops, records it, and writes nothing to stderr', async () => {
    const spy = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      const { doc } = await run({ gatewayMode: 'auto', leg: { councilRunId: 'r1' } }, unroutable());
      expect(doc.status).toBe('error');
      expect(doc.fallbackSkipped.gateway).toBe('auto');
      expect(spy).not.toHaveBeenCalled();
    } finally { spy.mockRestore(); }
  });

  // #307 council r3 item 1: under a gateway setting an unroutable candidate is an ordinary event, so the walk skips it
  // and tries the next chain entry, as it does for an over-budget one, and every skipped candidate is on the record.
  // Named mutant "NOTROUTEDSTOPS" (src/sidecar/fanout-leg-fallback.js): `if (true) {` for `if (!typedGateway) {` in the
  // walk, so a route failure ends the chain under a gateway setting too.
  describe('an unroutable candidate under a gateway setting is skipped, not the end of the chain', () => {
    const chainAB = { chains: { [OPUS]: [A, B] } };

    test('chain [unroutable, routable]: the second launches, the first is recorded, the skip uses no substitution', async () => {
      const runOnce = jest.fn(failFirst);
      const resolveRoute = byModel({ [A]: { kind: 'error', reason: 'no_key_for_vendor' }, [B]: { kind: 'resolved', executableId: B, gateway: 'direct' } });
      const { doc } = await run({ gatewayMode: 'direct', fallback: { ...chainAB, maxSubstitutions: 1 } }, resolveRoute, runOnce);
      expect(runOnce.mock.calls.map((c) => c[0].model)).toEqual([OPUS, B]);
      expect(doc.status).toBe('complete');
      expect(doc.model).toBe(B);
      expect(doc.fallback).toMatchObject({ from: OPUS, attempts: 1 });
      expect(doc.fallbackSkipped).toEqual({ gateway: 'direct', candidates: [{ model: A, skip: 'not-routed', reason: 'no_key_for_vendor' }], notice:
        `the fallback substitute ${A} for leg g1-1 (${OPUS}, failed on rate-limit) was not used: ${A} could not be routed under the run's gateway setting (direct) (the router's reason: no_key_for_vendor); the substitute that ran for this leg: ${B}, which completed` });
    });

    test('a chain of only unroutable candidates launches nothing and records every one', async () => {
      const runOnce = jest.fn(failFirst);
      const resolveRoute = byModel({ [A]: { kind: 'error', reason: 'no_key_for_vendor' }, [B]: { kind: 'error' } });
      const { doc } = await run({ gatewayMode: 'openrouter', fallback: chainAB }, resolveRoute, runOnce);
      expect(resolveRoute).toHaveBeenCalledTimes(2);
      expect(runOnce).toHaveBeenCalledTimes(1);
      expect(doc.status).toBe('error');
      expect(doc.fallback).toBeUndefined();
      expect(doc.fallbackSkipped).toEqual({ gateway: 'openrouter',
        candidates: [{ model: A, skip: 'not-routed', reason: 'no_key_for_vendor' }, { model: B, skip: 'not-routed', reason: null }], notice:
        `the fallback substitutes ${A}, ${B} for leg g1-1 (${OPUS}, failed on rate-limit) were not used: ${A}, ${B} could not be routed under the run's gateway setting (openrouter) (the router's reasons: ${A}: no_key_for_vendor), so no substitute ran for this leg` });
    });

    // Fix round 1 (M3/M4): skips in two walks (the second after a launched substitute failed too) are all kept, and the
    // notice blames no skip on a failure it did not follow, and says the substitute that ran failed.
    // Named mutant "NOTROUTEDPERWALK" (src/sidecar/fanout-leg-fallback.js): `skipped.length = 0;` as the first line of
    // the walk (`let substituteId = null;`), so each walk forgets the earlier skips.
    test('chain [unroutable, routable, unroutable], the substitute fails too: both skips recorded, the notice exact', async () => {
      const U2 = 'anthropic/claude-c-unroutable';
      const runOnce = jest.fn(async ({ model }) => ({ legId: 'g1-1', status: 'error', model, reason: 'HTTP 429 Too Many Requests' }));
      const resolveRoute = byModel({ [A]: { kind: 'error', reason: 'no_key_for_vendor' }, [B]: { kind: 'resolved', executableId: B, gateway: 'direct' },
        [U2]: { kind: 'error', reason: 'no_key_for_vendor' } });
      const { doc } = await run({ gatewayMode: 'direct', fallback: { chains: { [OPUS]: [A, B, U2] } } }, resolveRoute, runOnce);
      expect(runOnce.mock.calls.map((c) => c[0].model)).toEqual([OPUS, B]);
      expect(doc.status).toBe('error');
      expect(doc.fallbackSkipped.candidates).toEqual([{ model: A, skip: 'not-routed', reason: 'no_key_for_vendor' }, { model: U2, skip: 'not-routed', reason: 'no_key_for_vendor' }]);
      expect(doc.fallbackSkipped.notice).toBe(`the fallback substitutes ${A}, ${U2} for leg g1-1 were not used: ${A}, ${U2} could not be routed under the run's gateway setting (direct) (the router's reasons: ${A}: no_key_for_vendor; ${U2}: no_key_for_vendor); the substitute that ran for this leg: ${B}, which did not complete either (error)`);
    });

    test('chain [over-cap, unroutable, routable]: both skips are recorded, the routable one runs', async () => {
      const X = 'anthropic/claude-x-pricey';
      const catalog = require('../../src/utils/model-catalog');
      const spy = jest.spyOn(catalog, 'readCache').mockReturnValue({ models: [{ id: X, pricing: { prompt: '0.001', completion: '0.001' } }] });
      try {
        const runOnce = jest.fn(failFirst);
        const resolveRoute = byModel({ [X]: { kind: 'resolved', executableId: X, gateway: 'direct' },
          [A]: { kind: 'error', reason: 'no_key_for_vendor' }, [B]: { kind: 'resolved', executableId: B, gateway: 'direct' } });
        const { doc } = await run({ gatewayMode: 'direct', fallback: { chains: { [OPUS]: [X, A, B] }, maxSubstitutions: 1 }, args: { maxCostPerMtok: 60 } }, resolveRoute, runOnce);
        expect(runOnce.mock.calls.map((c) => c[0].model)).toEqual([OPUS, B]);
        expect(doc.status).toBe('complete');
        expect(doc.fallback).toMatchObject({ attempts: 1 });
        expect(doc.fallbackSkipped.candidates).toEqual([{ model: X, skip: 'over-cap', reason: null }, { model: A, skip: 'not-routed', reason: 'no_key_for_vendor' }]);
        expect(doc.fallbackSkipped.cap).toBe(60);
        expect(doc.fallbackSkipped.notice).toBe(`the fallback substitutes ${X}, ${A} for leg g1-1 (${OPUS}, failed on rate-limit) were not used: ${A} could not be routed under the run's gateway setting (direct) (the router's reason: no_key_for_vendor); ${X} is priced over the cap of $60 per million tokens (maxCostPerMtok); the substitute that ran for this leg: ${B}, which completed`);
      } finally { spy.mockRestore(); }
    });

    // #339 follow-up (#307): the automatic walk still stops at the first unroutable candidate, and now records it.
    // Named mutant "AUTOUNRECORDED" (src/sidecar/fanout-leg-fallback.js): move the not-routed push after the
    // `if (!typedGateway)` break, so an automatic run stops without a record.
    test('an automatic run records the first unroutable candidate and still stops there', async () => {
      const runOnce = jest.fn(failFirst);
      const resolveRoute = byModel({ [A]: { kind: 'error', reason: 'no_key_for_vendor' }, [B]: { kind: 'resolved', executableId: B, gateway: 'direct' } });
      const { doc } = await run({ fallback: chainAB }, resolveRoute, runOnce);
      expect(resolveRoute).toHaveBeenCalledTimes(1);
      expect(runOnce).toHaveBeenCalledTimes(1);
      expect(doc.status).toBe('error');
      expect(doc.fallbackSkipped).toEqual({ gateway: 'auto', candidates: [{ model: A, skip: 'not-routed', reason: 'no_key_for_vendor' }], notice:
        `the fallback substitute ${A} for leg g1-1 (${OPUS}, failed on rate-limit) was not used: ${A} could not be routed with automatic routing (the router's reason: no_key_for_vendor), which ends the leg's substitutions, so no substitute ran for this leg` });
    });
  });

  // #339 follow-up (#307): the substitute's per-$/Mtok cap is the run's (budget.js :: substituteCostCap), not the
  // built-in $60 alone: the caller's maxCostPerMtok, else the config's, and none under --no-cost-gate.
  // Named mutants "CAPIGNORESCONFIG" and "NOCOSTGATEIGNORED" (src/sidecar/budget.js).
  describe('the substitute price cap is the run\'s own', () => {
    const X = 'anthropic/claude-x-twenty'; // $20/Mtok
    const Y = 'anthropic/claude-y-hundred'; // $100/Mtok
    const priced = () => jest.spyOn(require('../../src/utils/model-catalog'), 'readCache').mockReturnValue({ models: [
      { id: X, pricing: { prompt: '0.00002', completion: '0.00002' } },
      { id: Y, pricing: { prompt: '0.0001', completion: '0.0001' } }] });
    const routeAll = () => byModel({ [X]: { kind: 'resolved', executableId: X, gateway: 'direct' },
      [Y]: { kind: 'resolved', executableId: Y, gateway: 'direct' }, [B]: { kind: 'resolved', executableId: B, gateway: 'direct' } });

    test('a configured cap of 10 skips a $20/Mtok substitute and runs the next', async () => {
      const spy = priced();
      try {
        const runOnce = jest.fn(failFirst);
        await run({ gatewayMode: 'direct', fallback: { chains: { [OPUS]: [X, B] } }, args: { maxCostPerMtok: 10 } }, routeAll(), runOnce);
        expect(runOnce.mock.calls.map((c) => c[0].model)).toEqual([OPUS, B]);
      } finally { spy.mockRestore(); }
    });

    test('--no-cost-gate launches a substitute over the default $60 cap', async () => {
      const spy = priced();
      try {
        const runOnce = jest.fn(failFirst);
        const { doc } = await run({ gatewayMode: 'direct', fallback: { chains: { [OPUS]: [Y] } }, args: { noCostGate: true } }, routeAll(), runOnce);
        expect(runOnce.mock.calls.map((c) => c[0].model)).toEqual([OPUS, Y]);
        expect(doc.status).toBe('complete');
      } finally { spy.mockRestore(); }
    });

    // Named mutant "OVERCAPUNRECORDED" (src/sidecar/fanout-leg-fallback.js): delete the over-cap push, so the skip
    // leaves no record.
    test('an over-cap candidate is recorded with the cap, and the next one runs', async () => {
      const spy = priced();
      try {
        const runOnce = jest.fn(failFirst);
        const { doc } = await run({ gatewayMode: 'direct', fallback: { chains: { [OPUS]: [X, B] } }, args: { maxCostPerMtok: 10 } }, routeAll(), runOnce);
        expect(runOnce.mock.calls.map((c) => c[0].model)).toEqual([OPUS, B]);
        expect(doc.fallbackSkipped).toEqual({ gateway: 'direct', candidates: [{ model: X, skip: 'over-cap', reason: null }], cap: 10, notice:
          `the fallback substitute ${X} for leg g1-1 (${OPUS}, failed on rate-limit) was not used: ${X} is priced over the cap of $10 per million tokens (maxCostPerMtok); the substitute that ran for this leg: ${B}, which completed` });
      } finally { spy.mockRestore(); }
    });

    test('with no cap given, the config\'s maxCostPerMtok applies', async () => {
      const spy = priced();
      const cfgSpy = jest.spyOn(require('../../src/utils/config'), 'loadConfig').mockReturnValue({ maxCostPerMtok: 10 });
      try {
        const runOnce = jest.fn(failFirst);
        await run({ gatewayMode: 'direct', fallback: { chains: { [OPUS]: [X, B] } } }, routeAll(), runOnce);
        expect(runOnce.mock.calls.map((c) => c[0].model)).toEqual([OPUS, B]);
      } finally { cfgSpy.mockRestore(); spy.mockRestore(); }
    });
  });
});

/**
 * v4.4.1 A1 — the multi-attempt fold used to `return { tokens, cost }`, throwing
 * away every other key resolveUsage puts on a usage block. `subtreeUnknown` was
 * the casualty: a leg that fell back to a substitute AND left an unattributable
 * subagent subtree lost the flag, sumWaveUsage never counted it, and run.json
 * claimed `costExact: true` for a total that was a floor. Only fallback legs were
 * affected — the single-attempt path returns its usage verbatim.
 */
describe('sumAttemptUsage keeps every truth signal across a fallback', () => {
  const { sumAttemptUsage } = require('../../src/sidecar/fanout-leg-fallback');
  const att = (usage) => ({ model: 'm', status: 'complete', usage });

  test('a single attempt is returned verbatim (unchanged for non-fallback legs)', () => {
    const usage = { tokens: { input: 1 }, cost: { amount: 0.5, currency: 'USD', source: 'reported' },
      subtreeUnknown: true };
    expect(sumAttemptUsage([att(usage)])).toBe(usage);
  });

  test('no attempt with usage folds to null, not to a fabricated $0', () => {
    expect(sumAttemptUsage([])).toBeNull();
    expect(sumAttemptUsage([{ model: 'm', status: 'error', usage: null }])).toBeNull();
  });

  test('tokens and cost still SUM across attempts, mixed sources still tagged', () => {
    const folded = sumAttemptUsage([
      att({ tokens: { input: 50, output: 0 }, cost: { amount: 0.01, currency: 'USD', source: 'reported' } }),
      att({ tokens: { input: 100, output: 60 }, cost: { amount: 0.03, currency: 'USD', source: 'estimated' } }),
    ]);
    expect(folded.tokens).toEqual({ input: 150, output: 60 });
    expect(folded.cost.amount).toBeCloseTo(0.04, 10);
    expect(folded.cost.source).toBe('mixed');
  });

  test('attempts that report tokens but no cost fold to cost null — a sum of nothing is not $0', () => {
    const folded = sumAttemptUsage([att({ tokens: { input: 5 } }), att({ tokens: { input: 7 } })]);
    expect(folded.cost).toBeNull();
    expect(folded.tokens.input).toBe(12);
  });

  // THE BUG. Attempt 0 leaves an unattributable subtree, then the substitute
  // succeeds cleanly. The leg's total is a floor and must keep saying so.
  test('subtreeUnknown on ANY attempt survives the fold — a later clean attempt cannot erase it', () => {
    const folded = sumAttemptUsage([
      att({ tokens: { input: 50 }, cost: { amount: 0.01, currency: 'USD', source: 'reported' }, subtreeUnknown: true }),
      att({ tokens: { input: 100 }, cost: { amount: 0.03, currency: 'USD', source: 'reported' } }),
    ]);
    expect(folded.subtreeUnknown).toBe(true);
    // …and it reaches the wave rollup, which is where the lie actually surfaced.
    const { sumWaveUsage } = require('../../src/utils/pricing');
    expect(sumWaveUsage([{ usage: folded }]).cost.subtreeUnknownLegs).toBe(1);
  });

  test('the flag survives in either order, and stays OFF when no attempt set it', () => {
    const clean = att({ tokens: { input: 1 }, cost: { amount: 0.01, currency: 'USD', source: 'reported' } });
    const dirty = att({ tokens: { input: 1 }, cost: { amount: 0.01, currency: 'USD', source: 'reported' }, subtreeUnknown: true });
    expect(sumAttemptUsage([dirty, clean]).subtreeUnknown).toBe(true);
    expect(sumAttemptUsage([clean, dirty]).subtreeUnknown).toBe(true);
    expect(sumAttemptUsage([clean, clean]).subtreeUnknown).toBeUndefined();
  });

  test('measured child-session spend from EVERY attempt survives — last-wins would under-report', () => {
    const withSub = (amount, sessions) => att({ tokens: { input: 10 },
      cost: { amount: 0.01, currency: 'USD', source: 'reported' },
      subtree: { sessions, tokens: { input: 5 }, cost: { amount, currency: 'USD', source: 'reported' } } });
    const folded = sumAttemptUsage([withSub(0.4, 1), withSub(0.25, 2)]);
    expect(folded.subtree.sessions).toBe(3);
    expect(folded.subtree.tokens.input).toBe(10);
    expect(folded.subtree.cost.amount).toBeCloseTo(0.65, 10);
    expect(folded.subtree.cost.source).toBe('reported');
  });

  test('a subtree that exists but reported nothing stays unknown, never $0', () => {
    const folded = sumAttemptUsage([
      att({ tokens: { input: 10 }, cost: { amount: 0.01, currency: 'USD', source: 'reported' },
        subtree: { sessions: 1, tokens: {}, cost: { amount: null, currency: 'USD', source: 'unknown' } } }),
      att({ tokens: { input: 10 }, cost: { amount: 0.01, currency: 'USD', source: 'reported' } }),
    ]);
    expect(folded.subtree.cost).toEqual({ amount: null, currency: 'USD', source: 'unknown' });
  });

  test('any OTHER key on the usage block survives the fold instead of being dropped', () => {
    const folded = sumAttemptUsage([
      att({ tokens: { input: 1 }, cost: null, someFutureFact: 'kept' }),
      att({ tokens: { input: 1 }, cost: null }),
    ]);
    expect(folded.someFutureFact).toBe('kept');
  });
});

/**
 * Lane sp5 (B-SP-5): an attempt can carry a usage block whose `tokens` is null — the provider
 * reported no token counts. Its cost, subtree and subtreeUnknown are still measurements, so the
 * fold must keep the attempt; and a sum over attempts that reported no tokens is null, not zeros.
 */
describe('sumAttemptUsage with tokens: null attempts (lane sp5)', () => {
  const { sumAttemptUsage } = require('../../src/sidecar/fanout-leg-fallback');
  const att = (usage) => ({ model: 'm', status: 'complete', usage });
  const costOnly = () => ({ tokens: null, cost: { amount: 0.04, currency: 'USD', source: 'reported' } });

  test('a single cost-only attempt is returned verbatim, not dropped', () => {
    const usage = costOnly();
    expect(sumAttemptUsage([att(usage)])).toBe(usage);
  });

  test('a cost-only attempt still adds its cost; tokens fold over the attempts that reported them', () => {
    const folded = sumAttemptUsage([att(costOnly()),
      att({ tokens: { input: 7, output: 2 }, cost: { amount: 0.01, currency: 'USD', source: 'reported' } })]);
    expect(folded.tokens).toEqual({ input: 7, output: 2 });
    expect(folded.cost.amount).toBeCloseTo(0.05, 10);
  });

  test('when no attempt reported tokens the folded tokens are null, and cost, subtree and subtreeUnknown survive', () => {
    const folded = sumAttemptUsage([att(costOnly()), att({ tokens: null,
      cost: { amount: 0.02, currency: 'USD', source: 'reported' },
      subtree: { sessions: 1, tokens: null, cost: { amount: 0.3, currency: 'USD', source: 'reported' } },
      subtreeUnknown: true })]);
    expect(folded.tokens).toBeNull();
    expect(folded.cost.amount).toBeCloseTo(0.06, 10);
    expect(folded.subtree.tokens).toBeNull();
    expect(folded.subtree.cost.amount).toBe(0.3);
    expect(folded.subtreeUnknown).toBe(true);
  });

  test('attempts whose token blocks are all zeros fold to null, like attempts with no block', () => {
    const zero = { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 };
    const folded = sumAttemptUsage([att({ tokens: zero, cost: { amount: 0.01, currency: 'USD', source: 'reported' } }),
      att({ tokens: { ...zero }, cost: { amount: 0.02, currency: 'USD', source: 'reported' } })]);
    expect(folded.tokens).toBeNull();
    expect(folded.cost.amount).toBeCloseTo(0.03, 10);
  });
});
