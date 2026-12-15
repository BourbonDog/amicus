'use strict';

/**
 * BourbonDog/amicus issue 364, step 1, the session side: a session records the engine database file its
 * engine session lives in (start.js), and an interactive resume starts the engine on that file
 * (resume.js -> runInteractive), so a session made before isolation (no record) reconnects on the shared
 * file instead of failing to find its engine session. The spawn side is
 * tests/opencode-client-engine-db.test.js; the rules are tests/utils/engine-db.test.js.
 */

const mockRunHeadless = jest.fn();
jest.mock('../../src/headless', () => {
  const actual = jest.requireActual('../../src/headless');
  return { ...actual, runHeadless: mockRunHeadless };
});
jest.mock('../../src/sidecar/context-builder', () => ({ buildContext: jest.fn(() => 'CTX'), parseDuration: jest.fn() }));
jest.mock('../../src/utils/logger', () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));
jest.mock('../../src/sidecar/interactive', () => ({ runInteractive: jest.fn() }));
jest.mock('../../src/sidecar/interactive-process', () => ({ checkElectronAvailable: jest.fn(() => true) }));
jest.mock('../../src/utils/mcp-discovery', () => ({ discoverParentMcps: jest.fn(() => null) }));

const fs = require('fs');
const os = require('os');
const path = require('path');
const { startSidecar } = require('../../src/sidecar/start');
const { runInteractive } = require('../../src/sidecar/interactive');
const { resumeAmicus } = require('../../src/index');

let project;
let logSpy;
beforeEach(() => {
  jest.clearAllMocks();
  project = fs.mkdtempSync(path.join(os.tmpdir(), 'amicus-enginedb-'));
  logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => {
  logSpy.mockRestore();
  fs.rmSync(project, { recursive: true, force: true });
});

const metaOf = (taskId) => JSON.parse(fs.readFileSync(
  path.join(project, '.claude', 'amicus_sessions', taskId, 'metadata.json'), 'utf-8'));

describe('start records the engine database beside the engine session id', () => {
  it('a headless start (its result carries no engineDb) records amicus\'s own file', async () => {
    mockRunHeadless.mockResolvedValue({
      summary: 'S', completed: true, timedOut: false, aborted: false, taskId: 'x', toolCalls: [],
      opencodeSessionId: 'ses_new',
    });
    await startSidecar({ model: 'openrouter/a/b', prompt: 'task', noUi: true, cwd: project,
      includeContext: false, json: true, taskId: 'edb00001' });
    // Named mutant "NORECORD": drop the `meta.engineDb = ...` line in start.js.
    expect(metaOf('edb00001')).toMatchObject({ opencodeSessionId: 'ses_new', engineDb: 'amicus.db' });
  });

  it('no engine session, no record', async () => {
    mockRunHeadless.mockResolvedValue({
      summary: 'S', completed: true, timedOut: false, aborted: false, taskId: 'x', toolCalls: [],
    });
    await startSidecar({ model: 'openrouter/a/b', prompt: 'task', noUi: true, cwd: project,
      includeContext: false, json: true, taskId: 'edb00002' });
    expect(Object.prototype.hasOwnProperty.call(metaOf('edb00002'), 'engineDb')).toBe(false);
  });
});

describe('an interactive resume starts the engine on the session\'s own file', () => {
  function seed(taskId, extra) {
    const dir = path.join(project, '.claude', 'amicus_sessions', taskId);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'metadata.json'), JSON.stringify({
      taskId, model: 'google/gemini-2.5-flash', agent: 'build', briefing: 'orig',
      createdAt: new Date().toISOString(), status: 'complete', ...extra,
    }));
  }
  async function resume(taskId) {
    runInteractive.mockResolvedValue({ summary: '', completed: true, timedOut: false, taskId });
    await resumeAmicus({ taskId, project, headless: false });
    return runInteractive.mock.calls[0][5];
  }

  it('a session recorded on amicus.db reconnects on amicus.db', async () => {
    seed('res00011', { opencodeSessionId: 'ses_iso', engineDb: 'amicus.db' });
    const opts = await resume('res00011');
    expect(opts).toMatchObject({ isResume: true, opencodeSessionId: 'ses_iso', engineDb: 'amicus.db' });
  });

  it('a session made before isolation (no record) reconnects on the shared file', async () => {
    seed('res00012', { opencodeSessionId: 'ses_old' });
    const opts = await resume('res00012');
    // Named mutant "RESUMEDEFAULTDB": pass ENGINE_DB_NAME instead of engineDbForResume(metadata).
    expect(opts.opencodeSessionId).toBe('ses_old');
    expect(opts.engineDb).toBeNull();
  });

  it('a legacy session whose shared file the engine cannot open: the error says why and what still works (C2)', async () => {
    seed('res00014', { opencodeSessionId: 'ses_old' });
    runInteractive.mockResolvedValue({ summary: '', completed: false, timedOut: false, taskId: 'res00014',
      error: 'Failed to start server: Server exited with code 1 … file is not a database' });
    await resumeAmicus({ taskId: 'res00014', project, headless: false });
    // Named mutant "NOLEGACYHINT": drop the explainSharedFileResumeFailure line in resume.js.
    expect(metaOf('res00014').reason).toContain('`amicus continue res00014 --prompt');
  });

  it('a resume keeps a legacy session legacy: no record is added', async () => {
    seed('res00013', { opencodeSessionId: 'ses_old' });
    await resume('res00013');
    expect(Object.prototype.hasOwnProperty.call(metaOf('res00013'), 'engineDb')).toBe(false);
  });
});
