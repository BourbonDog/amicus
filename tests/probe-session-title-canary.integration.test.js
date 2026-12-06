'use strict';
/**
 * #267 — council #294 round 1, findings D1/B2: the ENGINE side of the session title.
 *
 * tests/opencode-client.test.js pins that every session create carries a title;
 * nothing automated proved the pinned engine still SKIPS its title-generation
 * request when it gets one. This runs scripts/probe-session-title.js (three arms,
 * two sessions each, one engine start, in the probe's own keyless sandbox) and
 * fails unless every session amicus creates, with or without a directory, sends
 * exactly one request, to the leg's model, and the untitled control still shows
 * the hidden one. Integration tier: CI's keyless job runs it on every push, on
 * Linux, so an engine bump that ignores `body.title`, or adds another request of
 * its own, turns that job red instead of quietly reopening spend the ledger
 * cannot see. The verdict's cases are pinned engine-free by
 * tests/probe-session-title-judge.test.js. Zero spend.
 *
 * Timing, measured: about 40 s on a healthy engine (~0.3 s per prompt); 125–175 s
 * on the CI runner image 20261129.15.1, where each prompt took 15–23 s to reach the
 * provider, cause unknown (BACKLOG B-CL-32). The probe bounds itself: a 120 s
 * per-session deadline and a 300 s whole-run deadline (RUN_DEADLINE_MS, engine start
 * included), after which it stops, writes its digest and verdict (TIMEOUT) in under
 * 5 s; an engine that did not start is reported the same way (TIMEOUT or FAIL, "the
 * engine did not start ..."). No digest means the probe was killed or failed before
 * its engine (usage, sandbox refusal, capture server): the log above says which. A uniformly slow runner passes with legs up to ~34 s (60 s engine start) to
 * ~43 s (5 s start). Behind that: runOuter kills the inner probe at 330 s
 * (INNER_KILL_MS) and removes its sandbox; this spawn times out at 360 s and jest at
 * 420 s, so neither outer limit should ever fire before the probe's own verdict.
 *
 * The probe's output is INHERITED, not captured, so every line (elapsed seconds,
 * each request as it arrives, each session start/end) reaches the job log as it is
 * produced and survives a runner kill; the verdict is read from the probe's digest.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const PROBE = path.join(__dirname, '..', 'scripts', 'probe-session-title.js');
const { INNER_KILL_MS } = require('../scripts/probe-session-title');

const SPAWN_TIMEOUT_MS = INNER_KILL_MS + 30000; // 360 s
const JEST_TIMEOUT_MS = SPAWN_TIMEOUT_MS + 60000; // 420 s

test('the pinned engine sends no title request for a session amicus names (#267)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'probe-267-'));
  const digestPath = path.join(dir, 'digest.json');
  try {
    const r = spawnSync(process.execPath, [PROBE, '--n', '2', '--out', digestPath], {
      cwd: path.join(__dirname, '..'),
      stdio: 'inherit',
      timeout: SPAWN_TIMEOUT_MS,
      env: process.env, // the probe re-sandboxes itself (OUTER/INNER) regardless
    });
    let digest = null;
    try { digest = JSON.parse(fs.readFileSync(digestPath, 'utf8')); } catch { /* reported below */ }
    const summary = digest
      ? `verdict: ${digest.verdict} — ${digest.why}\n${JSON.stringify(digest, null, 2)}`
      : `no digest (exit ${r.status}, signal ${r.signal}${r.error ? `, ${r.error.message}` : ''}); the probe's output is above in this log`;
    // PASS only: BLIND (the control lost sight of the request) and TIMEOUT fail as hard as FAIL.
    if (!digest || digest.verdict !== 'PASS' || r.status !== 0) {
      throw new Error(`session-title canary did not pass (exit ${r.status}):\n${summary}`);
    }
    expect(digest.verdict).toBe('PASS');
    expect(r.status).toBe(0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}, JEST_TIMEOUT_MS);
