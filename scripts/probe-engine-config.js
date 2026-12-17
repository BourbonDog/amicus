#!/usr/bin/env node

/**
 * Keyless probe, BourbonDog/amicus issue 364: which OpenCode 2 `permissions` settings stop the engine amicus runs?
 *
 * Each case writes its files into a fresh sandbox home, starts an engine through amicus's OWN start path
 * (src/opencode-client.js :: startServer), creates a session and sends one prompt. The outcome is `runs` or the
 * engine's error. Beside it, what the doctor row (src/utils/doctor-opencode-checks.js) says for the same files.
 * A case passes when the engine refuses exactly the cases marked `stops`, and doctor warns on the same ones.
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

const MODEL = 'moonshotai/kimi-k3';
const STEP_MS = 45000;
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
  };
}

/** Write a case's files; returns the paths written so they can be removed again. */
function plant(files, where) {
  return Object.entries(files).map(([key, text]) => {
    const [root, ...rest] = key.split('/');
    const file = path.join(where[root], ...rest);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    return file;
  });
}

async function runCase(c, oc, factory, where, doctor) {
  const written = plant(c.files, where);
  for (const [name, key] of Object.entries(c.env || {})) { process.env[name] = path.join(where[key.split('/')[0]], ...key.split('/').slice(1)); }
  const warns = doctor({ opencodeWhere: { env: { ...process.env }, home: process.env.HOME } }).status === 'warn';
  let server = null;
  let outcome = 'runs';
  try {
    const started = await within(oc.startServer({ port: 0, _createOpencodeServer: factory }), 90000, 'engine start');
    server = started.server;
    const directory = where.project;
    const id = unwrap(await within(started.client.session.create({ query: { directory }, body: { title: c.id } }), STEP_MS, 'session.create'), 'session.create').id;
    unwrap(await within(started.client.session.prompt({
      path: { id }, query: { directory },
      body: { model: { providerID: 'openrouter', modelID: MODEL }, parts: [{ type: 'text', text: c.id }] },
    }), STEP_MS, 'session.prompt'), 'session.prompt');
  } catch (err) {
    outcome = String(err && err.message).replace(/\s+/g, ' ').slice(0, 260);
  }
  if (server) { try { await Promise.resolve(server.close()); } catch { /* gone */ } await sb.sleep(700); }
  for (const name of Object.keys(c.env || {})) { delete process.env[name]; }
  for (const file of written) { fs.rmSync(file, { force: true }); }
  return { outcome, warns };
}

async function inner() {
  if (!sb.assertSandboxed()) { process.exit(1); }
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
  const { evaluateOpencodeConfig } = require('../src/utils/doctor-opencode-checks');
  const failed = [];
  for (const c of CASES) {
    const { outcome, warns } = await runCase(c, oc, factory, where, evaluateOpencodeConfig);
    const refused = /permissions|Configuration is invalid|ConfigInvalid/i.test(outcome);
    const ok = refused === c.stops && warns === c.stops && (c.stops || outcome === 'runs');
    if (!ok) { failed.push(c.id); }
    log(`case ${c.id}: ${ok ? 'PASS' : 'FAIL'} doctor=${warns ? 'warn' : 'ok'} engine=${outcome}`);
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
