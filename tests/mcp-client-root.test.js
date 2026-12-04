'use strict';
/**
 * The root the MCP client declares (src/mcp-client-root.js): one roots/list request per server, with its own
 * short deadline, shared by parallel first calls; a failure caches null (the project door then has one source
 * fewer, so a project under the client's root is refused, never accepted on a guess) and is logged once.
 * Local temp trees only, an injected home and temp folder; the client is a stand-in object.
 */
jest.mock('../src/utils/logger', () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));

const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const { tempRoot } = require('./helpers/temp-root');
const { logger } = require('../src/utils/logger');
const cr = require('../src/mcp-client-root');
const idxDoor = require('../src/mcp-index-door');

let root; let client;
beforeEach(() => {
  root = tempRoot('mcp-client-root-');
  jest.spyOn(os, 'homedir').mockReturnValue(path.join(root, 'home'));
  jest.spyOn(os, 'tmpdir').mockReturnValue(path.join(root, 'tmp'));
  client = path.join(root, 'client'); fs.mkdirSync(path.join(client, 'proj'), { recursive: true });
  logger.warn.mockClear();
});
afterEach(() => {
  jest.restoreAllMocks();
  idxDoor.clearIndexDoor();
  fs.rmSync(root, { recursive: true, force: true });
});
const serverWith = (listRoots) => ({ server: { getClientCapabilities: () => ({ roots: {} }), listRoots } });

test('the request carries its own deadline, shorter than the SDK default of 60 s', async () => {
  const seen = [];
  const server = serverWith(async (params, options) => { seen.push(options); return { roots: [{ uri: pathToFileURL(client).href }] }; });
  await cr.getClientRoot(server);
  expect(cr.CLIENT_ROOTS_TIMEOUT_MS).toBe(5000);
  expect(seen).toEqual([{ timeout: cr.CLIENT_ROOTS_TIMEOUT_MS }]);
});

test('parallel first calls share one request in flight, and later calls use the cache', async () => {
  let calls = 0; let release;
  const gate = new Promise((r) => { release = r; });
  const server = serverWith(async () => { calls += 1; await gate; return { roots: [{ uri: pathToFileURL(client).href }] }; });
  const both = Promise.all([cr.getClientRoot(server), cr.getClientRoot(server), cr.getClientRoot(server)]);
  expect(cr.cachedClientRoot(server)).toBeNull(); // not answered yet
  release();
  const got = await both;
  expect(calls).toBe(1);
  expect(new Set(got).size).toBe(1);
  expect(got[0]).not.toBeNull();
  expect(await cr.getClientRoot(server)).toBe(got[0]);
  expect(cr.cachedClientRoot(server)).toBe(got[0]);
  expect(calls).toBe(1);
});

test('a failure caches null, is logged once, and the index door then refuses a project under the client root', async () => {
  let calls = 0;
  const server = serverWith(async () => { calls += 1; throw new Error('Request timed out'); });
  expect(await Promise.all([cr.getClientRoot(server), cr.getClientRoot(server)])).toEqual([null, null]);
  expect(await cr.getClientRoot(server)).toBeNull();
  expect(calls).toBe(1);
  expect(logger.warn).toHaveBeenCalledTimes(1);
  idxDoor.installIndexDoor(() => cr.cachedClientRoot(server));
  expect(idxDoor.admitIndexedProject(path.join(client, 'proj'))).toBeNull();
  // the control: with the root known, the same project is admitted
  const ok = serverWith(async () => ({ roots: [{ uri: pathToFileURL(client).href }] }));
  await cr.getClientRoot(ok);
  idxDoor.installIndexDoor(() => cr.cachedClientRoot(ok));
  expect(idxDoor.admitIndexedProject(path.join(client, 'proj'))).not.toBeNull();
});
