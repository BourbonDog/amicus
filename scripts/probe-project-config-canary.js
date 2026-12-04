#!/usr/bin/env node
'use strict';

/**
 * Engine canary for src/utils/project-config-trust.js: starts ONE engine through amicus's own
 * startServer (no MCP, no session, no prompt, no model), asks GET /config for a temp git repo whose
 * only project-level settings are two `instructions` entries naming files that do not exist (one in
 * `opencode.json`, a second, distinct one in `.opencode/opencode.json` for the directory walk),
 * prints `PROBE_PC_JSON {"trusted":…,"instructions":[…],"mark":…,"markDotOpencode":…}` and closes
 * the engine. Trust comes from the
 * caller's AMICUS_TRUST_PROJECT_CONFIG. A separate script because the SDK is ESM-only (P2-R21,
 * same reason as scripts/probe-council-agents.js).
 *
 * The fixture is inert: no command, plugin, tool or MCP entry, only a path to a file that is absent.
 * Run it through the keyless rail (tests/engine-project-config-canary.integration.test.js builds a
 * credential-free environment first). It never reads .env.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const oc = require('../src/opencode-client');

const MARK = 'amicus-canary-instruction-not-a-file.md';
/** The second mark, only in `.opencode/opencode.json` (the engine's `.opencode/` directory walk). */
const MARK_DOT_OPENCODE = 'amicus-canary-dot-opencode-instruction-not-a-file.md';
const DEADLINE_MS = 100000;

async function main() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-pc-canary-'));
  let server = null;
  // Hard deadline: a hung engine start or read never outlives the probe.
  const watchdog = setTimeout(() => {
    process.stderr.write(`the canary exceeded ${DEADLINE_MS} ms\n`);
    const done = () => process.exit(1);
    try { Promise.resolve(server && server.close()).then(done, done); } catch { done(); }
    setTimeout(done, 5000).unref();
  }, DEADLINE_MS);
  watchdog.unref();
  try {
    execFileSync('git', ['init', '-q'], { cwd: dir });
    fs.writeFileSync(path.join(dir, 'opencode.json'), JSON.stringify({ instructions: [MARK] }));
    fs.mkdirSync(path.join(dir, '.opencode'));
    fs.writeFileSync(path.join(dir, '.opencode', 'opencode.json'), JSON.stringify({ instructions: [MARK_DOT_OPENCODE] }));
    const started = await oc.startServer({ port: 0 });
    server = started.server;
    const client = started.client;
    let cfg = null;
    for (let i = 0; i < 60 && !cfg; i++) {
      try {
        const r = await client.config.get({ query: { directory: dir } });
        if (r && r.data) { cfg = r.data; }
      } catch { /* not up yet */ }
      if (!cfg) { await new Promise((res) => setTimeout(res, 500)); }
    }
    if (!cfg) { throw new Error('the engine never answered GET /config'); }
    const instructions = Array.isArray(cfg.instructions) ? cfg.instructions : [];
    process.stdout.write(`PROBE_PC_JSON ${JSON.stringify({ trusted: server.projectConfigTrusted, instructions, mark: MARK, markDotOpencode: MARK_DOT_OPENCODE })}\n`);
  } finally {
    if (server) { try { await server.close(); } catch { /* best-effort */ } }
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* best-effort */ }
    clearTimeout(watchdog);
  }
}

main().catch((err) => {
  process.stderr.write(`${(err && err.stack) ? err.stack : String(err)}\n`);
  process.exit(1);
});
