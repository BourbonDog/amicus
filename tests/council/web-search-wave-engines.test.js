// tests/council/web-search-wave-engines.test.js
'use strict';

/**
 * #376: a run whose shared engine did not start gives each wave its own (run-launch.js, fanout.js). Those engines get
 * the search variables the run settled, whatever the setting says by then. runCouncil with the REAL createLaunchers;
 * the transport, the router, the server start and the engine listings are faked, as in run-tree-project-line.test.js.
 */
const mockRunFanout = jest.fn();
jest.mock('../../src/sidecar/fanout', () => ({
  ...jest.requireActual('../../src/sidecar/fanout'),
  runFanout: (...args) => mockRunFanout(...args),
}));
jest.mock('../../src/utils/route-launch', () => ({
  resolveRouteForLaunch: jest.fn(async ({ model }) => ({ kind: 'resolved', executableId: `p/${model}`, gateway: 'direct', provenance: {} })),
}));

const fs = require('fs');
const os = require('os');
const path = require('path');
const { runCouncil } = require('../../src/council/run');
const { getConfigPath } = require('../../src/utils/config');
const fakes = require('./helpers/fake-launchers');

let tmp; let errs;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'web-search-waves-'));
  errs = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
});
afterEach(() => {
  errs.mockRestore();
  fs.rmSync(getConfigPath(), { force: true });
  fs.rmSync(tmp, { recursive: true, force: true });
});

// Named mutant "WAVEVARSDROPPED": drop the `webSearchVars` getter in run.js (or its use in run-launch.js).
test('every per-wave engine is handed the settled variables; run.json never holds them', async () => {
  const script = { ...fakes.happyScript(),
    'abc123-ch1': () => fakes.okWave([fakes.mkLeg('deepseek', 'Synthesis.\n\nANSWER: Converged', 'complete', 0.03)]) };
  mockRunFanout.mockImplementation(async (o) => script[o.waveId]({ ...o, models: o.models.split(',') }));
  const deny = { permission: '*', pattern: '*', action: 'deny' };
  const allow = (permission) => ({ permission, pattern: '*', action: 'allow' });
  const { run } = await runCouncil(fakes.baseOptions(tmp, { intent: 'task' }), {
    appendRunFn: () => {}, statsFn: () => [], installSignalAbortFn: () => () => {},
    startOpenCodeServerFn: async () => {
      fs.writeFileSync(getConfigPath(), JSON.stringify({ webSearch: 'exa' }));
      throw new Error('database is locked');
    },
    listEngineToolIdsFn: async () => ['webfetch', 'websearch'],
    listEngineAgentsFn: async () => [
      { name: 'council-seat', mode: 'primary', permission: [deny, allow('webfetch'), allow('websearch')] },
      { name: 'council-support', mode: 'primary', permission: [deny] },
    ],
  });
  expect(mockRunFanout.mock.calls.length).toBeGreaterThanOrEqual(3);
  for (const [o] of mockRunFanout.mock.calls) {
    expect(o).not.toHaveProperty('server');
    expect(o.serverAgents['council-seat'].tools.websearch).toBe(true);
    expect(o.webSearchVars).toEqual({ OPENCODE_ENABLE_PARALLEL: '1', AMICUS_PAGE_READER: 'auto' });
  }
  expect(run.webSearch).toBe('parallel');
  expect(JSON.stringify(run)).not.toContain('OPENCODE_');
});
