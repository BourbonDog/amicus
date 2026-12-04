'use strict';
/**
 * Performance, as a count instead of a stopwatch: one reader call lists each directory ONCE. The
 * resolver (src/utils/fence-resolver.js) lists a directory to judge its entries; inside one reader call
 * its per-call memo (src/utils/fence-memo.js) answers every later question about that directory, and the
 * reader's own enumeration of it uses the same listing. Counted with a spy on every fs listing function
 * (readdir, readdirSync, opendir, opendirSync, and their promises forms), on a real temp tree.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { tempRoot } = require('./helpers/temp-root'); // canonical temp roots (8.3 names expanded)
const { wrapEveryFsFunction } = require('./helpers/fs-touch-spy');
const { capture } = require('./helpers/hostile-tree');
const { removeTree } = require('./helpers/fs-decoy-spy');

const LISTING = /^(promises\.)?(readdir|opendir)(Sync)?$/;
const json = (p, v) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(v)); };
const NOW = '2026-12-03T00:00:00.000Z';
const src = (m) => require(path.join('..', 'src', m));

let root; let project;
beforeEach(() => {
  jest.resetModules();
  root = tempRoot('listing-count-');
  project = path.join(root, 'proj');
  const sessions = path.join(project, '.claude', 'amicus_sessions');
  const legs = Array.from({ length: 12 }, (_, i) => `leg${i}`);
  json(path.join(sessions, 'w1', 'metadata.json'), { type: 'wave', taskId: 'w1', status: 'complete', legs, createdAt: NOW });
  for (const l of legs) {
    json(path.join(sessions, l, 'metadata.json'), { taskId: l, status: 'complete', model: 'm', createdAt: NOW });
    json(path.join(sessions, l, 'progress.json'), { messages: 1 });
  }
  for (let i = 0; i < 8; i++) {
    const runDir = path.join(project, `council-r${i}`);
    json(path.join(sessions, `council-r${i}.json`), { runId: `r${i}`, runDir }); // no pid anywhere
    json(path.join(runDir, 'run.json'), { schemaVersion: 2, type: 'council-run', runId: `r${i}`, status: 'complete', createdAt: NOW, bench: ['a'], stages: [] });
  }
});
afterEach(() => { jest.restoreAllMocks(); removeTree(root); });

/** Run `fn` counting every listing call per directory; returns the directories listed more than once. */
async function listedTwice(fn) {
  const counts = new Map();
  const w = wrapEveryFsFunction((key, label, paths) => {
    if (LISTING.test(label) && typeof paths[0] === 'string') {
      const k = path.resolve(paths[0]).toLowerCase();
      counts.set(k, (counts.get(k) || 0) + 1);
    }
    return null;
  });
  let r;
  try { r = await capture(fn); } finally { w.uninstall(); }
  expect(r.threw).toBeNull();
  return { twice: [...counts].filter(([, n]) => n > 1).map(([d, n]) => `${path.relative(root.toLowerCase(), d)} x${n}`), counts };
}

test('amicus list: each directory is listed once', async () => {
  const o = await listedTwice(() => src('sidecar/read').listSidecars({ project, json: true }));
  expect(o.twice).toEqual([]);
  expect(o.counts.get(path.join(project, '.claude', 'amicus_sessions').toLowerCase())).toBe(1); // it was listed
});

test('the Workspace run list: each directory is listed once', async () => {
  const o = await listedTwice(() => src('workspace/run-scan').scanCouncilRuns(project));
  expect(o.twice).toEqual([]);
});

test('one status poll of a 12-leg wave (MCP amicus_status): each directory is listed once', async () => {
  const o = await listedTwice(() => src('mcp-server').handlers.amicus_status({ taskId: 'w1' }, project));
  expect(o.twice).toEqual([]);
});

// Fix round 4 (W3): the MCP `amicus_list` and `amicus abort --all` enumerations judge every session entry
// through the resolver, which lists the sessions dir to do so: without one memo for the whole call that is
// one listing per session (N sessions, N listings of N entries). 40 running sessions make the old growth a
// count of about 40 listings of the sessions dir instead of 1. No session has a pid: abort signals nothing.
describe('many sessions: the sessions dir is listed once per call, however many sessions it holds', () => {
  const MANY = 40;
  const sessionsDir = () => path.join(project, '.claude', 'amicus_sessions');
  beforeEach(() => {
    for (let i = 0; i < MANY; i++) {
      json(path.join(sessionsDir(), `many${i}`, 'metadata.json'), { taskId: `many${i}`, status: 'running', model: 'm', createdAt: NOW });
    }
  });
  test.each([
    ['MCP amicus_list', () => src('mcp-server').handlers.amicus_list({}, project)],
    ['amicus abort --all', () => src('cli-handlers-abort').handleAbort({ _: ['abort'], all: true, cwd: project })],
    ['amicus abort --all --json', () => src('cli-handlers-abort').handleAbort({ _: ['abort'], all: true, json: true, cwd: project })],
  ])('%s', async (_label, fn) => {
    const o = await listedTwice(fn);
    expect(o.counts.get(sessionsDir().toLowerCase())).toBe(1);
    expect(o.twice).toEqual([]);
  });
});
