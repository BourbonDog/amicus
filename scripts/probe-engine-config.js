#!/usr/bin/env node

/**
 * Keyless probe, BourbonDog/amicus issue 364: which OpenCode 2 `permissions` settings, and which broken config
 * files, stop the engine amicus runs?
 *
 * Each case writes its files into a fresh sandbox home, starts an engine through amicus's OWN start path
 * (src/opencode-client.js :: startServer), creates a session and sends one prompt. The outcome is `runs` or the
 * engine's error. Beside it, what the doctor row (src/utils/doctor-opencode-checks.js) says for the same files.
 * A case passes when the engine refuses exactly the cases marked `stops`, and doctor reports an error on the same ones.
 *
 * Zero spend: scripts/probe-sandbox.js's credential-scrubbed sandbox and a local capture server as the only provider.
 * The user's real config and data folders are never opened.
 *
 * Usage: node scripts/probe-engine-config.js
 */

'use strict';
const fs = require('fs');
const path = require('path');
const sb = require('./probe-sandbox');
const { CASES } = require('./probe-engine-config-cases');
const { seedEngineFolder } = require('./seed-engine-config');

const MODEL = 'moonshotai/kimi-k3';
const STEP_MS = 45000;
/**
 * The whole inner run's bound, under the canary's 400 s spawn timeout: past it the run prints a FAIL verdict, so the
 * canary always has a line to read. A normal run takes about 2 minutes.
 */
const RUN_DEADLINE_MS = 330000;
const log = (m) => process.stdout.write(`${m}\n`);

function within(p, ms, what) {
  let timer;
  const cap = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error(`timeout ${ms} ms: ${what}`)), ms); });
  return Promise.race([p, cap]).finally(() => clearTimeout(timer));
}
const unwrap = (r, what) => {
  if (r && r.error) { throw new Error(`${what}: ${JSON.stringify(r.error).slice(0, 300)}`); }
  return r && r.data !== undefined ? r.data : r;
};

/** The sandbox folders a case may write into, by the name the case table uses. */
function roots() {
  const home = process.env.HOME;
  return {
    xdg: path.join(process.env.XDG_CONFIG_HOME, 'opencode'),
    legacy: path.join(home, '.opencode'),
    dir: path.join(home, 'config-dir'),
    file: path.join(home, 'config-file'),
    project: process.cwd(),
    home,
  };
}

/** Folders a case may create: each is marked as prepared (no npm install on start) and removed whole afterwards. */
const ownedFolders = (where) => [where.legacy, where.dir, where.file, path.join(where.project, '.opencode'), path.join(where.project, '.git'),
  path.join(where.project, 'a', '.opencode')];
/** Inside the global folder, which stays seeded for the whole run. */
const agentFolders = (where) => [path.join(where.xdg, 'agent'), path.join(where.xdg, 'agents')];

/** Write a case's files into `written`, so a failure part way still removes them. */
function plant(files, where, written) {
  for (const [key, text] of Object.entries(files)) {
    const [root, ...rest] = key.split('/');
    const file = path.join(where[root], ...rest);
    const folder = ownedFolders(where).find((dir) => file.startsWith(dir + path.sep));
    if (folder && folder !== where.file && !folder.endsWith('.git')) { seedEngineFolder(folder); }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    written.push(file);
    fs.writeFileSync(file, text);
  }
}

async function engineOutcome(c, oc, factory, directory) {
  let server = null;
  try {
    const started = await within(oc.startServer({ port: 0, _createOpencodeServer: factory }), 90000, 'engine start');
    server = started.server;
    const id = unwrap(await within(started.client.session.create({ query: { directory }, body: { title: c.id } }), STEP_MS, 'session.create'), 'session.create').id;
    unwrap(await within(started.client.session.prompt({
      path: { id }, query: { directory },
      body: { model: { providerID: 'openrouter', modelID: MODEL }, parts: [{ type: 'text', text: c.id }] },
    }), STEP_MS, 'session.prompt'), 'session.prompt');
    return 'runs';
  } catch (err) {
    return String(err && err.message).replace(/\s+/g, ' ').slice(0, 260);
  } finally {
    if (server) { try { await Promise.resolve(server.close()); } catch { /* gone */ } await sb.sleep(700); }
  }
}

async function runCase(c, oc, factory, where, doctor) {
  const written = [];
  const env = { ...(c.trusted ? { AMICUS_TRUST_PROJECT_CONFIG: '1' } : {}) };
  for (const [name, key] of Object.entries(c.env || {})) {
    const [root, ...rest] = key.split('/');
    env[name] = path.join(where[root], ...rest);
  }
  try {
    plant(c.files, where, written);
    Object.assign(process.env, env);
    const directory = c.work ? path.join(where.project, c.work) : where.project;
    fs.mkdirSync(directory, { recursive: true });
    const warns = doctor({ opencodeWhere: { env: { ...process.env }, home: process.env.HOME, cwd: directory } }).status === 'error';
    return { outcome: await engineOutcome(c, oc, factory, directory), warns };
  } finally {
    for (const name of Object.keys(env)) { delete process.env[name]; }
    for (const file of written) { fs.rmSync(file, { force: true, maxRetries: 10, retryDelay: 200 }); }
    for (const dir of [...ownedFolders(where), ...agentFolders(where), path.join(where.project, 'a')]) { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
  }
}

async function inner() {
  // The runner's own trust settings would decide the project cases (buildKeylessEnv scrubs credentials, not these).
  for (const name of ['AMICUS_TRUST_PROJECT_CONFIG', 'OPENCODE_DISABLE_PROJECT_CONFIG', 'AMICUS_UNDER_MCP_SERVER']) { delete process.env[name]; }
  if (!sb.assertSandboxed()) { process.exit(1); }
  setTimeout(() => {
    log(`engine-config: FAIL (deadline: the run did not finish within ${RUN_DEADLINE_MS} ms)`);
    process.exit(1);
  }, RUN_DEADLINE_MS).unref();
  require('../src/utils/path-setup').ensureNodeModulesBinInPath();
  const sdk = await import('@opencode-ai/sdk');
  const oc = require('../src/opencode-client');
  const cap = await sb.startCapture(({ res, body, sse }) => sse(res, body && body.model, { content: 'ok', finish: 'stop' }));
  const factory = (serverOptions) => {
    serverOptions.config = serverOptions.config || {};
    serverOptions.config.provider = { openrouter: { options: { baseURL: `${cap.origin}/api/v1`, apiKey: 'probe-key' }, models: { [MODEL]: {} } } };
    return sdk.createOpencodeServer(serverOptions);
  };
  log(`engine: ${JSON.stringify(sb.engineHeader())}`);
  const where = roots();
  // A trusted project's configs are looked for up to the repository root: without one at the sandbox home the
  // walk would leave the sandbox and read the host's files above it.
  for (const dir of ['objects', 'refs/heads']) { fs.mkdirSync(path.join(where.home, '.git', ...dir.split('/')), { recursive: true }); }
  fs.writeFileSync(path.join(where.home, '.git', 'HEAD'), 'ref: refs/heads/main');
  fs.writeFileSync(path.join(where.home, '.git', 'config'), '[core]');
  const { evaluateOpencodeConfig } = require('../src/utils/doctor-opencode-checks');
  const failed = [];
  for (const c of CASES) {
    const { outcome, warns } = await runCase(c, oc, factory, where, evaluateOpencodeConfig);
    const refused = /permissions|Configuration is invalid|ConfigInvalid|not valid JSON|ConfigJsonError/i.test(outcome);
    const ok = refused === c.stops && warns === c.stops && (c.stops || outcome === 'runs');
    if (!ok) { failed.push(c.id); }
    log(`case ${c.id}: ${ok ? 'PASS' : 'FAIL'} doctor=${warns ? 'error' : 'ok'} engine=${outcome}`);
  }
  await cap.close();
  log(failed.length === 0 ? 'engine-config: PASS' : `engine-config: FAIL (${failed.join(', ')})`);
  process.exit(failed.length === 0 ? 0 : 1);
}

if (process.argv[2] === sb.INNER) {
  inner().catch((err) => { process.stderr.write(`probe: ${err.stack}\n`); process.exit(1); });
} else {
  process.exitCode = sb.runOuter(__filename, process.argv.slice(2), path.join('output', 'engine-config-probe.json')); // the --out path is not written
}
