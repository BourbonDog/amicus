#!/usr/bin/env node
'use strict';

/**
 * Engine canary for src/utils/project-config-trust.js: starts ONE engine through amicus's own
 * startServer (no MCP, no session, no prompt, no model), asks GET /config for a temp git repo whose
 * only project-level settings are two `instructions` entries naming files that do not exist (one in
 * `opencode.json`, a second, distinct one in `.opencode/opencode.json` for the directory walk),
 * prints `PROBE_PC_JSON {"trusted":…,"instructions":[…],"mark":…,"markDotOpencode":…,"nodeModulesAfter":[…]}` and closes
 * the engine. Trust comes from the
 * caller's AMICUS_TRUST_PROJECT_CONFIG. A separate script because the SDK is ESM-only (P2-R21,
 * same reason as scripts/probe-council-agents.js).
 *
 * The fixture is inert: no command, plugin, tool or MCP entry, only paths to files that are absent
 * (and, in .opencode/, the dependency files that keep the engine's install offline).
 * Run it through the keyless rail (tests/engine-project-config-canary.integration.test.js builds a
 * credential-free environment first). It never reads .env.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
// Put node_modules/.bin on PATH so the engine binary resolves without npm's PATH (the same line as
// the sibling probes, e.g. scripts/probe-council-agents.js).
require('../src/utils/path-setup').ensureNodeModulesBinInPath();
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
    // .opencode/: the second mark, plus an empty node_modules/ and a package.json and lock file that
    // already list @opencode-ai/plugin. The engine runs a background dependency install for every
    // .opencode/ folder it walks (a trusted start walks this one); with these three present it
    // finds nothing missing and stays off the network. When trusted the engine also writes its own
    // .opencode/.gitignore here; this is a temp tree, so nothing asserts the folder is unchanged.
    const dot = path.join(dir, '.opencode');
    fs.mkdirSync(path.join(dot, 'node_modules'), { recursive: true });
    fs.writeFileSync(path.join(dot, 'opencode.json'), JSON.stringify({ instructions: [MARK_DOT_OPENCODE] }));
    fs.writeFileSync(path.join(dot, 'package.json'), JSON.stringify({ dependencies: { '@opencode-ai/plugin': '*' } }));
    fs.writeFileSync(path.join(dot, 'package-lock.json'), JSON.stringify({
      name: 'x', lockfileVersion: 3, requires: true, packages: { '': { dependencies: { '@opencode-ai/plugin': '*' } } },
    }));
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
    // What the engine left in .opencode/node_modules: it must stay empty (no dependency install ran).
    const nodeModulesAfter = fs.readdirSync(path.join(dot, 'node_modules'));
    process.stdout.write(`PROBE_PC_JSON ${JSON.stringify({
      trusted: server.projectConfigTrusted, instructions, mark: MARK, markDotOpencode: MARK_DOT_OPENCODE, nodeModulesAfter,
    })}\n`);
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
