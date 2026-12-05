'use strict';
/**
 * The root an MCP client declares is walked by the resolver (mcp-server.js :: getClientRoot), never probed
 * with existsSync. A folder on the way that cannot be LISTED (a POSIX /home with mode 0711) is judged by
 * lstat alone, so the root is still used; a link there is still followed only when its target passes the
 * text gate. A root that cannot be judged at all is not used, and amicus says so once: in the server log,
 * and as a notice on the next tool result (takeClientRootNotice), never silently falling back to its cwd.
 */
const fs = require('fs');
const path = require('path');
const { tempRoot } = require('./helpers/temp-root');

let root; let saved;
beforeEach(() => { saved = process.env.AMICUS_PROJECT_DIR; delete process.env.AMICUS_PROJECT_DIR; root = tempRoot('client-root-'); });
afterEach(() => {
  jest.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
  if (saved === undefined) { delete process.env.AMICUS_PROJECT_DIR; } else { process.env.AMICUS_PROJECT_DIR = saved; }
});
const serverWith = (dir) => ({ server: { getClientCapabilities: () => ({ roots: {} }),
  listRoots: async () => ({ roots: [{ uri: require('url').pathToFileURL(dir).href }] }) } });
const eaccesFor = (method, dir) => {
  const orig = fs[method];
  jest.spyOn(fs, method).mockImplementation((p, ...a) => {
    if (path.resolve(String(p)).toLowerCase() === dir.toLowerCase()) { throw Object.assign(new Error('EACCES'), { code: 'EACCES' }); }
    return orig.call(fs, p, ...a);
  });
};

test('a parent folder that cannot be listed: the root is judged by lstat and used', async () => {
  const ws = path.join(root, 'locked', 'ws'); fs.mkdirSync(ws, { recursive: true });
  eaccesFor('readdirSync', path.join(root, 'locked'));
  const mcp = require('../src/mcp-server');
  const server = serverWith(ws);
  expect(await mcp.resolveProjectDir(undefined, server)).toBe(require('../src/utils/project-path').canonicalProjectPath(ws));
  expect(mcp.takeClientRootNotice(server)).toBeNull();
});

test('a root that cannot be judged at all: not used, logged once, and a notice on the next tool result only', async () => {
  const ws = path.join(root, 'locked', 'ws'); fs.mkdirSync(ws, { recursive: true });
  eaccesFor('readdirSync', path.join(root, 'locked'));
  eaccesFor('lstatSync', ws);
  const mcp = require('../src/mcp-server');
  const warn = jest.spyOn(require('../src/utils/logger').logger, 'warn');
  const server = serverWith(ws);
  const got = await mcp.resolveProjectDir(undefined, server);
  await mcp.resolveProjectDir(undefined, server);
  expect(got).not.toBe(require('../src/utils/project-path').canonicalProjectPath(ws));
  expect(warn.mock.calls.filter(([m]) => /client.*root/i.test(String(m)))).toHaveLength(1);
  const notice = mcp.takeClientRootNotice(server);
  expect(notice).toMatch(/^Notice: the root the MCP client declared .* could not be checked \(EACCES\), so amicus does not use it/);
  expect(mcp.takeClientRootNotice(server)).toBeNull(); // once
  const res = mcp.withClientRootNotice({ content: [{ type: 'text', text: 'x' }] }, serverWith(ws));
  expect(res.content).toHaveLength(1); // another server: nothing pending
});

test('withClientRootNotice appends a pending notice to a tool result once', async () => {
  const ws = path.join(root, 'locked', 'ws'); fs.mkdirSync(ws, { recursive: true });
  eaccesFor('readdirSync', path.join(root, 'locked'));
  eaccesFor('lstatSync', ws);
  const mcp = require('../src/mcp-server');
  const server = serverWith(ws);
  await mcp.resolveProjectDir(undefined, server);
  const first = mcp.withClientRootNotice({ content: [{ type: 'text', text: 'x' }] }, server);
  expect(first.content.map((c) => c.text)).toEqual(['x', expect.stringMatching(/^Notice: the root the MCP client declared/)]);
  expect(mcp.withClientRootNotice({ content: [{ type: 'text', text: 'y' }] }, server).content).toHaveLength(1);
});
