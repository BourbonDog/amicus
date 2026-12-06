#!/usr/bin/env node

/**
 * #267 — does a titled session stop the engine's hidden title-generation request?
 *
 * Wave 3.0 Read D measured that an UNTITLED `session.create` makes the engine send
 * a second provider request before the leg's own: a title generator carrying the
 * leg's full prompt, sent to a small model, which returns no usage and so never
 * reaches the spend ledger. This probe drives one sandboxed engine in two phases:
 *   A. `amicus` and `amicus-unscoped` — src/opencode-client.js :: createSession,
 *      the call every amicus leg makes, with and without a directory (headless
 *      without --directory and interactive without --cwd use the second shape).
 *      Then it waits PHASE_SETTLE_MS, so a late unattributed request still lands
 *      in phase A.
 *   B. `untitled` — `client.session.create({query:{directory}})`, the pre-#267
 *      shape: the control.
 *
 * Each session's prompt carries its own marker (`ping probe-267-<arm>-<i>`) and a
 * request is attributed to the session whose marker its user messages carry, so a
 * slow leg counts as its own session's late request, never as a second request of
 * the next one (B-CL-32). Attribution and the verdict live in
 * scripts/probe-session-title-judge.js, pinned engine-free by
 * tests/probe-session-title-judge.test.js; the verdict is judged by the MODEL each
 * request goes to, never by the title prompt's wording (#294 council round 2).
 *
 * Timing. A session waits for its own leg request (any wait, up to
 * SESSION_DEADLINE_MS from its start), then SESSION_SETTLE_MS more, which is what
 * catches a second request. A session whose leg never arrives is TIMEOUT and the
 * probe stops there. Measured: ~0.3 s per prompt locally (~40 s whole run, most of
 * it the phase settle and engine start), 15–23 s per prompt on the CI runner image
 * 20261129.15.1 (125–175 s whole run), cause unknown (BACKLOG B-CL-32).
 *
 * Every output line carries the elapsed seconds; each request is printed as it
 * arrives with its model and owner, and on Linux a resource line is printed every
 * RESOURCE_EVERY_MS. The digest records no request bodies (committed, per
 * .gitignore); tests/probe-session-title-canary.integration.test.js runs the probe
 * in CI's keyless job and reads its verdict from the digest.
 *
 * Zero spend, no keys: sandbox, capture server and engine start all come from
 * scripts/probe-sandbox.js (the #218 harness). The provider is local.
 *
 * Usage: node scripts/probe-session-title.js [--out docs/probes/267/session-title-digest.json] [--n 4]
 *          [--delay-leg <arm>-<i>:<ms>]   (holds that session's leg request back <ms>, simulating a slow leg)
 * Exit: 0 PASS, 1 FAIL (an amicus session sent a hidden request), 2 BLIND, 3 TIMEOUT.
 */

'use strict';
const fs = require('fs');
const path = require('path');
const sb = require('./probe-sandbox');
const J = require('./probe-session-title-judge');

const { MODEL } = J;
const SESSION_SETTLE_MS = 3000;
const PHASE_SETTLE_MS = 15000;
// Per session, from its start. Budget (tests/probe-session-title-canary.integration.test.js
// holds the outer limits): a uniformly slow runner at 25 s per leg takes about
// 30 (sandbox + engine start) + 15 (phase settle) + 6 x (25 + 3) = 213 s and passes; the worst
// TIMEOUT path, five slow sessions then a hung sixth, takes 30 + 15 + 5 x 28 + 120 + 5 = 310 s,
// and the probe stops at the first timeout, so it reports before the test's 360 s spawn timeout.
const SESSION_DEADLINE_MS = 120000;
const RESOURCE_EVERY_MS = 10000;
const REPO = path.join(__dirname, '..');
const t0 = Date.now();
const secs = (at) => Number(((at - t0) / 1000).toFixed(1));
const log = (line) => process.stdout.write(`[${secs(Date.now()).toFixed(1).padStart(6)}s] ${line}\n`);

/** @returns {{key: string, ms: number}|null} the parsed --delay-leg value */
function parseDelay(v) {
  const m = /^([a-z-]+-\d+):(\d+)$/.exec(v || '');
  return m ? { key: m[1], ms: Number(m[2]) } : null;
}

/** @returns {Promise<object>} one session's meta: key, start/end, threw?, timedOut? */
async function runSession(ctx, key, create, directory) {
  const meta = { key, startAt: Date.now() };
  ctx.current = key;
  log(`session ${key}: start`);
  const own = (r) => r.model === MODEL && (r.marker === key || (!r.marker && r.window === key));
  try {
    const sessionId = await create();
    await ctx.client.session.promptAsync({
      path: { id: sessionId }, ...(directory === undefined ? {} : { query: { directory } }),
      body: { model: { providerID: 'openrouter', modelID: MODEL }, parts: [{ type: 'text', text: J.promptFor(key) }] },
    });
    for (let legAt = null; ;) {
      if (legAt === null) { const leg = ctx.seen.find(own); if (leg) { legAt = leg.at; } }
      if (legAt !== null && Date.now() - legAt >= SESSION_SETTLE_MS) { break; }
      if (legAt === null && Date.now() - meta.startAt >= SESSION_DEADLINE_MS) { meta.timedOut = true; break; }
      await sb.sleep(150);
    }
  } catch (err) {
    meta.threw = err.message;
  }
  meta.endAt = Date.now();
  ctx.current = null;
  log(`session ${key}: end${meta.timedOut ? ` — TIMED OUT, no leg request within ${SESSION_DEADLINE_MS / 1000} s` : ''}${meta.threw ? ` — THREW ${meta.threw}` : ''}`);
  return meta;
}

async function main() {
  require('../src/utils/path-setup').ensureNodeModulesBinInPath();
  const args = process.argv.slice(2).filter((a) => a !== sb.INNER);
  const val = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : null; };
  const outPath = val('--out');
  const n = Number(val('--n') || 4);
  const delay = parseDelay(val('--delay-leg'));
  if (!sb.assertSandboxed()) { process.exit(1); }
  const sdk = await import('@opencode-ai/sdk');
  const { createSession } = require('../src/opencode-client');
  const header = sb.engineHeader();
  const engine = {
    ...header, binary: path.relative(REPO, header.binary).split(path.sep).join('/'),
    declared: require('../package.json').dependencies['opencode-ai'], platform: process.platform,
  };
  log(`engine: opencode-ai ${engine.packageVersion} (declared ${engine.declared}, sdk ${engine.sdkVersion}), amicus ${engine.amicus}, ${engine.platform}`);
  const dir = process.cwd();
  const arms = [
    ['amicus', (i) => createSession(client, dir, `probe-267-${i}`), dir],
    ['amicus-unscoped', (i) => createSession(client, undefined, `probe-267-u${i}`), undefined],
    ['untitled', async () => {
      const r = await client.session.create({ query: { directory: dir } });
      return r.data && (r.data.id || (r.data.session && r.data.session.id));
    }, dir],
  ];
  const metas = arms.flatMap(([arm]) => Array.from({ length: n }, (_, i) => ({ key: `${arm}-${i}` })));
  const keys = new Set(metas.map((m) => m.key));
  const ctx = { seen: [], current: null, client: null };
  let delayed = false;
  const cap = await sb.startCapture(({ res, body, sse }) => {
    const record = () => {
      const r = { at: Date.now(), window: ctx.current, ...J.describeRequest(body, keys) };
      ctx.seen.push(r);
      const owner = r.marker || (r.window ? `${r.window} (by window)` : 'unattributed');
      log(`request: ${r.model} -> ${owner}${r.titlePrompt ? ' [title prompt]' : ''}${r.markerOutsideUser ? ` [marker ${r.markerOutsideUser} outside user messages]` : ''}`);
      sse(res, body && body.model, { finish: 'stop' });
    };
    const hold = delay && !delayed && body && body.model === MODEL && J.findMarker(JSON.stringify(body), new Set([delay.key]));
    if (hold) { delayed = true; log(`delay-leg: holding ${delay.key}'s leg request for ${delay.ms} ms`); setTimeout(record, delay.ms); return; }
    record();
  });
  const config = { provider: { openrouter: { options: { baseURL: `${cap.origin}/api/v1`, apiKey: 'probe-key' }, models: { [MODEL]: {} } } } };
  const { server, client } = await sb.startEngine(sdk, config, undefined);
  ctx.client = client;
  log('engine: started');
  const res = () => { const line = sb.resourceLine(); if (line) { log(line); } };
  res();
  const ticker = setInterval(res, RESOURCE_EVERY_MS);
  let phaseBStart = null;
  const done = new Map();
  try {
    outer: for (const [arm, create, directory] of arms) {
      if (arm === 'untitled') {
        log(`phase A settle: ${PHASE_SETTLE_MS / 1000} s`);
        await sb.sleep(PHASE_SETTLE_MS);
        phaseBStart = Date.now();
      }
      for (let i = 0; i < n; i++) {
        const meta = await runSession(ctx, `${arm}-${i}`, () => create(i), directory);
        done.set(meta.key, meta);
        if (meta.timedOut) { break outer; }
      }
    }
  } finally {
    clearInterval(ticker);
    try { server.close(); } catch { /* engine gone */ }
    await cap.close();
  }
  const all = metas.map((m) => done.get(m.key) || { ...m, skipped: true });
  const { sessions, phaseA } = J.assemble(ctx.seen, all, phaseBStart);
  const toDigest = (s) => ({ ...s, startAt: s.startAt && secs(s.startAt), endAt: s.endAt && secs(s.endAt),
    requests: s.requests.map((q) => ({ ...q, at: secs(q.at) })) });
  const byArm = {};
  for (const s of sessions) { (byArm[J.armOf(s.key)] = byArm[J.armOf(s.key)] || []).push(s); }
  for (const s of sessions) {
    const models = s.requests.map((q) => `${q.model}${q.late ? ' (late)' : ''}${q.by === 'window' ? ' (by window)' : ''}`).join(' > ');
    log(`${s.key.padEnd(18)} ${models || '(no requests)'}${s.timedOut ? ' — TIMED OUT' : ''}${s.skipped ? ' — not run' : ''}${s.threw ? ` — THREW ${s.threw}` : ''}`);
  }
  const amicus = [...(byArm.amicus || []), ...(byArm['amicus-unscoped'] || [])];
  const { verdict, why } = J.judge({ amicus, untitled: byArm.untitled || [], phaseA, deadlineMs: SESSION_DEADLINE_MS });
  log(`verdict: ${verdict} — ${why}`);
  if (outPath) {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify({
      engine, model: MODEL,
      settle: { sessionMs: SESSION_SETTLE_MS, phaseMs: PHASE_SETTLE_MS, deadlineMs: SESSION_DEADLINE_MS },
      attribution: 'a request belongs to the session whose marker (probe-267-<arm>-<i>) its user messages carry; '
        + 'one with no known marker falls back to the session whose window it arrived in (by: "window"), else owner null',
      delayLeg: delay, elapsedS: secs(Date.now()), verdict, why,
      phaseA: phaseA.map((q) => ({ ...q, at: secs(q.at) })), sessions: sessions.map(toDigest),
    }, null, 2) + '\n');
    log(`digest: ${outPath}`);
  }
  process.exit(J.exitCode(verdict));
}

module.exports = { judge: J.judge, exitCode: J.exitCode, MODEL, SESSION_DEADLINE_MS };

if (require.main === module) {
  if (process.argv.slice(2).includes(sb.INNER)) {
    main().catch((err) => { log(`probe failed: ${err.stack || err.message}`); process.exit(1); });
  } else {
    process.exit(sb.runOuter(__filename, process.argv.slice(2), path.resolve('docs', 'probes', '267', 'session-title-digest.json')));
  }
}
