'use strict';
/**
 * A dangling pointer (its run dir is missing) makes the fence's link walk list the run dir's parent
 * once, to tell a missing name from an unreadable link (utils/link-walk.js). Within ONE reader call
 * the listing is cached (never across calls), so `amicus list` / amicus_list and the Workspace run
 * list cost one listing of a directory however many pointers dangle in it.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { tempRoot } = require('./helpers/temp-root'); // canonical temp roots (8.3 names expanded)
const { listCouncilRuns } = require('../src/mcp-council-awareness');
const { scanCouncilRuns } = require('../src/workspace/run-scan');

const N = 500;
let root; let project;
beforeAll(() => {
  root = tempRoot('dangling-cost-');
  project = path.join(root, 'proj');
  const sd = path.join(project, '.claude', 'amicus_sessions');
  fs.mkdirSync(sd, { recursive: true });
  for (let i = 0; i < N; i++) {
    fs.writeFileSync(path.join(sd, `council-d${i}.json`), JSON.stringify({ runId: `d${i}`, runDir: path.join(project, `council-d${i}`) }));
  }
});
afterAll(() => { fs.rmSync(root, { recursive: true, force: true }); });
afterEach(() => { jest.restoreAllMocks(); });

/** readdirSync calls whose argument is the project directory itself (the dangling run dirs' parent). */
function countParentListings(fn) {
  const spy = jest.spyOn(fs, 'readdirSync');
  const t0 = Date.now();
  const out = fn();
  const ms = Date.now() - t0;
  const parent = spy.mock.calls.filter(([p]) => path.resolve(String(p)) === project).length;
  spy.mockRestore();
  return { out, ms, parent };
}

test(`listCouncilRuns over ${N} dangling pointers lists their parent once`, () => {
  const r = countParentListings(() => listCouncilRuns(project));
  expect(r.out).toEqual([]);
  expect(r.parent).toBe(1);
  // eslint-disable-next-line no-console
  console.log(`listCouncilRuns: ${N} dangling pointers, ${r.parent} parent listing(s), ${r.ms} ms`);
});

test(`scanCouncilRuns over ${N} dangling pointers lists their parent once`, () => {
  const r = countParentListings(() => scanCouncilRuns(project));
  expect(r.out).toHaveLength(N);
  expect(r.parent).toBe(1);
  // eslint-disable-next-line no-console
  console.log(`scanCouncilRuns: ${N} dangling pointers, ${r.parent} parent listing(s), ${r.ms} ms`);
});

test('the cache lasts one call: a second call lists the parent again', () => {
  const a = countParentListings(() => listCouncilRuns(project));
  const b = countParentListings(() => listCouncilRuns(project));
  expect([a.parent, b.parent]).toEqual([1, 1]);
});
