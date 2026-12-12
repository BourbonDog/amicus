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
 * Timing. A session waits for its own leg request up to SESSION_DEADLINE_MS from its
 * start, then SESSION_SETTLE_MS more, which is what catches a second request. The
 * whole run (engine start included) has RUN_DEADLINE_MS from this process's start;
 * every wait is capped by the time left in it. A missing leg or the run deadline is
 * TIMEOUT (worded apart), and so is a session whose settle the run deadline cut
 * (never PASS: it was not fully observed) and an engine start that timed out; an
 * engine that exited or could not start is FAIL ("the engine did not start: ...").
 * In every one of those the probe stops and writes its digest and verdict. A SIGTERM
 * (runOuterBounded's at INNER_KILL_MS, or any other) writes a partial digest, verdict
 * KILLED, unjudged, and exits 143. Nothing is written on a SIGKILL or a Windows kill
 * (TerminateProcess), a usage error or sandbox refusal (exit 1 before any engine), a
 * capture server that cannot listen, or a removed --out directory. Measured: ~0.3 s
 * per prompt locally (~37 s whole run, most of it the phase settle); 125–175 s whole
 * run on the CI runner image 20261129.15.1, and in the one run logged per request
 * (PR #314, 148 s) that time was one session's 105.7 s stall before its leg, the
 * other five under 4 s; cause unknown (BACKLOG B-CL-32).
 *
 * Every output line carries the elapsed seconds; each request is printed as it
 * arrives with its model and owner, and on Linux a resource line is printed every
 * RESOURCE_EVERY_MS from before engine start. The digest records no request bodies
 * (committed, per .gitignore); docs/probes/267/session-title-digest.json is the
 * n=4 record. tests/probe-session-title-canary.integration.test.js runs the probe in
 * CI's keyless job and reads its verdict from the digest.
 *
 * Zero spend, no keys: sandbox, capture server and engine start all come from
 * scripts/probe-sandbox.js (the #218 harness). The provider is local.
 *
 * Usage: node scripts/probe-session-title.js [--out docs/probes/267/session-title-digest.json] [--n 4]
 *          [--delay-leg <arm>-<i>:<ms>]   hold that session's leg request back <ms> (a slow leg)
 *          [--run-deadline-ms <ms>]       SHORTEN the run deadline (local experiments; never longer)
 *          [--prepare-engine]             fill the sandbox engine folder with engine-prepare-folder.js ::
 *                                         runNpmInstall instead of the seed marker; the digest then carries
 *                                         engineFolder, with npm's cause when npm failed
 *                                         (tests/engine-prepare-canary.integration.test.js)
 * Exit: 0 PASS, 1 FAIL (an amicus session sent a hidden request; also a usage error), 2 BLIND, 3 TIMEOUT.
 */

'use strict';
const fs = require('fs');
const path = require('path');
const sb = require('./probe-sandbox');
const J = require('./probe-session-title-judge');

const { MODEL } = J;
const SESSION_SETTLE_MS = 3000;
const PHASE_SETTLE_MS = 15000;
// Per session, from its start. 180 s, chosen from two CI observations (PR #314): one stall per
// run, 105.7 s and 116.5 s, in a different session and arm each time; 120 s sat 3.5 s above the
// second. Capped, like every wait, by the time left in the run.
const SESSION_DEADLINE_MS = 180000;
// The whole run, from this (inner) process's start (S = engine start, at most 60 s, startEngine's
// timeout). One stall up to the session deadline still fits: S + (180 + 3) + 5 normal sessions
// x ~7 s + 15 (phase settle) = S + 233 <= 300 for any S up to 67 s. Two ~110 s stalls fit only
// with S up to ~30 s (S + 2 x 113 + 4 x 7 + 15); anything longer reaches the run deadline and is
// TIMEOUT, never a count mismatch. A uniformly slow runner passes while S + 15 + 6 x (L + 3)
// <= 300: legs up to L = 34 s with S = 60 s, 43 s with S = 5 s. Any slower run ends as
// TIMEOUT at 300 s; wrap-up (engine close, capture close capped at
// CLOSE_CAP_MS, digest write) takes under 5 s. The chain above it: runOuterBounded SIGTERMs
// this process at INNER_KILL_MS (330 s; it writes a partial KILLED digest, waiting at most
// 5 s for a pending engine start), SIGKILLs it KILL_GRACE_MS later (340 s); the canary's
// spawn timeout is 360 s and its jest timeout 420 s.
const RUN_DEADLINE_MS = 300000;
const INNER_KILL_MS = RUN_DEADLINE_MS + 30000;
const KILL_GRACE_MS = 10000;
const CLOSE_CAP_MS = 3000;
const RESOURCE_EVERY_MS = 10000;
const REPO = path.join(__dirname, '..');
const DEFAULT_OUT = path.resolve('docs', 'probes', '267', 'session-title-digest.json');
const USAGE = 'usage: probe-session-title.js [--out <path>] [--n <count>] [--delay-leg <arm>-<i>:<ms>] [--run-deadline-ms <ms>] [--prepare-engine]';
const t0 = Date.now();
const secs = (at) => Number(((at - t0) / 1000).toFixed(1));
const log = (line) => process.stdout.write(`[${secs(Date.now()).toFixed(1).padStart(6)}s] ${line}\n`);

/** @returns {{key: string, ms: number}|null|undefined} the --delay-leg value; undefined when malformed */
function parseDelay(v) {
  if (v === null) { return null; }
  const m = /^([a-z-]+-\d+):(\d+)$/.exec(v || '');
  return m ? { key: m[1], ms: Number(m[2]) } : undefined;
}

/** @returns {Promise<*>} `p`, or a rejection once `ms` pass (a hung engine call cannot outlive the run) */
function within(p, ms) {
  let timer;
  const cap = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('run deadline reached')), Math.max(0, ms)); });
  return Promise.race([p, cap]).finally(() => clearTimeout(timer));
}

/** @returns {Promise<object>} one session's meta: key, start/end, threw?, timedOut?, deadline? */
async function runSession(ctx, key, create, directory) {
  const meta = { key, startAt: Date.now() };
  const end = Math.min(meta.startAt + SESSION_DEADLINE_MS, ctx.runEnd);
  const deadline = end === ctx.runEnd && ctx.runEnd < meta.startAt + SESSION_DEADLINE_MS ? 'run' : 'session';
  ctx.current = key;
  ctx.running = meta;
  log(`session ${key}: start`);
  try {
    const sessionId = await within(create(), end - Date.now());
    await within(ctx.client.session.promptAsync({
      path: { id: sessionId }, ...(directory === undefined ? {} : { query: { directory } }),
      body: { model: { providerID: 'openrouter', modelID: MODEL }, parts: [{ type: 'text', text: J.promptFor(key) }] },
    }), end - Date.now());
    for (let legAt = null; ;) {
      if (legAt === null) { const leg = ctx.seen.find((r) => J.isLegOf(r, key, ctx.keys)); if (leg) { legAt = leg.at; } }
      if (legAt !== null && Date.now() - legAt >= SESSION_SETTLE_MS) { break; }
      // the run deadline cut the settle: the session was never fully observed, so it can never PASS
      if (legAt !== null && Date.now() >= ctx.runEnd) { Object.assign(meta, { timedOut: true, deadline: 'run', settleCut: true }); break; }
      if (legAt === null && Date.now() >= end) { Object.assign(meta, { timedOut: true, deadline }); break; }
      await sb.sleep(150);
    }
  } catch (err) {
    if (Date.now() >= end) { Object.assign(meta, { timedOut: true, deadline }); } else { meta.threw = err.message; }
  }
  meta.endAt = Date.now();
  ctx.current = null;
  ctx.running = null;
  const why = meta.settleCut ? 'the run deadline cut its settle' : deadline === 'run' ? `the run deadline (${ctx.runMs / 1000} s) was reached` : `no leg request within ${SESSION_DEADLINE_MS / 1000} s`;
  log(`session ${key}: end${meta.timedOut ? ` — TIMED OUT, ${why}` : ''}${meta.threw ? ` — THREW ${meta.threw}` : ''}`);
  return meta;
}

async function main() {
  require('../src/utils/path-setup').ensureNodeModulesBinInPath();
  const args = process.argv.slice(2).filter((a) => a !== sb.INNER && a !== sb.PREPARE_FLAG);
  const prepared = process.argv.includes(sb.PREPARE_FLAG);
  const val = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : null; };
  const outPath = val('--out');
  const n = Number(val('--n') || 4);
  const delay = parseDelay(val('--delay-leg'));
  const runMs = val('--run-deadline-ms') === null ? RUN_DEADLINE_MS : Number(val('--run-deadline-ms'));
  if (delay === undefined || !(n >= 1) || !(runMs > 0 && runMs <= RUN_DEADLINE_MS)) {
    log(`${USAGE}\n  (--run-deadline-ms may only shorten the ${RUN_DEADLINE_MS} ms default)`);
    process.exit(1);
  }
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
  // --prepare-engine: what npm did (the outer's JSON), and whether the engine then changed the folder
  const folder = prepared ? sb.engineFolderOf(process.env) : null;
  const afterNpm = prepared ? sb.snapshotFolder(folder) : null;
  const engineFolder = () => {
    if (!prepared) { return undefined; }
    let npm = {};
    try { npm = JSON.parse(process.env[sb.PREPARE_ENV] || '{}'); } catch { /* reported as npmOk undefined */ }
    return { mode: 'prepared', npmOk: npm.npmOk, npmMs: npm.npmMs, preparedBefore: npm.preparedBefore, cause: npm.cause,
      changedByEngine: JSON.stringify(sb.snapshotFolder(folder)) !== JSON.stringify(afterNpm) };
  };
  const arms = [
    ['amicus', (i) => createSession(ctx.client, dir, `probe-267-${i}`), dir],
    ['amicus-unscoped', (i) => createSession(ctx.client, undefined, `probe-267-u${i}`), undefined],
    ['untitled', async () => {
      const r = await ctx.client.session.create({ query: { directory: dir } });
      return r.data && (r.data.id || (r.data.session && r.data.session.id));
    }, dir],
  ];
  const metas = arms.flatMap(([arm]) => Array.from({ length: n }, (_, i) => ({ key: `${arm}-${i}` })));
  const ctx = { seen: [], current: null, running: null, client: null, keys: new Set(metas.map((m) => m.key)), runEnd: t0 + runMs, runMs };
  let delayed = false;
  const cap = await sb.startCapture(({ res, body, sse }) => {
    const record = () => {
      const r = { at: Date.now(), window: ctx.current, ...J.describeRequest(body, ctx.keys) };
      ctx.seen.push(r);
      const { owner, by } = J.ownerOf(r, ctx.keys);
      log(`request: ${r.model} -> ${owner ? `${owner}${by === 'window' ? ' (by window)' : ''}` : 'unattributed'}`
        + `${r.titlePrompt ? ' [title prompt]' : ''}${r.markerOutsideUser ? ` [marker ${r.markerOutsideUser} outside user messages]` : ''}`);
      sse(res, body && body.model, { finish: 'stop' });
    };
    const hold = delay && !delayed && body && body.model === MODEL && J.findMarker(JSON.stringify(body), new Set([delay.key]));
    if (hold) { delayed = true; log(`delay-leg: holding ${delay.key}'s leg request for ${delay.ms} ms`); setTimeout(record, delay.ms); return; }
    record();
  });
  const res = () => { const line = sb.resourceLine(); if (line) { log(line); } };
  res();
  const ticker = setInterval(res, RESOURCE_EVERY_MS);
  let server = null;
  let phaseBStart = null;
  const done = new Map();
  const startAt = Date.now();
  let engineStart = { ok: true };
  let abandoned = false;
  const pending = sb.startEngine(sdk, { provider: { openrouter: {
    options: { baseURL: `${cap.origin}/api/v1`, apiKey: 'probe-key' }, models: { [MODEL]: {} } } } }, undefined);
  // an engine that comes up after the run deadline gave up on it is closed, never left running
  const late = pending.then((e) => { if (abandoned) { try { e.server.close(); } catch { /* gone */ } log('engine: started late; closed'); } }, () => {});
  const toDigest = (s) => ({ ...s, startAt: s.startAt && secs(s.startAt), endAt: s.endAt && secs(s.endAt),
    requests: s.requests.map((q) => ({ ...q, at: secs(q.at) })) });
  /** Synchronous; only when the --out dir (created by the outer) still exists. @returns {void} */
  const writeDigest = ({ sessions, phaseA, ...rest }) => {
    if (!outPath) { return; }
    if (!fs.existsSync(path.dirname(outPath))) { log(`digest: NOT written, ${path.dirname(outPath)} no longer exists`); return; }
    fs.writeFileSync(outPath, JSON.stringify({
      engine, model: MODEL,
      settle: { sessionMs: SESSION_SETTLE_MS, phaseMs: PHASE_SETTLE_MS, deadlineMs: SESSION_DEADLINE_MS, runDeadlineMs: runMs },
      attribution: 'a request belongs to the session whose marker (probe-267-<arm>-<i>) its user messages carry; '
        + 'one with no known marker falls back to the session whose window it arrived in (by: "window"), else owner null',
      engineStart, engineFolder: engineFolder(), delayLeg: delay, elapsedS: secs(Date.now()), ...rest,
      phaseA: phaseA.map((q) => ({ ...q, at: secs(q.at) })), sessions: sessions.map(toDigest),
    }, null, 2) + '\n');
    log(`digest: ${outPath}`);
  };
  // runOuterBounded SIGTERMs this process at INNER_KILL_MS (Linux/macOS; Windows kills outright):
  // write what was captured so far, unjudged (KILLED), close the engine, exit 143. Never throws.
  process.once('SIGTERM', () => {
    try {
      const where = ctx.running ? ` during session ${ctx.running.key}` : (server ? '' : ' before the engine started');
      log(`SIGTERM: writing a partial digest${where}, closing the engine`);
      abandoned = true;
      const all = metas.map((m) => done.get(m.key)
        || (ctx.running && ctx.running.key === m.key ? { ...ctx.running, inProgress: true } : { ...m, skipped: true }));
      writeDigest({ ...J.assemble(ctx.seen, all, phaseBStart), killed: 'SIGTERM', verdict: 'KILLED',
        why: `killed by SIGTERM at ${secs(Date.now())} s${where}; not judged` });
    } catch { /* a signal handler must not throw */ }
    try { if (server) { server.close(); } } catch { /* engine gone */ }
    if (server || !engineStart.ok) { process.exit(143); }
    within(late, 5000).catch(() => {}).finally(() => process.exit(143)); // a pending start: close it if it comes up
  });
  try {
    try {
      ({ server, client: ctx.client } = await within(pending, ctx.runEnd - Date.now()));
    } catch (err) {
      abandoned = true;
      engineStart = { ok: false, ms: Date.now() - startAt, error: String(err.message || err).slice(0, 2000) };
      log(`engine: did not start after ${engineStart.ms} ms — ${engineStart.error.split('\n')[0]}`);
    }
    engineStart.ms = engineStart.ms ?? Date.now() - startAt;
    if (engineStart.ok) { log('engine: started'); }
    outer: for (const [arm, create, directory] of engineStart.ok ? arms : []) {
      if (arm === 'untitled') {
        log(`phase A settle: ${PHASE_SETTLE_MS / 1000} s`);
        await sb.sleep(Math.max(0, Math.min(PHASE_SETTLE_MS, ctx.runEnd - Date.now())));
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
    try { if (server) { server.close(); } } catch { /* engine gone */ }
    await within(cap.close(), CLOSE_CAP_MS).catch(() => log('capture server: close capped'));
  }
  const all = metas.map((m) => done.get(m.key) || { ...m, skipped: true });
  const { sessions, phaseA } = J.assemble(ctx.seen, all, phaseBStart);
  const byArm = {};
  for (const s of sessions) { (byArm[J.armOf(s.key)] = byArm[J.armOf(s.key)] || []).push(s); }
  for (const s of sessions) {
    const models = s.requests.map((q) => `${q.model}${q.late ? ' (late)' : ''}${q.by === 'window' ? ' (by window)' : ''}`).join(' > ');
    log(`${s.key.padEnd(18)} ${models || '(no requests)'}${s.timedOut ? ` — TIMED OUT (${s.settleCut ? 'run deadline in its settle' : `${s.deadline} deadline`})` : ''}${s.skipped ? ' — not run' : ''}${s.threw ? ` — THREW ${s.threw}` : ''}`);
  }
  const amicus = [...(byArm.amicus || []), ...(byArm['amicus-unscoped'] || [])];
  const { verdict, why } = J.judge({ amicus, untitled: byArm.untitled || [], phaseA, deadlineMs: SESSION_DEADLINE_MS, runDeadlineMs: runMs, engineStart });
  log(`verdict: ${verdict} — ${why}`);
  writeDigest({ sessions, phaseA, verdict, why });
  // only after an abandoned start (a run deadline shorter than the SDK's 60 s start timeout):
  // wait for that start to settle so a late engine is closed before this process exits
  if (abandoned) { await within(late, 65000).catch(() => log('engine: late start did not settle in 65 s')); }
  process.exit(J.exitCode(verdict));
}

module.exports = { judge: J.judge, exitCode: J.exitCode, MODEL, SESSION_DEADLINE_MS, RUN_DEADLINE_MS, INNER_KILL_MS, KILL_GRACE_MS };

if (require.main === module) {
  if (process.argv.slice(2).includes(sb.INNER)) {
    main().catch((err) => { log(`probe failed: ${err.stack || err.message}`); process.exit(1); });
  } else {
    const argv = process.argv.slice(2);
    const i = argv.indexOf('--out');
    const out = i >= 0 && argv[i + 1] ? path.resolve(argv[i + 1]) : DEFAULT_OUT;
    try { fs.mkdirSync(path.dirname(out), { recursive: true }); } catch { /* the inner reports a missing dir */ }
    sb.runOuterBounded(__filename, argv, DEFAULT_OUT, { innerTimeoutMs: INNER_KILL_MS, graceMs: KILL_GRACE_MS })
      .then((code) => process.exit(code));
  }
}
