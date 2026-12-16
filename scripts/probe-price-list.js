#!/usr/bin/env node

/**
 * Keyless probe: the engine prices from the file council-review.yml's price-list step writes (B-CI-37).
 *
 * Does the file the step "Warm the engine's price list" writes reach the engine's prices and output ceilings? The
 * step's program is HARVESTED from the workflow and run here, so this measures the shipped step, not a copy of it.
 *
 * The engine (opencode-ai 1.18.15, core/models-dev.ts) builds a directory's model list ONCE, from
 * `<XDG_CACHE_HOME or ~/.cache>/opencode/models.json` when that file exists, else from the list bundled into its
 * binary. A model only the file knows is therefore the test: the canary row `openrouter/probe/price-list-canary`
 * is in no bundled list, and its `limit.output` is the sentinel 51234.
 *
 * Three cases, each on its own engine, in this order (the first must see no file):
 *   P0  control: no file. The canary row is unknown to the engine: cost 0, limit.output 0, max_tokens = the flag.
 *   P1  the step's program writes the file with XDG_CACHE_HOME unset (the runner's case: under the home folder),
 *       then the engine starts: the row is priced from the file and max_tokens = min(51234, flag) = 51234.
 *   P2  the same with XDG_CACHE_HOME set to another folder.
 * The engine runs with OPENCODE_DISABLE_MODELS_FETCH=1 in every case: nothing is downloaded (the program's fetch
 * is stubbed with a synthetic list), and the engine still reads the file.
 *
 * Keyless and $0: the probe re-sandboxes itself (scripts/probe-sandbox.js) and the provider is a local capture
 * server. tests/probe-price-list-canary.integration.test.js runs it on every push (CI's keyless integration job).
 *
 * Usage: node scripts/probe-price-list.js [--out <json>]
 */

'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const sb = require('./probe-sandbox');

const MODEL = 'probe/price-list-canary';
const SENTINEL_OUTPUT = 51234;
const FLAG = '64000';
const PRICE = { input: 3, output: 15, cache_read: 0.3 };
const USAGE = { prompt_tokens: 100000, completion_tokens: 2000, total_tokens: 102000,
  prompt_tokens_details: { cached_tokens: 50000 }, completion_tokens_details: { reasoning_tokens: 500 } };
/** What the engine should charge for USAGE at PRICE: uncached input, output with reasoning, cached input. */
const EXPECTED_COST = (50000 * PRICE.input + 2000 * PRICE.output + 50000 * PRICE.cache_read) / 1e6;
const WORKFLOW = path.join(__dirname, '..', '.github', 'workflows', 'council-review.yml');
const OPENER = "cat > warm-price-list.js <<'WARM'";
/**
 * The whole inner run's bound. Three engines at up to 70 s to start and 60 s to answer each can add up past the
 * canary's 240 s spawn timeout (tests/probe-price-list-canary.integration.test.js), so a slow-but-working runner
 * would be killed before it printed a verdict (council release round 4.23.0, B3 and C2; probe-engine-db.js got the
 * same bound in PR 365's round 2, D4). Past this point the run prints a FAIL line naming the deadline and exits, so
 * the canary always has a line to read. A normal run takes about 21 s.
 */
const RUN_DEADLINE_MS = 200000;

/** The synthetic list: the live list's openrouter entry, carrying one row no bundled list has. */
const LIST = {
  openrouter: {
    id: 'openrouter', env: ['OPENROUTER_API_KEY'], npm: '@openrouter/ai-sdk-provider', api: 'https://openrouter.ai/api/v1', name: 'OpenRouter',
    models: {
      [MODEL]: {
        id: MODEL, name: 'Price list canary', family: 'probe', attachment: false, reasoning: false, tool_call: true, temperature: true,
        release_date: '2026-12-15', last_updated: '2026-12-15', modalities: { input: ['text'], output: ['text'] }, open_weights: false,
        limit: { context: 200000, output: SENTINEL_OUTPUT }, cost: PRICE,
      },
    },
  },
};

const log = (m) => process.stdout.write(`${m}\n`);

/** The step's program, sliced out of the workflow and dedented as the block scalar does. */
function harvestProgram() {
  const y = fs.readFileSync(WORKFLOW, 'utf8');
  const open = y.indexOf(OPENER);
  if (open < 0) { throw new Error(`${OPENER} not found in council-review.yml`); }
  return y.slice(y.indexOf('\n', open) + 1, y.indexOf('\n          WARM\n', open))
    .split('\n').map((l) => l.replace(/^ {10}/, '')).join('\n');
}

/** Run the harvested program with `env` as its environment and the synthetic list as the download. */
async function runStep(env) {
  const lines = [];
  const ctx = vm.createContext({
    require: (id) => {
      if (['fs', 'os', 'path'].includes(id)) { return require(id); }
      throw new Error(`the step asked for ${id}; a full model id needs no alias lookup`);
    },
    fetch: async () => ({ ok: true, status: 200, text: async () => JSON.stringify(LIST) }),
    AbortSignal, Buffer,
    console: { log: (m) => lines.push(String(m)), error: (m) => lines.push(String(m)) },
    process: { env, pid: process.pid, exit: (c) => lines.push(`exit ${c}`) },
  });
  await new vm.Script(harvestProgram()).runInContext(ctx);
  return lines;
}

function within(p, ms, what) {
  let timer;
  const cap = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error(`timeout ${ms} ms: ${what}`)), ms); });
  return Promise.race([p, cap]).finally(() => clearTimeout(timer));
}

async function stop(server) {
  if (!server) { return; }
  try { server.close(); } catch { /* gone */ }
  for (let i = 0; i < 40; i++) {
    try { await within(fetch(server.url), 1000, 'ping'); } catch { await sb.sleep(500); return; }
    await sb.sleep(250);
  }
}

/** One engine: one prompt on the canary row, then its /config/providers row. */
async function measure(sdk, cap, config) {
  const rec = {};
  let server = null;
  try {
    const eng = await within(sb.startEngine(sdk, config, FLAG), 70000, 'engine start');
    server = eng.server;
    const project = process.cwd();
    const before = cap.captures.length;
    const id = (await eng.client.session.create({ query: { directory: project }, body: { title: 'price list canary' } })).data.id;
    const p = await within(eng.client.session.prompt({ path: { id }, query: { directory: project },
      body: { model: { providerID: 'openrouter', modelID: MODEL }, parts: [{ type: 'text', text: 'price list canary' }] } }), 60000, 'prompt');
    const info = p.data && p.data.info;
    rec.cost = info ? info.cost : undefined;
    const wire = cap.captures.slice(before).filter((c) => c.method === 'POST' && c.body && c.body.model === MODEL);
    rec.maxTokens = wire.length ? wire[0].body.max_tokens : undefined;
    const prov = await (await fetch(`${server.url}/config/providers?directory=${encodeURIComponent(project)}`)).json();
    const or = (prov.providers || []).find((x) => x.id === 'openrouter');
    const row = or && or.models && or.models[MODEL];
    rec.limitOutput = row && row.limit ? row.limit.output : undefined;
    rec.costInput = row && row.cost ? row.cost.input : undefined;
  } catch (err) { rec.failure = String(err.message).slice(0, 300); }
  await stop(server);
  return rec;
}

const fmt = (r) => (r.failure ? `failure: ${r.failure}`
  : `cost ${r.cost}, max_tokens ${r.maxTokens}, limit.output ${r.limitOutput}, cost.input ${r.costInput}`);

async function inner(args) {
  if (!sb.assertSandboxed()) { process.exit(1); }
  setTimeout(() => {
    log(`price list: FAIL (deadline: the run did not finish within ${RUN_DEADLINE_MS} ms)`);
    process.exit(1);
  }, RUN_DEADLINE_MS).unref();
  require('../src/utils/path-setup').ensureNodeModulesBinInPath();
  const sdk = await import('@opencode-ai/sdk');
  const out = args.includes('--out') ? args[args.indexOf('--out') + 1] : null;
  process.env.OPENCODE_DISABLE_MODELS_FETCH = '1'; // the engine downloads nothing; it still reads the file
  delete process.env.XDG_CACHE_HOME;
  const cap = await sb.startCapture(({ res, body, sse }) => sse(res, body && body.model, { content: 'ok', finish: 'stop', usage: USAGE }));
  const config = { provider: { openrouter: { options: { baseURL: `${cap.origin}/api/v1`, apiKey: 'probe-key' }, models: { [MODEL]: {} } } } };
  const homeFile = path.join(os.homedir(), '.cache', 'opencode', 'models.json');
  const results = {};

  // P0: the control. No file anywhere, so the canary row can only be unknown.
  results.P0 = { file: fs.existsSync(homeFile) ? 'present' : 'absent', ...(await measure(sdk, cap, config)) };
  const p0ok = results.P0.file === 'absent' && results.P0.cost === 0 && results.P0.limitOutput === 0 && results.P0.maxTokens === Number(FLAG);
  log(`P0 — no file (control): ${fmt(results.P0)} — ${p0ok ? 'unknown row, as expected' : 'NOT the unknown row the control needs'}`);

  // P1: the step writes under the home folder (XDG_CACHE_HOME unset, the runner's case).
  results.P1 = { step: await runStep({ MODELS: `openrouter/${MODEL}`, CHAIR: '' }) };
  Object.assign(results.P1, { file: fs.existsSync(homeFile) ? homeFile : 'absent' }, await measure(sdk, cap, config));
  // P2: the step writes under XDG_CACHE_HOME, and the engine is started with the same value.
  const xdg = path.join(os.homedir(), 'xdg-cache');
  results.P2 = { step: await runStep({ MODELS: `openrouter/${MODEL}`, CHAIR: '', XDG_CACHE_HOME: xdg }) };
  process.env.XDG_CACHE_HOME = xdg;
  try { fs.rmSync(homeFile, { force: true }); } catch { /* P2 must not read P1's file */ }
  Object.assign(results.P2, { file: fs.existsSync(path.join(xdg, 'opencode', 'models.json')) ? 'written' : 'absent' }, await measure(sdk, cap, config));
  delete process.env.XDG_CACHE_HOME;

  let priced = 0;
  for (const id of ['P1', 'P2']) {
    const r = results[id];
    const ok = r.file !== 'absent' && r.limitOutput === SENTINEL_OUTPUT && r.maxTokens === SENTINEL_OUTPUT
      && typeof r.cost === 'number' && Math.abs(r.cost - EXPECTED_COST) < 1e-9; // the exact charge, not any charge (round 2, A3)
    if (ok) { priced++; }
    const where = id === 'P1' ? 'the home folder' : 'XDG_CACHE_HOME';
    log(`${id} — the step's file under ${where}: ${fmt(r)} — ${ok ? 'priced from the file' : 'NOT priced from the file'}`);
    for (const line of r.step) { log(`  step: ${line}`); }
  }
  log(`price list: ${priced} of 2 cases priced from the step's file (expected cost ${EXPECTED_COST}); control ${p0ok ? 'unknown' : 'BROKEN'}`);
  await cap.close();
  if (out) { fs.writeFileSync(out, `${JSON.stringify(results, null, 2)}\n`); }
  process.exit(p0ok && priced === 2 ? 0 : 1);
}

if (process.argv[2] === sb.INNER) {
  inner(process.argv.slice(3)).catch((err) => { process.stderr.write(`probe: ${err.stack}\n`); process.exit(1); });
} else {
  process.exitCode = sb.runOuter(__filename, process.argv.slice(2), path.join(os.tmpdir(), 'amicus-probe-price-list.json'));
}
