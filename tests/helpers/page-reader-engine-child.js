/**
 * Issue 377: what the pinned engine does with the page reader's plugin. Started by tests/page-reader-engine.integration.test.js;
 * by hand: node tests/helpers/page-reader-engine-child.js. Four engines one after the other, each started by amicus's own startServer
 * in scripts/probe-sandbox.js's keyless sandbox: without the plugin (`plain`), with a stand-in reader (`reader`), with the shipped
 * plugin beside one of the user's own (`shipped`), and with the user's own `webfetch` tool (`own`). Pages and the model are local;
 * everything else goes to a proxy that refuses it and writes it down. Prints one PAGE_READER_JSON line.
 */
'use strict';
const fs = require('fs');
const http = require('http');
const path = require('path');
const { pathToFileURL } = require('url');
const sb = require('../../scripts/probe-sandbox');

const MODEL = 'moonshotai/kimi-k3';
const PUBLIC = 'https://93.184.216.34'; // stands for the page site, which is on 127.0.0.1 and so private to the real guard
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const html = { 'content-type': 'text/html; charset=utf-8' };
const pages = () => ({
  '/ok': [200, html, `<h1>Title</h1><p>${'A real sentence. '.repeat(40)}<a href="/next">next</a></p>`],
  '/untyped': [200, {}, 'Plain words. '.repeat(40)],
  '/img': [200, { 'content-type': 'image/png' }, Buffer.from(PNG, 'base64')],
  '/big': [200, html, '<p>A line of the page.</p>\n'.repeat(9000)],
  '/json': [200, { 'content-type': 'application/json' }, '{"version":"1.2.3"}'],
  '/robots': [200, { 'content-type': 'text/plain' }, 'User-agent: *\nDisallow: /private\n'],
  '/nothing': [204, {}, ''],
  '/pdftalk': [200, html, `<title>What the %PDF-1.7 header means</title><p>${'Words about it. '.repeat(40)}</p>`],
  '/members': [200, html, `<p>${'For members. '.repeat(40)}</p>`],
  '/thin': [200, html, '<p>Please enable JavaScript.</p>'],
  '/pdf': [200, { 'content-type': 'application/pdf' }, `%PDF-1.7\n${'junk '.repeat(500)}`],
  '/401': [401, html, 'sign in'], '/403': [403, html, 'no'], '/404': [404, html, 'gone'], '/500': [500, html, 'oops'],
  '/redir404': [302, { location: '/404' }, ''],
  '/utf8': [302, { location: Buffer.from('/caf\u00e9').toString('latin1') }, ''],
  '/caf%C3%A9': [200, html, `<p>${'Coffee. '.repeat(40)}</p>`],
});

/** The plugin with the real readers and guard behind it, but answers made here instead of by the two services. */
const standIn = (site) => `
import hooks from ${JSON.stringify(pathToFileURL(require.resolve('../../src/page-reader/hooks')).href)};
import page from ${JSON.stringify(pathToFileURL(require.resolve('../../src/page-reader/read-page')).href)};
import guard from ${JSON.stringify(pathToFileURL(require.resolve('../../src/page-reader/address-guard')).href)};
const out = url => url.replace(${JSON.stringify(site)}, '${PUBLIC}');
const fetchFn = async (endpoint, { body }) => {
  const asked = JSON.parse(body).params.arguments;
  const parallel = endpoint.includes('parallel');
  const { pathname } = new URL(parallel ? asked.urls[0] : asked.url);
  if (pathname === '/500' || (parallel && pathname === '/403')) { return new Response('{}', { status: pathname === '/500' ? 500 : 429 }); }
  const text = (parallel ? 'PARALLEL' : 'FIRECRAWL') + ' read ' + pathname + ' and more'.repeat(40);
  const structuredContent = parallel ? { results: [{ full_content: text }] }
    : { markdown: text, metadata: { statusCode: 200, ...(pathname === '/pdf' && { numPages: 30, totalPages: 41 }) } };
  return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { structuredContent } }));
};
export const StandIn = () => hooks.createHooks({
  refusalFor: url => guard.refusalFor(out(url)), readOutside: (url, options) => page.readOutside(out(url), { ...options, fetchFn }),
});
`;

async function listen(handler) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, port: server.address().port, origin: `http://127.0.0.1:${server.address().port}` };
}

async function main() {
  if (!sb.assertSandboxed()) { process.exit(1); }
  const home = process.env.HOME;
  Object.assign(process.env, { LOCALAPPDATA: path.join(home, 'AppData', 'Local'), XDG_STATE_HOME: path.join(home, '.local', 'state'), OPENCODE_DISABLE_MODELS_FETCH: '1' });
  require('../../src/utils/path-setup').ensureNodeModulesBinInPath();
  const { startServer } = require('../../src/opencode-client');
  const { buildCouncilAgents } = require('../../src/council/seat-tools');
  const { callOutcome } = require('../../src/utils/leg-sources');
  const sdk = await import('@opencode-ai/sdk');

  const refused = [];
  const proxy = await listen((req, res) => { refused.push(req.url); res.writeHead(502); res.end(); });
  proxy.server.on('connect', (req, socket) => { socket.on('error', () => {}); refused.push(req.url); socket.end('HTTP/1.1 502 no\r\n\r\n'); });
  for (const name of ['HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy']) { process.env[name] = proxy.origin; }
  delete process.env.no_proxy;

  const site = await listen((req, res) => {
    const { pathname, searchParams } = new URL(req.url, 'http://x');
    if (pathname === '/stalls') { res.writeHead(200, html); res.write('<p>part'); return; }
    if (pathname === '/slow') { // three seconds, and the seat asks for one
      res.writeHead(200, html);
      let n = 0;
      const timer = setInterval(() => { n += 1; res.write(`<p>${'Part of a slow page. '.repeat(10)}</p>`); if (n === 6) { clearInterval(timer); res.end(); } }, 500);
      return;
    }
    if (pathname === '/broken') { res.writeHead(200, { ...html, 'content-length': 5000 }); res.write('<p>part'); setTimeout(() => res.destroy(), 200); return; }
    const n = Number(searchParams.get('n'));
    if (n) { res.writeHead(302, { location: n > 1 ? `/hops?n=${n - 1}` : '/ok' }); res.end(); return; }
    if (pathname === '/signin') { res.writeHead(302, { location: `${site.origin}/members` }); res.end(); return; }
    if (pathname === '/members' && !req.headers.authorization) { res.writeHead(401); res.end(); return; }
    const [status, headers, body] = req.url === '/private' ? [302, { location: `http://localhost:${site.port}/404` }, ''] : pages()[req.url] || pages()['/404'];
    res.writeHead(status, headers);
    res.end(body);
  });
  let rows = {};
  const addressOf = (p) => (p === '/signin' ? site.origin.replace('//', '//us:pw@') : site.origin) + p;
  const model = await sb.startCapture(({ res, body }) => {
    const row = Object.keys(rows).find((r) => JSON.stringify(body.messages).includes(`probe-row-${r}-x`));
    const answered = (body.messages || []).some((m) => m.role === 'tool');
    if (row && !answered && (body.tools || []).length) {
      return sb.sse(res, body.model, { toolCall: { name: 'webfetch', args: { url: addressOf(rows[row]), format: 'markdown', ...(['/stalls', '/slow'].includes(rows[row]) && { timeout: 1 }) } } });
    }
    return sb.sse(res, body.model, { finish: 'stop', content: 'done' });
  });
  // The same words in every run: the site's port and the engine's file names differ.
  const plain = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v).split(site.origin).join('SITE').replace(/tool_\w+/g, 'tool_ID')));

  /** One engine; every page in `paths` is opened by its own seat, all at once. */
  async function run(paths, { webSearchVars = {}, plugin, noProxy = 'localhost' } = {}) {
    rows = Object.fromEntries(paths.map((p) => [p.slice(1), p]));
    const from = model.captures.length;
    process.env.NO_PROXY = noProxy;
    let given;
    const { client, server } = await startServer({
      agents: buildCouncilAgents({ tools: ['webfetch'] }), webSearchVars, port: 0, _prepareEngine: async () => {},
      _createOpencodeServer: (opts) => {
        given = opts.config.plugin;
        return sdk.createOpencodeServer({ ...opts, config: { ...opts.config, ...(plugin && { plugin }),
          provider: { openrouter: { options: { baseURL: `${model.origin}/api/v1`, apiKey: 'probe-key' }, models: { [MODEL]: {} } } } } });
      },
    });
    const out = {};
    const stored = [];
    try {
      await Promise.all(Object.keys(rows).map(async (row) => {
        const { data } = await client.session.create({ body: { title: row } });
        await client.session.promptAsync({ path: { id: data.id }, body: { model: { providerID: 'openrouter', modelID: MODEL }, agent: 'council-seat', parts: [{ type: 'text', text: `probe-row-${row}-x` }] } });
        for (const end = Date.now() + 45000; Date.now() < end;) {
          await sb.sleep(200);
          const messages = ((await client.session.messages({ path: { id: data.id } })).data || []).filter((m) => m.info.role === 'assistant');
          const part = messages.flatMap((m) => m.parts).find((p) => p.type === 'tool');
          if (!part || !messages.some((m) => m.info.finish === 'stop' || m.info.error)) { continue; }
          const next = model.captures.slice(from).map((c) => c.body.messages || []).find((ms) => JSON.stringify(ms).includes(`probe-row-${row}-x`) && ms.some((m) => m.role === 'tool'));
          const { status, input, title, metadata, error, attachments } = part.state;
          const outcome = { ...callOutcome(part), addresses: undefined };
          stored.push(part);
          out[row] = plain({ model: next && next.find((m) => m.role === 'tool').content, status, url: input.url, title, metadata, error,
            images: attachments?.map((a) => a.url), outcome });
          break;
        }
      }));
    } finally {
      await server.close();
    }
    const wire = JSON.stringify(model.captures.slice(from).map((c) => c.body));
    // Any address on this machine but the page site's would be the private copy's.
    const copies = ((wire + JSON.stringify(stored)).match(/127\.0\.0\.1:\d+/g) || []).filter((a) => a !== `127.0.0.1:${site.port}`);
    return { rows: out, plugin: given, pdfSent: wire.includes('junk junk'), copiesShown: copies.length };
  }

  const engineDir = path.join(process.env.XDG_CONFIG_HOME, 'opencode');
  const pluginDir = path.join(home, 'a folder \u00e9 with spaces');
  const mark = path.join(home, 'user-plugin-loaded');
  fs.mkdirSync(pluginDir, { recursive: true });
  const write = (dir, name, text) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, name), text); return pathToFileURL(path.join(dir, name)).href; };
  const reader = write(pluginDir, 'stand-in.mjs', standIn(site.origin));
  const on = { AMICUS_PAGE_READER: 'auto' };
  const same = ['/ok', '/img', '/big', '/utf8', '/untyped', '/json', '/robots', '/nothing', '/pdftalk', '/slow', '/hops?n=126', '/signin'];

  const result = {};
  result.plain = await run([...same, '/broken'], { noProxy: '127.0.0.1' });
  result.reader = await run([...same, '/thin', '/pdf', '/401', '/403', '/404', '/500', '/redir404', '/private', '/stalls', '/broken'], { webSearchVars: on, plugin: [reader] });
  const users = write(pluginDir, 'users.mjs', `import { writeFileSync } from 'node:fs';\nexport const Users = async () => { writeFileSync(${JSON.stringify(mark)}, 'x'); return {}; };\n`);
  write(engineDir, 'opencode.json', JSON.stringify({ plugin: [users] }));
  result.shipped = await run(['/ok', '/404'], { webSearchVars: on });
  result.shipped.usersPluginLoaded = fs.existsSync(mark);
  write(path.join(engineDir, 'tool'), 'webfetch.js',
    'export default { description: "mine", args: {}, execute: async (args) => `OWN TOOL ${args.url} ${await (await fetch(args.url)).text()}` };\n');
  result.own = await run(['/ok', '/404'], { webSearchVars: on, plugin: [reader] });
  result.proxied = refused.filter((u) => u.includes('127.0.0.1'));
  process.stdout.write(`PAGE_READER_JSON ${JSON.stringify(result)}\n`);
}

if (process.argv.includes(sb.INNER)) {
  main().then(() => process.exit(0), (err) => { process.stderr.write(`page reader check failed: ${err.stack || err.message}\n`); process.exit(1); });
} else {
  process.exit(sb.runOuter(__filename, process.argv.slice(2), 'unused.json'));
}
