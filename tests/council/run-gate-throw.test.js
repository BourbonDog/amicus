// tests/council/run-gate-throw.test.js
'use strict';

/**
 * runCouncil with the REAL seat-tools gate (a fake engine start, no injected launchers):
 *  - r2 D1: an internal error inside the gate ends the run as an error (exit 1, run.json `error`, code INTERNAL, the
 *    message kept) instead of rejecting past runCouncil's "never rejects" contract and leaving run.json `running`;
 *  - r2 B1/C1: run.js hands the gate its signal state, so a signal that fired during the first engine start stops the
 *    default-copy restart (the run exits with the signal's code, the one server is closed once, no notice).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { runCouncil, SIGNAL_EXIT } = require('../../src/council/run');
const { baseOptions } = require('./helpers/fake-launchers');

let tmp; let proj; let notices; let servers; let tree; let errs;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'council-gate-throw-'));
  proj = path.join(tmp, 'proj'); // the copy must sit outside the project
  fs.mkdirSync(proj);
  notices = [];
  servers = [];
  tree = { dir: path.join(tmp, 'snap'), source: 'working-tree', scope: 'tracked', files: 1, bytes: 1, withheld: {}, defaulted: true, released: 0 };
  tree.release = () => { tree.released += 1; };
  fs.mkdirSync(tree.dir);
  errs = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
});
afterEach(() => { errs.mockRestore(); fs.rmSync(tmp, { recursive: true, force: true }); });

/** Deps for a real gate: the engine never lists its tools, so a default copy is refused and the gate would restart. */
function gateDeps(extra = {}) {
  return {
    startOpenCodeServerFn: async (_mcp, options) => {
      const s = { n: servers.length + 1, agents: options.agents, closes: 0, url: 'http://127.0.0.1:1', goPid: 2000 + servers.length };
      s.close = async () => { s.closes += 1; };
      servers.push(s);
      if (extra.onStart) { extra.onStart(s); }
      return { client: {}, server: s };
    },
    resolveRouteFn: async ({ model }) => ({ kind: 'resolved', executableId: `openrouter/x/${model}` }),
    statsFn: () => [],
    appendRunFn: jest.fn(),
    listEngineToolIdsFn: jest.fn(async () => null),
    listEngineAgentsFn: jest.fn(async () => ([
      { name: 'council-seat', mode: 'primary', permission: [{ permission: '*', pattern: '*', action: 'deny' }] },
      { name: 'council-support', mode: 'primary', permission: [{ permission: '*', pattern: '*', action: 'deny' }] },
    ])),
    treeNotice: (s) => notices.push(s),
    installSignalAbortFn: () => () => {},
    ...extra.deps,
  };
}
const readRun = () => JSON.parse(fs.readFileSync(path.join(proj, 'council-abc123', 'run.json'), 'utf8'));
const opts = () => baseOptions(proj, { tree, treeJudges: false });

test('D1: a throw inside the gate ends the run as an error: exit 1, run.json error/INTERNAL, the server closed once', async () => {
  const deps = gateDeps({ deps: { treeNotice: () => { throw new Error('notice blew up'); } } });
  const { exitCode, run } = await runCouncil(opts(), deps); // resolves: it must never reject
  expect(exitCode).toBe(1);
  expect(run.status).toBe('error');
  expect(run.error.code).toBe('INTERNAL');
  expect(run.error.message).toBe('notice blew up');
  expect(readRun().status).toBe('error');
  expect(readRun().error).toEqual({ code: 'INTERNAL', message: 'notice blew up' });
  expect(servers).toHaveLength(2); // the refused default-copy attempt, then the restart whose notice threw
  expect(servers.map((s) => s.closes)).toEqual([1, 1]); // each closed exactly once: the gate released them, finalize found none
});

// Review M4: the catch read `err.message`, so a rejection with null threw inside the catch (runCouncil rejected again, the
// old D1 defect) and a string lost its text (`error: INTERNAL: undefined`). Any thrown value now ends the run as an error.
test.each([[null, 'null'], ['boom', 'boom']])('M4: the gate rejecting with %p ends the run as an error with the message %p', async (thrown, message) => {
  const deps = gateDeps({ deps: { treeNotice: () => { throw thrown; } } });
  const { exitCode, run } = await runCouncil(opts(), deps); // resolves: it must never reject
  expect(exitCode).toBe(1);
  expect(run.status).toBe('error');
  expect(run.error).toEqual({ code: 'INTERNAL', message });
  expect(readRun().status).toBe('error');
  expect(readRun().error).toEqual({ code: 'INTERNAL', message });
});

test('B1/C1: a signal during the first engine start stops the default-copy restart and the run exits with the signal code', async () => {
  let onAbort;
  const deps = gateDeps({ onStart: () => { onAbort('SIGINT'); }, deps: { installSignalAbortFn: (o) => { onAbort = o.onAbort; return () => {}; } } });
  const { exitCode, run } = await runCouncil(opts(), deps);
  expect(exitCode).toBe(SIGNAL_EXIT.SIGINT);
  expect(run.status).toBe('aborted');
  expect(servers).toHaveLength(1); // no second engine start
  expect(servers[0].closes).toBe(1); // finalize released the one server, once
  expect(notices).toEqual([]);
});
