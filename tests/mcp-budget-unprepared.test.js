'use strict';

/**
 * amicus_start refuses an over-budget start in-process on EVERY path, including while the engine is unprepared
 * (r1 C6). Before, the budget gate sat inside the shared-server branch, so a start that took the spawn branch had its
 * refusal written only to the child's debug.log and amicus_status later said "crashed: Process exited unexpectedly".
 * The child (cli-handlers-run.js) gates every start, interactive or headless, so the in-process gate does the same.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const EventEmitter = require('events');

jest.mock('../src/utils/route-launch', () => ({
  resolveRouteForLaunch: jest.fn(async ({ model }) => ({ kind: 'resolved', gateway: 'direct', executableId: model, provenance: {} })),
}));

const MODEL = 'vendorx/some-model';
// $50 per Mtok each way: any realistic estimate is far over a 1e-9 ceiling, and far under a 1000 one.
const PRICE = { prompt: 0.00005, completion: 0.00005 };

/** Run `fn(handlers, spawnMock)` with the engine unprepared, config `cfg`, and child_process.spawn mocked. */
async function withUnpreparedEngine(cfg, fn) {
  const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-budget-cfg-'));
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-budget-proj-'));
  const prev = { dir: process.env.AMICUS_CONFIG_DIR, shared: process.env.AMICUS_SHARED_SERVER };
  process.env.AMICUS_CONFIG_DIR = configDir;
  delete process.env.AMICUS_SHARED_SERVER;
  try {
    fs.writeFileSync(path.join(configDir, 'config.json'), JSON.stringify(cfg));
    await jest.isolateModulesAsync(async () => {
      const spawn = jest.fn(() => Object.assign(new EventEmitter(), { pid: 4242, unref: () => {}, stdout: null, stderr: null }));
      jest.doMock('child_process', () => ({ ...jest.requireActual('child_process'), spawn }));
      jest.doMock('../src/utils/engine-prepare', () => ({ ...jest.requireActual('../src/utils/engine-prepare'), isEngineReady: () => false }));
      jest.doMock('../src/utils/pricing', () => ({
        ...jest.requireActual('../src/utils/pricing'),
        lookupPricing: (id) => (id === MODEL ? PRICE : null),
      }));
      const { handlers } = require('../src/mcp-server');
      await fn(handlers, spawn, project);
    });
  } finally {
    if (prev.dir === undefined) { delete process.env.AMICUS_CONFIG_DIR; } else { process.env.AMICUS_CONFIG_DIR = prev.dir; }
    if (prev.shared === undefined) { delete process.env.AMICUS_SHARED_SERVER; } else { process.env.AMICUS_SHARED_SERVER = prev.shared; }
    fs.rmSync(configDir, { recursive: true, force: true });
    fs.rmSync(project, { recursive: true, force: true });
  }
}

afterEach(() => {
  for (const m of ['child_process', '../src/utils/engine-prepare', '../src/utils/pricing']) { jest.dontMock(m); }
  jest.resetModules();
});

describe('amicus_start budget gate while the engine is unprepared', () => {
  test('a headless over-budget start is refused with BUDGET_EXCEEDED and spawns nothing', async () => {
    await withUnpreparedEngine({ maxCost: 1e-9 }, async (h, spawn, project) => {
      const res = await h.amicus_start({ prompt: 'hi', model: MODEL, noUi: true }, project);
      expect(res.isError).toBe(true);
      const doc = JSON.parse(res.content[0].text);
      expect(doc.error.code).toBe('BUDGET_EXCEEDED');
      expect(doc.error.hint).toBeTruthy();
      expect(spawn).not.toHaveBeenCalled();
    });
  });

  test('an interactive over-budget start is refused the same way (the child gates interactive starts too)', async () => {
    await withUnpreparedEngine({ maxCost: 1e-9 }, async (h, spawn, project) => {
      const res = await h.amicus_start({ prompt: 'hi', model: MODEL }, project);
      expect(res.isError).toBe(true);
      expect(JSON.parse(res.content[0].text).error.code).toBe('BUDGET_EXCEEDED');
      expect(spawn).not.toHaveBeenCalled();
    });
  });

  test('an under-budget start still spawns its child', async () => {
    await withUnpreparedEngine({ maxCost: 1000 }, async (h, spawn, project) => {
      const res = await h.amicus_start({ prompt: 'hi', model: MODEL, noUi: true }, project);
      expect(res.isError).toBeFalsy();
      expect(spawn).toHaveBeenCalledTimes(1);
    });
  });
});
