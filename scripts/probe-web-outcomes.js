#!/usr/bin/env node

/**
 * Issue 379 — does the pinned engine still report a finished `webfetch` the way
 * src/utils/leg-sources.js :: callOutcome reads it? One engine that amicus started, five seats, one
 * fetch each: a page, a redirect, a 404, a PDF and a page too long to pass on whole. Each seat's REAL
 * messages go through the conversation mirror, poll by poll, as a leg's do.
 *
 * Zero spend, no keys: scripts/probe-sandbox.js's credential-scrubbed sandbox, its local capture server
 * as the only provider (it answers each seat's first request with the tool call) and a page server on
 * 127.0.0.1. No search row: that would leave the machine. The engine's model list download is off.
 *
 * Usage: node scripts/probe-web-outcomes.js — prints one PROBE_WEB_OUTCOMES_JSON line: per row the
 * outcome, with the page server's address cut off, and the lines the log would get for it.
 */

'use strict';
const http = require('http');
const sb = require('./probe-sandbox');
const { buildCouncilAgents } = require('../src/council/seat-tools');
const { createMirrorState, mirrorMessages } = require('../src/sidecar/conversation-mirror');
require('../src/utils/path-setup').ensureNodeModulesBinInPath();

const MODEL = 'moonshotai/kimi-k3';
const PAGES = {
  '/ok': [200, { 'content-type': 'text/html' }, '<h1>T</h1><p>hello</p>'],
  '/redir': [302, { location: '/ok' }, ''],
  '/404': [404, {}, 'no'],
  '/pdf': [200, { 'content-type': 'application/pdf' }, '%PDF-1.4 junk'],
  '/big': [200, { 'content-type': 'text/html' }, `<p>${'word '.repeat(30000)}</p>`],
};
const ROWS = { ok: '/ok#frag', redir: '/redir', missing: '/404', pdf: '/pdf', big: '/big' };

async function main() {
  if (!sb.assertSandboxed()) { process.exit(1); }
  process.env.OPENCODE_DISABLE_MODELS_FETCH = '1'; // the engine downloads no model list
  const sdk = await import('@opencode-ai/sdk');
  const site = http.createServer((req, res) => {
    const [code, headers, body] = PAGES[req.url] || PAGES['/404'];
    res.writeHead(code, headers);
    res.end(body);
  });
  await new Promise((resolve) => site.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${site.address().port}`;
  const cap = await sb.startCapture(({ res, body }) => {
    const row = Object.keys(ROWS).find((r) => JSON.stringify(body).includes(`probe-row-${r}-x`));
    const answered = (body.messages || []).some((m) => m.role === 'tool');
    if (row && !answered && (body.tools || []).length) {
      return sb.sse(res, body.model, { toolCall: { name: 'webfetch', args: { url: origin + ROWS[row], format: 'markdown' } } });
    }
    return sb.sse(res, body.model, { finish: 'stop', content: 'done' });
  });
  const { startServer } = require('../src/opencode-client');
  const { client, server } = await startServer({
    agents: buildCouncilAgents({ tools: ['webfetch'] }),
    port: 0,
    _prepareEngine: async () => {}, // the sandbox is seeded: no npm, no network
    _createOpencodeServer: (opts) => sdk.createOpencodeServer({
      ...opts,
      config: { ...opts.config, provider: { openrouter: { options: { baseURL: `${cap.origin}/api/v1`, apiKey: 'probe-key' }, models: { [MODEL]: {} } } } },
    }),
  });
  const out = {};
  try {
    await Promise.all(Object.keys(ROWS).map(async (row) => {
      const { data } = await client.session.create({ body: { title: row } });
      await client.session.promptAsync({ path: { id: data.id }, body: {
        model: { providerID: 'openrouter', modelID: MODEL }, agent: 'council-seat', parts: [{ type: 'text', text: `probe-row-${row}-x` }] } });
      const state = createMirrorState();
      const log = [];
      // One more poll after the call has ended: the engine sends the finished part again, and it must not be logged twice.
      let after = 0;
      for (const end = Date.now() + 45000; after < 2 && Date.now() < end;) {
        await sb.sleep(200);
        const messages = (await client.session.messages({ path: { id: data.id } })).data || [];
        log.push(...mirrorMessages(messages, state).appendLines.filter((l) => l.type === 'tool_result'));
        after += state.settledToolCallIds.size > 0 ? 1 : 0;
      }
      // null = no call finished, which must not read as a changed shape.
      const outcome = state.toolCalls[0]?.outcome || null;
      out[row] = { outcome: outcome && { ...outcome, url: outcome.url?.replace(origin, '') }, log: log.map((l) => l.content.replace(origin, '')) };
    }));
  } finally {
    server.close();
  }
  site.close();
  await cap.close();
  process.stdout.write(`PROBE_WEB_OUTCOMES_JSON ${JSON.stringify(out)}\n`);
}

if (process.argv.includes(sb.INNER)) {
  main().then(() => process.exit(0), (err) => { process.stderr.write(`probe failed: ${err.stack || err.message}\n`); process.exit(1); });
} else {
  process.exit(sb.runOuter(__filename, process.argv.slice(2), 'web-outcomes-probe.json'));
}
