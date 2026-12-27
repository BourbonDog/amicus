#!/usr/bin/env node

/**
 * #376 — which seats of an engine AMICUS started are offered `websearch` on the wire, on the pinned
 * engine? Five rows: a webfetch+websearch seat (offered), a webfetch seat on the same engine (not),
 * council-support on it (no tools), and a webfetch+websearch seat under the user's own
 * OPENCODE_ENABLE_PARALLEL=0 (not), and the same seat with the amicus config set to "off" and no search
 * variable (not: an engine that offers search unasked turns this red). The engine's tool id list names websearch either way (#375), so
 * only the outbound body answers this.
 *
 * Zero spend, no keys: scripts/probe-sandbox.js's credential-scrubbed sandbox and its local capture
 * server as the only provider. The server never calls a tool, so no search is ever sent, and the
 * engine's model list download is off (OPENCODE_DISABLE_MODELS_FETCH=1).
 *
 * Usage: node scripts/probe-web-search.js — prints one PROBE_WEB_SEARCH_JSON line.
 */

'use strict';
const fs = require('fs');
const path = require('path');
const sb = require('./probe-sandbox');
const { buildCouncilAgents } = require('../src/council/seat-tools');
require('../src/utils/path-setup').ensureNodeModulesBinInPath();

const MODEL = 'moonshotai/kimi-k3';
const SEARCH_ENV = ['OPENCODE_ENABLE_PARALLEL', 'OPENCODE_EXPERIMENTAL_PARALLEL', 'OPENCODE_ENABLE_EXA',
  'OPENCODE_EXPERIMENTAL_EXA', 'OPENCODE_EXPERIMENTAL', 'OPENCODE_WEBSEARCH_PROVIDER'];

/** One engine through amicus's own startServer; returns row name -> tool names on the wire. */
async function runEngine(sdk, cap, agents, rows) {
  const { startServer } = require('../src/opencode-client');
  const { client, server } = await startServer({
    agents,
    port: 0,
    _prepareEngine: async () => {}, // the sandbox is seeded: no npm, no network
    // Called synchronously, as the SDK's own function is, so the variables amicus set are in place.
    _createOpencodeServer: (opts) => sdk.createOpencodeServer({
      ...opts,
      config: { ...opts.config, provider: { openrouter: { options: { baseURL: `${cap.origin}/api/v1`, apiKey: 'probe-key' }, models: { [MODEL]: {} } } } },
    }),
  });
  const out = {};
  try {
    for (const [row, agent] of rows) {
      const marker = `probe-row-${row}`;
      const mine = () => cap.captures.filter((c) => JSON.stringify(c.body).includes(marker));
      const created = await client.session.create({ body: { title: marker } });
      await client.session.promptAsync({ path: { id: created.data.id },
        body: { model: { providerID: 'openrouter', modelID: MODEL }, agent, parts: [{ type: 'text', text: marker }] } });
      for (const end = Date.now() + 30000; mine().length === 0 && Date.now() < end;) { await sb.sleep(100); }
      await sb.sleep(300);
      // null = nothing reached the provider, which must not read as "not offered".
      out[row] = mine().length === 0 ? null
        : mine().flatMap((c) => (c.body.tools || []).map((t) => t.function && t.function.name)).sort();
    }
  } finally {
    server.close();
  }
  return out;
}

async function main() {
  if (!sb.assertSandboxed()) { process.exit(1); }
  for (const name of SEARCH_ENV) { delete process.env[name]; }
  process.env.OPENCODE_DISABLE_MODELS_FETCH = '1'; // the engine downloads no model list
  const sdk = await import('@opencode-ai/sdk');
  const cap = await sb.startCapture(({ res, body }) => sb.sse(res, body.model, { finish: 'stop' }));
  const searching = buildCouncilAgents({ tools: ['webfetch', 'websearch'] });
  const fetchOnly = buildCouncilAgents({ tools: ['webfetch'] })['council-seat'];
  const rows = await runEngine(sdk, cap, { ...searching, 'fetch-seat': fetchOnly },
    [['seat', 'council-seat'], ['fetchOnly', 'fetch-seat'], ['support', 'council-support']]);
  process.env.OPENCODE_ENABLE_PARALLEL = '0';
  Object.assign(rows, await runEngine(sdk, cap, searching, [['parallelZero', 'council-seat']]));
  delete process.env.OPENCODE_ENABLE_PARALLEL;
  const configPath = require('../src/utils/config').getConfigPath(); // under the sandbox HOME, asserted above
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  fs.writeFileSync(configPath, '{"webSearch":"off"}');
  Object.assign(rows, await runEngine(sdk, cap, searching, [['configOff', 'council-seat']]));
  await cap.close();
  process.stdout.write(`PROBE_WEB_SEARCH_JSON ${JSON.stringify(rows)}\n`);
}

if (process.argv.includes(sb.INNER)) {
  main().then(() => process.exit(0), (err) => { process.stderr.write(`probe failed: ${err.stack || err.message}\n`); process.exit(1); });
} else {
  process.exit(sb.runOuter(__filename, process.argv.slice(2), 'web-search-probe.json'));
}
