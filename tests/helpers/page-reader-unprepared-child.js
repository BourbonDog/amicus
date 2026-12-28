/**
 * Issue 377: engine starts whose OpenCode config folder is empty and cannot be prepared, because the npm registry refuses. Started by
 * tests/page-reader-unprepared.integration.test.js; by hand: node tests/helpers/page-reader-unprepared-child.js. The real start path
 * (sidecar/session-utils.js :: startOpenCodeServer, its preparation and its wait for the engine) in scripts/probe-sandbox.js's keyless
 * sandbox; npm and everything else meets a local server that refuses. Prints one UNPREPARED_JSON line, a row for each start.
 */
'use strict';
const fs = require('fs');
const http = require('http');
const path = require('path');
const sb = require('../../scripts/probe-sandbox');

async function main() {
  if (!sb.assertSandboxed()) { process.exit(1); }
  const home = process.env.HOME;
  const refusing = http.createServer((_req, res) => { res.writeHead(502); res.end(); });
  refusing.on('connect', (_req, socket) => { socket.on('error', () => {}); socket.end('HTTP/1.1 502 no\r\n\r\n'); });
  await new Promise((resolve) => refusing.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${refusing.address().port}`;
  delete process.env.AMICUS_ENGINE_PREPARE;
  Object.assign(process.env, { LOCALAPPDATA: path.join(home, 'AppData', 'Local'), XDG_STATE_HOME: path.join(home, '.local', 'state'),
    npm_config_cache: path.join(home, 'npm-cache'), npm_config_registry: `${origin}/`, OPENCODE_DISABLE_MODELS_FETCH: '1',
    HTTP_PROXY: origin, HTTPS_PROXY: origin, NO_PROXY: '127.0.0.1' });
  const { isFolderPrepared } = require('../../src/utils/engine-prepare-folder');
  const { startOpenCodeServer } = require('../../src/sidecar/session-utils');
  const agents = require('../../src/council/seat-tools').buildCouncilAgents({ tools: ['webfetch'] });
  const folder = path.join(process.env.XDG_CONFIG_HOME, 'opencode');

  const rows = [];
  // The first start tries npm and records that it failed; the other two find that record.
  for (const [name, webSearchVars] of [['first', {}], ['off', {}], ['on', { AMICUS_PAGE_READER: 'auto' }]]) {
    fs.rmSync(folder, { recursive: true, force: true });
    const from = Date.now();
    const row = { name };
    try {
      const { client, server } = await startOpenCodeServer(undefined, { agents, webSearchVars });
      row.ms = Date.now() - from;
      row.plugins = (await client.config.get()).data.plugin;
      await server.close();
    } catch (err) {
      Object.assign(row, { ms: Date.now() - from, error: err.message });
    }
    rows.push({ ...row, prepared: isFolderPrepared(folder) });
  }
  process.stdout.write(`UNPREPARED_JSON ${JSON.stringify(rows)}\n`);
}

if (process.argv.includes(sb.INNER)) {
  main().then(() => process.exit(0), (err) => { process.stderr.write(`unprepared start check failed: ${err.stack || err.message}\n`); process.exit(1); });
} else {
  process.exit(sb.runOuter(__filename, process.argv.slice(2), 'unused.json'));
}
