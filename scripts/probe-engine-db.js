#!/usr/bin/env node

/**
 * Keyless probe, BourbonDog/amicus issue 364 step 1: do the engines amicus starts really keep their sessions in
 * amicus's own database file (`<data>/opencode/amicus.db`), and leave the shared opencode.db alone?
 *
 * Every arm starts its engine through amicus's OWN start path, src/opencode-client.js :: startServer, with the real
 * SDK and the pinned engine, so this measures amicus's wrapper (src/utils/engine-db.js) and the engine's reading of
 * OPENCODE_DB together. The `_createOpencodeServer` seam is used only to point the provider at the local capture
 * server; it calls the SDK synchronously, inside the wrapper, exactly as startServer itself would.
 *
 * Arms, one sandbox, sequential, each a fresh engine:
 *   OWN      default start: a session and one prompt. amicus.db exists; opencode.db was never created.
 *   RESTART  default start again: the OWN session is listed, its reply persisted, a follow-up prompt on it works
 *            (an interactive resume's path).
 *   SHARED   start with engineDb: null (a resume of a session made before isolation): opencode.db is used, and the
 *            OWN session is not in it.
 *   BESIDE   opencode.db replaced by bytes no SQLite engine can open (a stand-in for a file OpenCode 2 migrated):
 *            a default start still works and leaves that file untouched.
 *
 * Zero spend: scripts/probe-sandbox.js's credential-scrubbed sandbox (HOME, XDG_* and APPDATA inside it) and a local
 * capture server as the only provider. The user's real data folder is never opened.
 *
 * Output: one `engine-db: …` line per check, then `engine-db: PASS` or `engine-db: FAIL (<ids>)`; exit 1 on FAIL.
 * The CI canary is tests/probe-engine-db-canary.integration.test.js.
 *
 * Usage: node scripts/probe-engine-db.js [--out output/engine-db-probe.json]
 */

'use strict';
const fs = require('fs');
const path = require('path');
const sb = require('./probe-sandbox');

const MODEL = 'moonshotai/kimi-k3';
const DEFAULT_OUT = path.join('output', 'engine-db-probe.json');
const STEP_MS = 45000;
/**
 * The whole inner run's bound. The per-step bounds above can add up past the canary's spawn timeout
 * (tests/probe-engine-db-canary.integration.test.js, 400 s), so a slow-but-working runner would be killed before it
 * printed anything (council PR 365 round 2, D4). Past this point the run prints a FAIL verdict naming the deadline and
 * exits, so the canary always has a verdict line to read. A normal run takes 10 to 20 s.
 */
const RUN_DEADLINE_MS = 330000;
const log = (m) => process.stdout.write(`${m}\n`);

/** Run `fn` until it stops throwing, up to `tries` times, `gapMs` apart. Windows can hold a just-closed file briefly. */
async function retrying(fn, tries = 20, gapMs = 500) {
  for (let i = 1; ; i++) {
    try { return fn(); } catch (err) { if (i >= tries) { throw err; } await sb.sleep(gapMs); }
  }
}

function within(p, ms, what) {
  let timer;
  const cap = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error(`timeout ${ms} ms: ${what}`)), ms); });
  return Promise.race([p, cap]).finally(() => clearTimeout(timer));
}
const unwrap = (r, what) => {
  if (r && r.error) { throw new Error(`${what}: ${JSON.stringify(r.error).slice(0, 300)}`); }
  return r && r.data !== undefined ? r.data : r;
};
/**
 * A file's state as unusableSharedUntouched compares it: size, modification time and a SHA-256 of its bytes, for the
 * file and for its SQLite -wal and -shm companions (null when absent), so "left alone" means byte-identical, as
 * src/utils/engine-db.js states the measurement (council release round 4.23.0, round 2, A4).
 */
const stateOf = (file) => {
  const one = (p) => {
    try {
      const s = fs.statSync(p);
      return `${s.size}:${Math.round(s.mtimeMs)}:${require('crypto').createHash('sha256').update(fs.readFileSync(p)).digest('hex')}`;
    } catch { return null; }
  };
  const main = one(file);
  return main === null ? null : JSON.stringify([main, one(`${file}-wal`), one(`${file}-shm`)]);
};

async function prompt(client, dir, id, text) {
  const data = unwrap(await within(client.session.prompt({
    path: { id }, query: { directory: dir },
    body: { model: { providerID: 'openrouter', modelID: MODEL }, parts: [{ type: 'text', text }] },
  }), STEP_MS, 'session.prompt'), 'session.prompt');
  return (data.parts || []).filter((p) => p.type === 'text').map((p) => p.text).join('');
}
async function listIds(client, dir) {
  return (unwrap(await within(client.session.list({ query: { directory: dir } }), STEP_MS, 'session.list'), 'session.list') || []).map((s) => s.id);
}

/** Stop an engine and wait until its port no longer answers (the process holds the database open). */
async function stop(server) {
  if (!server) { return; }
  try { await Promise.resolve(server.close()); } catch { /* gone */ }
  for (let i = 0; i < 40; i++) {
    try { await within(fetch(server.url), 1000, 'ping'); } catch { await sb.sleep(500); return; }
    await sb.sleep(250);
  }
}

/** One arm: start through amicus's startServer, run `body`, stop. Never throws: a failure is the arm's outcome. */
async function arm(name, oc, factory, startOpts, body) {
  const rec = { arm: name };
  let server = null;
  try {
    const started = await within(oc.startServer({ port: 0, _createOpencodeServer: factory, ...startOpts }), 90000, 'engine start');
    server = started.server;
    rec.engineDb = server.engineDb;
    await body(started.client, rec);
    rec.ok = true;
  } catch (err) {
    rec.ok = false;
    rec.failure = String(err && err.message).slice(0, 300);
  }
  await stop(server);
  log(`arm ${name}: ${JSON.stringify(rec)}`);
  return rec;
}

async function inner(args) {
  delete process.env.OPENCODE_DB; // never inherit one: the wrapper is what is measured
  if (!sb.assertSandboxed()) { process.exit(1); }
  setTimeout(() => {
    log(`engine-db: FAIL (deadline: the run did not finish within ${RUN_DEADLINE_MS} ms)`);
    process.exit(1);
  }, RUN_DEADLINE_MS).unref();
  require('../src/utils/path-setup').ensureNodeModulesBinInPath();
  const sdk = await import('@opencode-ai/sdk');
  const oc = require('../src/opencode-client');
  const out = args.includes('--out') ? args[args.indexOf('--out') + 1] : null; // round 2, D4
  const cap = await sb.startCapture(({ res, body, sse }) => sse(res, body && body.model, { content: 'ok', finish: 'stop' }));
  const factory = (serverOptions) => {
    serverOptions.config = serverOptions.config || {};
    serverOptions.config.provider = { openrouter: { options: { baseURL: `${cap.origin}/api/v1`, apiKey: 'probe-key' }, models: { [MODEL]: {} } } };
    return sdk.createOpencodeServer(serverOptions); // synchronous call: inside startServer's env wrappers
  };
  const project = process.cwd();
  const dataDir = path.join(process.env.XDG_DATA_HOME, 'opencode');
  const own = path.join(dataDir, 'amicus.db');
  const shared = path.join(dataDir, 'opencode.db');
  const digest = { probe: 'engine-db', at: new Date().toISOString(), platform: `${process.platform} ${process.arch}`, engine: sb.engineHeader(), dataDir, arms: [], checks: {} };
  log(`engine: ${JSON.stringify(digest.engine)}`);
  const C = digest.checks;
  let ownId = null;

  digest.arms.push(await arm('OWN', oc, factory, {}, async (client, rec) => {
    ownId = unwrap(await within(client.session.create({ query: { directory: project }, body: { title: 'probe own' } }), STEP_MS, 'session.create'), 'session.create').id;
    rec.reply = await prompt(client, project, ownId, 'probe own');
  }));
  C.ownStartWorks = digest.arms[0].ok === true && digest.arms[0].reply === 'ok';
  C.ownHandleSaysAmicusDb = digest.arms[0].engineDb === 'amicus.db';
  C.ownFileCreated = fs.existsSync(own);
  C.sharedFileNeverCreated = !fs.existsSync(shared);

  digest.arms.push(await arm('RESTART', oc, factory, {}, async (client, rec) => {
    rec.listed = (await listIds(client, project)).includes(ownId);
    rec.reply = await prompt(client, project, ownId, 'probe restart');
  }));
  C.restartFindsTheSession = digest.arms[1].listed === true;
  C.restartFollowUpWorks = digest.arms[1].reply === 'ok';

  digest.arms.push(await arm('SHARED', oc, factory, { engineDb: null }, async (client, rec) => {
    rec.listed = (await listIds(client, project)).includes(ownId);
  }));
  C.sharedStartWorks = digest.arms[2].ok === true && digest.arms[2].engineDb === null;
  C.sharedFileUsedBySharedStart = fs.existsSync(shared);
  C.sharedFileHoldsNoOwnSession = digest.arms[2].listed === false;

  // The SHARED arm's engine may still hold the file for a moment after its port closes (Windows), so the stand-in is
  // written with retries; if it still cannot be written the run records that and goes on to its verdict (council PR 365
  // round 2, A2).
  try {
    for (const s of ['', '-wal', '-shm']) { await retrying(() => fs.rmSync(`${shared}${s}`, { force: true })); }
    await retrying(() => fs.writeFileSync(shared, Buffer.from('not a sqlite database: a stand-in for a file this engine cannot use\n'.repeat(64))));
    C.standInWritten = true;
  } catch (err) {
    C.standInWritten = false;
    digest.standInError = String(err && err.message).slice(0, 200);
  }
  const garbage = stateOf(shared);
  digest.arms.push(await arm('BESIDE', oc, factory, {}, async (client, rec) => {
    const id = unwrap(await within(client.session.create({ query: { directory: project }, body: { title: 'probe beside' } }), STEP_MS, 'session.create'), 'session.create').id;
    rec.reply = await prompt(client, project, id, 'probe beside');
  }));
  C.ownWorksBesideUnusableShared = digest.arms[3].ok === true && digest.arms[3].reply === 'ok';
  C.unusableSharedUntouched = stateOf(shared) === garbage;

  digest.providerRequests = cap.captures.filter((c) => c.method === 'POST').length;
  await cap.close();
  if (out) { fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, `${JSON.stringify(digest, null, 2)}\n`); }
  const failed = Object.keys(C).filter((k) => C[k] !== true);
  for (const k of Object.keys(C)) { log(`engine-db: ${C[k] === true ? 'PASS' : 'FAIL'} ${k}`); }
  log(failed.length === 0 ? 'engine-db: PASS' : `engine-db: FAIL (${failed.join(', ')})`);
  process.exit(failed.length === 0 ? 0 : 1);
}

if (process.argv[2] === sb.INNER) {
  inner(process.argv.slice(3)).catch((err) => { process.stderr.write(`probe: ${err.stack}\n`); process.exit(1); });
} else {
  process.exitCode = sb.runOuter(__filename, process.argv.slice(2), DEFAULT_OUT);
}
